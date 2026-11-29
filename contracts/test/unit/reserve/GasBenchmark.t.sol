// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {console2} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ReserveFixture} from "./ReserveFixture.sol";

/// @dev Unrestricted baseline: same OpenZeppelin ERC20, no rules.
contract PlainERC20 is ERC20 {
    constructor() ERC20("Plain", "PLN") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// @title Gas benchmarks for docs/gas.md (H4)
/// @notice Each test measures one operation from cold storage (each test is its own transaction), excluding the
///         21,000 base tx cost and calldata. Compare with the full receipts in docs/gas.md (anvil / Base Sepolia).
///         forge test --match-contract GasBenchmarkTest -vv
contract GasBenchmarkTest is ReserveFixture {
    PlainERC20 internal plain;

    function setUp() public override {
        super.setUp();
        plain = new PlainERC20();
        plain.mint(ana, 1_000e18);
        plain.mint(bruno, 1e18); // non-zero recipient balance, same as below
        _attest(1_000_000e18);
        vm.startPrank(issuer);
        token.migrateHolding(ana, 1_000e18, uint64(block.timestamp - 30 days));
        token.migrateHolding(bruno, 1e18, uint64(block.timestamp - 30 days));
        vm.stopPrank();
    }

    function test_gas_transfer_plainBaseline() public {
        vm.prank(ana);
        uint256 g = gasleft();
        plain.transfer(bruno, 1e18);
        _log("plain ERC20 transfer", g - gasleft());
    }

    function test_gas_transfer_restricted() public {
        vm.prank(ana);
        uint256 g = gasleft();
        token.transfer(bruno, 1e18);
        _log("restricted transfer (8 rules)", g - gasleft());
    }

    function test_gas_transferFrom_restricted() public {
        vm.prank(ana);
        token.approve(bruno, 1e18);
        vm.prank(bruno);
        uint256 g = gasleft();
        token.transferFrom(ana, bruno, 1e18);
        _log("restricted transferFrom", g - gasleft());
    }

    function test_gas_transfer_blocked_recipientNotApproved() public {
        address carla = makeAddr("carla");
        vm.prank(ana);
        uint256 g = gasleft();
        try token.transfer(carla, 1e18) {
            revert("should block");
        } catch {}
        _log("blocked transfer (RecipientNotApproved)", g - gasleft());
    }

    function test_gas_checkTransfer_view() public {
        uint256 g = gasleft();
        token.checkTransfer(ana, bruno, 1e18);
        _log("checkTransfer view (UI pre-check)", g - gasleft());
    }

    function test_gas_mint_withReserveCheck() public {
        vm.prank(issuer);
        uint256 g = gasleft();
        token.mint(bruno, 1e18);
        _log("mint (rules + reserve check + lock-up)", g - gasleft());
    }

    function test_gas_checkMint_view() public {
        uint256 g = gasleft();
        attestor.checkMint(address(token), 1e18);
        _log("attestor.checkMint view", g - gasleft());
    }

    function test_gas_attest_subsequent() public {
        vm.prank(custodian);
        uint256 g = gasleft();
        attestor.attest(address(token), 2_000_000e18, keccak256("r2"), uint64(block.timestamp + 1 days));
        _log("attest (new history entry)", g - gasleft());
    }

    function test_gas_attest_halting() public {
        vm.prank(custodian);
        uint256 g = gasleft();
        attestor.attest(address(token), 1e18, keccak256("drop"), uint64(block.timestamp + 1 days));
        _log("attest that halts minting", g - gasleft());
    }

    function _log(string memory what, uint256 gas) internal pure {
        console2.log(string.concat("GAS|", what, "|", vm.toString(gas)));
    }
}
