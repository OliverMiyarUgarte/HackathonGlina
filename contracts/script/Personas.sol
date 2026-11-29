// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title Demo personas (TESTNET ONLY).
/// @notice Deterministic private keys derived from public seeds. They are PUBLIC ON PURPOSE: the demo must run
///         in the browser with an embedded test wallet (Edital 9.2-A d). Never send real assets to them.
///         Names are UI labels only; on-chain each persona is just an address.
library Personas {
    uint256 internal constant COUNT = 9;

    function name(uint256 i) internal pure returns (string memory) {
        return [
            "Ana",
            "Bruno",
            "Carla",
            "Diego",
            "Elisa",
            "Fabio",
            "Gabriel",
            "Gestora",
            "Tesouraria"
        ][i];
    }

    /// @notice What the persona demonstrates (pt-BR, shown in the UI).
    function scenario(uint256 i) internal pure returns (string memory) {
        return [
            "Aprovada (BR), fora da carencia: caminho feliz e vendedora no mercado",
            "Aprovado (PT), perto do limite de concentracao de COTA: comprador no mercado",
            "Sem cadastro: nao pode receber nem enviar",
            "Aprovacao revogada (suspenso): precisa de nova aprovacao",
            "Aprovada (BR), em periodo de carencia",
            "Aprovado, mas de jurisdicao nao permitida (US)",
            "Cadastro vencido: precisa refazer a verificacao",
            "Gestora: aprova carteiras, muda regras, pausa, emite, publica cotacao e lastro",
            "Tesouraria da estrutura: recebe as taxas do mercado secundario"
        ][i];
    }

    function key(uint256 i) internal pure returns (uint256) {
        return uint256(keccak256(abi.encodePacked("hacklab-glina-d9/persona/", name(i))));
    }

    uint256 internal constant ANA = 0;
    uint256 internal constant BRUNO = 1;
    uint256 internal constant CARLA = 2;
    uint256 internal constant DIEGO = 3;
    uint256 internal constant ELISA = 4;
    uint256 internal constant FABIO = 5;
    uint256 internal constant GABRIEL = 6;
    uint256 internal constant GESTORA = 7;
    uint256 internal constant TESOURARIA = 8;
}
