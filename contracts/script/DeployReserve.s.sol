// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {ReserveAttestor} from "../src/ReserveAttestor.sol";
import {RestrictedToken} from "../src/RestrictedToken.sol";
import {IRestrictedToken} from "../src/interfaces/IRestrictedToken.sol";
import {Personas} from "./Personas.sol";

/// @title DeployReserve
/// @notice Deploys the real ReserveAttestor, publishes the first attestation for every token and swaps it in for the
///         mock attestor. Token rules only change through schedule -> wait `configDelay` (120 s) -> apply, so this
///         is two steps:
///
///   1. forge script script/DeployReserve.s.sol --rpc-url <anvil|base_sepolia> --broadcast [--verify]
///      deploys, grants roles, attests, schedules the config change on the 4 tokens, writes the address to
///      deployments/<chainId>.json
///   2. wait 120 s (anvil: `cast rpc evm_increaseTime 121 && cast rpc evm_mine`), then
///      forge script script/DeployReserve.s.sol --sig "applyConfig()" --rpc-url <...> --broadcast
///      applies the change on the 4 tokens (anyone may apply) and checks they now point at the attestor.
///
/// Reserves below mirror services/attestor/custodian.json (fictitious custodian). The attestor service re-attests
/// from that file afterwards; this first attestation just makes minting possible right after the switch.
contract DeployReserve is Script {
    uint256 internal constant ANVIL_KEY_0 = 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80;
    uint64 internal constant CONFIG_DELAY = 120;
    uint256 internal constant MIN_COVERAGE_BPS = 10_000; // 100%: every token unit backed 1:1
    uint64 internal constant FIRST_VALIDITY = 1 days;

    string[4] internal SYMBOLS = ["COTA", "tEUR", "tGBP", "tUSD"];
    uint256[4] internal RESERVES = [uint256(50_000e18), 1_000_000e18, 500_000e18, 2_000_000e18];

    function run() external {
        uint256 deployerKey = _deployerKey();
        address deployer = vm.addr(deployerKey);
        uint256 gestoraKey = Personas.key(Personas.GESTORA);
        address gestora = vm.addr(gestoraKey);
        string memory json = vm.readFile(_path());

        vm.startBroadcast(deployerKey);
        ReserveAttestor attestor = new ReserveAttestor(deployer, CONFIG_DELAY, MIN_COVERAGE_BPS);
        attestor.grantRole(attestor.ATTESTOR(), deployer);
        attestor.grantRole(attestor.ATTESTOR(), gestora); // demo "simular queda na custodia" button + service
        attestor.grantRole(attestor.RULE_MANAGER(), gestora);
        uint64 validUntil = uint64(block.timestamp) + FIRST_VALIDITY;
        for (uint256 i; i < 4; ++i) {
            address token = _token(json, SYMBOLS[i]);
            bytes32 reportHash =
                keccak256(abi.encodePacked("deploy-initial-report/", SYMBOLS[i], "/", vm.toString(RESERVES[i])));
            attestor.attest(token, RESERVES[i], reportHash, validUntil);
        }
        vm.stopBroadcast();

        // RULE_MANAGER (Gestora) schedules the switch on every token, keeping every other rule as it is.
        vm.startBroadcast(gestoraKey);
        for (uint256 i; i < 4; ++i) {
            RestrictedToken token = RestrictedToken(_token(json, SYMBOLS[i]));
            IRestrictedToken.Config memory cfg = token.config();
            cfg.reserveAttestor = address(attestor);
            token.scheduleConfig(cfg);
        }
        vm.stopBroadcast();

        vm.writeJson(vm.toString(address(attestor)), _path(), ".contracts.ReserveAttestor");
        console2.log("ReserveAttestor:", address(attestor));
        console2.log("Config change scheduled on 4 tokens. After 120 s run with --sig 'applyConfig()'.");
    }

    function applyConfig() external {
        string memory json = vm.readFile(_path());
        address attestor = vm.parseJsonAddress(json, ".contracts.ReserveAttestor");
        vm.startBroadcast(_deployerKey());
        for (uint256 i; i < 4; ++i) {
            RestrictedToken token = RestrictedToken(_token(json, SYMBOLS[i]));
            if (token.config().reserveAttestor != attestor) token.applyConfig();
            require(token.config().reserveAttestor == attestor, "token not wired to attestor");
        }
        vm.stopBroadcast();
        console2.log("All 4 tokens now consult ReserveAttestor", attestor);
    }

    function _deployerKey() internal view returns (uint256) {
        return block.chainid == 31337 ? ANVIL_KEY_0 : vm.envUint("DEPLOYER_PRIVATE_KEY");
    }

    function _path() internal view returns (string memory) {
        return string.concat(vm.projectRoot(), "/deployments/", vm.toString(block.chainid), ".json");
    }

    function _token(string memory json, string memory symbol) internal pure returns (address) {
        return vm.parseJsonAddress(json, string.concat(".contracts.", symbol));
    }
}
