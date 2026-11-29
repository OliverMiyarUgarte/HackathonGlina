// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {MarketFixture} from "../../unit/market/MarketFixture.sol";
import {ISecondaryMarket as M} from "../../../src/interfaces/ISecondaryMarket.sol";
import {IIdentityRegistry} from "../../../src/interfaces/IIdentityRegistry.sol";
import {RestrictedToken} from "../../../src/RestrictedToken.sol";
import {FxOracle} from "../../../src/FxOracle.sol";

contract MarketHandler is Test {
    M private immutable market;
    FxOracle private immutable fx;
    IIdentityRegistry private immutable registry;
    RestrictedToken private immutable base;
    RestrictedToken private immutable quote;
    address private immutable seller;
    address private immutable buyer;
    address private immutable officer;
    address private immutable treasury;
    mapping(uint256 => uint256) public settlements;
    mapping(uint256 => M.OfferStatus) private finalOffer;
    mapping(uint256 => M.ProposalStatus) private finalProposal;
    bool public changedFinalState;
    bool public inconsistentPayment;

    constructor(M m, RestrictedToken b, RestrictedToken q, address s, address whoBuys, address op) {
        market = m;
        fx = FxOracle(address(m.oracle()));
        registry = b.identityRegistry();
        base = b;
        quote = q;
        seller = s;
        buyer = whoBuys;
        officer = op;
        treasury = m.config().treasury;
    }

    modifier observeStates() {
        _;
        for (uint256 i = 1; i <= market.offerCount(); ++i) {
            M.OfferStatus state = market.offerStatus(i);
            if (finalOffer[i] != M.OfferStatus.None && finalOffer[i] != state) changedFinalState = true;
            if (state != M.OfferStatus.Open) finalOffer[i] = state;
        }
        for (uint256 i = 1; i <= market.proposalCount(); ++i) {
            M.ProposalStatus state = market.proposalStatus(i);
            if (finalProposal[i] != M.ProposalStatus.None && finalProposal[i] != state) changedFinalState = true;
            if (state != M.ProposalStatus.Pending) finalProposal[i] = state;
        }
    }

    function create(uint96 size, uint32 life) public observeStates {
        uint256 amount = bound(size, 1e15, 40e18);
        uint64 expiry = uint64(block.timestamp + bound(life, 1, 3 days));
        vm.prank(seller);
        try market.createOffer(address(base), address(quote), amount, expiry) {} catch {}
    }

    function propose(uint256 pick, uint32 life, int16 offset) public observeStates {
        uint256 count = market.offerCount();
        if (count == 0) return;
        (uint256 screen,) = fx.peekQuote(address(base), address(quote));
        uint256 price = screen * uint256(10_000 + bound(int256(offset), -350, 150)) / 10_000;
        uint64 expiry = uint64(block.timestamp + bound(life, 1, 3 days));
        vm.prank(buyer);
        try market.propose(1 + pick % count, price, expiry) {} catch {}
    }

    function accept(uint256 pick) public observeStates {
        uint256 count = market.proposalCount();
        if (count == 0) return;
        uint256 id = 1 + pick % count;
        M.Proposal memory p = market.getProposal(id);
        uint256 gross = market.getOffer(p.offerId).amount * p.price / 1e18;
        uint256 paidBefore = quote.balanceOf(buyer);
        uint256 netBefore = quote.balanceOf(seller);
        uint256 feeBefore = quote.balanceOf(treasury);
        vm.prank(seller);
        try market.accept(p.offerId, id) {
            ++settlements[p.offerId];
            uint256 fee = (gross * 25 + 9999) / 10_000;
            if (
                quote.balanceOf(buyer) + gross != paidBefore || quote.balanceOf(seller) != netBefore + gross - fee
                    || quote.balanceOf(treasury) != feeBefore + fee
            ) inconsistentPayment = true;
        } catch {}
    }

    function cancel(uint256 pick) external observeStates {
        uint256 count = market.offerCount();
        if (count == 0) return;
        vm.prank(seller);
        try market.cancelOffer(1 + pick % count) {} catch {}
    }

    function withdraw(uint256 pick) external observeStates {
        uint256 count = market.proposalCount();
        if (count == 0) return;
        vm.prank(buyer);
        try market.withdrawProposal(1 + pick % count) {} catch {}
    }

    function warp(uint32 delta) external observeStates {
        vm.warp(block.timestamp + bound(delta, 1, 1 days));
    }

    function changeApproval(bool approved) external {
        vm.startPrank(officer);
        if (approved) registry.approveInvestor(buyer, "PT", type(uint64).max);
        else if (registry.isVerified(buyer)) registry.suspendInvestor(buyer);
        vm.stopPrank();
    }

    function changeQuote(uint96 price) external {
        uint256 next = bound(price, 0.9e18, 1.2e18);
        vm.prank(officer);
        fx.setQuote(address(base), address(quote), next);
    }
}

contract MarketInvariantTest is MarketFixture {
    MarketHandler private handler;

    function setUp() public override {
        super.setUp();
        handler = new MarketHandler(market, token, usd, ana, bruno, officer);
        // Seed a settled trade and a pending trade so replay and conservation are exercised from step one.
        handler.create(1e18, 2 days);
        handler.propose(0, 2 days, 0);
        handler.accept(0);
        assertEq(handler.settlements(1), 1);
        handler.create(1e18, 2 days);
        handler.propose(1, 2 days, 0);
        bytes4[] memory selectors = new bytes4[](8);
        selectors[0] = handler.create.selector;
        selectors[1] = handler.propose.selector;
        selectors[2] = handler.accept.selector;
        selectors[3] = handler.cancel.selector;
        selectors[4] = handler.withdraw.selector;
        selectors[5] = handler.warp.selector;
        selectors[6] = handler.changeApproval.selector;
        selectors[7] = handler.changeQuote.selector;
        targetSelector(FuzzSelector(address(handler), selectors));
        targetContract(address(handler));
    }

    /// @notice I5. Each offer settles at most once. Terminal offer and proposal states persist.
    function invariant_I5_finalStatesAndSingleSettlement() public view {
        assertFalse(handler.changedFinalState());
        for (uint256 i = 1; i <= market.offerCount(); ++i) {
            assertEq(handler.settlements(i), market.offerStatus(i) == M.OfferStatus.Filled ? 1 : 0);
        }
    }

    /// @notice I6. Neither leg ever deposits its token at the market.
    function invariant_I6_noCustody() public view {
        assertEq(token.balanceOf(address(market)), 0);
        assertEq(usd.balanceOf(address(market)), 0);
    }

    /// @notice I7. Per settlement, actual buyer debit equals actual seller and treasury credits, down to the wei.
    function invariant_I7_paymentConservation() public view {
        assertFalse(handler.inconsistentPayment());
    }
}
