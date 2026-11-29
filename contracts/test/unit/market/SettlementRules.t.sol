// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {MarketFixture} from "./MarketFixture.sol";
import {IRestrictedToken as T} from "../../../src/interfaces/IRestrictedToken.sol";
import {IIdentityRegistry as R} from "../../../src/interfaces/IIdentityRegistry.sol";

contract SettlementRulesTest is MarketFixture {
    function testOnlyVerifiedClientsCanPost() public {
        vm.expectRevert(abi.encodeWithSelector(T.SenderNotApproved.selector, carla, R.Status.None));
        vm.prank(carla);
        market.createOffer(address(token), address(usd), 30e18, deadline);
        uint256 o = _offer(30e18, deadline);
        uint64 expired = uint64(block.timestamp - 1);
        vm.prank(officer);
        registry.approveInvestor(bruno, "PT", expired);
        vm.expectRevert(abi.encodeWithSelector(T.SenderApprovalExpired.selector, bruno, expired));
        _propose(o, 1.07e18, deadline);
    }

    function testPauseAndSenderStatusRevalidated() public {
        (uint256 o, uint256 p) = _order();
        vm.prank(pauser);
        token.pause();
        vm.expectRevert(T.TokenPaused.selector);
        _accept(o, p);
        vm.prank(pauser);
        token.unpause();
        vm.prank(officer);
        registry.suspendInvestor(ana);
        vm.expectRevert(abi.encodeWithSelector(T.SenderNotApproved.selector, ana, R.Status.Suspended));
        _accept(o, p);
        uint64 expired = uint64(block.timestamp - 1);
        vm.prank(officer);
        registry.approveInvestor(ana, "BR", expired);
        vm.expectRevert(abi.encodeWithSelector(T.SenderApprovalExpired.selector, ana, expired));
        _accept(o, p);
    }

    function testRecipientExpiryAndJurisdictionRevalidated() public {
        (uint256 o, uint256 p) = _order();
        uint64 expired = uint64(block.timestamp - 1);
        vm.prank(officer);
        registry.approveInvestor(bruno, "PT", expired);
        vm.expectRevert(abi.encodeWithSelector(T.RecipientApprovalExpired.selector, bruno, expired));
        _accept(o, p);
        vm.prank(officer);
        registry.approveInvestor(bruno, "XX", validUntil);
        vm.expectRevert(abi.encodeWithSelector(T.JurisdictionNotAllowed.selector, bruno, bytes2("XX")));
        _accept(o, p);
    }

    function testNewIssuanceRelocksSellerBeforeAcceptance() public {
        (uint256 o, uint256 p) = _order();
        vm.prank(issuer);
        token.mint(ana, 1);
        uint64 unlock = token.lockedUntil(ana);
        vm.expectRevert(abi.encodeWithSelector(T.LockupActive.selector, ana, unlock));
        _accept(o, p);
    }

    function testConcentrationAtLimitAndOneWeiOver() public {
        (uint256 o, uint256 p) = _order();
        _fund(bruno, LIMIT - 30e18 + 1);
        vm.expectRevert(abi.encodeWithSelector(T.ConcentrationLimitExceeded.selector, bruno, LIMIT + 1, LIMIT));
        _accept(o, p);
        vm.prank(bruno);
        token.transfer(ana, 1);
        _accept(o, p);
        assertEq(token.balanceOf(bruno), LIMIT);
    }
}
