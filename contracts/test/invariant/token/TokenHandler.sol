// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IdentityRegistry} from "../../../src/IdentityRegistry.sol";
import {RestrictedToken} from "../../../src/RestrictedToken.sol";
import {ReserveAttestor} from "../../../src/ReserveAttestor.sol";
import {IIdentityRegistry} from "../../../src/interfaces/IIdentityRegistry.sol";
import {IRestrictedToken} from "../../../src/interfaces/IRestrictedToken.sol";
import {IReserveAttestor} from "../../../src/interfaces/IReserveAttestor.sol";

/// @title TokenHandler
/// @notice Drives random sequences against the real registry + token + attestor and keeps an independent model
///         of the rules ("ghost" state): active config, lock-ups, pause flag. After every *successful* balance
///         change it checks the model; any mismatch increments a violation counter that the invariants require
///         to stay 0. The handler never trusts the token's own `checkTransfer` for its verdicts: recipient
///         approval comes from the registry, limits and jurisdictions from the configs the handler itself scheduled.
contract TokenHandler is Test {
    IdentityRegistry public immutable registry;
    RestrictedToken public immutable token;
    ReserveAttestor public immutable attestor;

    address public immutable officer;
    address public immutable issuer;
    address public immutable manager;
    address public immutable pauser;
    address public immutable custodian;

    address[] public actors;
    bytes2[4] internal JURS = [bytes2("BR"), bytes2("PT"), bytes2("ES"), bytes2("US")];

    // ---------------------------------------------------------------- model (ghost) state
    uint64 public gLockup;
    uint256 public gLimit;
    mapping(bytes2 => bool) public gAllowed;
    mapping(address => uint64) public gLockedUntil;
    bool public gPaused;

    bool internal gHasPending;
    uint64 internal gPendingLockup;
    uint256 internal gPendingLimit;
    uint8 internal gPendingMask;
    uint64 internal gPendingAt;

    // ---------------------------------------------------------------- violation counters (must stay 0)
    uint256 public vRecipientNotEligible; // I2
    uint256 public vSenderNotEligible; // I2 (sender side, extra)
    uint256 public vConcentration; // I3
    uint256 public vLockup; // I4
    uint256 public vPaused; // pause respected (extra)
    uint256 public vMintWithoutCoverage; // I8
    uint256 public vUnauthorized; // I9

    // ---------------------------------------------------------------- call statistics (for docs/invariantes.md)
    mapping(bytes32 => uint256) public calls;
    mapping(bytes32 => uint256) public successes;
    /// @notice How many blocked transfers each rule bit (TransferReasons) was part of: proves every rule is exercised.
    mapping(uint256 => uint256) public blockedByBit;

    constructor(
        IdentityRegistry registry_,
        RestrictedToken token_,
        ReserveAttestor attestor_,
        address[] memory actors_,
        address[5] memory roles, // officer, issuer, manager, pauser, custodian
        uint64 lockup,
        uint256 limit,
        uint8 allowedMask
    ) {
        registry = registry_;
        token = token_;
        attestor = attestor_;
        actors = actors_;
        (officer, issuer, manager, pauser, custodian) = (roles[0], roles[1], roles[2], roles[3], roles[4]);
        gLockup = lockup;
        gLimit = limit;
        _setAllowed(allowedMask);
    }

    function actorCount() external view returns (uint256) {
        return actors.length;
    }

    // ================================================================ token actions

    function mint(uint256 toSeed, uint256 amount) external {
        address to = _actor(toSeed);
        amount = bound(amount, 1, 3_000e18); // usually under the limit, sometimes over it after a few mints
        _call("mint");

        bool coverageOk = _coverageAllows(token.totalSupply() + amount);
        bool recipientOk = _recipientEligible(to);
        bool limitOk = token.balanceOf(to) + amount <= gLimit;
        bool paused = gPaused;

        vm.prank(issuer);
        try token.mint(to, amount) {
            _ok("mint");
            if (!coverageOk) vMintWithoutCoverage++;
            if (!recipientOk) vRecipientNotEligible++;
            if (!limitOk) vConcentration++;
            if (paused) vPaused++;
            uint64 until = uint64(block.timestamp) + gLockup;
            if (until > gLockedUntil[to] && until > block.timestamp) gLockedUntil[to] = until;
        } catch {}
    }

    function transfer(uint256 fromSeed, uint256 toSeed, uint256 amount) external {
        address from = _sender(fromSeed);
        address to = _actor(toSeed);
        amount = _amountFor(from, amount);
        _call("transfer");
        (bool[5] memory pre) = _preTransfer(from, to, amount);
        uint256 reasons = token.checkTransfer(from, to, amount);
        vm.prank(from);
        try token.transfer(to, amount) {
            _ok("transfer");
            _postTransfer(pre);
        } catch {
            _tally(reasons);
        }
    }

    function approve(uint256 ownerSeed, uint256 spenderSeed, uint256 amount) external {
        address owner = _actor(ownerSeed);
        address spender = _actor(spenderSeed);
        amount = bound(amount, 0, 20_000e18);
        _call("approve");
        vm.prank(owner);
        token.approve(spender, amount);
        _ok("approve");
    }

    function transferFrom(uint256 spenderSeed, uint256 fromSeed, uint256 toSeed, uint256 amount) external {
        address spender = _actor(spenderSeed);
        address from = _sender(fromSeed);
        address to = _actor(toSeed);
        amount = _amountFor(from, amount);
        // Usually the owner grants exactly this allowance first (as a seller does for the market);
        // otherwise rely on whatever `approve` left, which also exercises insufficient-allowance failures.
        if (spenderSeed % 4 != 3) {
            vm.prank(from);
            token.approve(spender, amount);
        }
        _call("transferFrom");
        (bool[5] memory pre) = _preTransfer(from, to, amount);
        uint256 reasons = token.checkTransfer(from, to, amount);
        vm.prank(spender);
        try token.transferFrom(from, to, amount) {
            _ok("transferFrom");
            _postTransfer(pre);
        } catch {
            _tally(reasons);
        }
    }

    function redeem(uint256 fromSeed, uint256 amount) external {
        address from = _actor(fromSeed);
        amount = bound(amount, 0, token.balanceOf(from) / 4 + 1); // partial redemptions keep balances around
        _call("redeem");
        bool locked = block.timestamp < gLockedUntil[from];
        bool paused = gPaused;
        vm.prank(issuer);
        try token.redeem(from, amount) {
            _ok("redeem");
            if (locked) vLockup++;
            if (paused) vPaused++;
        } catch {}
    }

    function setPaused(uint8 seed) external {
        bool value = seed % 4 == 3; // paused a quarter of the time, so other actions still succeed
        _call("pause");
        vm.prank(pauser);
        try (value ? token.pause : token.unpause)() {
            _ok("pause");
            gPaused = value;
        } catch {}
    }

    // ================================================================ governance actions

    function scheduleConfig(uint8 lockupSeed, uint8 limitSeed, uint8 mask) external {
        uint64[4] memory lockups = [uint64(0), 1 days, 30 days, 90 days];
        uint256[4] memory limits = [uint256(1_000e18), 5_000e18, 10_000e18, 50_000e18];
        if (gHasPending && lockupSeed % 4 != 3) return; // mostly let a pending change reach its delay
        mask = uint8(bound(mask, 1, 15));
        IRestrictedToken.Config memory cfg = IRestrictedToken.Config(
            lockups[lockupSeed % 4], limits[limitSeed % 4], address(attestor), _jurisdictions(mask)
        );
        _call("scheduleConfig");
        vm.prank(manager);
        token.scheduleConfig(cfg);
        _ok("scheduleConfig");
        (gHasPending, gPendingLockup, gPendingLimit, gPendingMask) =
        (true, cfg.lockupPeriod, cfg.maxBalancePerHolder, mask);
        gPendingAt = uint64(block.timestamp) + token.configDelay();
    }

    function applyConfig() external {
        _call("applyConfig");
        bool ready = gHasPending && block.timestamp >= gPendingAt;
        try token.applyConfig() {
            _ok("applyConfig");
            if (!ready) vUnauthorized++; // applied before its delay: a rule change bypassed the timelock
            gLockup = gPendingLockup;
            gLimit = gPendingLimit;
            _setAllowed(gPendingMask);
            gHasPending = false;
        } catch {}
    }

    function cancelConfig(uint8 seed) external {
        if (seed % 4 != 3) return; // rare: otherwise scheduled changes would almost never be applied
        _call("cancelConfig");
        vm.prank(manager);
        try token.cancelConfig() {
            _ok("cancelConfig");
            gHasPending = false;
        } catch {}
    }

    function registryApprove(uint256 actorSeed, uint8 jurSeed, uint256 validityOffset) external {
        address who = _actor(actorSeed);
        // 1 time in 8 already expired (up to 1 day ago), otherwise valid for 1 hour to 1 year
        uint64 validUntil = validityOffset % 8 == 7
            ? uint64(block.timestamp - bound(validityOffset, 0, 1 days))
            : uint64(block.timestamp + bound(validityOffset, 1 hours, 365 days));
        _call("registryApprove");
        vm.prank(officer);
        // BR/PT (allowed initially) 3 times out of 4, ES/US otherwise
        bytes2 jur = jurSeed % 4 == 3 ? JURS[2 + (jurSeed >> 2) % 2] : JURS[(jurSeed >> 2) % 2];
        registry.approveInvestor(who, jur, validUntil);
        _ok("registryApprove");
    }

    function registrySuspend(uint256 actorSeed) external {
        if (actorSeed % 2 == 0) return; // half the calls are no-ops, so most wallets stay approved most of the time
        address who = _actor(actorSeed);
        _call("registrySuspend");
        vm.prank(officer);
        try registry.suspendInvestor(who) {
            _ok("registrySuspend");
        } catch {}
    }

    function attest(uint256 coverageSeed, uint256 validitySeed) external {
        // reserve between 0% and 200% of supply, plus headroom most of the time: halts and resumes both happen
        uint256 supply = token.totalSupply();
        uint256 headroom = coverageSeed % 4 == 3 ? 0 : 10_000e18;
        uint256 reserve = (supply + headroom) * bound(coverageSeed >> 8, 0, 20_000) / 10_000;
        uint64 validUntil = uint64(block.timestamp + bound(validitySeed, 1, 30 days));
        _call("attest");
        vm.prank(custodian);
        attestor.attest(address(token), reserve, keccak256(abi.encode(reserve, block.timestamp)), validUntil);
        _ok("attest");
    }

    function scheduleMinCoverage(uint256 value) external {
        _call("scheduleMinCoverage");
        vm.prank(manager);
        attestor.scheduleMinCoverage(bound(value, 9_000, 20_000));
        _ok("scheduleMinCoverage");
    }

    function applyMinCoverage() external {
        _call("applyMinCoverage");
        try attestor.applyMinCoverage() {
            _ok("applyMinCoverage");
        } catch {}
    }

    function warp(uint256 secs) external {
        _call("warp");
        // mostly short hops (minutes to days), sometimes long enough to cross a lock-up or a validity date
        vm.warp(block.timestamp + (secs % 8 == 7 ? bound(secs, 0, 40 days) : bound(secs, 0, 2 days)));
        _ok("warp");
    }

    // ================================================================ attacker (I9)

    /// @notice A random address without any role tries every privileged function. None may succeed.
    function attack(uint256 attackerSeed, uint8 which, uint256 arg) external {
        address attacker = address(uint160(bound(attackerSeed, 0x10000, type(uint160).max)));
        if (_hasAnyRole(attacker) || attacker == address(vm) || attacker.code.length != 0) return;
        address victim = _actor(arg);
        _call("attack");
        vm.startPrank(attacker);
        bool success;
        which = which % 16;
        if (which == 0) {
            success = _try(
                address(registry),
                abi.encodeCall(registry.approveInvestor, (attacker, "BR", uint64(block.timestamp + 1 days)))
            );
        } else if (which == 1) {
            success = _try(address(registry), abi.encodeCall(registry.suspendInvestor, (victim)));
        } else if (which == 2) {
            success = _try(address(token), abi.encodeCall(token.scheduleConfig, (_cfgFor(arg))));
        } else if (which == 3) {
            success = _try(address(token), abi.encodeCall(token.cancelConfig, ()));
        } else if (which == 4) {
            success = _try(address(token), abi.encodeCall(token.pause, ()));
        } else if (which == 5) {
            success = _try(address(token), abi.encodeCall(token.unpause, ()));
        } else if (which == 6) {
            success = _try(address(token), abi.encodeCall(token.mint, (attacker, 1e18)));
        } else if (which == 7) {
            success =
                _try(address(token), abi.encodeCall(token.migrateHolding, (attacker, 1e18, uint64(block.timestamp))));
        } else if (which == 8) {
            success = _try(address(token), abi.encodeCall(token.redeem, (victim, 1)));
        } else if (which == 9) {
            success = _try(address(token), abi.encodeCall(token.grantRole, (token.ISSUER(), attacker)));
        } else if (which == 10) {
            success =
                _try(address(registry), abi.encodeCall(registry.grantRole, (registry.COMPLIANCE_OFFICER(), attacker)));
        } else if (which == 11) {
            success = _try(
                address(attestor),
                abi.encodeCall(
                    attestor.attest,
                    (address(token), type(uint128).max, bytes32(arg | 1), uint64(block.timestamp + 1 days))
                )
            );
        } else if (which == 12) {
            success = _try(address(attestor), abi.encodeCall(attestor.scheduleMinCoverage, (9_000)));
        } else if (which == 13) {
            success = _try(address(attestor), abi.encodeCall(attestor.cancelMinCoverage, ()));
        } else if (which == 14) {
            success = _try(address(attestor), abi.encodeCall(attestor.grantRole, (attestor.ATTESTOR(), attacker)));
        } else {
            success = _try(address(token), abi.encodeCall(token.revokeRole, (token.ISSUER(), issuer)));
        }
        vm.stopPrank();
        if (success) vUnauthorized++;
    }

    // ================================================================ internals

    function _try(address target, bytes memory data) internal returns (bool success) {
        (success,) = target.call(data);
    }

    function _hasAnyRole(address who) internal view returns (bool) {
        return who == officer || who == issuer || who == manager || who == pauser || who == custodian
            || registry.hasRole(registry.DEFAULT_ADMIN_ROLE(), who) || token.hasRole(token.DEFAULT_ADMIN_ROLE(), who)
            || attestor.hasRole(attestor.DEFAULT_ADMIN_ROLE(), who);
    }

    /// @dev pre[0] recipient eligible, [1] sender eligible, [2] within limit, [3] unlocked, [4] not paused
    function _preTransfer(address from, address to, uint256 amount) internal view returns (bool[5] memory pre) {
        pre[0] = _recipientEligible(to);
        pre[1] = _verified(from);
        uint256 bal = token.balanceOf(to);
        pre[2] = from == to ? bal <= gLimit : bal + amount <= gLimit;
        pre[3] = block.timestamp >= gLockedUntil[from];
        pre[4] = !gPaused;
    }

    function _postTransfer(bool[5] memory pre) internal {
        if (!pre[0]) vRecipientNotEligible++;
        if (!pre[1]) vSenderNotEligible++;
        if (!pre[2]) vConcentration++;
        if (!pre[3]) vLockup++;
        if (!pre[4]) vPaused++;
    }

    function _verified(address who) internal view returns (bool) {
        IIdentityRegistry.Investor memory inv = registry.investorOf(who);
        return inv.status == IIdentityRegistry.Status.Approved && block.timestamp <= inv.validUntil;
    }

    function _recipientEligible(address who) internal view returns (bool) {
        return _verified(who) && gAllowed[registry.investorOf(who).jurisdiction];
    }

    /// @dev Independent re-statement of design §8: valid attestation, not halted, supply within reserve / min.
    function _coverageAllows(uint256 newSupply) internal view returns (bool) {
        if (attestor.attestationCount(address(token)) == 0) return false;
        IReserveAttestor.Attestation memory a = attestor.latest(address(token));
        if (block.timestamp > a.validUntil) return false;
        if (attestor.mintingHalted(address(token))) return false;
        return newSupply * attestor.minCoverageBps() <= a.reserveAmount * 10_000;
    }

    function _amountFor(address from, uint256 seed) internal view returns (uint256) {
        uint256 bal = token.balanceOf(from);
        // mostly within balance (so transfers can succeed), sometimes 1 over
        return bal == 0 ? bound(seed, 0, 1e18) : bound(seed, 0, bal + (seed % 8 == 7 ? 1 : 0));
    }

    /// @dev 3 times out of 4 a wallet that currently holds tokens (so the transfer can succeed), else any actor.
    function _sender(uint256 seed) internal view returns (address) {
        if (seed % 4 != 3) {
            uint256 n = actors.length;
            for (uint256 i; i < n; ++i) {
                address a = actors[(seed % n + i) % n];
                if (token.balanceOf(a) != 0) return a;
            }
        }
        return _actor(seed);
    }

    function _actor(uint256 seed) internal view returns (address) {
        return actors[seed % actors.length];
    }

    function _jurisdictions(uint8 mask) internal view returns (bytes2[] memory list) {
        uint256 n;
        for (uint256 i; i < 4; ++i) if (mask & (1 << i) != 0) n++;
        list = new bytes2[](n);
        uint256 k;
        for (uint256 i; i < 4; ++i) if (mask & (1 << i) != 0) list[k++] = JURS[i];
    }

    function _setAllowed(uint8 mask) internal {
        for (uint256 i; i < 4; ++i) gAllowed[JURS[i]] = mask & (1 << i) != 0;
    }

    function _cfgFor(uint256 arg) internal view returns (IRestrictedToken.Config memory) {
        return
            IRestrictedToken.Config(0, type(uint128).max, address(attestor), _jurisdictions(uint8(bound(arg, 1, 15))));
    }

    function _tally(uint256 reasons) internal {
        for (uint256 b; b < 8; ++b) {
            if (reasons & (1 << b) != 0) blockedByBit[b]++;
        }
    }

    function _call(string memory name) internal {
        calls[keccak256(bytes(name))]++;
    }

    function _ok(string memory name) internal {
        successes[keccak256(bytes(name))]++;
    }
}
