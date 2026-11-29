// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IdentityRegistry} from "../../../src/IdentityRegistry.sol";
import {RestrictedToken} from "../../../src/RestrictedToken.sol";
import {ReserveAttestor} from "../../../src/ReserveAttestor.sol";
import {IRestrictedToken} from "../../../src/interfaces/IRestrictedToken.sol";

/// @notice Real attestor wired into a real token (limit high enough that concentration never interferes).
abstract contract ReserveFixture is Test {
    uint64 internal constant DELAY = 120;
    uint256 internal constant MIN_COVERAGE = 10_000; // 100%
    uint64 internal constant VALIDITY = 1 days;

    IdentityRegistry internal registry;
    RestrictedToken internal token;
    ReserveAttestor internal attestor;

    address internal admin = makeAddr("admin");
    address internal officer = makeAddr("officer");
    address internal issuer = makeAddr("issuer");
    address internal custodian = makeAddr("custodian"); // ATTESTOR
    address internal manager = makeAddr("manager"); // RULE_MANAGER on the attestor
    address internal attacker = makeAddr("attacker");
    address internal ana = makeAddr("ana");
    address internal bruno = makeAddr("bruno");

    bytes32 internal constant REPORT = keccak256("custodian report #1");

    function setUp() public virtual {
        vm.warp(1_800_000_000);

        registry = new IdentityRegistry(admin);
        attestor = new ReserveAttestor(admin, DELAY, MIN_COVERAGE);

        bytes2[] memory j = new bytes2[](1);
        j[0] = "BR";
        token = new RestrictedToken(
            "Euro Tokenizado Teste",
            "tEUR",
            registry,
            admin,
            DELAY,
            IRestrictedToken.Config(0, type(uint128).max, address(attestor), j)
        );

        vm.startPrank(admin);
        registry.grantRole(registry.COMPLIANCE_OFFICER(), officer);
        token.grantRole(token.ISSUER(), issuer);
        attestor.grantRole(attestor.ATTESTOR(), custodian);
        attestor.grantRole(attestor.RULE_MANAGER(), manager);
        vm.stopPrank();

        vm.startPrank(officer);
        registry.approveInvestor(ana, "BR", uint64(block.timestamp + 365 days));
        registry.approveInvestor(bruno, "BR", uint64(block.timestamp + 365 days));
        vm.stopPrank();
    }

    function _attest(uint256 reserve) internal returns (uint64 validUntil) {
        validUntil = uint64(block.timestamp) + VALIDITY;
        vm.prank(custodian);
        attestor.attest(address(token), reserve, REPORT, validUntil);
    }

    function _mint(address to, uint256 amount) internal {
        vm.prank(issuer);
        token.mint(to, amount);
    }
}
