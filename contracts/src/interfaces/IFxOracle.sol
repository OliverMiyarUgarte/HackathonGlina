// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title Fictitious FX "screen quote" oracle. Implemented in Task 2.
/// @notice price = units of `quote` token per 1 unit of `base` token, scaled by 1e18.
///         Example: base tEUR, quote tUSD, price 1.08e18 -> 1 tEUR = 1.08 tUSD.
interface IFxOracle {
    event QuoteUpdated(address indexed base, address indexed quote, uint256 price, uint64 updatedAt);
    event MaxQuoteAgeUpdated(uint64 maxQuoteAge);

    error QuoteMissing(address base, address quote);
    error QuoteStale(address base, address quote, uint64 updatedAt);
    error InvalidPrice();
    error InvalidMaxQuoteAge(uint64 given);

    /// @notice ORACLE role.
    function setQuote(address base, address quote, uint256 price) external;

    /// @notice Reverts with QuoteMissing / QuoteStale. Used by the market at settlement.
    function getQuote(address base, address quote) external view returns (uint256 price, uint64 updatedAt);

    /// @notice Same as getQuote but never reverts on staleness (price 0 when missing). For UIs.
    function peekQuote(address base, address quote) external view returns (uint256 price, uint64 updatedAt);

    function maxQuoteAge() external view returns (uint64);
}
