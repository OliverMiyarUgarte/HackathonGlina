// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {IFxOracle} from "./interfaces/IFxOracle.sol";

contract FxOracle is IFxOracle, AccessControl {
    bytes32 public constant ORACLE = keccak256("ORACLE");
    uint64 public constant MIN_QUOTE_AGE = 1 minutes;
    uint64 public constant MAX_QUOTE_AGE = 30 days;
    uint64 public maxQuoteAge;

    struct Quote {
        uint192 price;
        uint64 updatedAt;
    }
    mapping(address base => mapping(address quote => Quote)) private _quotes;

    constructor(address admin, uint64 initialAge) {
        require(admin != address(0));
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _setAge(initialAge);
    }

    function setMaxQuoteAge(uint64 age) external onlyRole(DEFAULT_ADMIN_ROLE) {
        _setAge(age);
    }

    function _setAge(uint64 age) private {
        if (age < MIN_QUOTE_AGE || age > MAX_QUOTE_AGE) revert InvalidMaxQuoteAge(age);
        maxQuoteAge = age;
        emit MaxQuoteAgeUpdated(age);
    }

    function setQuote(address base, address quote, uint256 price) external onlyRole(ORACLE) {
        if (price == 0 || price > type(uint192).max || base == quote || base.code.length == 0 || quote.code.length == 0)
        {
            revert InvalidPrice();
        }
        uint64 updatedAt = uint64(block.timestamp);
        _quotes[base][quote] = Quote(uint192(price), updatedAt);
        emit QuoteUpdated(base, quote, price, updatedAt);
    }

    function peekQuote(address base, address quote) public view returns (uint256 price, uint64 updatedAt) {
        Quote storage value = _quotes[base][quote];
        return (value.price, value.updatedAt);
    }

    function getQuote(address base, address quote) external view returns (uint256 price, uint64 updatedAt) {
        (price, updatedAt) = peekQuote(base, quote);
        if (price == 0) revert QuoteMissing(base, quote);
        if (block.timestamp > uint256(updatedAt) + maxQuoteAge) revert QuoteStale(base, quote, updatedAt);
    }
}
