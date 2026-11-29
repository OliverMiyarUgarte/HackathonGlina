// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20, SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IIdentityRegistry} from "./interfaces/IIdentityRegistry.sol";
import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {IRestrictedToken, TransferReasons} from "./interfaces/IRestrictedToken.sol";
import {IFxOracle} from "./interfaces/IFxOracle.sol";
import {ISecondaryMarket} from "./interfaces/ISecondaryMarket.sol";

contract SecondaryMarket is ISecondaryMarket, AccessControl, ReentrancyGuard {
    using SafeERC20 for IERC20;

    bytes32 public constant RULE_MANAGER = keccak256("RULE_MANAGER");
    uint64 public constant configDelay = 120;
    uint256 private constant BPS = 10_000;
    IFxOracle public immutable oracle;
    uint256 public offerCount;
    uint256 public proposalCount;
    mapping(uint256 => Offer) private _offers;
    mapping(uint256 => Proposal) private _proposals;
    mapping(uint256 => uint256[]) private _byOffer;
    mapping(uint256 => uint64) private _closedAt;
    MarketConfig private _config;
    MarketConfig private _pending;
    uint64 private _executableAt;

    constructor(IFxOracle oracle_, address admin, MarketConfig memory initialConfig) {
        require(address(oracle_).code.length != 0 && admin != address(0));
        oracle = oracle_;
        _validate(initialConfig);
        _config = initialConfig;
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        emit MarketConfigApplied(initialConfig);
    }

    function createOffer(address sellToken, address payToken, uint256 amount, uint64 expiresAt)
        external
        returns (uint256 id)
    {
        if (sellToken == payToken) revert SameToken();
        if (amount == 0) revert InvalidAmount();
        if (expiresAt <= block.timestamp) revert InvalidExpiry(expiresAt);
        // The oracle publisher admits pairs of restricted, 18-decimal assets.
        oracle.getQuote(sellToken, payToken);
        _requireInvestor(sellToken);
        _requireCanSell(sellToken, amount);
        id = ++offerCount;
        _offers[id] =
            Offer(msg.sender, sellToken, payToken, amount, uint64(block.timestamp), expiresAt, OfferStatus.Open, 0);
        emit OfferCreated(id, msg.sender, sellToken, payToken, amount, expiresAt);
    }

    function propose(uint256 offerId, uint256 price, uint64 expiresAt) external returns (uint256 id) {
        Offer storage o = _open(offerId);
        if (msg.sender == o.seller) revert SelfTrade();
        if (price == 0) revert InvalidPrice();
        if (expiresAt <= block.timestamp) revert InvalidExpiry(expiresAt);
        _requireInvestor(o.payToken);
        _requireCanReceive(o);
        id = ++proposalCount;
        _proposals[id] =
            Proposal(offerId, msg.sender, price, uint64(block.timestamp), expiresAt, ProposalStatus.Pending);
        _byOffer[offerId].push(id);
        emit ProposalMade(id, offerId, msg.sender, price, expiresAt);
    }

    function _requireInvestor(address token) private view {
        IIdentityRegistry.Investor memory inv = IRestrictedToken(token).identityRegistry().investorOf(msg.sender);
        if (inv.status != IIdentityRegistry.Status.Approved) {
            revert IRestrictedToken.SenderNotApproved(msg.sender, inv.status);
        }
        if (block.timestamp > inv.validUntil) {
            revert IRestrictedToken.SenderApprovalExpired(msg.sender, inv.validUntil);
        }
    }

    /// @dev Early feedback for the seller (lock-up, balance). Settlement re-checks everything via transferFrom.
    function _requireCanSell(address sellToken, uint256 amount) private view {
        uint64 unlocksAt = IRestrictedToken(sellToken).lockedUntil(msg.sender);
        if (block.timestamp < unlocksAt) revert IRestrictedToken.LockupActive(msg.sender, unlocksAt);
        uint256 balance = IERC20(sellToken).balanceOf(msg.sender);
        if (balance < amount) revert IERC20Errors.ERC20InsufficientBalance(msg.sender, balance, amount);
    }

    /// @dev Early feedback for the buyer: could they receive the offered tokens right now?
    ///      Uses the token's own rules; settlement re-checks everything via transferFrom.
    function _requireCanReceive(Offer storage o) private view {
        IRestrictedToken t = IRestrictedToken(o.sellToken);
        uint256 reasons = t.checkTransfer(o.seller, msg.sender, o.amount);
        if (reasons & TransferReasons.RECIPIENT_NOT_APPROVED != 0) {
            revert IRestrictedToken.RecipientNotApproved(msg.sender, t.identityRegistry().investorOf(msg.sender).status);
        }
        if (reasons & TransferReasons.RECIPIENT_EXPIRED != 0) {
            revert IRestrictedToken.RecipientApprovalExpired(
                msg.sender, t.identityRegistry().investorOf(msg.sender).validUntil
            );
        }
        if (reasons & TransferReasons.JURISDICTION_NOT_ALLOWED != 0) {
            revert IRestrictedToken.JurisdictionNotAllowed(
                msg.sender, t.identityRegistry().investorOf(msg.sender).jurisdiction
            );
        }
        if (reasons & TransferReasons.CONCENTRATION_LIMIT != 0) {
            uint256 max = t.config().maxBalancePerHolder;
            revert IRestrictedToken.ConcentrationLimitExceeded(msg.sender, t.balanceOf(msg.sender) + o.amount, max);
        }
    }

    function accept(uint256 offerId, uint256 proposalId) external nonReentrant {
        Offer storage o = _open(offerId);
        if (o.seller != msg.sender) revert NotOfferOwner(offerId, msg.sender);
        Proposal storage p = _pendingProposal(proposalId);
        if (p.offerId != offerId) revert ProposalNotForOffer(offerId, proposalId);
        (uint256 gross, uint256 fee, uint256 net, uint256 low, uint256 high,) = previewTrade(offerId, p.price);
        if (p.price < low || p.price > high) revert PriceOutOfBand(p.price, low, high);
        address treasury = _config.treasury;

        o.status = OfferStatus.Filled;
        o.acceptedProposalId = proposalId;
        _closedAt[offerId] = uint64(block.timestamp);
        p.status = ProposalStatus.Accepted;
        IERC20(o.sellToken).safeTransferFrom(o.seller, p.buyer, o.amount);
        IERC20(o.payToken).safeTransferFrom(p.buyer, o.seller, net);
        if (fee != 0) IERC20(o.payToken).safeTransferFrom(p.buyer, treasury, fee);
        emit TradeSettled(offerId, proposalId, o.seller, p.buyer, o.amount, p.price, gross, fee, net);
    }

    function previewTrade(uint256 offerId, uint256 price)
        public
        view
        returns (uint256 gross, uint256 fee, uint256 sellerNet, uint256 bandMin, uint256 bandMax, uint256 screenPrice)
    {
        Offer storage o = _open(offerId);
        if (price == 0) revert InvalidPrice();
        (screenPrice,) = oracle.getQuote(o.sellToken, o.payToken);
        gross = Math.mulDiv(o.amount, price, 1e18);
        if (gross == 0) revert InvalidAmount();
        fee = Math.mulDiv(gross, _config.feeBps, BPS, Math.Rounding.Ceil);
        sellerNet = gross - fee;
        bandMin = Math.mulDiv(screenPrice, BPS - _config.maxDiscountBps, BPS, Math.Rounding.Ceil);
        bandMax = Math.mulDiv(screenPrice, BPS + _config.maxPremiumBps, BPS);
    }

    function cancelOffer(uint256 id) external {
        Offer storage o = _open(id);
        if (o.seller != msg.sender) revert NotOfferOwner(id, msg.sender);
        o.status = OfferStatus.Cancelled;
        _closedAt[id] = uint64(block.timestamp);
        emit OfferCancelled(id);
    }

    function withdrawProposal(uint256 id) external {
        Proposal storage p = _pendingProposal(id);
        if (p.buyer != msg.sender) revert NotProposalOwner(id, msg.sender);
        p.status = ProposalStatus.Withdrawn;
        emit ProposalWithdrawn(id, p.offerId);
    }

    function _open(uint256 id) private view returns (Offer storage o) {
        o = _offers[id];
        if (o.status != OfferStatus.Open) revert OfferNotOpen(id, o.status);
        if (block.timestamp > o.expiresAt) revert OfferExpired(id, o.expiresAt);
    }

    function _pendingProposal(uint256 id) private view returns (Proposal storage p) {
        p = _proposals[id];
        ProposalStatus status = proposalStatus(id);
        if (status == ProposalStatus.Expired) revert ProposalExpired(id, p.expiresAt);
        if (status != ProposalStatus.Pending) revert ProposalNotPending(id, status);
    }

    function offerStatus(uint256 id) public view returns (OfferStatus) {
        Offer storage o = _offers[id];
        if (o.status == OfferStatus.Open && block.timestamp > o.expiresAt) return OfferStatus.Expired;
        return o.status;
    }

    function proposalStatus(uint256 id) public view returns (ProposalStatus) {
        Proposal storage p = _proposals[id];
        if (p.status != ProposalStatus.Pending) return p.status;
        Offer storage o = _offers[p.offerId];
        // Only the first terminal event counts, even when queried long after both deadlines.
        if (o.status != OfferStatus.Open) {
            return p.expiresAt < _closedAt[p.offerId] ? ProposalStatus.Expired : ProposalStatus.Void;
        }
        if (block.timestamp > o.expiresAt && o.expiresAt <= p.expiresAt) return ProposalStatus.Void;
        if (block.timestamp > p.expiresAt) return ProposalStatus.Expired;
        return ProposalStatus.Pending;
    }

    function getOffer(uint256 id) external view returns (Offer memory o) {
        o = _offers[id];
        o.status = offerStatus(id);
    }

    function getProposal(uint256 id) external view returns (Proposal memory p) {
        p = _proposals[id];
        p.status = proposalStatus(id);
    }

    function proposalsOf(uint256 id) external view returns (uint256[] memory) {
        return _byOffer[id];
    }

    function config() external view returns (MarketConfig memory) {
        return _config;
    }

    function pendingConfig() external view returns (MarketConfig memory, uint64, bool) {
        return (_pending, _executableAt, _executableAt != 0);
    }

    function scheduleConfig(MarketConfig calldata next) external onlyRole(RULE_MANAGER) {
        _validate(next);
        _pending = next;
        _executableAt = uint64(block.timestamp) + configDelay;
        emit MarketConfigScheduled(next, _executableAt);
    }

    function applyConfig() external {
        if (_executableAt == 0) revert NoPendingMarketConfig();
        if (block.timestamp < _executableAt) revert MarketConfigNotReady(_executableAt);
        _config = _pending;
        _clearPending();
        emit MarketConfigApplied(_config);
    }

    function cancelConfig() external onlyRole(RULE_MANAGER) {
        if (_executableAt == 0) revert NoPendingMarketConfig();
        _clearPending();
        emit MarketConfigCancelled();
    }

    function _clearPending() private {
        delete _executableAt;
        delete _pending;
    }

    function _validate(MarketConfig memory cfg) private view {
        if (
            cfg.feeBps > 100 || cfg.maxDiscountBps > 1000 || cfg.maxPremiumBps > 1000 || cfg.treasury == address(0)
                || cfg.treasury == address(this)
        ) revert MarketConfigOutOfBounds();
    }
}
