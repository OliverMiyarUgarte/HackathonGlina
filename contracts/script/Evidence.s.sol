// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IRestrictedToken} from "../src/interfaces/IRestrictedToken.sol";
import {IIdentityRegistry} from "../src/interfaces/IIdentityRegistry.sol";
import {IReserveAttestor} from "../src/interfaces/IReserveAttestor.sol";
import {ISecondaryMarket} from "../src/interfaces/ISecondaryMarket.sol";
import {IFxOracle} from "../src/interfaces/IFxOracle.sol";
import {Personas} from "./Personas.sol";

/// @title Evidence (R5)
/// @notice Sends a fixed list of APPROVED and BLOCKED operations, so both appear on the explorer.
///         Every rule is blocked at least once; blocked transactions are sent with a fixed gas limit so they land
///         on-chain as failed transactions instead of being rejected by gas estimation.
///
///         Forge stops broadcasting at the first failed transaction, so each blocked operation is its own run:
///           setup()            approved operations + the state the blocked ones need (one tx per labelled step)
///           blocked(i)         the i-th blocked operation (exactly one failing tx)
///           restore()          puts the demo back (re-approve buyer, unpause, healthy attestation, top-up)
///         `services/attestor` runs all of it (`npm run evidence`) and writes docs/evidencias.md from the receipts.
///
///         Before a blocked tx is sent, the local simulation must fail with the expected custom error, otherwise the
///         script aborts and nothing is broadcast. Every broadcast tx is preceded by one
///         `EVIDENCE|id|expected|rule|description` log line, in order; the runner zips them with the tx hashes.
///         Only public demo persona keys are used. Market steps run only once Task 2's market is in deployments.
contract Evidence is Script {
    uint256 internal constant BLOCKED_GAS = 300_000;
    uint256 internal constant BLOCKED_GAS_MARKET = 600_000;

    struct Ctx {
        IIdentityRegistry registry;
        IReserveAttestor attestor;
        IRestrictedToken cota;
        IRestrictedToken teur;
        IRestrictedToken tgbp;
        IRestrictedToken tusd;
        ISecondaryMarket market; // address(0) until Task 2 merges
        IFxOracle oracle;
    }

    struct Blocked {
        uint256 key;
        address target;
        bytes data;
        bytes4 expected;
        uint256 gas;
        string id;
        string rule;
        string description;
    }

    // ================================================================ entry points

    function setup() external {
        Ctx memory c = _ctx();
        uint256 ana = Personas.key(Personas.ANA);
        uint256 bruno = Personas.key(Personas.BRUNO);
        uint256 elisa = Personas.key(Personas.ELISA);
        uint256 gestora = Personas.key(Personas.GESTORA);

        _ok(
            ana,
            address(c.cota),
            abi.encodeCall(IERC20.transfer, (_p(Personas.BRUNO), 10e18)),
            "A1",
            unicode"Transferência aprovada: Ana envia 10 COTA para Bruno"
        );
        _ok(
            gestora,
            address(c.attestor),
            abi.encodeCall(
                IReserveAttestor.attest,
                (address(c.teur), 1_000_000e18, keccak256("evidence/teur/healthy"), uint64(block.timestamp + 1 days))
            ),
            "A2",
            unicode"Atestação de lastro saudável (tEUR, 1.000.000)"
        );
        _ok(
            gestora,
            address(c.teur),
            abi.encodeCall(IRestrictedToken.mint, (_p(Personas.TESOURARIA), 1e18)),
            "A3",
            unicode"Emissão aprovada: 1 tEUR para a Tesouraria (lastro válido)"
        );
        _ok(
            gestora,
            address(c.tgbp),
            abi.encodeCall(IRestrictedToken.pause, ()),
            "P1",
            "Preparo: Gestora pausa o tGBP (para mostrar TokenPaused)"
        );
        _ok(
            elisa,
            address(c.cota),
            abi.encodeCall(IERC20.approve, (_p(Personas.ANA), 10e18)),
            "P2",
            "Preparo: Elisa autoriza Ana a movimentar 10 COTA (para testar transferFrom)"
        );

        if (address(c.market) != address(0)) {
            _ok(
                gestora,
                address(c.oracle),
                abi.encodeCall(IFxOracle.setQuote, (address(c.teur), address(c.tusd), 1.08e18)),
                "M1",
                unicode"Cotação de tela publicada: 1 tEUR = 1,0800 tUSD"
            );
            _ok(
                ana,
                address(c.teur),
                abi.encodeCall(IERC20.approve, (address(c.market), 30e18)),
                "M2",
                "Ana autoriza o mercado a liquidar 30 tEUR"
            );
            bytes memory ret = _ok(
                ana,
                address(c.market),
                abi.encodeCall(
                    ISecondaryMarket.createOffer,
                    (address(c.teur), address(c.tusd), 30e18, uint64(block.timestamp + 1 days))
                ),
                "M3",
                "Oferta: Ana vende 30 tEUR, recebe em tUSD"
            );
            uint256 offerId = abi.decode(ret, (uint256));
            _ok(
                bruno,
                address(c.tusd),
                abi.encodeCall(IERC20.approve, (address(c.market), 32.1e18)),
                "M4",
                "Bruno autoriza o mercado a cobrar 32,10 tUSD"
            );
            ret = _ok(
                bruno,
                address(c.market),
                abi.encodeCall(ISecondaryMarket.propose, (offerId, 1.07e18, uint64(block.timestamp + 1 days))),
                "M5",
                "Proposta: Bruno paga 1,0700 tUSD por tEUR"
            );
            uint256 proposalId = abi.decode(ret, (uint256));
            _ok(
                ana,
                address(c.market),
                abi.encodeCall(ISecondaryMarket.accept, (offerId, proposalId)),
                "M6",
                unicode"Negociação aprovada: Ana aceita, liquidação atômica das duas pernas + taxa"
            );

            // Second offer for the "buyer revoked between proposal and accept" case.
            _ok(
                ana,
                address(c.teur),
                abi.encodeCall(IERC20.approve, (address(c.market), 10e18)),
                "M7",
                "Ana autoriza o mercado a liquidar 10 tEUR (segunda oferta)"
            );
            ret = _ok(
                ana,
                address(c.market),
                abi.encodeCall(
                    ISecondaryMarket.createOffer,
                    (address(c.teur), address(c.tusd), 10e18, uint64(block.timestamp + 1 days))
                ),
                "M8",
                "Segunda oferta: Ana vende 10 tEUR"
            );
            offerId = abi.decode(ret, (uint256));
            _ok(
                bruno,
                address(c.tusd),
                abi.encodeCall(IERC20.approve, (address(c.market), 10.7e18)),
                "M9",
                "Bruno autoriza o mercado a cobrar 10,70 tUSD"
            );
            _ok(
                bruno,
                address(c.market),
                abi.encodeCall(ISecondaryMarket.propose, (offerId, 1.07e18, uint64(block.timestamp + 1 days))),
                "M10",
                unicode"Bruno propõe na segunda oferta (ainda aprovado)"
            );
            // Bruno's approval is revoked inside blocked(13), right before the accept, so he stays approved
            // for B10 (the concentration case needs an approved recipient near the limit).
        }

        // Last: custody drops to 50% of tEUR supply -> minting halted.
        uint256 half = c.teur.totalSupply() / 2;
        _ok(
            gestora,
            address(c.attestor),
            abi.encodeCall(
                IReserveAttestor.attest,
                (address(c.teur), half, keccak256("evidence/teur/drop"), uint64(block.timestamp + 1 days))
            ),
            "H1",
            unicode"Atestação com queda na custódia (50% do emitido): emissão de tEUR pausada automaticamente"
        );
        require(c.attestor.mintingHalted(address(c.teur)), "expected minting halted");
    }

    function blockedCount() external {
        uint256 n = _blockedCount(_ctx());
        console2.log(string.concat("COUNT|", vm.toString(n)));
    }

    function blocked(uint256 i) external {
        Ctx memory c = _ctx();
        require(i < _blockedCount(c), "index out of range");
        if (i == 13) {
            _ok(
                Personas.key(Personas.GESTORA),
                address(c.registry),
                abi.encodeCall(IIdentityRegistry.suspendInvestor, (_p(Personas.BRUNO))),
                "M11",
                unicode"Preparo: Gestora revoga a aprovação de Bruno antes do aceite"
            );
        }
        Blocked memory b = _blocked(c, i);
        _label(b.id, "bloqueada", b.rule, b.description);
        vm.broadcast(b.key);
        (bool success, bytes memory ret) = b.target.call{gas: b.gas}(b.data);
        require(!success, string.concat(b.id, ": expected the operation to be blocked"));
        require(ret.length >= 4 && bytes4(ret) == b.expected, string.concat(b.id, ": blocked with an unexpected error"));
    }

    function restore() external {
        Ctx memory c = _ctx();
        uint256 gestora = Personas.key(Personas.GESTORA);
        _ok(
            gestora,
            address(c.tgbp),
            abi.encodeCall(IRestrictedToken.unpause, ()),
            "R1",
            unicode"Restauração: Gestora retoma o tGBP"
        );
        _ok(
            gestora,
            address(c.attestor),
            abi.encodeCall(
                IReserveAttestor.attest,
                (address(c.teur), 1_000_000e18, keccak256("evidence/teur/restored"), uint64(block.timestamp + 1 days))
            ),
            "R2",
            unicode"Custódia restabelecida: emissão de tEUR retomada (MintingResumed)"
        );
        if (address(c.market) != address(0)) {
            _ok(
                gestora,
                address(c.registry),
                abi.encodeCall(
                    IIdentityRegistry.approveInvestor,
                    (_p(Personas.BRUNO), bytes2("PT"), uint64(block.timestamp + 365 days))
                ),
                "R3",
                unicode"Restauração: Bruno aprovado novamente"
            );
            uint256 offerId = c.market.offerCount();
            ISecondaryMarket.Offer memory o = c.market.getOffer(offerId);
            if (o.seller == _p(Personas.ANA) && c.market.offerStatus(offerId) == ISecondaryMarket.OfferStatus.Open) {
                _ok(
                    Personas.key(Personas.ANA),
                    address(c.market),
                    abi.encodeCall(ISecondaryMarket.cancelOffer, (offerId)),
                    "R4",
                    unicode"Restauração: Ana cancela a segunda oferta"
                );
            }
            // Top Ana's tEUR back up as a legacy holding (no new lock-up), so the demo can be replayed.
            _ok(
                gestora,
                address(c.teur),
                abi.encodeCall(
                    IRestrictedToken.migrateHolding, (_p(Personas.ANA), 30e18, uint64(block.timestamp - 30 days))
                ),
                "R5",
                unicode"Restauração: reposição de 30 tEUR para Ana (sem nova carência)"
            );
        }
    }

    // ================================================================ blocked operations (fixed list)

    function _blockedCount(Ctx memory c) internal view returns (uint256) {
        return address(c.market) == address(0) ? 13 : 14;
    }

    function _blocked(Ctx memory c, uint256 i) internal view returns (Blocked memory b) {
        address ana = _p(Personas.ANA);
        uint256 anaKey = Personas.key(Personas.ANA);
        uint256 carlaKey = Personas.key(Personas.CARLA);
        b.gas = BLOCKED_GAS;
        if (i == 0) {
            (b.key, b.target, b.expected) = (anaKey, address(c.tgbp), IRestrictedToken.TokenPaused.selector);
            b.data = abi.encodeCall(IERC20.transfer, (_p(Personas.BRUNO), 1e18));
            (b.id, b.rule, b.description) = ("B0", "0 Pausa (TokenPaused)", "Ana envia tGBP com o ativo pausado");
        } else if (i == 1) {
            (b.key, b.target, b.expected) = (carlaKey, address(c.cota), IRestrictedToken.SenderNotApproved.selector);
            b.data = abi.encodeCall(IERC20.transfer, (ana, 1e18));
            (b.id, b.rule, b.description) =
            ("B1", "1 Remetente aprovado (SenderNotApproved)", "Carla (sem cadastro) envia COTA");
        } else if (i == 2) {
            (b.key, b.target, b.expected) =
            (Personas.key(Personas.DIEGO), address(c.cota), IRestrictedToken.SenderNotApproved.selector);
            b.data = abi.encodeCall(IERC20.transfer, (ana, 1e18));
            (b.id, b.rule, b.description) =
            ("B2", "1 Remetente aprovado (SenderNotApproved)", unicode"Diego (aprovação revogada) envia COTA");
        } else if (i == 3) {
            (b.key, b.target, b.expected) =
            (Personas.key(Personas.GABRIEL), address(c.cota), IRestrictedToken.SenderApprovalExpired.selector);
            b.data = abi.encodeCall(IERC20.transfer, (ana, 1e18));
            (b.id, b.rule, b.description) =
            ("B3", unicode"2 Cadastro do remetente válido (SenderApprovalExpired)", unicode"Gabriel (verificação vencida) envia COTA");
        } else if (i == 4) {
            (b.key, b.target, b.expected) = (anaKey, address(c.cota), IRestrictedToken.RecipientNotApproved.selector);
            b.data = abi.encodeCall(IERC20.transfer, (_p(Personas.CARLA), 1e18));
            (b.id, b.rule, b.description) =
            ("B4", unicode"3 Destinatário aprovado (RecipientNotApproved)", "Ana envia COTA para Carla (sem cadastro)");
        } else if (i == 5) {
            (b.key, b.target, b.expected) = (anaKey, address(c.cota), IRestrictedToken.RecipientNotApproved.selector);
            b.data = abi.encodeCall(IERC20.transfer, (_p(Personas.DIEGO), 1e18));
            (b.id, b.rule, b.description) =
            ("B5", unicode"3 Destinatário aprovado (RecipientNotApproved)", "Ana envia COTA para Diego (revogado)");
        } else if (i == 6) {
            (b.key, b.target, b.expected) =
            (anaKey, address(c.cota), IRestrictedToken.RecipientApprovalExpired.selector);
            b.data = abi.encodeCall(IERC20.transfer, (_p(Personas.GABRIEL), 1e18));
            (b.id, b.rule, b.description) =
            (
                "B6",
                unicode"4 Cadastro do destinatário válido (RecipientApprovalExpired)",
                "Ana envia COTA para Gabriel (vencido)"
            );
        } else if (i == 7) {
            (b.key, b.target, b.expected) = (anaKey, address(c.cota), IRestrictedToken.JurisdictionNotAllowed.selector);
            b.data = abi.encodeCall(IERC20.transfer, (_p(Personas.FABIO), 1e18));
            (b.id, b.rule, b.description) =
            ("B7", unicode"5 Jurisdição (JurisdictionNotAllowed)", unicode"Ana envia COTA para Fábio (US, não permitida)");
        } else if (i == 8) {
            (b.key, b.target, b.expected) =
            (Personas.key(Personas.ELISA), address(c.cota), IRestrictedToken.LockupActive.selector);
            b.data = abi.encodeCall(IERC20.transfer, (ana, 1e18));
            (b.id, b.rule, b.description) =
            ("B8", unicode"6 Carência (LockupActive)", unicode"Elisa envia COTA durante a carência de 30 dias");
        } else if (i == 9) {
            (b.key, b.target, b.expected) = (anaKey, address(c.cota), IRestrictedToken.LockupActive.selector);
            b.data = abi.encodeCall(IERC20.transferFrom, (_p(Personas.ELISA), ana, 1e18));
            (b.id, b.rule, b.description) =
            (
                "B9",
                unicode"6 Carência via transferFrom (LockupActive)",
                unicode"Ana usa a autorização de Elisa (transferFrom): mesma regra, não contornável"
            );
        } else if (i == 10) {
            address bruno = _p(Personas.BRUNO);
            uint256 room = 10_000e18 - c.cota.balanceOf(bruno); // COTA limit per holder (DeployCore)
            (b.key, b.target, b.expected) =
            (anaKey, address(c.cota), IRestrictedToken.ConcentrationLimitExceeded.selector);
            b.data = abi.encodeCall(IERC20.transfer, (bruno, room + 1e18));
            (b.id, b.rule, b.description) =
            (
                "B10",
                unicode"7 Limite de concentração (ConcentrationLimitExceeded)",
                unicode"Ana envia para Bruno 1 COTA além do limite de 10.000"
            );
        } else if (i == 11) {
            (b.key, b.target, b.expected) =
            (Personas.key(Personas.GESTORA), address(c.teur), IReserveAttestor.MintingIsHalted.selector);
            b.data = abi.encodeCall(IRestrictedToken.mint, (_p(Personas.TESOURARIA), 1e18));
            (b.id, b.rule, b.description) =
            ("B11", "Lastro (MintingIsHalted)", unicode"Gestora tenta emitir tEUR com a emissão pausada por falta de lastro");
        } else if (i == 12) {
            (b.key, b.target, b.expected) =
            (carlaKey, address(c.attestor), IAccessControl.AccessControlUnauthorizedAccount.selector);
            b.data = abi.encodeCall(
                IReserveAttestor.attest,
                (address(c.teur), type(uint128).max, keccak256("forged"), uint64(block.timestamp + 1 days))
            );
            (b.id, b.rule, b.description) =
            ("B12", unicode"Papéis (AccessControlUnauthorizedAccount)", unicode"Carla (sem papel) tenta publicar uma atestação falsa");
        } else {
            (b.key, b.target, b.expected) = (anaKey, address(c.market), IRestrictedToken.RecipientNotApproved.selector);
            b.data = abi.encodeCall(ISecondaryMarket.accept, (c.market.offerCount(), c.market.proposalCount()));
            b.gas = BLOCKED_GAS_MARKET;
            (b.id, b.rule, b.description) =
            (
                "B13",
                unicode"Revalidação no aceite (RecipientNotApproved)",
                unicode"Ana aceita a proposta de Bruno, revogado depois de propor: liquidação revertida, saldos intactos"
            );
        }
    }

    // ================================================================ helpers

    /// @dev One labelled, broadcast, must-succeed transaction.
    function _ok(uint256 key, address target, bytes memory data, string memory id, string memory description)
        internal
        returns (bytes memory ret)
    {
        _label(id, "aprovada", "-", description);
        vm.broadcast(key);
        bool success;
        (success, ret) = target.call(data);
        if (!success) {
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }
    }

    function _label(string memory id, string memory expected, string memory rule, string memory description)
        internal
        pure
    {
        console2.log(string.concat("EVIDENCE|", id, "|", expected, "|", rule, "|", description));
    }

    function _ctx() internal view returns (Ctx memory c) {
        string memory path = string.concat(vm.projectRoot(), "/deployments/", vm.toString(block.chainid), ".json");
        string memory json = vm.readFile(path);
        c.registry = IIdentityRegistry(vm.parseJsonAddress(json, ".contracts.IdentityRegistry"));
        c.attestor = IReserveAttestor(vm.parseJsonAddress(json, ".contracts.ReserveAttestor"));
        c.cota = IRestrictedToken(vm.parseJsonAddress(json, ".contracts.COTA"));
        c.teur = IRestrictedToken(vm.parseJsonAddress(json, ".contracts.tEUR"));
        c.tgbp = IRestrictedToken(vm.parseJsonAddress(json, ".contracts.tGBP"));
        c.tusd = IRestrictedToken(vm.parseJsonAddress(json, ".contracts.tUSD"));
        if (vm.keyExistsJson(json, ".contracts.SecondaryMarket")) {
            c.market = ISecondaryMarket(vm.parseJsonAddress(json, ".contracts.SecondaryMarket"));
            c.oracle = IFxOracle(vm.parseJsonAddress(json, ".contracts.FxOracle"));
        }
        require(c.cota.config().reserveAttestor == address(c.attestor), "run DeployReserve (both steps) first");
    }

    function _p(uint256 i) internal pure returns (address) {
        return vm.addr(Personas.key(i));
    }
}
