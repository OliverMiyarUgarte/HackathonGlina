// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Personas} from "./Personas.sol";
import {FxOracle} from "../src/FxOracle.sol";
import {SecondaryMarket} from "../src/SecondaryMarket.sol";
import {ISecondaryMarket} from "../src/interfaces/ISecondaryMarket.sol";

/// @notice Run after DeployCore, with the same RPC and deployer.
contract DeployMarket is Script {
    uint256 private constant ANVIL_KEY = 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80;

    function run() external {
        string memory path = string.concat(vm.projectRoot(), "/deployments/", vm.toString(block.chainid), ".json");
        string memory manifest = vm.readFile(path);
        address eur = vm.parseJsonAddress(manifest, ".contracts.tEUR");
        address usd = vm.parseJsonAddress(manifest, ".contracts.tUSD");
        address gbp = vm.parseJsonAddress(manifest, ".contracts.tGBP");
        uint256 key = block.chainid == 31337 ? ANVIL_KEY : vm.envUint("DEPLOYER_PRIVATE_KEY");
        address admin = vm.addr(key);
        address gestora = vm.addr(Personas.key(Personas.GESTORA));
        address treasury = vm.parseJsonAddress(manifest, ".personas.Tesouraria.address");

        vm.startBroadcast(key);
        FxOracle oracle = new FxOracle(admin, 14 days); // stays fresh through judging (05-07/12)
        SecondaryMarket market =
            new SecondaryMarket(oracle, admin, ISecondaryMarket.MarketConfig(25, 300, 100, treasury));
        oracle.grantRole(oracle.ORACLE(), gestora);
        market.grantRole(market.RULE_MANAGER(), gestora);
        vm.stopBroadcast();

        vm.startBroadcast(Personas.key(Personas.GESTORA));
        oracle.setQuote(eur, usd, 1.08e18);
        oracle.setQuote(gbp, usd, 1.27e18);
        oracle.setQuote(eur, gbp, 0.85e18);
        // inverse directions, so any of the three currencies can be sold (fictitious, rounded)
        oracle.setQuote(usd, eur, 0.9259e18);
        oracle.setQuote(usd, gbp, 0.7874e18);
        oracle.setQuote(gbp, eur, 1.1765e18);
        vm.stopBroadcast();

        uint64 deadline = uint64(block.timestamp + 7 days);
        vm.startBroadcast(Personas.key(Personas.ANA));
        IERC20(eur).approve(address(market), 30e18);
        uint256 offerId = market.createOffer(eur, usd, 30e18, deadline);
        vm.stopBroadcast();

        vm.startBroadcast(Personas.key(Personas.BRUNO));
        IERC20(usd).approve(address(market), 32.1e18);
        market.propose(offerId, 1.07e18, deadline);
        vm.stopBroadcast();

        vm.writeJson(vm.toString(address(oracle)), path, ".contracts.FxOracle");
        vm.writeJson(vm.toString(address(market)), path, ".contracts.SecondaryMarket");
    }
}
