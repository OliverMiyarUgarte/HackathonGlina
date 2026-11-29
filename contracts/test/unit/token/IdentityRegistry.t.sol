// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {TokenFixture} from "./TokenFixture.sol";
import {IdentityRegistry} from "../../../src/IdentityRegistry.sol";
import {IIdentityRegistry} from "../../../src/interfaces/IIdentityRegistry.sol";

contract IdentityRegistryTest is TokenFixture {
    function test_onlyOfficerWrites() public {
        bytes memory err = abi.encodeWithSelector(
            IAccessControl.AccessControlUnauthorizedAccount.selector, ana, registry.COMPLIANCE_OFFICER()
        );
        vm.expectRevert(err);
        vm.prank(ana);
        registry.approveInvestor(ana, "BR", validUntil);

        vm.expectRevert(err);
        vm.prank(ana);
        registry.suspendInvestor(bruno);
    }

    function test_approve_storesOnlyTechnicalState_andEmits() public {
        vm.expectEmit(address(registry));
        emit IIdentityRegistry.InvestorApproved(carla, "PT", validUntil);
        vm.prank(officer);
        registry.approveInvestor(carla, "PT", validUntil);

        IIdentityRegistry.Investor memory inv = registry.investorOf(carla);
        assertEq(uint8(inv.status), uint8(IIdentityRegistry.Status.Approved));
        assertEq(inv.jurisdiction, bytes2("PT"));
        assertEq(inv.validUntil, validUntil);
    }

    function test_suspend_andReapprove() public {
        vm.expectEmit(address(registry));
        emit IIdentityRegistry.InvestorSuspended(ana);
        vm.prank(officer);
        registry.suspendInvestor(ana);
        assertEq(uint8(registry.investorOf(ana).status), uint8(IIdentityRegistry.Status.Suspended));
        assertFalse(registry.isVerified(ana));

        vm.prank(officer);
        registry.approveInvestor(ana, "BR", validUntil);
        assertTrue(registry.isVerified(ana));
    }

    function test_suspend_onlyApproved() public {
        vm.expectRevert(abi.encodeWithSelector(IIdentityRegistry.NotApproved.selector, carla));
        vm.prank(officer);
        registry.suspendInvestor(carla);

        vm.expectRevert(abi.encodeWithSelector(IIdentityRegistry.NotApproved.selector, diego));
        vm.prank(officer);
        registry.suspendInvestor(diego); // already suspended
    }

    function test_approve_validatesInput() public {
        vm.startPrank(officer);
        vm.expectRevert(IIdentityRegistry.ZeroAddress.selector);
        registry.approveInvestor(address(0), "BR", validUntil);
        vm.expectRevert(IIdentityRegistry.InvalidJurisdiction.selector);
        registry.approveInvestor(carla, bytes2(0), validUntil);
        vm.expectRevert(IIdentityRegistry.InvalidValidity.selector);
        registry.approveInvestor(carla, "BR", 0);
        vm.stopPrank();
    }

    function test_isVerified_boundary() public {
        vm.warp(validUntil);
        assertTrue(registry.isVerified(ana));
        vm.warp(validUntil + 1);
        assertFalse(registry.isVerified(ana));
    }

    function test_approveWithPastValidity_registersExpiredHolder() public {
        uint64 past = uint64(block.timestamp - 1 days);
        vm.prank(officer);
        registry.approveInvestor(carla, "BR", past);
        assertFalse(registry.isVerified(carla));
        assertEq(uint8(registry.investorOf(carla).status), uint8(IIdentityRegistry.Status.Approved));
    }

    function test_constructor_rejectsZeroAdmin() public {
        vm.expectRevert(IIdentityRegistry.ZeroAddress.selector);
        new IdentityRegistry(address(0));
    }
}
