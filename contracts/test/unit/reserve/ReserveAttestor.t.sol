// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {ReserveFixture} from "./ReserveFixture.sol";
import {ReserveAttestor} from "../../../src/ReserveAttestor.sol";
import {IReserveAttestor} from "../../../src/interfaces/IReserveAttestor.sol";

contract ReserveAttestorTest is ReserveFixture {
    // ------------------------------------------------------------------ constructor

    function test_constructor_minCoverageBounds() public {
        vm.expectRevert(abi.encodeWithSelector(ReserveAttestor.InvalidMinCoverage.selector, 8_999));
        new ReserveAttestor(admin, DELAY, 8_999);
        vm.expectRevert(abi.encodeWithSelector(ReserveAttestor.InvalidMinCoverage.selector, 20_001));
        new ReserveAttestor(admin, DELAY, 20_001);
        assertEq(new ReserveAttestor(admin, DELAY, 9_000).minCoverageBps(), 9_000);
        assertEq(new ReserveAttestor(admin, DELAY, 20_000).minCoverageBps(), 20_000);
    }

    function test_constructor_rejectsBadDelayAndAdmin() public {
        vm.expectRevert(abi.encodeWithSelector(ReserveAttestor.InvalidConfigDelay.selector, 59));
        new ReserveAttestor(admin, 59, MIN_COVERAGE);
        vm.expectRevert(abi.encodeWithSelector(ReserveAttestor.InvalidConfigDelay.selector, 30 days + 1));
        new ReserveAttestor(admin, 30 days + 1, MIN_COVERAGE);
        vm.expectRevert(ReserveAttestor.ZeroAddress.selector);
        new ReserveAttestor(address(0), DELAY, MIN_COVERAGE);
    }

    // ------------------------------------------------------------------ attest

    function test_attest_onlyAttestor() public {
        vm.expectRevert(
            abi.encodeWithSelector(
                IAccessControl.AccessControlUnauthorizedAccount.selector, attacker, attestor.ATTESTOR()
            )
        );
        vm.prank(attacker);
        attestor.attest(address(token), 1e18, REPORT, uint64(block.timestamp + 1 days));
    }

    function test_attest_rejectsInvalidInput() public {
        uint64 ok = uint64(block.timestamp + 1 days);
        vm.startPrank(custodian);
        vm.expectRevert(IReserveAttestor.InvalidAttestation.selector);
        attestor.attest(address(0), 1e18, REPORT, ok);
        vm.expectRevert(IReserveAttestor.InvalidAttestation.selector);
        attestor.attest(address(token), 1e18, bytes32(0), ok);
        vm.expectRevert(IReserveAttestor.InvalidAttestation.selector);
        attestor.attest(address(token), 1e18, REPORT, uint64(block.timestamp)); // validUntil must be in the future
        uint64 maxValidity = attestor.MAX_ATTESTATION_VALIDITY();
        vm.expectRevert(IReserveAttestor.InvalidAttestation.selector);
        attestor.attest(address(token), 1e18, REPORT, uint64(block.timestamp) + maxValidity + 1);
        attestor.attest(address(token), 1e18, REPORT, uint64(block.timestamp) + maxValidity); // at the bound: ok
        vm.stopPrank();
    }

    function test_attest_historyAndEvent() public {
        uint64 validUntil = uint64(block.timestamp + 1 days);
        vm.expectEmit(address(attestor));
        emit IReserveAttestor.Attested(address(token), 500e18, 0, type(uint256).max, REPORT, validUntil, custodian);
        vm.prank(custodian);
        attestor.attest(address(token), 500e18, REPORT, validUntil);

        _mint(ana, 400e18);
        vm.warp(block.timestamp + 1 hours);
        bytes32 report2 = keccak256("report #2");
        vm.expectEmit(address(attestor));
        emit IReserveAttestor.Attested(address(token), 600e18, 400e18, 15_000, report2, validUntil, custodian);
        vm.prank(custodian);
        attestor.attest(address(token), 600e18, report2, validUntil);

        assertEq(attestor.attestationCount(address(token)), 2);
        IReserveAttestor.Attestation memory first = attestor.attestationAt(address(token), 0);
        assertEq(first.reserveAmount, 500e18);
        assertEq(first.reportHash, REPORT);
        assertEq(first.attestor, custodian);
        IReserveAttestor.Attestation memory last = attestor.latest(address(token));
        assertEq(last.reserveAmount, 600e18);
        assertEq(last.reportHash, report2);
        assertEq(last.attestedAt, uint64(block.timestamp));
        assertEq(last.validUntil, validUntil);
        assertEq(attestor.coverageBps(address(token)), 15_000);
    }

    // ------------------------------------------------------------------ checkMint: missing / expiry

    function test_mint_blockedWithoutAttestation() public {
        vm.expectRevert(abi.encodeWithSelector(IReserveAttestor.AttestationMissing.selector, address(token)));
        _mint(ana, 1);
    }

    /// @dev Boundary: `now == validUntil` passes, `validUntil + 1` blocks.
    function test_mint_validUntilBoundary() public {
        uint64 validUntil = _attest(1_000e18);
        vm.warp(validUntil);
        _mint(ana, 1e18);
        vm.warp(uint256(validUntil) + 1);
        vm.expectRevert(
            abi.encodeWithSelector(IReserveAttestor.AttestationExpired.selector, address(token), validUntil)
        );
        _mint(ana, 1e18);
    }

    // ------------------------------------------------------------------ checkMint: coverage

    /// @dev Boundary: total supply exactly at reserve * 10_000 / min passes; 1 wei more blocks.
    function test_mint_coverageBoundary_100pct() public {
        _attest(1_000e18);
        _mint(ana, 1_000e18); // supply == reserve, coverage == 100% == min
        assertEq(token.totalSupply(), 1_000e18);
        vm.expectRevert(
            abi.encodeWithSelector(
                IReserveAttestor.CoverageBelowMinimum.selector, address(token), 1_000e18 + 1, 1_000e18
            )
        );
        _mint(ana, 1);
    }

    function test_mint_coverageBoundary_110pct() public {
        _scheduleAndApply(11_000);
        _attest(1_100e18); // max supply = 1_000e18
        assertEq(attestor.maxSupplyFor(1_100e18), 1_000e18);
        _mint(ana, 1_000e18);
        vm.expectRevert(
            abi.encodeWithSelector(
                IReserveAttestor.CoverageBelowMinimum.selector, address(token), 1_000e18 + 1, 1_000e18
            )
        );
        _mint(bruno, 1);
    }

    function test_mint_zeroReserveBlocksAnyMint() public {
        _attest(0);
        assertFalse(attestor.mintingHalted(address(token))); // supply 0: coverage is infinite
        vm.expectRevert(abi.encodeWithSelector(IReserveAttestor.CoverageBelowMinimum.selector, address(token), 1, 0));
        _mint(ana, 1);
    }

    /// @dev checkMint passes iff newTotalSupply <= reserve * 10_000 / minCoverageBps.
    function testFuzz_checkMint_matchesFormula(uint256 reserve, uint256 newSupply, uint16 minSeed) public {
        reserve = bound(reserve, 0, 1e36);
        newSupply = bound(newSupply, 0, 1e36);
        uint256 min = bound(minSeed, 9_000, 20_000);
        if (min != MIN_COVERAGE) _scheduleAndApply(min);
        _attest(reserve);
        uint256 maxSupply = reserve * 10_000 / min;
        if (newSupply <= maxSupply) {
            attestor.checkMint(address(token), newSupply);
        } else {
            vm.expectRevert(
                abi.encodeWithSelector(
                    IReserveAttestor.CoverageBelowMinimum.selector, address(token), newSupply, maxSupply
                )
            );
            attestor.checkMint(address(token), newSupply);
        }
    }

    // ------------------------------------------------------------------ halt / resume

    function test_halt_thenResume() public {
        _attest(1_000e18);
        _mint(ana, 1_000e18);

        // Custody drops to 50%: halt.
        vm.expectEmit(address(attestor));
        emit IReserveAttestor.MintingHalted(address(token), 5_000);
        _attest(500e18);
        assertTrue(attestor.mintingHalted(address(token)));
        vm.expectRevert(abi.encodeWithSelector(IReserveAttestor.MintingIsHalted.selector, address(token)));
        _mint(ana, 1);

        // Transfers between clients are never blocked by reserves.
        vm.prank(ana);
        token.transfer(bruno, 10e18);
        assertEq(token.balanceOf(bruno), 10e18);

        // Custody restored: resume.
        vm.expectEmit(address(attestor));
        emit IReserveAttestor.MintingResumed(address(token), 12_000);
        _attest(1_200e18);
        assertFalse(attestor.mintingHalted(address(token)));
        _mint(ana, 200e18);
        assertEq(token.totalSupply(), 1_200e18);
    }

    /// @dev Coverage exactly at the minimum is healthy; 1 wei of reserve less halts.
    function test_halt_boundary() public {
        _attest(1_000e18);
        _mint(ana, 1_000e18);
        _attest(1_000e18); // exactly 100%
        assertFalse(attestor.mintingHalted(address(token)));
        _attest(1_000e18 - 1); // 9_999 bps (rounded down)
        assertTrue(attestor.mintingHalted(address(token)));
    }

    function test_halt_emitsOnlyOnTransition() public {
        _attest(1_000e18);
        _mint(ana, 1_000e18);
        _attest(100e18);
        vm.recordLogs();
        _attest(50e18); // still halted: no second MintingHalted
        assertEq(vm.getRecordedLogs().length, 1); // only Attested
        assertTrue(attestor.mintingHalted(address(token)));
    }

    function test_halt_expiredAttestationAlsoBlocks() public {
        uint64 validUntil = _attest(1_000e18);
        vm.warp(uint256(validUntil) + 1);
        vm.expectRevert(
            abi.encodeWithSelector(IReserveAttestor.AttestationExpired.selector, address(token), validUntil)
        );
        _mint(ana, 1);
        _attest(1_000e18); // fresh attestation unblocks
        _mint(ana, 1);
    }

    function test_redeem_notBlockedByHalt() public {
        _attest(1_000e18);
        _mint(ana, 1_000e18);
        _attest(1e18);
        assertTrue(attestor.mintingHalted(address(token)));
        vm.prank(issuer);
        token.redeem(ana, 500e18);
        assertEq(token.totalSupply(), 500e18);
    }

    // ------------------------------------------------------------------ views

    function test_coverageBps_views() public {
        assertEq(attestor.coverageBps(address(token)), type(uint256).max); // no supply
        _attest(1_000e18);
        _mint(ana, 800e18);
        assertEq(attestor.coverageBps(address(token)), 12_500);
        assertEq(attestor.latest(makeAddr("unknown")).reserveAmount, 0);
    }

    // ------------------------------------------------------------------ minCoverage governance

    function test_minCoverage_scheduleApply_boundary() public {
        vm.prank(manager);
        attestor.scheduleMinCoverage(12_000);
        uint64 executableAt = uint64(block.timestamp) + DELAY;
        assertEq(attestor.pendingMinCoverageExecutableAt(), executableAt);

        vm.warp(executableAt - 1);
        vm.expectRevert(abi.encodeWithSelector(ReserveAttestor.MinCoverageNotReady.selector, executableAt));
        attestor.applyMinCoverage();

        vm.warp(executableAt);
        vm.expectEmit(address(attestor));
        emit IReserveAttestor.MinCoverageApplied(12_000);
        vm.prank(attacker); // anyone may apply once ready
        attestor.applyMinCoverage();
        assertEq(attestor.minCoverageBps(), 12_000);
        assertEq(attestor.pendingMinCoverageExecutableAt(), 0);

        vm.expectRevert(ReserveAttestor.NoPendingMinCoverage.selector);
        attestor.applyMinCoverage();
    }

    function test_minCoverage_bounds() public {
        vm.startPrank(manager);
        vm.expectRevert(abi.encodeWithSelector(ReserveAttestor.InvalidMinCoverage.selector, 8_999));
        attestor.scheduleMinCoverage(8_999);
        vm.expectRevert(abi.encodeWithSelector(ReserveAttestor.InvalidMinCoverage.selector, 20_001));
        attestor.scheduleMinCoverage(20_001);
        attestor.scheduleMinCoverage(9_000);
        attestor.scheduleMinCoverage(20_000);
        vm.stopPrank();
        assertEq(attestor.pendingMinCoverageBps(), 20_000);
    }

    function test_minCoverage_cancel() public {
        vm.startPrank(manager);
        vm.expectRevert(ReserveAttestor.NoPendingMinCoverage.selector);
        attestor.cancelMinCoverage();
        attestor.scheduleMinCoverage(15_000);
        attestor.cancelMinCoverage();
        vm.stopPrank();
        vm.warp(block.timestamp + DELAY);
        vm.expectRevert(ReserveAttestor.NoPendingMinCoverage.selector);
        attestor.applyMinCoverage();
        assertEq(attestor.minCoverageBps(), MIN_COVERAGE);
    }

    function test_minCoverage_onlyRuleManager() public {
        bytes32 role = attestor.RULE_MANAGER();
        vm.startPrank(attacker);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, attacker, role)
        );
        attestor.scheduleMinCoverage(12_000);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, attacker, role)
        );
        attestor.cancelMinCoverage();
        vm.stopPrank();
    }

    /// @dev Raising the minimum tightens minting immediately for the next mint, even before a new attestation.
    function test_minCoverage_raiseTightensMint() public {
        _attest(1_000e18);
        _mint(ana, 900e18);
        _scheduleAndApply(12_000); // max supply now 833.33e18 < 900e18
        vm.expectRevert(
            abi.encodeWithSelector(
                IReserveAttestor.CoverageBelowMinimum.selector,
                address(token),
                900e18 + 1,
                attestor.maxSupplyFor(1_000e18)
            )
        );
        _mint(ana, 1);
    }

    function _scheduleAndApply(uint256 value) internal {
        vm.prank(manager);
        attestor.scheduleMinCoverage(value);
        vm.warp(block.timestamp + DELAY);
        attestor.applyMinCoverage();
    }
}
