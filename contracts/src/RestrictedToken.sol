// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {IRestrictedToken, TransferReasons} from "./interfaces/IRestrictedToken.sol";
import {IIdentityRegistry} from "./interfaces/IIdentityRegistry.sol";
import {IReserveAttestor} from "./interfaces/IReserveAttestor.sol";

/// @title RestrictedToken
/// @notice ERC-20 whose transfer rules live inside the asset. All balance changes pass through `_update`,
///         so `transfer`, `transferFrom`, `mint`, `migrateHolding`, `redeem` and any contract calling them
///         (e.g. the secondary market) are subject to the same rules. There is no other path.
///
/// Rule evaluation order (lowest failing rule is the revert reason; `checkTransfer` returns all of them):
///   0 paused · 1 sender approved · 2 sender valid · 3 recipient approved · 4 recipient valid
///   5 recipient jurisdiction · 6 sender lock-up · 7 recipient concentration limit
contract RestrictedToken is IRestrictedToken, ERC20, AccessControl, Pausable {
    bytes32 public constant RULE_MANAGER = keccak256("RULE_MANAGER");
    bytes32 public constant ISSUER = keccak256("ISSUER");
    bytes32 public constant PAUSER = keccak256("PAUSER");

    /// @notice Hard bounds that no configuration can exceed.
    uint64 public constant MAX_LOCKUP = 365 days;
    uint64 public constant MIN_CONFIG_DELAY = 60;
    uint64 public constant MAX_CONFIG_DELAY = 30 days;
    uint256 public constant MAX_JURISDICTIONS = 32;

    IIdentityRegistry public immutable identityRegistry;
    uint64 public immutable configDelay;

    // active config
    uint64 private _lockupPeriod;
    uint256 private _maxBalancePerHolder;
    address private _reserveAttestor;
    bytes2[] private _jurisdictions;
    mapping(bytes2 => bool) private _jurisdictionAllowed;

    // pending config
    uint64 private _pendingLockupPeriod;
    uint256 private _pendingMaxBalance;
    address private _pendingAttestor;
    bytes2[] private _pendingJurisdictions;
    uint64 private _pendingExecutableAt;
    bool private _hasPending;

    mapping(address => uint64) public lockedUntil;

    constructor(
        string memory name_,
        string memory symbol_,
        IIdentityRegistry registry,
        address admin,
        uint64 configDelay_,
        Config memory initialConfig
    ) ERC20(name_, symbol_) {
        if (address(registry) == address(0) || admin == address(0)) revert InvalidAttestor();
        if (configDelay_ < MIN_CONFIG_DELAY || configDelay_ > MAX_CONFIG_DELAY) revert InvalidConfigDelay(configDelay_);
        identityRegistry = registry;
        configDelay = configDelay_;
        _validate(initialConfig);
        _setActive(initialConfig);
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        emit ConfigApplied(initialConfig);
    }

    // ------------------------------------------------------------------ rule views

    /// @inheritdoc IRestrictedToken
    function checkTransfer(address from, address to, uint256 amount) public view returns (uint256 reasons) {
        if (paused()) reasons |= TransferReasons.PAUSED;
        reasons |= _senderReasons(from);
        reasons |= _recipientReasons(to);
        if (block.timestamp < lockedUntil[from]) reasons |= TransferReasons.LOCKUP_ACTIVE;
        if (_exceedsLimit(from, to, amount)) reasons |= TransferReasons.CONCENTRATION_LIMIT;
    }

    /// @inheritdoc IRestrictedToken
    function checkIssue(address to, uint256 amount) public view returns (uint256 reasons) {
        if (paused()) reasons |= TransferReasons.PAUSED;
        reasons |= _recipientReasons(to);
        if (_exceedsLimit(address(0), to, amount)) reasons |= TransferReasons.CONCENTRATION_LIMIT;
    }

    function isJurisdictionAllowed(bytes2 jurisdiction) external view returns (bool) {
        return _jurisdictionAllowed[jurisdiction];
    }

    function config() external view returns (Config memory) {
        return Config(_lockupPeriod, _maxBalancePerHolder, _reserveAttestor, _jurisdictions);
    }

    function pendingConfig() external view returns (Config memory cfg, uint64 executableAt, bool exists) {
        cfg = Config(_pendingLockupPeriod, _pendingMaxBalance, _pendingAttestor, _pendingJurisdictions);
        return (cfg, _pendingExecutableAt, _hasPending);
    }

    // ------------------------------------------------------------------ governance

    /// @inheritdoc IRestrictedToken
    function scheduleConfig(Config calldata newConfig) external onlyRole(RULE_MANAGER) {
        _validate(newConfig);
        _pendingLockupPeriod = newConfig.lockupPeriod;
        _pendingMaxBalance = newConfig.maxBalancePerHolder;
        _pendingAttestor = newConfig.reserveAttestor;
        delete _pendingJurisdictions;
        for (uint256 i; i < newConfig.allowedJurisdictions.length; ++i) {
            _pendingJurisdictions.push(newConfig.allowedJurisdictions[i]);
        }
        uint64 executableAt = uint64(block.timestamp) + configDelay;
        _pendingExecutableAt = executableAt;
        _hasPending = true;
        emit ConfigScheduled(newConfig, executableAt);
    }

    /// @inheritdoc IRestrictedToken
    function applyConfig() external {
        if (!_hasPending) revert NoPendingConfig();
        if (block.timestamp < _pendingExecutableAt) revert ConfigNotReady(_pendingExecutableAt);
        Config memory cfg = Config(_pendingLockupPeriod, _pendingMaxBalance, _pendingAttestor, _pendingJurisdictions);
        _clearPending();
        _setActive(cfg);
        emit ConfigApplied(cfg);
    }

    /// @inheritdoc IRestrictedToken
    function cancelConfig() external onlyRole(RULE_MANAGER) {
        if (!_hasPending) revert NoPendingConfig();
        _clearPending();
        emit ConfigCancelled();
    }

    function pause() external onlyRole(PAUSER) {
        _pause();
    }

    function unpause() external onlyRole(PAUSER) {
        _unpause();
    }

    // ------------------------------------------------------------------ issuance

    /// @inheritdoc IRestrictedToken
    function mint(address to, uint256 amount) external onlyRole(ISSUER) {
        _mint(to, amount);
        _extendLockup(to, uint64(block.timestamp) + _lockupPeriod);
    }

    /// @inheritdoc IRestrictedToken
    function migrateHolding(address to, uint256 amount, uint64 acquiredAt) external onlyRole(ISSUER) {
        if (acquiredAt > block.timestamp) revert InvalidAcquisitionDate(acquiredAt);
        _mint(to, amount);
        _extendLockup(to, acquiredAt + _lockupPeriod);
    }

    /// @inheritdoc IRestrictedToken
    function redeem(address from, uint256 amount) external onlyRole(ISSUER) {
        _burn(from, amount);
    }

    // ------------------------------------------------------------------ the single choke point

    /// @dev Every balance change in ERC20 goes through here.
    function _update(address from, address to, uint256 value) internal override {
        if (from == address(0)) {
            // primary issuance
            uint256 reasons = checkIssue(to, value);
            if (reasons != 0) _revertWith(reasons, from, to, value);
            IReserveAttestor(_reserveAttestor).checkMint(address(this), totalSupply() + value);
        } else if (to == address(0)) {
            // redemption by the structure
            if (paused()) revert TokenPaused();
            if (block.timestamp < lockedUntil[from]) revert LockupActive(from, lockedUntil[from]);
        } else {
            uint256 reasons = checkTransfer(from, to, value);
            if (reasons != 0) _revertWith(reasons, from, to, value);
        }
        super._update(from, to, value);
    }

    // ------------------------------------------------------------------ internals

    function _senderReasons(address from) private view returns (uint256 reasons) {
        IIdentityRegistry.Investor memory inv = identityRegistry.investorOf(from);
        if (inv.status != IIdentityRegistry.Status.Approved) return TransferReasons.SENDER_NOT_APPROVED;
        if (block.timestamp > inv.validUntil) return TransferReasons.SENDER_EXPIRED;
    }

    function _recipientReasons(address to) private view returns (uint256 reasons) {
        IIdentityRegistry.Investor memory inv = identityRegistry.investorOf(to);
        if (inv.status != IIdentityRegistry.Status.Approved) return TransferReasons.RECIPIENT_NOT_APPROVED;
        if (block.timestamp > inv.validUntil) reasons |= TransferReasons.RECIPIENT_EXPIRED;
        if (!_jurisdictionAllowed[inv.jurisdiction]) reasons |= TransferReasons.JURISDICTION_NOT_ALLOWED;
    }

    /// @dev Overflow-safe: true when `to`'s balance after receiving `amount` would exceed the limit.
    ///      A self-transfer does not change the balance.
    function _exceedsLimit(address from, address to, uint256 amount) private view returns (bool) {
        uint256 balance = balanceOf(to);
        if (from == to) return balance > _maxBalancePerHolder;
        return balance > _maxBalancePerHolder || amount > _maxBalancePerHolder - balance;
    }

    /// @dev Reverts with the error of the lowest set bit, carrying the data the UI needs for its message.
    function _revertWith(uint256 reasons, address from, address to, uint256 amount) private view {
        if (reasons & TransferReasons.PAUSED != 0) revert TokenPaused();
        if (reasons & TransferReasons.SENDER_NOT_APPROVED != 0) {
            revert SenderNotApproved(from, identityRegistry.investorOf(from).status);
        }
        if (reasons & TransferReasons.SENDER_EXPIRED != 0) {
            revert SenderApprovalExpired(from, identityRegistry.investorOf(from).validUntil);
        }
        if (reasons & TransferReasons.RECIPIENT_NOT_APPROVED != 0) {
            revert RecipientNotApproved(to, identityRegistry.investorOf(to).status);
        }
        if (reasons & TransferReasons.RECIPIENT_EXPIRED != 0) {
            revert RecipientApprovalExpired(to, identityRegistry.investorOf(to).validUntil);
        }
        if (reasons & TransferReasons.JURISDICTION_NOT_ALLOWED != 0) {
            revert JurisdictionNotAllowed(to, identityRegistry.investorOf(to).jurisdiction);
        }
        if (reasons & TransferReasons.LOCKUP_ACTIVE != 0) revert LockupActive(from, lockedUntil[from]);
        uint256 balance = balanceOf(to);
        uint256 resulting = from == to ? balance : _saturatingAdd(balance, amount);
        revert ConcentrationLimitExceeded(to, resulting, _maxBalancePerHolder);
    }

    function _extendLockup(address holder, uint64 until) private {
        if (until > lockedUntil[holder] && until > block.timestamp) {
            lockedUntil[holder] = until;
            emit LockupSet(holder, until);
        }
    }

    function _validate(Config memory cfg) private pure {
        if (cfg.lockupPeriod > MAX_LOCKUP) revert LockupTooLong(cfg.lockupPeriod, MAX_LOCKUP);
        if (cfg.maxBalancePerHolder == 0) revert InvalidMaxBalance();
        if (cfg.reserveAttestor == address(0)) revert InvalidAttestor();
        uint256 n = cfg.allowedJurisdictions.length;
        if (n == 0 || n > MAX_JURISDICTIONS) revert InvalidJurisdictionList();
        for (uint256 i; i < n; ++i) {
            if (cfg.allowedJurisdictions[i] == bytes2(0)) revert InvalidJurisdictionList();
            for (uint256 j = i + 1; j < n; ++j) {
                if (cfg.allowedJurisdictions[i] == cfg.allowedJurisdictions[j]) revert InvalidJurisdictionList();
            }
        }
    }

    function _setActive(Config memory cfg) private {
        for (uint256 i; i < _jurisdictions.length; ++i) {
            _jurisdictionAllowed[_jurisdictions[i]] = false;
        }
        delete _jurisdictions;
        for (uint256 i; i < cfg.allowedJurisdictions.length; ++i) {
            _jurisdictions.push(cfg.allowedJurisdictions[i]);
            _jurisdictionAllowed[cfg.allowedJurisdictions[i]] = true;
        }
        _lockupPeriod = cfg.lockupPeriod;
        _maxBalancePerHolder = cfg.maxBalancePerHolder;
        _reserveAttestor = cfg.reserveAttestor;
    }

    function _clearPending() private {
        delete _pendingLockupPeriod;
        delete _pendingMaxBalance;
        delete _pendingAttestor;
        delete _pendingJurisdictions;
        delete _pendingExecutableAt;
        _hasPending = false;
    }

    function _saturatingAdd(uint256 a, uint256 b) private pure returns (uint256) {
        unchecked {
            uint256 c = a + b;
            return c < a ? type(uint256).max : c;
        }
    }
}
