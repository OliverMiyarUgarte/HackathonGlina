// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {TokenFixture} from "./TokenFixture.sol";
import {IRestrictedToken, TransferReasons} from "../../../src/interfaces/IRestrictedToken.sol";
import {IIdentityRegistry} from "../../../src/interfaces/IIdentityRegistry.sol";

/// @notice Each rule alone, at its exact boundary, through every path that moves tokens:
///         transfer, transferFrom (delegated, e.g. the market) and mint/migrateHolding (issuance).
contract TransferRulesTest is TokenFixture {
    enum Path {
        Transfer,
        TransferFrom,
        Mint
    }

    function setUp() public override {
        super.setUp();
        _fund(ana, 1_000e18);
    }

    // ---------------------------------------------------------------- helpers

    /// @dev Moves `amount` to `to` via `path` (sender is `from` for transfer paths, the issuer for Mint).
    function _move(Path path, address from, address to, uint256 amount) internal {
        if (path == Path.Transfer) {
            vm.prank(from);
            token.transfer(to, amount);
        } else if (path == Path.TransferFrom) {
            _transferFrom(from, to, amount);
        } else {
            vm.prank(issuer);
            token.mint(to, amount);
        }
    }

    function _expectBlocked(Path path, address from, address to, uint256 amount, bytes memory err) internal {
        if (path == Path.TransferFrom) {
            vm.prank(from);
            token.approve(spender, amount);
            vm.expectRevert(err);
            vm.prank(spender);
            token.transferFrom(from, to, amount);
            return;
        }
        vm.expectRevert(err);
        if (path == Path.Transfer) {
            vm.prank(from);
            token.transfer(to, amount);
        } else {
            vm.prank(issuer);
            token.mint(to, amount);
        }
    }

    function _allPaths() internal pure returns (Path[3] memory) {
        return [Path.Transfer, Path.TransferFrom, Path.Mint];
    }

    // ---------------------------------------------------------------- happy path

    function test_approvedToApproved_passesOnEveryPath() public {
        Path[3] memory paths = _allPaths();
        for (uint256 i; i < paths.length; ++i) {
            uint256 before = token.balanceOf(bruno);
            _move(paths[i], ana, bruno, 10e18);
            assertEq(token.balanceOf(bruno), before + 10e18);
        }
        assertEq(token.checkTransfer(ana, bruno, 1e18), 0);
    }

    // ---------------------------------------------------------------- rule 0: pause

    function test_pause_blocksEveryPath_andRedeem() public {
        vm.prank(pauser);
        token.pause();

        Path[3] memory paths = _allPaths();
        for (uint256 i; i < paths.length; ++i) {
            _expectBlocked(paths[i], ana, bruno, 1e18, abi.encodeWithSelector(IRestrictedToken.TokenPaused.selector));
        }
        vm.expectRevert(IRestrictedToken.TokenPaused.selector);
        vm.prank(issuer);
        token.redeem(ana, 1e18);

        assertEq(token.checkTransfer(ana, bruno, 1e18), TransferReasons.PAUSED);

        vm.prank(pauser);
        token.unpause();
        _move(Path.Transfer, ana, bruno, 1e18);
    }

    // ---------------------------------------------------------------- rule 1: sender approved

    function test_senderSuspended_blocksTransferAndTransferFrom() public {
        vm.prank(officer);
        registry.suspendInvestor(ana);

        bytes memory err = abi.encodeWithSelector(
            IRestrictedToken.SenderNotApproved.selector, ana, IIdentityRegistry.Status.Suspended
        );
        _expectBlocked(Path.Transfer, ana, bruno, 1e18, err);
        _expectBlocked(Path.TransferFrom, ana, bruno, 1e18, err);
        assertEq(token.checkTransfer(ana, bruno, 1e18), TransferReasons.SENDER_NOT_APPROVED);
    }

    function test_senderNeverApproved_blocksEvenZeroAmount() public {
        bytes memory err =
            abi.encodeWithSelector(IRestrictedToken.SenderNotApproved.selector, carla, IIdentityRegistry.Status.None);
        _expectBlocked(Path.Transfer, carla, bruno, 0, err);
    }

    // ---------------------------------------------------------------- rule 2: sender validity

    function test_senderValidity_boundary() public {
        vm.warp(validUntil); // exactly at validUntil: still valid
        _move(Path.Transfer, ana, bruno, 1e18);

        vm.warp(validUntil + 1);
        bytes memory err = abi.encodeWithSelector(IRestrictedToken.SenderApprovalExpired.selector, ana, validUntil);
        _expectBlocked(Path.Transfer, ana, carla, 1e18, err);
        _expectBlocked(Path.TransferFrom, ana, carla, 1e18, err);
        assertTrue(token.checkTransfer(ana, bruno, 1e18) & TransferReasons.SENDER_EXPIRED != 0);
    }

    // ---------------------------------------------------------------- rule 3: recipient approved

    function test_recipientNeverApproved_blocksEveryPath() public {
        bytes memory err =
            abi.encodeWithSelector(IRestrictedToken.RecipientNotApproved.selector, carla, IIdentityRegistry.Status.None);
        Path[3] memory paths = _allPaths();
        for (uint256 i; i < paths.length; ++i) {
            _expectBlocked(paths[i], ana, carla, 1e18, err);
        }
        assertEq(token.checkTransfer(ana, carla, 1e18), TransferReasons.RECIPIENT_NOT_APPROVED);
        assertEq(token.checkIssue(carla, 1e18), TransferReasons.RECIPIENT_NOT_APPROVED);
    }

    function test_recipientSuspended_blocksEveryPath() public {
        bytes memory err = abi.encodeWithSelector(
            IRestrictedToken.RecipientNotApproved.selector, diego, IIdentityRegistry.Status.Suspended
        );
        Path[3] memory paths = _allPaths();
        for (uint256 i; i < paths.length; ++i) {
            _expectBlocked(paths[i], ana, diego, 1e18, err);
        }
    }

    function test_recipientReapproved_canReceiveAgain() public {
        vm.prank(officer);
        registry.approveInvestor(diego, "BR", validUntil);
        _move(Path.Transfer, ana, diego, 1e18);
        assertEq(token.balanceOf(diego), 1e18);
    }

    // ---------------------------------------------------------------- rule 4: recipient validity

    function test_recipientValidity_boundary_everyPath() public {
        uint64 brunoUntil = uint64(block.timestamp + 10 days);
        vm.prank(officer);
        registry.approveInvestor(bruno, "PT", brunoUntil);
        // keep ana valid well past bruno's expiry
        vm.prank(officer);
        registry.approveInvestor(ana, "BR", uint64(block.timestamp + 400 days));

        vm.warp(brunoUntil);
        _move(Path.Transfer, ana, bruno, 1e18);

        vm.warp(brunoUntil + 1);
        bytes memory err = abi.encodeWithSelector(IRestrictedToken.RecipientApprovalExpired.selector, bruno, brunoUntil);
        Path[3] memory paths = _allPaths();
        for (uint256 i; i < paths.length; ++i) {
            _expectBlocked(paths[i], ana, bruno, 1e18, err);
        }
    }

    // ---------------------------------------------------------------- rule 5: jurisdiction

    function test_jurisdictionNotAllowed_blocksEveryPath() public {
        bytes memory err = abi.encodeWithSelector(IRestrictedToken.JurisdictionNotAllowed.selector, fabio, bytes2("US"));
        Path[3] memory paths = _allPaths();
        for (uint256 i; i < paths.length; ++i) {
            _expectBlocked(paths[i], ana, fabio, 1e18, err);
        }
        assertEq(token.checkTransfer(ana, fabio, 1e18), TransferReasons.JURISDICTION_NOT_ALLOWED);
    }

    function test_jurisdictionAllowedAfterConfigChange() public {
        IRestrictedToken.Config memory cfg = _config(LOCKUP, LIMIT);
        bytes2[] memory j = new bytes2[](3);
        (j[0], j[1], j[2]) = (bytes2("BR"), bytes2("PT"), bytes2("US"));
        cfg.allowedJurisdictions = j;
        vm.prank(manager);
        token.scheduleConfig(cfg);
        vm.warp(block.timestamp + DELAY);
        token.applyConfig();

        _move(Path.Transfer, ana, fabio, 1e18);
        assertEq(token.balanceOf(fabio), 1e18);
    }

    // ---------------------------------------------------------------- rule 6: lock-up

    function test_lockup_boundary_beforeAtAfter() public {
        vm.prank(issuer);
        token.mint(bruno, 100e18);
        uint64 unlocksAt = uint64(block.timestamp) + LOCKUP;
        assertEq(token.lockedUntil(bruno), unlocksAt);

        bytes memory err = abi.encodeWithSelector(IRestrictedToken.LockupActive.selector, bruno, unlocksAt);
        _expectBlocked(Path.Transfer, bruno, ana, 1e18, err);
        _expectBlocked(Path.TransferFrom, bruno, ana, 1e18, err);

        vm.warp(unlocksAt - 1);
        _expectBlocked(Path.Transfer, bruno, ana, 1e18, err);
        assertEq(token.checkTransfer(bruno, ana, 1e18), TransferReasons.LOCKUP_ACTIVE);

        vm.warp(unlocksAt); // released exactly at unlocksAt
        _move(Path.Transfer, bruno, ana, 1e18);
        vm.warp(unlocksAt + 1);
        _move(Path.TransferFrom, bruno, ana, 1e18);
    }

    function test_lockup_blocksRedeem() public {
        vm.prank(issuer);
        token.mint(bruno, 100e18);
        vm.expectRevert(
            abi.encodeWithSelector(IRestrictedToken.LockupActive.selector, bruno, uint64(block.timestamp) + LOCKUP)
        );
        vm.prank(issuer);
        token.redeem(bruno, 1e18);

        vm.warp(block.timestamp + LOCKUP);
        vm.prank(issuer);
        token.redeem(bruno, 1e18);
        assertEq(token.balanceOf(bruno), 99e18);
    }

    function test_lockup_migratedHoldingCountsFromAcquisition() public {
        // acquired 10 days ago -> 20 days of lock-up left ("faltam 20 dias")
        uint64 acquiredAt = uint64(block.timestamp - 10 days);
        vm.prank(issuer);
        token.migrateHolding(bruno, 100e18, acquiredAt);
        assertEq(token.lockedUntil(bruno), acquiredAt + LOCKUP);
        assertEq(token.lockedUntil(bruno) - block.timestamp, 20 days);
    }

    function test_lockup_secondaryAcquisitionDoesNotRelock() public {
        // ana is unlocked; receiving from bruno via transfer must not lock her
        vm.prank(issuer);
        token.migrateHolding(bruno, 100e18, uint64(block.timestamp - 365 days));
        _move(Path.Transfer, bruno, ana, 10e18);
        assertEq(token.lockedUntil(ana), 0);
        _move(Path.Transfer, ana, bruno, 1e18);
    }

    function test_migrateHolding_rejectsFutureDate() public {
        uint64 future = uint64(block.timestamp + 1);
        vm.expectRevert(abi.encodeWithSelector(IRestrictedToken.InvalidAcquisitionDate.selector, future));
        vm.prank(issuer);
        token.migrateHolding(bruno, 1e18, future);
    }

    // ---------------------------------------------------------------- rule 7: concentration

    function test_concentration_exactLimitPasses_limitPlusOneBlocks_everyPath() public {
        Path[3] memory paths = _allPaths();
        for (uint256 i; i < paths.length; ++i) {
            address to = makeAddr(string.concat("holder", vm.toString(i)));
            vm.prank(officer);
            registry.approveInvestor(to, "BR", validUntil);
            _fund(to, LIMIT - 5e18); // recipient already close to the limit

            // reaching exactly the limit passes
            _move(paths[i], ana, to, 5e18);
            assertEq(token.balanceOf(to), LIMIT);

            // one more wei blocks
            bytes memory err =
                abi.encodeWithSelector(IRestrictedToken.ConcentrationLimitExceeded.selector, to, LIMIT + 1, LIMIT);
            _expectBlocked(paths[i], ana, to, 1, err);
        }
    }

    function test_concentration_alsoAppliesToIssuance() public {
        // ana holds 1,000: issuing her LIMIT more would exceed her own limit
        vm.expectRevert(
            abi.encodeWithSelector(IRestrictedToken.ConcentrationLimitExceeded.selector, ana, LIMIT + 1_000e18, LIMIT)
        );
        vm.prank(issuer);
        token.mint(ana, LIMIT);
    }

    function test_concentration_selfTransferAtLimitIsNotBlocked() public {
        vm.prank(issuer);
        token.migrateHolding(bruno, LIMIT, uint64(block.timestamp - 365 days));
        vm.prank(bruno);
        token.transfer(bruno, 1e18);
        assertEq(token.balanceOf(bruno), LIMIT);
    }

    function testFuzz_concentration_passesIffWithinLimit(uint256 existing, uint256 amount) public {
        existing = bound(existing, 0, LIMIT);
        amount = bound(amount, 0, LIMIT);
        if (existing > 0) {
            vm.prank(issuer);
            token.migrateHolding(bruno, existing, uint64(block.timestamp - 365 days));
        }
        _fund(ana, LIMIT - 1_000e18); // ana now holds exactly LIMIT

        bool shouldPass = existing + amount <= LIMIT;
        assertEq(token.checkTransfer(ana, bruno, amount) == 0, shouldPass);
        if (!shouldPass) {
            vm.expectRevert(
                abi.encodeWithSelector(
                    IRestrictedToken.ConcentrationLimitExceeded.selector, bruno, existing + amount, LIMIT
                )
            );
        }
        vm.prank(ana);
        token.transfer(bruno, amount);
    }

    function testFuzz_lockup_releasedExactlyAtUnlock(uint64 elapsed) public {
        elapsed = uint64(bound(elapsed, 0, 2 * LOCKUP));
        vm.prank(issuer);
        token.mint(bruno, 1e18);
        vm.warp(block.timestamp + elapsed);
        bool locked = elapsed < LOCKUP;
        assertEq(token.checkTransfer(bruno, ana, 1e18) & TransferReasons.LOCKUP_ACTIVE != 0, locked);
    }

    // ---------------------------------------------------------------- combinations and ordering

    function test_multipleFailures_reportedTogether_revertIsLowestRule() public {
        // diego: re-approve, receive a fresh mint (locked), then suspend -> sender not approved + lock-up.
        vm.startPrank(officer);
        registry.approveInvestor(diego, "BR", validUntil);
        vm.stopPrank();
        vm.prank(issuer);
        token.mint(diego, 10e18);
        vm.prank(officer);
        registry.suspendInvestor(diego);

        // to fabio (jurisdiction not allowed)
        uint256 reasons = token.checkTransfer(diego, fabio, 1e18);
        assertEq(
            reasons,
            TransferReasons.SENDER_NOT_APPROVED | TransferReasons.JURISDICTION_NOT_ALLOWED
                | TransferReasons.LOCKUP_ACTIVE
        );

        vm.expectRevert(
            abi.encodeWithSelector(
                IRestrictedToken.SenderNotApproved.selector, diego, IIdentityRegistry.Status.Suspended
            )
        );
        vm.prank(diego);
        token.transfer(fabio, 1e18);
    }

    function test_everyRuleAtOnce_bitmask() public {
        // carla -> carla-like recipient with everything wrong while paused
        vm.prank(pauser);
        token.pause();
        uint256 reasons = token.checkTransfer(carla, diego, 1e18);
        assertEq(reasons, TransferReasons.PAUSED | TransferReasons.SENDER_NOT_APPROVED | TransferReasons.RECIPIENT_NOT_APPROVED);
        vm.expectRevert(IRestrictedToken.TokenPaused.selector);
        vm.prank(carla);
        token.transfer(diego, 0);
    }

    function test_recipientExpiredAndWrongJurisdiction_bothReported() public {
        uint64 until = uint64(block.timestamp + 1 days);
        vm.prank(officer);
        registry.approveInvestor(fabio, "US", until);
        vm.prank(officer);
        registry.approveInvestor(ana, "BR", uint64(block.timestamp + 400 days));
        vm.warp(until + 1);
        assertEq(
            token.checkTransfer(ana, fabio, 1e18),
            TransferReasons.RECIPIENT_EXPIRED | TransferReasons.JURISDICTION_NOT_ALLOWED
        );
        vm.expectRevert(abi.encodeWithSelector(IRestrictedToken.RecipientApprovalExpired.selector, fabio, until));
        vm.prank(ana);
        token.transfer(fabio, 1e18);
    }

    // ---------------------------------------------------------------- reserve hook

    function test_mint_blockedByReserveAttestor() public {
        attestor.setBlockAll(true);
        vm.expectRevert(abi.encodeWithSignature("MintingIsHalted(address)", address(token)));
        vm.prank(issuer);
        token.mint(bruno, 1e18);

        // transfers between clients are not affected by reserves
        _move(Path.Transfer, ana, bruno, 1e18);
    }
}
