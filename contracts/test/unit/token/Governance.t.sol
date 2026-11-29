// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {TokenFixture} from "./TokenFixture.sol";
import {RestrictedToken} from "../../../src/RestrictedToken.sol";
import {IRestrictedToken} from "../../../src/interfaces/IRestrictedToken.sol";

/// @notice Roles and safe rule updates: schedule -> wait configDelay -> apply, with hard bounds.
contract GovernanceTest is TokenFixture {
    function _unauthorized(address who, bytes32 role) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, who, role);
    }

    // ---------------------------------------------------------------- roles

    function test_onlyIssuerMintsAndRedeems() public {
        vm.expectRevert(_unauthorized(ana, token.ISSUER()));
        vm.prank(ana);
        token.mint(ana, 1e18);

        vm.expectRevert(_unauthorized(ana, token.ISSUER()));
        vm.prank(ana);
        token.migrateHolding(ana, 1e18, uint64(block.timestamp));

        vm.expectRevert(_unauthorized(ana, token.ISSUER()));
        vm.prank(ana);
        token.redeem(ana, 0);
    }

    function test_onlyPauserPauses() public {
        vm.expectRevert(_unauthorized(ana, token.PAUSER()));
        vm.prank(ana);
        token.pause();
    }

    function test_onlyManagerSchedulesAndCancels() public {
        IRestrictedToken.Config memory cfg = _config(1 days, LIMIT);
        vm.expectRevert(_unauthorized(issuer, token.RULE_MANAGER()));
        vm.prank(issuer);
        token.scheduleConfig(cfg);

        vm.prank(manager);
        token.scheduleConfig(cfg);
        vm.expectRevert(_unauthorized(ana, token.RULE_MANAGER()));
        vm.prank(ana);
        token.cancelConfig();
    }

    // ---------------------------------------------------------------- schedule / apply lifecycle

    function test_configLifecycle_applyExactlyAfterDelay() public {
        IRestrictedToken.Config memory cfg = _config(7 days, 5_000e18);
        uint64 executableAt = uint64(block.timestamp) + DELAY;

        vm.expectEmit(address(token));
        emit IRestrictedToken.ConfigScheduled(cfg, executableAt);
        vm.prank(manager);
        token.scheduleConfig(cfg);

        (IRestrictedToken.Config memory pending, uint64 at, bool exists) = token.pendingConfig();
        assertTrue(exists);
        assertEq(at, executableAt);
        assertEq(pending.lockupPeriod, 7 days);

        // active config unchanged while pending
        assertEq(token.config().lockupPeriod, LOCKUP);

        vm.warp(executableAt - 1);
        vm.expectRevert(abi.encodeWithSelector(IRestrictedToken.ConfigNotReady.selector, executableAt));
        token.applyConfig();

        vm.warp(executableAt);
        vm.prank(carla); // anyone can apply once ready
        token.applyConfig();

        IRestrictedToken.Config memory active = token.config();
        assertEq(active.lockupPeriod, 7 days);
        assertEq(active.maxBalancePerHolder, 5_000e18);
        (,, exists) = token.pendingConfig();
        assertFalse(exists);

        vm.expectRevert(IRestrictedToken.NoPendingConfig.selector);
        token.applyConfig();
    }

    function test_cancelConfig() public {
        vm.prank(manager);
        token.scheduleConfig(_config(7 days, LIMIT));
        vm.prank(manager);
        token.cancelConfig();
        vm.warp(block.timestamp + DELAY);
        vm.expectRevert(IRestrictedToken.NoPendingConfig.selector);
        token.applyConfig();
        assertEq(token.config().lockupPeriod, LOCKUP);

        vm.expectRevert(IRestrictedToken.NoPendingConfig.selector);
        vm.prank(manager);
        token.cancelConfig();
    }

    function test_rescheduleRestartsDelay() public {
        vm.prank(manager);
        token.scheduleConfig(_config(7 days, LIMIT));
        vm.warp(block.timestamp + DELAY - 1);
        vm.prank(manager);
        token.scheduleConfig(_config(1 days, LIMIT));
        uint64 newAt = uint64(block.timestamp) + DELAY;

        vm.warp(block.timestamp + 1); // first schedule's deadline: not enough anymore
        vm.expectRevert(abi.encodeWithSelector(IRestrictedToken.ConfigNotReady.selector, newAt));
        token.applyConfig();

        vm.warp(newAt);
        token.applyConfig();
        assertEq(token.config().lockupPeriod, 1 days);
    }

    function test_newJurisdictionListReplacesOld() public {
        IRestrictedToken.Config memory cfg = _config(LOCKUP, LIMIT);
        bytes2[] memory j = new bytes2[](1);
        j[0] = "PT";
        cfg.allowedJurisdictions = j;
        vm.prank(manager);
        token.scheduleConfig(cfg);
        vm.warp(block.timestamp + DELAY);
        token.applyConfig();

        assertFalse(token.isJurisdictionAllowed("BR"));
        assertTrue(token.isJurisdictionAllowed("PT"));
        assertEq(token.config().allowedJurisdictions.length, 1);
    }

    // ---------------------------------------------------------------- hard bounds

    function test_bounds_lockupTooLong() public {
        uint64 maxLockup = token.MAX_LOCKUP();
        uint64 tooLong = maxLockup + 1;
        vm.expectRevert(abi.encodeWithSelector(IRestrictedToken.LockupTooLong.selector, tooLong, maxLockup));
        vm.prank(manager);
        token.scheduleConfig(_config(tooLong, LIMIT));

        vm.prank(manager);
        token.scheduleConfig(_config(maxLockup, LIMIT)); // exactly the max is fine
    }

    function test_bounds_zeroLimit() public {
        vm.expectRevert(IRestrictedToken.InvalidMaxBalance.selector);
        vm.prank(manager);
        token.scheduleConfig(_config(LOCKUP, 0));
    }

    function test_bounds_zeroAttestor() public {
        IRestrictedToken.Config memory cfg = _config(LOCKUP, LIMIT);
        cfg.reserveAttestor = address(0);
        vm.expectRevert(IRestrictedToken.InvalidAttestor.selector);
        vm.prank(manager);
        token.scheduleConfig(cfg);
    }

    function test_bounds_jurisdictionList() public {
        IRestrictedToken.Config memory cfg = _config(LOCKUP, LIMIT);

        cfg.allowedJurisdictions = new bytes2[](0);
        vm.expectRevert(IRestrictedToken.InvalidJurisdictionList.selector);
        vm.prank(manager);
        token.scheduleConfig(cfg);

        bytes2[] memory dup = new bytes2[](2);
        (dup[0], dup[1]) = (bytes2("BR"), bytes2("BR"));
        cfg.allowedJurisdictions = dup;
        vm.expectRevert(IRestrictedToken.InvalidJurisdictionList.selector);
        vm.prank(manager);
        token.scheduleConfig(cfg);

        bytes2[] memory zero = new bytes2[](1);
        cfg.allowedJurisdictions = zero;
        vm.expectRevert(IRestrictedToken.InvalidJurisdictionList.selector);
        vm.prank(manager);
        token.scheduleConfig(cfg);

        bytes2[] memory tooMany = new bytes2[](33);
        for (uint256 i; i < 33; ++i) {
            tooMany[i] = bytes2(uint16(i + 1));
        }
        cfg.allowedJurisdictions = tooMany;
        vm.expectRevert(IRestrictedToken.InvalidJurisdictionList.selector);
        vm.prank(manager);
        token.scheduleConfig(cfg);
    }

    function test_constructor_rejectsBadDelay() public {
        IRestrictedToken.Config memory cfg = _config(LOCKUP, LIMIT);
        vm.expectRevert(abi.encodeWithSelector(IRestrictedToken.InvalidConfigDelay.selector, uint64(59)));
        new RestrictedToken("X", "X", registry, admin, 59, cfg);

        uint64 tooLong = 30 days + 1;
        vm.expectRevert(abi.encodeWithSelector(IRestrictedToken.InvalidConfigDelay.selector, tooLong));
        new RestrictedToken("X", "X", registry, admin, tooLong, cfg);
    }

    function test_constructor_rejectsBadInitialConfig() public {
        vm.expectRevert(IRestrictedToken.InvalidMaxBalance.selector);
        new RestrictedToken("X", "X", registry, admin, DELAY, _config(LOCKUP, 0));
    }
}
