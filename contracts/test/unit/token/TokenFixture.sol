// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IdentityRegistry} from "../../../src/IdentityRegistry.sol";
import {RestrictedToken} from "../../../src/RestrictedToken.sol";
import {IRestrictedToken} from "../../../src/interfaces/IRestrictedToken.sol";
import {MockReserveAttestor} from "../../mocks/MockReserveAttestor.sol";

/// @notice Shared setup: one registry, one token (lock-up 30 days, limit 10,000, jurisdictions BR/PT).
abstract contract TokenFixture is Test {
    uint64 internal constant LOCKUP = 30 days;
    uint256 internal constant LIMIT = 10_000e18;
    uint64 internal constant DELAY = 120;

    IdentityRegistry internal registry;
    RestrictedToken internal token;
    MockReserveAttestor internal attestor;

    address internal admin = makeAddr("admin");
    address internal officer = makeAddr("officer");
    address internal manager = makeAddr("manager");
    address internal issuer = makeAddr("issuer");
    address internal pauser = makeAddr("pauser");

    address internal ana = makeAddr("ana"); // approved BR
    address internal bruno = makeAddr("bruno"); // approved PT
    address internal carla = makeAddr("carla"); // never approved
    address internal diego = makeAddr("diego"); // suspended
    address internal fabio = makeAddr("fabio"); // approved US (not allowed)
    address internal spender = makeAddr("spender"); // operator using transferFrom (e.g. the market)

    uint64 internal validUntil;

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        validUntil = uint64(block.timestamp + 365 days);

        registry = new IdentityRegistry(admin);
        attestor = new MockReserveAttestor();
        token = new RestrictedToken("Cota Fundo Teste", "COTA", registry, admin, DELAY, _config(LOCKUP, LIMIT));

        vm.startPrank(admin);
        registry.grantRole(registry.COMPLIANCE_OFFICER(), officer);
        token.grantRole(token.RULE_MANAGER(), manager);
        token.grantRole(token.ISSUER(), issuer);
        token.grantRole(token.PAUSER(), pauser);
        vm.stopPrank();

        vm.startPrank(officer);
        registry.approveInvestor(ana, "BR", validUntil);
        registry.approveInvestor(bruno, "PT", validUntil);
        registry.approveInvestor(diego, "BR", validUntil);
        registry.suspendInvestor(diego);
        registry.approveInvestor(fabio, "US", validUntil);
        vm.stopPrank();
    }

    function _config(uint64 lockup, uint256 limit) internal view returns (IRestrictedToken.Config memory cfg) {
        bytes2[] memory j = new bytes2[](2);
        j[0] = "BR";
        j[1] = "PT";
        cfg = IRestrictedToken.Config(lockup, limit, address(attestor), j);
    }

    /// @dev Gives `who` an unlocked balance (acquired long ago).
    function _fund(address who, uint256 amount) internal {
        vm.prank(issuer);
        token.migrateHolding(who, amount, uint64(block.timestamp - 365 days));
    }

    function _transferFrom(address from, address to, uint256 amount) internal {
        vm.prank(from);
        token.approve(spender, amount);
        vm.prank(spender);
        token.transferFrom(from, to, amount);
    }
}
