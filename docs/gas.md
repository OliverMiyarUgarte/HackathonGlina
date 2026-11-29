# Custo de gás (H4)

Três fontes, da mais realista para a mais analítica:

1. **Recibos de transações reais** (anvil, mesmo bytecode que vai para a Base Sepolia), gerados por `npm run evidence` em `services/attestor`. Incluem os 21.000 da transação base e o calldata.
2. **`forge test --gas-report`**: estatística por função em todos os testes.
3. **`test/unit/reserve/GasBenchmark.t.sol`**: cada operação medida isolada, a frio, e comparada com um ERC-20 sem regras. Serve para isolar **quanto custam as regras**.

Compilador: solc 0.8.28, otimizador ligado (200 runs), EVM `cancun`.

## 1. Transações reais (gás total do recibo)

| Operação | Gás | Observação |
|---|---|---|
| Transferência aprovada (COTA, Ana → Bruno, destinatário já com saldo) | **54.504** | 8 regras + atualização de saldos |
| Emissão (`mint` 1 tEUR para a Tesouraria) | **108.923** | regras do destinatário + `checkMint` no atestador + início da carência |
| Atestação de lastro (`attest`) | **132.208** | nova entrada no histórico (4 slots) + evento |
| Atestação que **pausa** a emissão | **153.873** | + flag `mintingHalted` + evento `MintingHalted` |
| Atestação que **retoma** a emissão | **131.959** | limpa o flag (reembolso de storage) |
| `approve` | 46.419 | ERC-20 padrão |
| `pause` | 29.949 | |
| **Transferência bloqueada** (revert), por regra: | | pago por quem tenta; nada muda de estado |
| · pausa (`TokenPaused`) | 44.203 | |
| · remetente sem cadastro ou revogado (`SenderNotApproved`) | 46.176 | |
| · remetente vencido (`SenderApprovalExpired`) | 46.246 | |
| · destinatário não aprovado (`RecipientNotApproved`) | 44.001 | |
| · destinatário vencido (`RecipientApprovalExpired`) | 46.308 | |
| · jurisdição (`JurisdictionNotAllowed`) | 46.310 | |
| · carência (`LockupActive`) | 44.692 | |
| · carência via `transferFrom` | 50.716 | + leitura e gasto da autorização |
| · limite de concentração (`ConcentrationLimitExceeded`) | 44.908 | |
| Emissão bloqueada por lastro (`MintingIsHalted`) | 54.920 | |
| Atestação por quem não tem papel (`AccessControlUnauthorizedAccount`) | 25.391 | barrada logo no início |

As transações bloqueadas da evidência são enviadas com limite fixo de 300.000 de gás (600.000 no aceite do mercado). O recibo cobra só o gás usado até o `revert`.

`createOffer`, `propose` e `accept` (mercado, Task 2) entram nesta tabela quando a Task 2 for integrada: `npm run evidence` gera as linhas M1–M11 automaticamente.

## 2. `forge test --gas-report` (execução, sem os 21.000 da transação)

| Contrato | Função | Mín. | Mediana | Máx. |
|---|---|---|---|---|
| ReserveAttestor | `attest` | 24.920¹ | 149.082 | 153.897 |
| ReserveAttestor | `checkMint` (view, chamada a cada emissão) | 2.690¹ | 11.944 | 12.065 |
| ReserveAttestor | `applyMinCoverage` | 23.439 | 37.543 | 37.543 |
| RestrictedToken | `checkTransfer` (view usada pela interface antes de assinar) | 20.042 | 22.359 | 22.387 |
| RestrictedToken | `applyConfig` | 23.455 | 54.498 | 116.501 |
| Implantação | `ReserveAttestor` | 1.165.574 gás, 5.576 bytes | | |
| Implantação | `RestrictedToken` (cada um dos 4) | 2.533.762 gás, 13.622 bytes | | |

¹ O mínimo é o caminho que reverte cedo (sem papel ou sem atestação).

## 3. Quanto custam as regras

`GasBenchmark.t.sol`, mesma operação a frio, mesmo estado:

| Operação | Gás de execução |
|---|---|
| `transfer` de um ERC-20 OpenZeppelin **sem regras** | 41.693 |
| `transfer` do `RestrictedToken` (8 regras) | 61.678 |
| **Custo das 8 regras** | **≈ 20.000 (+48%)** |
| `transferFrom` do `RestrictedToken` | 61.335 |
| Transferência bloqueada (`RecipientNotApproved`) | 48.941 |
| `checkTransfer` (só a checagem, view) | 31.652 |
| `mint` (regras + lastro + carência) | 77.295 |
| `checkMint` (view) | 19.099 |

De onde vêm os ~20 mil:

| Componente | Gás aprox. |
|---|---|
| 2 chamadas externas ao `IdentityRegistry` (remetente e destinatário): conta fria 2.600 + slot frio 2.100 + o resto da chamada | ~11.000 |
| jurisdição permitida (1 slot do mapping) | ~2.100 |
| `lockedUntil[from]` | ~2.100 |
| limite de concentração (`_maxBalancePerHolder`) | ~2.100 |
| flag de pausa | ~2.100 |

A emissão adiciona a chamada a `checkMint` (~12.000: histórico, flag, cobertura mínima) e a gravação da carência (~22.000 quando o slot é novo).

## 4. Custo em dinheiro

Preço do gás consultado em 28/11/2026 (`cast gas-price`): **Base mainnet 0,006 gwei** (base fee 0,005 gwei); Base Sepolia também 0,006 gwei, mas o ETH de teste não tem valor. Hipótese: **ETH = US$ 3.000** (ajuste a fórmula com a cotação do dia). Fórmula: `custo = gás × preço do gás × preço do ETH`.

| Operação | Gás | Custo L2 na Base mainnet |
|---|---|---|
| Transferência aprovada | 54.504 | ≈ US$ 0,0010 |
| Transferência bloqueada | ~46.000 | ≈ US$ 0,0008 |
| Emissão | 108.923 | ≈ US$ 0,0020 |
| Atestação | 132.208 | ≈ US$ 0,0024 |
| Implantar os 4 tokens + atestador | ~11,3 milhões | ≈ US$ 0,20 |

Na Base, cada transação também paga uma **taxa de dados para a L1** (pelo calldata publicado no Ethereum), que varia com o mercado da L1. Para transações pequenas como estas costuma ser da mesma ordem do custo L2. Ou seja, mesmo com folga, o custo por operação fica em **frações de centavo de dólar**. O serviço atestador, reatestando 4 tokens a cada 6 horas, custa algo como US$ 0,04 por dia.

## 5. Otimizações feitas e possíveis

Feitas:
- `checkMint` lê só a última atestação (sem laço) e reverte no primeiro motivo.
- `Math.mulDiv` evita overflow sem custo de checagem extra relevante.
- Flags de pausa e retomada emitem evento só na transição (não a cada atestação).

Possíveis, não feitas por custo/benefício na L2:
- Guardar só a última atestação e deixar o histórico nos eventos (economia de ~70 mil por `attest`). Não foi feito porque a interface congelada `IReserveAttestor` expõe `attestationAt(index)`.
- Empacotar `Investor` e as regras num slot e ler o registro uma vez só por transferência (Task 1). Ganho estimado de ~5 mil por transferência.
- `cache-array-length` em `_setActive` (Slither): irrelevante, roda só ao aplicar regra.

## Como reproduzir

```bash
cd contracts
forge test --gas-report --no-match-contract TokenInvariantsTest
forge test --match-contract GasBenchmarkTest -vv          # linhas "GAS|operacao|gas"
forge snapshot --no-match-contract TokenInvariantsTest    # gera .gas-snapshot para comparar entre commits
# recibos reais: anvil + DeployCore + DeployReserve (2 passos), depois
cd ../services/attestor && npm run evidence               # out/evidence-31337.json tem gasUsed de cada transação
```
