// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title Proof of reserves: on-chain attestations of a (simulated) custodian's position. Implemented in Task 3.
/// @notice Minting is allowed only with a valid attestation and coverage >= `minCoverageBps`.
///         Transfers between clients are never blocked by reserves, only new issuance.
interface IReserveAttestor {
    struct Attestation {
        uint256 reserveAmount; // custodian position, in token units (18 decimals)
        bytes32 reportHash; // keccak256 of the off-chain custodian report
        uint64 attestedAt;
        uint64 validUntil;
        address attestor;
    }

    event Attested(
        address indexed token,
        uint256 reserveAmount,
        uint256 totalSupply,
        uint256 coverageBps,
        bytes32 reportHash,
        uint64 validUntil,
        address indexed attestor
    );
    event MintingHalted(address indexed token, uint256 coverageBps);
    event MintingResumed(address indexed token, uint256 coverageBps);
    event MinCoverageScheduled(uint256 minCoverageBps, uint64 executableAt);
    event MinCoverageApplied(uint256 minCoverageBps);

    error AttestationMissing(address token);
    error AttestationExpired(address token, uint64 validUntil);
    error CoverageBelowMinimum(address token, uint256 newTotalSupply, uint256 maxSupply);
    error MintingIsHalted(address token);
    error InvalidAttestation();

    /// @notice ATTESTOR role. Halts minting automatically when coverage < minimum, resumes when healthy.
    function attest(address token, uint256 reserveAmount, bytes32 reportHash, uint64 validUntil) external;

    /// @notice View called by the token on every mint. Reverts with one of the errors above when minting must not happen.
    function checkMint(address token, uint256 newTotalSupply) external view;

    function latest(address token) external view returns (Attestation memory);
    function attestationCount(address token) external view returns (uint256);
    function attestationAt(address token, uint256 index) external view returns (Attestation memory);
    /// @notice reserve * 10_000 / totalSupply (type(uint256).max when supply is 0).
    function coverageBps(address token) external view returns (uint256);
    function mintingHalted(address token) external view returns (bool);
    function minCoverageBps() external view returns (uint256);
}
