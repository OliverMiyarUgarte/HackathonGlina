// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {MarketFixture} from "./MarketFixture.sol";
import {ISecondaryMarket as M} from "../../../src/interfaces/ISecondaryMarket.sol";
import {IFxOracle} from "../../../src/interfaces/IFxOracle.sol";
import {IRestrictedToken} from "../../../src/interfaces/IRestrictedToken.sol";
import {IIdentityRegistry} from "../../../src/interfaces/IIdentityRegistry.sol";
import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";

contract MarketTest is MarketFixture {
    function testWorkedExampleAndCompetingProposal() public {
        vm.expectEmit(address(market));
        emit M.OfferCreated(1, ana, address(token), address(usd), 30e18, deadline);
        uint256 o = _offer(30e18, deadline);
        vm.expectEmit(address(market));
        emit M.ProposalMade(1, o, bruno, 1.07e18, deadline);
        uint256 p = _propose(o, 1.07e18, deadline);
        vm.prank(treasury);
        uint256 other = market.propose(o, 1.08e18, deadline);
        assertEq(market.proposalsOf(o).length, 2);
        (uint256 gross, uint256 fee, uint256 net, uint256 lo, uint256 hi, uint256 screen) =
            market.previewTrade(o, 1.07e18);
        assertEq(gross, 32.1e18);
        assertEq(fee, 0.08025e18);
        assertEq(net, 32.01975e18);
        assertEq(lo, 1.0476e18);
        assertEq(hi, 1.0908e18);
        assertEq(screen, 1.08e18);
        vm.expectEmit(address(market));
        emit M.TradeSettled(o, p, ana, bruno, 30e18, 1.07e18, gross, fee, net);
        _accept(o, p);
        assertEq(token.balanceOf(bruno), 30e18);
        assertEq(token.balanceOf(ana), 970e18);
        assertEq(usd.balanceOf(bruno), 1000e18 - gross);
        assertEq(usd.balanceOf(treasury), fee);
        assertEq(usd.balanceOf(ana), net);
        assertEq(market.getOffer(o).acceptedProposalId, p);
        assertEq(uint8(market.getProposal(other).status), uint8(M.ProposalStatus.Void));
        vm.expectRevert(abi.encodeWithSelector(M.OfferNotOpen.selector, o, M.OfferStatus.Filled));
        _accept(o, p);
        vm.expectRevert(abi.encodeWithSelector(M.OfferNotOpen.selector, o, M.OfferStatus.Filled));
        _accept(o, other);
    }

    function testCancelAndWithdrawAreFinal() public {
        (uint256 o, uint256 p) = _order();
        uint256 other = _propose(o, 1.08e18, deadline);
        vm.expectRevert(abi.encodeWithSelector(M.NotProposalOwner.selector, p, ana));
        vm.prank(ana);
        market.withdrawProposal(p);
        vm.expectEmit(address(market));
        emit M.ProposalWithdrawn(p, o);
        vm.prank(bruno);
        market.withdrawProposal(p);
        vm.expectRevert(abi.encodeWithSelector(M.ProposalNotPending.selector, p, M.ProposalStatus.Withdrawn));
        _accept(o, p);
        vm.expectRevert(abi.encodeWithSelector(M.NotOfferOwner.selector, o, bruno));
        vm.prank(bruno);
        market.cancelOffer(o);
        vm.expectEmit(address(market));
        emit M.OfferCancelled(o);
        vm.prank(ana);
        market.cancelOffer(o);
        vm.expectRevert(abi.encodeWithSelector(M.OfferNotOpen.selector, o, M.OfferStatus.Cancelled));
        _accept(o, other);
        vm.warp(deadline + 1);
        assertEq(uint8(market.proposalStatus(p)), uint8(M.ProposalStatus.Withdrawn));
        assertEq(uint8(market.proposalStatus(other)), uint8(M.ProposalStatus.Void));
    }

    function testInclusiveExpiryAndFirstTerminalEvent() public {
        (uint256 o, uint256 p) = _order();
        uint256 shorter = _propose(o, 1.07e18, deadline - 1);
        uint256 unfilled = _offer(30e18, deadline);
        uint256 longer = _propose(unfilled, 1.07e18, deadline + 1);
        vm.warp(deadline);
        vm.expectRevert(abi.encodeWithSelector(M.ProposalExpired.selector, shorter, deadline - 1));
        _accept(o, shorter);
        _accept(o, p);
        vm.warp(deadline + 1);
        assertEq(uint8(market.proposalStatus(shorter)), uint8(M.ProposalStatus.Expired));
        vm.expectRevert(abi.encodeWithSelector(M.OfferExpired.selector, unfilled, deadline));
        _accept(unfilled, longer);
        assertEq(uint8(market.getOffer(unfilled).status), uint8(M.OfferStatus.Expired));
        vm.warp(deadline + 2);
        assertEq(uint8(market.proposalStatus(longer)), uint8(M.ProposalStatus.Void));
    }

    function testInvalidInputsAndOwnership() public {
        vm.expectRevert(M.SameToken.selector);
        market.createOffer(address(usd), address(usd), 1, deadline);
        vm.expectRevert(M.InvalidAmount.selector);
        _offer(0, deadline);
        uint64 nowTs = uint64(block.timestamp);
        vm.expectRevert(abi.encodeWithSelector(M.InvalidExpiry.selector, nowTs));
        _offer(1, nowTs);
        vm.expectRevert(abi.encodeWithSelector(M.OfferNotOpen.selector, 42, M.OfferStatus.None));
        _propose(42, 1, deadline);
        (uint256 o, uint256 p) = _order();
        vm.expectRevert(M.InvalidPrice.selector);
        _propose(o, 0, deadline);
        vm.expectRevert(abi.encodeWithSelector(M.InvalidExpiry.selector, nowTs));
        _propose(o, 1, nowTs);
        vm.prank(ana);
        vm.expectRevert(M.SelfTrade.selector);
        market.propose(o, 1, deadline);
        vm.expectRevert(abi.encodeWithSelector(M.NotOfferOwner.selector, o, bruno));
        vm.prank(bruno);
        market.accept(o, p);
        uint256 other = _offer(1, deadline);
        vm.expectRevert(abi.encodeWithSelector(M.ProposalNotForOffer.selector, other, p));
        _accept(other, p);
        vm.expectRevert(abi.encodeWithSelector(M.ProposalNotPending.selector, 99, M.ProposalStatus.None));
        _accept(o, 99);
        vm.expectRevert(M.InvalidAmount.selector);
        market.previewTrade(other, 1);
    }

    function testRevocationAfterProposalAndRollbackOnFeeFailure() public {
        (uint256 o, uint256 p) = _order();
        vm.prank(officer);
        registry.suspendInvestor(bruno);
        vm.expectRevert(
            abi.encodeWithSelector(
                IRestrictedToken.RecipientNotApproved.selector, bruno, IIdentityRegistry.Status.Suspended
            )
        );
        _accept(o, p);
        vm.startPrank(officer);
        registry.approveInvestor(bruno, "PT", validUntil);
        registry.suspendInvestor(treasury);
        vm.stopPrank();
        vm.expectRevert(
            abi.encodeWithSelector(
                IRestrictedToken.RecipientNotApproved.selector, treasury, IIdentityRegistry.Status.Suspended
            )
        );
        _accept(o, p);
        assertEq(token.balanceOf(ana), 1000e18);
        assertEq(token.balanceOf(bruno), 0);
        assertEq(usd.balanceOf(bruno), 1000e18);
        assertEq(usd.balanceOf(ana), 0);
        assertEq(uint8(market.proposalStatus(p)), uint8(M.ProposalStatus.Pending));
        assertEq(market.getOffer(o).acceptedProposalId, 0);
    }

    function testAllowanceAndSpentBalanceCheckedAtSettlement() public {
        (uint256 o, uint256 p) = _order();
        vm.prank(bruno);
        usd.approve(address(market), 0);
        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientAllowance.selector, address(market), 0, 32.01975e18)
        );
        _accept(o, p);
        assertEq(token.balanceOf(ana), 1000e18);
        vm.prank(ana);
        token.transfer(bruno, 1000e18);
        vm.expectRevert(abi.encodeWithSelector(IERC20Errors.ERC20InsufficientBalance.selector, ana, 0, 30e18));
        _accept(o, p);
    }

    function testBandEdgesAndRounding() public {
        uint256 o = _offer(401, deadline);
        (, uint256 fee,,,,) = market.previewTrade(o, 1e18);
        assertEq(fee, 2);
        uint256 low = 1.0476e18;
        uint256 high = 1.0908e18;
        uint256 under = _propose(o, low - 1, deadline);
        uint256 over = _propose(o, high + 1, deadline);
        vm.expectRevert(abi.encodeWithSelector(M.PriceOutOfBand.selector, low - 1, low, high));
        _accept(o, under);
        vm.expectRevert(abi.encodeWithSelector(M.PriceOutOfBand.selector, high + 1, low, high));
        _accept(o, over);
        _accept(o, _propose(o, low, deadline));
        o = _offer(401, deadline);
        _accept(o, _propose(o, high, deadline));
        vm.prank(officer);
        fx.setQuote(address(token), address(usd), 1e18 + 1);
        o = _offer(401, deadline);
        (,,, low, high,) = market.previewTrade(o, 1e18);
        assertEq(low, 0.97e18 + 1);
        assertEq(high, 1.01e18 + 1);
    }

    function testChangedAndStaleQuoteAtAccept() public {
        (uint256 o, uint256 p) = _order();
        uint64 nowTs = uint64(block.timestamp);
        vm.prank(officer);
        fx.setQuote(address(token), address(usd), 2e18);
        vm.expectRevert(abi.encodeWithSelector(M.PriceOutOfBand.selector, 1.07e18, 1.94e18, 2.02e18));
        _accept(o, p);
        vm.prank(admin);
        fx.setMaxQuoteAge(60);
        vm.warp(nowTs + 61);
        bytes memory stale = abi.encodeWithSelector(IFxOracle.QuoteStale.selector, address(token), address(usd), nowTs);
        vm.expectRevert(stale);
        market.previewTrade(o, 1.07e18);
        vm.expectRevert(stale);
        _accept(o, p);
    }
}
