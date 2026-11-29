// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test, console2} from "forge-std/Test.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {IdentityRegistry} from "../../../src/IdentityRegistry.sol";
import {RestrictedToken} from "../../../src/RestrictedToken.sol";
import {ReserveAttestor} from "../../../src/ReserveAttestor.sol";
import {IRestrictedToken} from "../../../src/interfaces/IRestrictedToken.sol";
import {TokenHandler} from "./TokenHandler.sol";

/// @title Token invariants (design §9, H2)
/// @notice Foundry invariant testing: `TokenHandler` executes random sequences of mint, transfer, transferFrom,
///         approve, redeem, pause, registry approve/suspend/expire (approvals with past validity), time warps,
///         config schedule/apply/cancel, attestations and min-coverage changes, plus an attacker trying every
///         privileged function. After each sequence step the invariants below are checked.
///         Runs / depth come from foundry.toml `[invariant]` (>= 256 runs, depth >= 64).
///
///   forge test --match-contract TokenInvariantsTest -vv
contract TokenInvariantsTest is StdInvariant, Test {
    IdentityRegistry internal registry;
    RestrictedToken internal token;
    ReserveAttestor internal attestor;
    TokenHandler internal handler;

    address internal admin = makeAddr("admin");
    address internal officer = makeAddr("officer");
    address internal issuer = makeAddr("issuer");
    address internal manager = makeAddr("manager");
    address internal pauser = makeAddr("pauser");
    address internal custodian = makeAddr("custodian");

    address[] internal actors;

    function setUp() public {
        vm.warp(1_800_000_000);
        registry = new IdentityRegistry(admin);
        attestor = new ReserveAttestor(admin, 120, 10_000);

        bytes2[] memory j = new bytes2[](2);
        (j[0], j[1]) = (bytes2("BR"), bytes2("PT"));
        token = new RestrictedToken(
            "Cota Fundo Teste",
            "COTA",
            registry,
            admin,
            120,
            IRestrictedToken.Config(30 days, 10_000e18, address(attestor), j)
        );

        vm.startPrank(admin);
        registry.grantRole(registry.COMPLIANCE_OFFICER(), officer);
        token.grantRole(token.ISSUER(), issuer);
        token.grantRole(token.RULE_MANAGER(), manager);
        token.grantRole(token.PAUSER(), pauser);
        attestor.grantRole(attestor.ATTESTOR(), custodian);
        attestor.grantRole(attestor.RULE_MANAGER(), manager);
        vm.stopPrank();

        // Actors in every on-chain state the rules care about.
        string[8] memory names = ["ana", "bruno", "carla", "diego", "fabio", "elena", "gil", "hugo"];
        for (uint256 i; i < names.length; ++i) {
            actors.push(makeAddr(names[i]));
        }
        uint64 oneYear = uint64(block.timestamp + 365 days);
        vm.startPrank(officer);
        registry.approveInvestor(actors[0], "BR", oneYear); // ana: approved BR
        registry.approveInvestor(actors[1], "PT", oneYear); // bruno: approved PT
        // carla: never registered
        registry.approveInvestor(actors[3], "BR", oneYear); // diego: suspended below
        registry.approveInvestor(actors[4], "US", oneYear); // fabio: jurisdiction not allowed
        registry.approveInvestor(actors[5], "ES", oneYear); // elena: ES, allowed only after a config change
        registry.approveInvestor(actors[6], "BR", oneYear); // gil: approved BR, starts empty
        registry.approveInvestor(actors[7], "PT", oneYear); // hugo: approved PT, starts empty
        vm.stopPrank();

        vm.prank(custodian);
        attestor.attest(address(token), 100_000e18, keccak256("initial"), uint64(block.timestamp + 30 days));
        vm.startPrank(issuer);
        token.migrateHolding(actors[0], 5_000e18, uint64(block.timestamp - 60 days));
        token.migrateHolding(actors[1], 9_500e18, uint64(block.timestamp - 60 days)); // near the 10,000 limit
        token.migrateHolding(actors[3], 1_000e18, uint64(block.timestamp - 60 days));
        vm.stopPrank();
        vm.prank(officer);
        registry.suspendInvestor(actors[3]);

        handler = new TokenHandler(
            registry, token, attestor, actors, [officer, issuer, manager, pauser, custodian], 30 days, 10_000e18, 0x3
        );
        targetContract(address(handler));
    }

    /// @notice I1 — conservation: the sum of all balances equals totalSupply.
    ///         Proof: every holder is a handler actor; the sum over actors is compared after every step.
    function invariant_I1_sumOfBalancesEqualsTotalSupply() public view {
        uint256 sum;
        for (uint256 i; i < actors.length; ++i) {
            sum += token.balanceOf(actors[i]);
        }
        assertEq(sum, token.totalSupply(), "I1");
    }

    /// @notice I2 — every successful transfer / transferFrom / mint went to a recipient that, at that instant,
    ///         was Approved in the registry, inside its validity and in a jurisdiction allowed by the active
    ///         config (the handler's own model, not the token's view). Senders are checked the same way.
    function invariant_I2_recipientEligibleAtTransferTime() public view {
        assertEq(handler.vRecipientNotEligible(), 0, "I2 recipient");
        assertEq(handler.vSenderNotEligible(), 0, "I2 sender");
    }

    /// @notice I3 — no successful transfer or mint left the recipient above the concentration limit in force.
    function invariant_I3_concentrationLimit() public view {
        assertEq(handler.vConcentration(), 0, "I3");
    }

    /// @notice I4 — no token left a wallet (transfer, transferFrom or redeem) before its lock-up ended.
    ///         The model recomputes lock-ups from every successful mint and the lock-up period in force.
    function invariant_I4_noTransferDuringLockup() public view {
        assertEq(handler.vLockup(), 0, "I4");
        assertEq(handler.vPaused(), 0, "pause");
    }

    /// @notice I8 — no successful mint without a valid attestation, while halted, or beyond
    ///         reserve * 10_000 / minCoverageBps. The handler re-states the formula independently.
    function invariant_I8_noMintWithoutCoverage() public view {
        assertEq(handler.vMintWithoutCoverage(), 0, "I8");
    }

    /// @notice I9 — an address without a role never changes rules, registry or attestations (every privileged
    ///         call by the attacker reverted), and no config was applied before its delay.
    function invariant_I9_noUnauthorizedChange() public view {
        assertEq(handler.vUnauthorized(), 0, "I9");
    }

    /// @notice Prints how often each action ran and succeeded (copied into docs/invariantes.md).
    function afterInvariant() external view {
        string[16] memory names = [
            "mint",
            "transfer",
            "approve",
            "transferFrom",
            "redeem",
            "pause",
            "scheduleConfig",
            "applyConfig",
            "cancelConfig",
            "registryApprove",
            "registrySuspend",
            "attest",
            "scheduleMinCoverage",
            "applyMinCoverage",
            "warp",
            "attack"
        ];
        for (uint256 i; i < 16; ++i) {
            bytes32 k = keccak256(bytes(names[i]));
            console2.log(names[i], handler.calls(k), handler.successes(k));
        }
        string[8] memory rules = [
            "paused",
            "senderNotApproved",
            "senderExpired",
            "recipientNotApproved",
            "recipientExpired",
            "jurisdiction",
            "lockup",
            "concentration"
        ];
        for (uint256 b; b < 8; ++b) {
            console2.log("blocked", rules[b], handler.blockedByBit(b));
        }
    }
}
