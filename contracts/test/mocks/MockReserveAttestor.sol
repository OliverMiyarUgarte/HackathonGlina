// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IReserveAttestor} from "../../src/interfaces/IReserveAttestor.sol";

/// @notice Stand-in until Task 3 lands: always allows minting, or always blocks when `blockAll` is set.
contract MockReserveAttestor is IReserveAttestor {
    bool public blockAll;

    function setBlockAll(bool value) external {
        blockAll = value;
    }

    function attest(address, uint256, bytes32, uint64) external pure {
        revert InvalidAttestation();
    }

    function checkMint(address token, uint256) external view {
        if (blockAll) revert MintingIsHalted(token);
    }

    function latest(address) external pure returns (Attestation memory a) {
        return a;
    }

    function attestationCount(address) external pure returns (uint256) {
        return 0;
    }

    function attestationAt(address, uint256) external pure returns (Attestation memory a) {
        return a;
    }

    function coverageBps(address) external pure returns (uint256) {
        return type(uint256).max;
    }

    function mintingHalted(address) external view returns (bool) {
        return blockAll;
    }

    function minCoverageBps() external pure returns (uint256) {
        return 10_000;
    }
}
