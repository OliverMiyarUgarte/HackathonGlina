# Interface Web — D-9 "Transferência que só passa se puder"

Aplicação estática em React + TypeScript + Vite + viem (MIT) com carteiras de teste embutidas. Abre direto no navegador em aba anônima sem instalar nada, sem MetaMask e sem cadastro.

## Rodar localmente contra o anvil

1. Em um terminal, suba a rede local:
```bash
anvil
```

2. Em outro terminal, compile e publique os contratos em `contracts/`:
```bash
cd contracts
forge build
forge script script/DeployCore.s.sol --rpc-url anvil --broadcast
# Quando as tarefas 2 e 3 estiverem na branch, rode também:
# forge script script/DeployMarket.s.sol --rpc-url anvil --broadcast
# forge script script/DeployReserve.s.sol --rpc-url anvil --broadcast
```

3. Copie ABIs e endereços (e opcionalmente o resumo dos testes Foundry) e suba a interface:
```bash
cd app
npm install
npm run abi -- --tests
npm run dev
```

Abra `http://localhost:5173`. Por padrão em modo desenvolvimento a aplicação conecta em `http://127.0.0.1:8545` (chainId `31337`).

## Build para Base Sepolia (produção estática)

1. Garanta que `contracts/deployments/84532.json` foi gerado pelo deploy em Base Sepolia e copie para o app:
```bash
cd app
npm run abi -- --tests
```

2. Gere o build estático apontando para a Base Sepolia:
```bash
VITE_CHAIN_ID=84532 VITE_RPC_URL=https://sepolia.base.org npm run build
```

Os arquivos ficam em `app/dist/` e podem ser publicados diretamente em Vercel ou GitHub Pages (`base: './'` no `vite.config.ts`).

## Testes e licenças

```bash
cd app
npm test           # testes unitários (Vitest): tradutor de erros, contas do mercado e simulador
npm run build      # checagem de tipos (tsc) + bundle estático (Vite)
npm run licenses   # confirma que nenhuma dependência de produção usa licença copyleft
```

## Variáveis de ambiente opcionais (`app/.env.example`)

| Variável | Padrão | Uso |
|---|---|---|
| `VITE_CHAIN_ID` | `31337` em dev, `84532` em build se `84532.json` existir | Seleciona o arquivo de endereços em `src/generated/deployments/` |
| `VITE_RPC_URL` | `http://127.0.0.1:8545` (31337) ou `https://sepolia.base.org` (84532) | Endpoint JSON-RPC |

## Dados e carteiras

- Todas as personas (`Ana`, `Bruno`, `Carla`, `Diego`, `Elisa`, `Fábio`, `Gabriel`, `Gestora`, `Tesouraria`) são **fictícias** e usam chaves privadas de teste públicas apenas para a demonstração em testnet.
- Os nomes existem **somente na interface**; na blockchain há apenas endereço, status técnico, jurisdição (código de país) e validade da verificação.
