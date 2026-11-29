// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IIdentityRegistry} from "./IIdentityRegistry.sol";

/// @notice Bit flags returned by `checkTransfer` / `checkIssue`. Bit order == evaluation order:
///         when an operation reverts, it reverts with the error of the lowest set bit.
library TransferReasons {
    uint256 internal constant PAUSED = 1 << 0;
    uint256 internal constant SENDER_NOT_APPROVED = 1 << 1;
    uint256 internal constant SENDER_EXPIRED = 1 << 2;
    uint256 internal constant RECIPIENT_NOT_APPROVED = 1 << 3;
    uint256 internal constant RECIPIENT_EXPIRED = 1 << 4;
    uint256 internal constant JURISDICTION_NOT_ALLOWED = 1 << 5;
    uint256 internal constant LOCKUP_ACTIVE = 1 << 6;
    uint256 internal constant CONCENTRATION_LIMIT = 1 << 7;
}

/// @title ERC-20 whose transfer rules live inside the token itself.
/// @notice Every balance change (transfer, transferFrom, mint, redeem) goes through the same rules.
interface IRestrictedToken is IERC20 {
    /// @notice Rule parameters. Changed only via schedule -> wait `configDelay` -> apply.
    struct Config {
        uint64 lockupPeriod; // seconds a wallet stays locked after a primary issuance to it
        uint256 maxBalancePerHolder; // concentration limit, in token units (18 decimals)
        address reserveAttestor; // IReserveAttestor consulted on every mint
        bytes2[] allowedJurisdictions; // recipients must be in one of these
    }

    // ---- rule errors (design §3), in evaluation order ----
    error TokenPaused();
    error SenderNotApproved(address from, IIdentityRegistry.Status status);
    error SenderApprovalExpired(address from, uint64 expiredAt);
    error RecipientNotApproved(address to, IIdentityRegistry.Status status);
    error RecipientApprovalExpired(address to, uint64 expiredAt);
    error JurisdictionNotAllowed(address to, bytes2 jurisdiction);
    error LockupActive(address from, uint64 unlocksAt);
    error ConcentrationLimitExceeded(address to, uint256 resultingBalance, uint256 maxBalance);

    // ---- config errors ----
    error NoPendingConfig();
    error ConfigNotReady(uint64 executableAt);
    error LockupTooLong(uint64 given, uint64 max);
    error InvalidMaxBalance();
    error InvalidAttestor();
    error InvalidJurisdictionList();
    error InvalidConfigDelay(uint64 given);
    error InvalidAcquisitionDate(uint64 acquiredAt);

    event ConfigScheduled(Config config, uint64 executableAt);
    event ConfigApplied(Config config);
    event ConfigCancelled();
    event LockupSet(address indexed holder, uint64 lockedUntil);

    // ---- rule views ----

    /// @notice All rules that would block `from -> to` of `amount` right now (bitmask of TransferReasons). 0 = allowed.
    function checkTransfer(address from, address to, uint256 amount) external view returns (uint256 reasons);

    /// @notice All rules that would block issuing `amount` to `to` right now (pause, recipient rules, concentration).
    ///         Reserve coverage is checked separately by the attestor (`IReserveAttestor.checkMint`).
    function checkIssue(address to, uint256 amount) external view returns (uint256 reasons);

    /// @notice Instant from which `holder` may send tokens again (0 = never locked).
    function lockedUntil(address holder) external view returns (uint64);

    function identityRegistry() external view returns (IIdentityRegistry);
    function isJurisdictionAllowed(bytes2 jurisdiction) external view returns (bool);
    function config() external view returns (Config memory);
    function configDelay() external view returns (uint64);
    function pendingConfig() external view returns (Config memory cfg, uint64 executableAt, bool exists);

    // ---- governance ----

    /// @notice RULE_MANAGER. Replaces any pending change and restarts the delay.
    function scheduleConfig(Config calldata newConfig) external;
    /// @notice Anyone, once `executableAt` has been reached.
    function applyConfig() external;
    /// @notice RULE_MANAGER.
    function cancelConfig() external;

    /// @notice PAUSER. Takes effect immediately.
    function pause() external;
    function unpause() external;

    // ---- issuance ----

    /// @notice ISSUER. Primary issuance: recipient rules + concentration + reserve check; starts the lock-up now.
    function mint(address to, uint256 amount) external;

    /// @notice ISSUER. Registers a legacy holding acquired at `acquiredAt` (<= now): same rules as `mint`,
    ///         but the lock-up counts from `acquiredAt`.
    function migrateHolding(address to, uint256 amount, uint64 acquiredAt) external;

    /// @notice ISSUER. Redemption by the structure: burns `amount` from `from`. Blocked by pause and lock-up.
    function redeem(address from, uint256 amount) external;
}
