// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IFxOracle} from "./IFxOracle.sol";

/// @title Closed secondary FX market between approved wallets. Implemented in Task 2.
/// @notice Seller posts an offer (full fill only), buyers propose a price, seller accepts one.
///         Settlement is atomic and uses `transferFrom` on the restricted tokens, so every token rule
///         is re-checked at execution time. The market never holds tokens (no escrow).
interface ISecondaryMarket {
    /// @dev Stored statuses are None/Open/Filled/Cancelled; Expired is derived by `offerStatus`.
    enum OfferStatus {
        None,
        Open,
        Filled,
        Cancelled,
        Expired
    }

    /// @dev Stored statuses are None/Pending/Accepted/Withdrawn; Void and Expired are derived by `proposalStatus`.
    enum ProposalStatus {
        None,
        Pending,
        Accepted,
        Withdrawn,
        Void, // another proposal was accepted, or the offer was cancelled / expired
        Expired
    }

    struct Offer {
        address seller;
        address sellToken; // e.g. tEUR
        address payToken; // e.g. tUSD
        uint256 amount; // sellToken units, full fill only
        uint64 createdAt;
        uint64 expiresAt;
        OfferStatus status;
        uint256 acceptedProposalId; // 0 until filled
    }

    struct Proposal {
        uint256 offerId;
        address buyer;
        uint256 price; // payToken per 1 sellToken, 1e18 scaled
        uint64 createdAt;
        uint64 expiresAt;
        ProposalStatus status;
    }

    /// @notice Changed only via schedule -> wait -> apply, within hard bounds.
    struct MarketConfig {
        uint16 feeBps; // structure fee on gross, paid by the seller (out of the gross)
        uint16 maxDiscountBps; // band floor:   price >= screen * (1 - maxDiscountBps)
        uint16 maxPremiumBps; // band ceiling: price <= screen * (1 + maxPremiumBps)
        address treasury; // receives the fee; must be an approved wallet
    }

    event OfferCreated(
        uint256 indexed offerId,
        address indexed seller,
        address sellToken,
        address payToken,
        uint256 amount,
        uint64 expiresAt
    );
    event ProposalMade(
        uint256 indexed proposalId, uint256 indexed offerId, address indexed buyer, uint256 price, uint64 expiresAt
    );
    event ProposalWithdrawn(uint256 indexed proposalId, uint256 indexed offerId);
    event OfferCancelled(uint256 indexed offerId);
    event TradeSettled(
        uint256 indexed offerId,
        uint256 indexed proposalId,
        address indexed seller,
        address buyer,
        uint256 amount,
        uint256 price,
        uint256 gross,
        uint256 fee,
        uint256 sellerNet
    );
    event MarketConfigScheduled(MarketConfig config, uint64 executableAt);
    event MarketConfigApplied(MarketConfig config);
    event MarketConfigCancelled();

    error OfferNotOpen(uint256 offerId, OfferStatus status);
    error OfferExpired(uint256 offerId, uint64 expiresAt);
    error ProposalNotPending(uint256 proposalId, ProposalStatus status);
    error ProposalExpired(uint256 proposalId, uint64 expiresAt);
    error ProposalNotForOffer(uint256 offerId, uint256 proposalId);
    error NotOfferOwner(uint256 offerId, address caller);
    error NotProposalOwner(uint256 proposalId, address caller);
    error SelfTrade();
    error SameToken();
    error InvalidAmount();
    error InvalidExpiry(uint64 expiresAt);
    error InvalidPrice();
    error PriceOutOfBand(uint256 price, uint256 minPrice, uint256 maxPrice);
    error NoPendingMarketConfig();
    error MarketConfigNotReady(uint64 executableAt);
    error MarketConfigOutOfBounds();

    function createOffer(address sellToken, address payToken, uint256 amount, uint64 expiresAt)
        external
        returns (uint256 offerId);
    function propose(uint256 offerId, uint256 price, uint64 expiresAt) external returns (uint256 proposalId);
    /// @notice Seller only. Re-validates offer, proposal, quote freshness, band and (via transferFrom) all token rules.
    function accept(uint256 offerId, uint256 proposalId) external;
    function cancelOffer(uint256 offerId) external;
    function withdrawProposal(uint256 proposalId) external;

    /// @notice Numbers shown to the user before signing. Reverts like `accept` would on a stale quote.
    function previewTrade(uint256 offerId, uint256 price)
        external
        view
        returns (uint256 gross, uint256 fee, uint256 sellerNet, uint256 bandMin, uint256 bandMax, uint256 screenPrice);

    function getOffer(uint256 offerId) external view returns (Offer memory);
    function getProposal(uint256 proposalId) external view returns (Proposal memory);
    function offerStatus(uint256 offerId) external view returns (OfferStatus);
    function proposalStatus(uint256 proposalId) external view returns (ProposalStatus);
    function proposalsOf(uint256 offerId) external view returns (uint256[] memory);
    function offerCount() external view returns (uint256);
    function proposalCount() external view returns (uint256);

    function oracle() external view returns (IFxOracle);
    function config() external view returns (MarketConfig memory);
    function pendingConfig() external view returns (MarketConfig memory cfg, uint64 executableAt, bool exists);
    function scheduleConfig(MarketConfig calldata newConfig) external;
    function applyConfig() external;
    function cancelConfig() external;
}
