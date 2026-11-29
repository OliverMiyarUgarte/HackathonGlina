// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {IdentityRegistry} from "../src/IdentityRegistry.sol";
import {RestrictedToken} from "../src/RestrictedToken.sol";
import {IRestrictedToken} from "../src/interfaces/IRestrictedToken.sol";
import {MockReserveAttestor} from "../test/mocks/MockReserveAttestor.sol";
import {Personas} from "./Personas.sol";

/// @title DeployCore
/// @notice Deploys the registry and the 4 restricted tokens (with a mock attestor until Task 3 lands),
///         seeds every demo persona into its state and writes `deployments/<chainId>.json`.
///
///   Local:        anvil   (then)   forge script script/DeployCore.s.sol --rpc-url anvil --broadcast
///   Base Sepolia: forge script script/DeployCore.s.sol --rpc-url base_sepolia --broadcast --verify
///                 (uses DEPLOYER_PRIVATE_KEY from .env)
contract DeployCore is Script {
    /// @dev anvil's well-known account #0 (public test key).
    uint256 internal constant ANVIL_KEY_0 = 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80;

    uint64 internal constant CONFIG_DELAY = 120; // 2 minutes (approved for the demo)

    IdentityRegistry internal registry;
    MockReserveAttestor internal attestor;
    RestrictedToken internal cota;
    RestrictedToken internal teur;
    RestrictedToken internal tgbp;
    RestrictedToken internal tusd;

    address internal deployer;

    function run() external {
        bool local = block.chainid == 31337;
        uint256 deployerKey = local ? ANVIL_KEY_0 : vm.envUint("DEPLOYER_PRIVATE_KEY");
        deployer = vm.addr(deployerKey);
        uint256 gasPerPersona = vm.envOr("PERSONA_GAS_WEI", local ? uint256(10 ether) : uint256(0.002 ether));

        vm.startBroadcast(deployerKey);
        _deploy();
        _grantRoles(vm.addr(Personas.key(Personas.GESTORA)));
        _seed();
        for (uint256 i; i < Personas.COUNT; ++i) {
            payable(vm.addr(Personas.key(i))).transfer(gasPerPersona);
        }
        vm.stopBroadcast();

        _write();
    }

    function _deploy() internal {
        registry = new IdentityRegistry(deployer);
        attestor = new MockReserveAttestor();
        cota = new RestrictedToken("Cota Fundo Glina Teste", "COTA", registry, deployer, CONFIG_DELAY, _cfg(30 days, 10_000e18));
        teur = new RestrictedToken("Euro Tokenizado Teste", "tEUR", registry, deployer, CONFIG_DELAY, _cfg(7 days, 50_000e18));
        tgbp = new RestrictedToken("Libra Tokenizada Teste", "tGBP", registry, deployer, CONFIG_DELAY, _cfg(7 days, 50_000e18));
        tusd = new RestrictedToken("Dolar Tokenizado Teste", "tUSD", registry, deployer, CONFIG_DELAY, _cfg(7 days, 50_000e18));
    }

    function _cfg(uint64 lockup, uint256 limit) internal view returns (IRestrictedToken.Config memory) {
        bytes2[] memory j = new bytes2[](4);
        (j[0], j[1], j[2], j[3]) = (bytes2("BR"), bytes2("PT"), bytes2("ES"), bytes2("GB"));
        return IRestrictedToken.Config(lockup, limit, address(attestor), j);
    }

    function _grantRoles(address gestora) internal {
        bytes32 officer = registry.COMPLIANCE_OFFICER();
        registry.grantRole(officer, deployer);
        registry.grantRole(officer, gestora);
        RestrictedToken[4] memory tokens = [cota, teur, tgbp, tusd];
        for (uint256 i; i < 4; ++i) {
            RestrictedToken t = tokens[i];
            t.grantRole(t.ISSUER(), deployer);
            t.grantRole(t.ISSUER(), gestora);
            t.grantRole(t.RULE_MANAGER(), gestora);
            t.grantRole(t.PAUSER(), gestora);
        }
        // DEFAULT_ADMIN_ROLE stays with the (private) deployer, so the public Gestora key can't lock us out.
    }

    function _seed() internal {
        uint64 nowTs = uint64(block.timestamp);
        uint64 oneYear = nowTs + 365 days;
        uint64 longAgo = nowTs - 60 days; // acquired before the lock-up window: unlocked

        address ana = _p(Personas.ANA);
        address bruno = _p(Personas.BRUNO);
        address diego = _p(Personas.DIEGO);
        address elisa = _p(Personas.ELISA);
        address fabio = _p(Personas.FABIO);
        address gabriel = _p(Personas.GABRIEL);
        address treasury = _p(Personas.TESOURARIA);

        registry.approveInvestor(ana, "BR", oneYear);
        registry.approveInvestor(bruno, "PT", oneYear);
        registry.approveInvestor(diego, "BR", oneYear);
        registry.approveInvestor(elisa, "BR", oneYear);
        registry.approveInvestor(fabio, "US", oneYear);
        registry.approveInvestor(gabriel, "BR", oneYear);
        registry.approveInvestor(treasury, "BR", oneYear);
        // Carla: never registered.

        // Ana: unlocked balances in every asset.
        cota.migrateHolding(ana, 1_000e18, longAgo);
        teur.migrateHolding(ana, 100e18, longAgo);
        tgbp.migrateHolding(ana, 50e18, longAgo);
        tusd.migrateHolding(ana, 200e18, longAgo);

        // Bruno: 9,500 of the 10,000 COTA limit; tUSD to buy in the market.
        cota.migrateHolding(bruno, 9_500e18, longAgo);
        tusd.migrateHolding(bruno, 1_000e18, longAgo);

        // Diego: holds COTA, then approval revoked.
        cota.migrateHolding(diego, 200e18, longAgo);
        registry.suspendInvestor(diego);

        // Elisa: fresh primary issuance -> in lock-up (30 days COTA, 7 days tEUR).
        cota.mint(elisa, 300e18);
        teur.mint(elisa, 50e18);

        // Gabriel: holds COTA, then verification expired yesterday.
        cota.migrateHolding(gabriel, 100e18, longAgo);
        registry.approveInvestor(gabriel, "BR", nowTs - 1 days);

        // Fabio: approved but jurisdiction US is not allowed in any token -> holds nothing.
    }

    function _p(uint256 i) internal pure returns (address) {
        return vm.addr(Personas.key(i));
    }

    function _write() internal {
        string memory c = "contracts";
        vm.serializeAddress(c, "IdentityRegistry", address(registry));
        vm.serializeAddress(c, "ReserveAttestor", address(attestor));
        vm.serializeAddress(c, "COTA", address(cota));
        vm.serializeAddress(c, "tEUR", address(teur));
        vm.serializeAddress(c, "tGBP", address(tgbp));
        string memory contractsJson = vm.serializeAddress(c, "tUSD", address(tusd));

        string memory personasJson;
        for (uint256 i; i < Personas.COUNT; ++i) {
            string memory p = Personas.name(i);
            vm.serializeAddress(p, "address", vm.addr(Personas.key(i)));
            vm.serializeBytes32(p, "privateKey", bytes32(Personas.key(i)));
            string memory one = vm.serializeString(p, "scenario", Personas.scenario(i));
            personasJson = vm.serializeString("personas", p, one);
        }

        string memory root = "root";
        vm.serializeUint(root, "chainId", block.chainid);
        vm.serializeUint(root, "deployedAtBlock", block.number);
        vm.serializeUint(root, "configDelay", CONFIG_DELAY);
        vm.serializeAddress(root, "deployer", deployer);
        vm.serializeString(root, "contracts", contractsJson);
        string memory out = vm.serializeString(root, "personas", personasJson);

        string memory path = string.concat(vm.projectRoot(), "/deployments/", vm.toString(block.chainid), ".json");
        vm.writeJson(out, path);
        console2.log("Deployment written to", path);
    }
}
