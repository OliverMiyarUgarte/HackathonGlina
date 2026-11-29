// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title Identity registry: which wallets may hold regulated tokens.
/// @notice Stores only technical state per address (status, coarse jurisdiction, validity).
///         No personal data ever goes on-chain: names and documents stay with the off-chain verifier.
interface IIdentityRegistry {
    enum Status {
        None, // never verified
        Approved, // verified, may operate while `validUntil` has not passed
        Suspended // approval revoked by compliance; needs a new review
    }

    struct Investor {
        Status status;
        bytes2 jurisdiction; // ISO-3166 alpha-2 country code, e.g. "BR"
        uint64 validUntil; // unix seconds; the verification is valid up to and including this instant
    }

    event InvestorApproved(address indexed wallet, bytes2 jurisdiction, uint64 validUntil);
    event InvestorSuspended(address indexed wallet);

    error ZeroAddress();
    error InvalidJurisdiction();
    error InvalidValidity();
    error NotApproved(address wallet);

    /// @notice Approve (or re-approve / renew / move jurisdiction) a wallet. COMPLIANCE_OFFICER only.
    /// @dev `validUntil` may be in the past, to register a legacy holder whose verification already expired.
    function approveInvestor(address wallet, bytes2 jurisdiction, uint64 validUntil) external;

    /// @notice Revoke a wallet's approval. COMPLIANCE_OFFICER only.
    function suspendInvestor(address wallet) external;

    function investorOf(address wallet) external view returns (Investor memory);

    /// @notice True when the wallet is Approved and `block.timestamp <= validUntil`.
    function isVerified(address wallet) external view returns (bool);
}
