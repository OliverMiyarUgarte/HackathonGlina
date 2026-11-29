// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {IIdentityRegistry} from "./interfaces/IIdentityRegistry.sol";

/// @title IdentityRegistry
/// @notice Address -> {status, jurisdiction, validity}. Nothing else: no names, no documents, no hashes of them.
contract IdentityRegistry is IIdentityRegistry, AccessControl {
    bytes32 public constant COMPLIANCE_OFFICER = keccak256("COMPLIANCE_OFFICER");

    mapping(address => Investor) private _investors;

    constructor(address admin) {
        if (admin == address(0)) revert ZeroAddress();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
    }

    /// @inheritdoc IIdentityRegistry
    function approveInvestor(address wallet, bytes2 jurisdiction, uint64 validUntil)
        external
        onlyRole(COMPLIANCE_OFFICER)
    {
        if (wallet == address(0)) revert ZeroAddress();
        if (jurisdiction == bytes2(0)) revert InvalidJurisdiction();
        if (validUntil == 0) revert InvalidValidity();
        _investors[wallet] = Investor(Status.Approved, jurisdiction, validUntil);
        emit InvestorApproved(wallet, jurisdiction, validUntil);
    }

    /// @inheritdoc IIdentityRegistry
    function suspendInvestor(address wallet) external onlyRole(COMPLIANCE_OFFICER) {
        if (_investors[wallet].status != Status.Approved) revert NotApproved(wallet);
        _investors[wallet].status = Status.Suspended;
        emit InvestorSuspended(wallet);
    }

    function investorOf(address wallet) external view returns (Investor memory) {
        return _investors[wallet];
    }

    function isVerified(address wallet) external view returns (bool) {
        Investor storage inv = _investors[wallet];
        return inv.status == Status.Approved && block.timestamp <= inv.validUntil;
    }
}
