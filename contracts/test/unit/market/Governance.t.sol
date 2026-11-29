// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {MarketFixture} from "./MarketFixture.sol";
import {ISecondaryMarket as M} from "../../../src/interfaces/ISecondaryMarket.sol";
import {IFxOracle} from "../../../src/interfaces/IFxOracle.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";

contract MarketGovernanceTest is MarketFixture {
    function testScheduleReplaceApplyAndCancel() public {
        M.MarketConfig memory cfg = M.MarketConfig(100, 1000, 1000, treasury);
        bytes32 role = market.RULE_MANAGER();
        vm.expectRevert(abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, ana, role));
        vm.prank(ana);
        market.scheduleConfig(cfg);
        vm.expectRevert(M.NoPendingMarketConfig.selector);
        market.applyConfig();
        vm.expectRevert(M.NoPendingMarketConfig.selector);
        vm.prank(manager);
        market.cancelConfig();
        uint64 start = uint64(vm.getBlockTimestamp());
        vm.prank(manager);
        market.scheduleConfig(cfg);
        vm.warp(start + 119);
        cfg.feeBps = 0;
        vm.prank(manager);
        market.scheduleConfig(cfg);
        (M.MarketConfig memory p, uint64 at, bool exists) = market.pendingConfig();
        assertTrue(exists);
        assertEq(p.feeBps, 0);
        assertEq(at, start + 239);
        vm.warp(at - 1);
        vm.expectRevert(abi.encodeWithSelector(M.MarketConfigNotReady.selector, at));
        market.applyConfig();
        assertEq(market.config().feeBps, 25);
        vm.warp(at);
        vm.prank(bruno);
        market.applyConfig();
        assertEq(market.config().feeBps, 0);
        (uint256 o, uint256 proposal) = _order();
        _accept(o, proposal);
        assertEq(usd.balanceOf(ana), 32.1e18);
        assertEq(usd.balanceOf(treasury), 0);
        vm.prank(manager);
        market.scheduleConfig(cfg);
        vm.expectRevert(abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, ana, role));
        vm.prank(ana);
        market.cancelConfig();
        vm.prank(manager);
        market.cancelConfig();
        (,, exists) = market.pendingConfig();
        assertFalse(exists);
        vm.expectRevert(M.NoPendingMarketConfig.selector);
        market.applyConfig();
    }

    function testHardBounds() public {
        vm.startPrank(manager);
        vm.expectRevert(M.MarketConfigOutOfBounds.selector);
        market.scheduleConfig(M.MarketConfig(101, 0, 0, treasury));
        vm.expectRevert(M.MarketConfigOutOfBounds.selector);
        market.scheduleConfig(M.MarketConfig(0, 1001, 0, treasury));
        vm.expectRevert(M.MarketConfigOutOfBounds.selector);
        market.scheduleConfig(M.MarketConfig(0, 0, 1001, treasury));
        vm.expectRevert(M.MarketConfigOutOfBounds.selector);
        market.scheduleConfig(M.MarketConfig(0, 0, 0, address(0)));
        vm.expectRevert(M.MarketConfigOutOfBounds.selector);
        market.scheduleConfig(M.MarketConfig(0, 0, 0, address(market)));
        vm.stopPrank();
    }

    function testOracleRolesDirectedPairsAgeAndPeek() public {
        bytes32 role = fx.ORACLE();
        vm.expectRevert(abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, ana, role));
        vm.prank(ana);
        fx.setQuote(address(token), address(usd), 1e18);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, officer, bytes32(0))
        );
        vm.prank(officer);
        fx.setMaxQuoteAge(60);
        vm.startPrank(admin);
        vm.expectRevert(abi.encodeWithSelector(IFxOracle.InvalidMaxQuoteAge.selector, uint64(59)));
        fx.setMaxQuoteAge(59);
        vm.expectRevert(abi.encodeWithSelector(IFxOracle.InvalidMaxQuoteAge.selector, uint64(30 days + 1)));
        fx.setMaxQuoteAge(30 days + 1);
        fx.setMaxQuoteAge(30 days);
        fx.setMaxQuoteAge(60);
        vm.stopPrank();
        vm.prank(officer);
        vm.expectRevert(IFxOracle.InvalidPrice.selector);
        fx.setQuote(address(token), address(usd), 0);
        (uint256 missing,) = fx.peekQuote(address(usd), address(token));
        assertEq(missing, 0);
        vm.expectRevert(abi.encodeWithSelector(IFxOracle.QuoteMissing.selector, address(usd), address(token)));
        fx.getQuote(address(usd), address(token));
        uint64 nowTs = uint64(vm.getBlockTimestamp());
        vm.warp(nowTs + 60);
        (uint256 price, uint64 updatedAt) = fx.getQuote(address(token), address(usd));
        assertEq(price, 1.08e18);
        assertEq(updatedAt, nowTs);
        vm.warp(nowTs + 61);
        vm.expectRevert(abi.encodeWithSelector(IFxOracle.QuoteStale.selector, address(token), address(usd), nowTs));
        fx.getQuote(address(token), address(usd));
        (price, updatedAt) = fx.peekQuote(address(token), address(usd));
        assertEq(price, 1.08e18);
        assertEq(updatedAt, nowTs);
    }
}
