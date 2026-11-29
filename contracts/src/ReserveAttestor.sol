// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IReserveAttestor} from "./interfaces/IReserveAttestor.sol";

/// @title ReserveAttestor
/// @notice Proof of reserves (design §8). An ATTESTOR (the simulated custodian service; in production an
///         independent auditor) publishes the custodian's position per token. Every mint asks `checkMint`:
///         it needs a valid (non-expired) attestation and `newTotalSupply <= reserve * 10_000 / minCoverageBps`.
///
///         When an attestation shows coverage below the minimum, minting for that token is halted until a later
///         healthy attestation. Only issuance is ever blocked here: transfers between clients don't consult it.
///
/// Units: `reserveAmount` and supplies are token units (18 decimals); coverage is in basis points (10_000 = 100%).
contract ReserveAttestor is IReserveAttestor, AccessControl {
    bytes32 public constant ATTESTOR = keccak256("ATTESTOR");
    bytes32 public constant RULE_MANAGER = keccak256("RULE_MANAGER");

    /// @notice Hard bounds that no configuration can exceed.
    uint256 public constant MIN_COVERAGE_FLOOR = 9_000; // 90%
    uint256 public constant MIN_COVERAGE_CEILING = 20_000; // 200%
    uint64 public constant MAX_ATTESTATION_VALIDITY = 30 days;
    uint64 public constant MIN_CONFIG_DELAY = 60;
    uint64 public constant MAX_CONFIG_DELAY = 30 days;

    uint64 public immutable configDelay;

    uint256 public minCoverageBps;

    uint256 public pendingMinCoverageBps;
    uint64 public pendingMinCoverageExecutableAt; // 0 = nothing pending

    mapping(address token => Attestation[]) private _history;
    mapping(address token => bool) public mintingHalted;

    error InvalidMinCoverage(uint256 given);
    error InvalidConfigDelay(uint64 given);
    error ZeroAddress();
    error NoPendingMinCoverage();
    error MinCoverageNotReady(uint64 executableAt);

    event MinCoverageCancelled();

    constructor(address admin, uint64 configDelay_, uint256 minCoverageBps_) {
        if (admin == address(0)) revert ZeroAddress();
        if (configDelay_ < MIN_CONFIG_DELAY || configDelay_ > MAX_CONFIG_DELAY) {
            revert InvalidConfigDelay(configDelay_);
        }
        _validateMinCoverage(minCoverageBps_);
        configDelay = configDelay_;
        minCoverageBps = minCoverageBps_;
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        emit MinCoverageApplied(minCoverageBps_);
    }

    // ------------------------------------------------------------------ attestations

    /// @inheritdoc IReserveAttestor
    function attest(address token, uint256 reserveAmount, bytes32 reportHash, uint64 validUntil)
        external
        onlyRole(ATTESTOR)
    {
        if (token == address(0) || reportHash == bytes32(0)) revert InvalidAttestation();
        if (validUntil <= block.timestamp || validUntil > block.timestamp + MAX_ATTESTATION_VALIDITY) {
            revert InvalidAttestation();
        }

        uint256 supply = IERC20(token).totalSupply();
        uint256 coverage = _coverage(reserveAmount, supply);

        _history[token].push(Attestation(reserveAmount, reportHash, uint64(block.timestamp), validUntil, msg.sender));
        emit Attested(token, reserveAmount, supply, coverage, reportHash, validUntil, msg.sender);

        bool halted = mintingHalted[token];
        if (coverage < minCoverageBps) {
            if (!halted) {
                mintingHalted[token] = true;
                emit MintingHalted(token, coverage);
            }
        } else if (halted) {
            mintingHalted[token] = false;
            emit MintingResumed(token, coverage);
        }
    }

    /// @inheritdoc IReserveAttestor
    /// @dev Order: missing -> expired (`now == validUntil` still passes) -> halted -> coverage.
    function checkMint(address token, uint256 newTotalSupply) external view {
        uint256 n = _history[token].length;
        if (n == 0) revert AttestationMissing(token);
        Attestation storage a = _history[token][n - 1];
        if (block.timestamp > a.validUntil) revert AttestationExpired(token, a.validUntil);
        if (mintingHalted[token]) revert MintingIsHalted(token);
        uint256 maxSupply = maxSupplyFor(a.reserveAmount);
        if (newTotalSupply > maxSupply) revert CoverageBelowMinimum(token, newTotalSupply, maxSupply);
    }

    /// @notice Largest total supply that `reserveAmount` covers at the current minimum (rounded down).
    function maxSupplyFor(uint256 reserveAmount) public view returns (uint256) {
        return Math.mulDiv(reserveAmount, 10_000, minCoverageBps);
    }

    // ------------------------------------------------------------------ views

    function latest(address token) external view returns (Attestation memory a) {
        uint256 n = _history[token].length;
        if (n != 0) a = _history[token][n - 1];
    }

    function attestationCount(address token) external view returns (uint256) {
        return _history[token].length;
    }

    function attestationAt(address token, uint256 index) external view returns (Attestation memory) {
        return _history[token][index];
    }

    /// @inheritdoc IReserveAttestor
    /// @dev Latest attested reserve against the *current* supply (0 reserve when never attested).
    function coverageBps(address token) external view returns (uint256) {
        uint256 n = _history[token].length;
        uint256 reserve = n == 0 ? 0 : _history[token][n - 1].reserveAmount;
        return _coverage(reserve, IERC20(token).totalSupply());
    }

    // ------------------------------------------------------------------ governance (schedule -> wait -> apply)

    /// @notice RULE_MANAGER. Replaces any pending change and restarts the delay.
    function scheduleMinCoverage(uint256 newMinCoverageBps) external onlyRole(RULE_MANAGER) {
        _validateMinCoverage(newMinCoverageBps);
        uint64 executableAt = uint64(block.timestamp) + configDelay;
        pendingMinCoverageBps = newMinCoverageBps;
        pendingMinCoverageExecutableAt = executableAt;
        emit MinCoverageScheduled(newMinCoverageBps, executableAt);
    }

    /// @notice Anyone, once the delay has passed.
    function applyMinCoverage() external {
        uint64 executableAt = pendingMinCoverageExecutableAt;
        if (executableAt == 0) revert NoPendingMinCoverage();
        if (block.timestamp < executableAt) revert MinCoverageNotReady(executableAt);
        uint256 value = pendingMinCoverageBps;
        minCoverageBps = value;
        delete pendingMinCoverageBps;
        delete pendingMinCoverageExecutableAt;
        emit MinCoverageApplied(value);
    }

    /// @notice RULE_MANAGER.
    function cancelMinCoverage() external onlyRole(RULE_MANAGER) {
        if (pendingMinCoverageExecutableAt == 0) revert NoPendingMinCoverage();
        delete pendingMinCoverageBps;
        delete pendingMinCoverageExecutableAt;
        emit MinCoverageCancelled();
    }

    // ------------------------------------------------------------------ internals

    function _coverage(uint256 reserve, uint256 supply) private pure returns (uint256) {
        if (supply == 0) return type(uint256).max;
        return Math.mulDiv(reserve, 10_000, supply);
    }

    function _validateMinCoverage(uint256 value) private pure {
        if (value < MIN_COVERAGE_FLOOR || value > MIN_COVERAGE_CEILING) revert InvalidMinCoverage(value);
    }
}
