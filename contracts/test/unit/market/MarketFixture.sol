// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {TokenFixture} from "../token/TokenFixture.sol";
import {RestrictedToken} from "../../../src/RestrictedToken.sol";
import {FxOracle} from "../../../src/FxOracle.sol";
import {SecondaryMarket} from "../../../src/SecondaryMarket.sol";
import {ISecondaryMarket as M} from "../../../src/interfaces/ISecondaryMarket.sol";

abstract contract MarketFixture is TokenFixture {
    FxOracle internal fx;
    SecondaryMarket internal market;
    RestrictedToken internal usd;
    address internal treasury = makeAddr("treasury");
    uint64 internal deadline;

    function setUp() public virtual override {
        super.setUp();
        deadline = uint64(block.timestamp + 1 days);
        usd = new RestrictedToken("Dolar Teste", "tUSD", registry, admin, DELAY, _config(0, LIMIT));
        fx = new FxOracle(admin, 2 days);
        market = new SecondaryMarket(fx, admin, M.MarketConfig(25, 300, 100, treasury));
        vm.startPrank(admin);
        fx.grantRole(fx.ORACLE(), officer);
        market.grantRole(market.RULE_MANAGER(), manager);
        usd.grantRole(usd.ISSUER(), issuer);
        vm.stopPrank();
        vm.startPrank(officer);
        registry.approveInvestor(treasury, "BR", validUntil);
        fx.setQuote(address(token), address(usd), 1.08e18);
        vm.stopPrank();
        _fund(ana, 1000e18);
        vm.prank(issuer);
        usd.mint(bruno, 1000e18);
        vm.prank(ana);
        token.approve(address(market), type(uint256).max);
        vm.prank(bruno);
        usd.approve(address(market), type(uint256).max);
    }

    function _offer(uint256 amount, uint64 expiry) internal returns (uint256) {
        vm.prank(ana);
        return market.createOffer(address(token), address(usd), amount, expiry);
    }

    function _propose(uint256 id, uint256 price, uint64 expiry) internal returns (uint256) {
        vm.prank(bruno);
        return market.propose(id, price, expiry);
    }

    function _accept(uint256 id, uint256 proposal) internal {
        vm.prank(ana);
        market.accept(id, proposal);
    }

    function _order() internal returns (uint256 id, uint256 proposal) {
        id = _offer(30e18, deadline);
        proposal = _propose(id, 1.07e18, deadline);
    }
}
