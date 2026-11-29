# Evidências on-chain (R5)

Uma lista fixa de operações **aprovadas e bloqueadas**, enviadas na Base Sepolia (chain id 84532) com as carteiras de teste da demo. Toda regra é bloqueada pelo menos uma vez. As bloqueadas vão com **limite de gás fixo** (300.000; 600.000 no aceite do mercado): assim passam pela estimativa da carteira e ficam registradas no explorador como **transação falha**, com o motivo decodificável. Nenhuma bloqueada altera saldo.

Fonte: `contracts/script/Evidence.s.sol`. Execução e tabela: `services/attestor/src/evidence.ts`.

## Como reproduzir

```bash
# pré-requisito: DeployCore + DeployReserve (os 2 passos) + DeployMarket na mesma rede
cd services/attestor && npm ci
RPC_URL=https://sepolia.base.org npm run evidence    # reescreve a tabela abaixo e out/evidence-84532.json
```

O runner faz 3 fases:
1. `setup()`: operações aprovadas e o preparo das bloqueadas. Exemplos de preparo: pausar o tGBP, revogar o comprador depois da proposta, atestar uma queda na custódia.
2. `blocked(i)`: uma rodada por operação bloqueada. Antes de enviar, a simulação local precisa falhar **com o erro esperado**; se não falhar, nada é enviado.
3. `restore()`: devolve a demo ao estado normal (retoma o tGBP, aprova Bruno de novo, atestação saudável, reposição de saldo).

Depois de cada transação, o runner confere o recibo (sucesso para aprovada, falha para bloqueada) e grava o link do Basescan.

## Tabela (Base Sepolia)

<!-- evidencias:inicio -->
**Pendente:** gerada na integração (qui 03/12), depois do deploy na Base Sepolia, com `RPC_URL=https://sepolia.base.org npm run evidence`.
<!-- evidencias:fim -->

## Lista de operações

| # | Operação | Esperado | Regra |
|---|---|---|---|
| A1 | Ana envia 10 COTA para Bruno | aprovada | — |
| A2 | Atestação de lastro saudável do tEUR | aprovada | — |
| A3 | Emissão de 1 tEUR para a Tesouraria | aprovada | — |
| P1, P2 | Preparo: pausa do tGBP; Elisa autoriza Ana (`approve`) | aprovada | — |
| M1–M6 | Cotação 1,08 → oferta de Ana (30 tEUR) → proposta de Bruno (1,07) → **aceite com liquidação atômica** | aprovada | — |
| M7–M11 | Segunda oferta e proposta de Bruno; depois a Gestora **revoga Bruno** | aprovada | — |
| H1 | Atestação com queda na custódia (50% do emitido): **emissão pausada automaticamente** | aprovada | — |
| B0 | Ana envia tGBP pausado | bloqueada | 0 `TokenPaused` |
| B1 | Carla (sem cadastro) envia COTA | bloqueada | 1 `SenderNotApproved` |
| B2 | Diego (revogado) envia COTA | bloqueada | 1 `SenderNotApproved` |
| B3 | Gabriel (verificação vencida) envia COTA | bloqueada | 2 `SenderApprovalExpired` |
| B4 | Ana → Carla | bloqueada | 3 `RecipientNotApproved` |
| B5 | Ana → Diego (revogado) | bloqueada | 3 `RecipientNotApproved` |
| B6 | Ana → Gabriel (vencido) | bloqueada | 4 `RecipientApprovalExpired` |
| B7 | Ana → Fábio (US) | bloqueada | 5 `JurisdictionNotAllowed` |
| B8 | Elisa envia na carência | bloqueada | 6 `LockupActive` |
| B9 | Ana usa a autorização de Elisa (`transferFrom`): a regra não é contornável | bloqueada | 6 `LockupActive` |
| B10 | Ana → Bruno, 1 COTA além do limite de 10.000 | bloqueada | 7 `ConcentrationLimitExceeded` |
| B11 | Gestora tenta emitir tEUR com a emissão pausada | bloqueada | lastro `MintingIsHalted` |
| B12 | Carla tenta publicar uma atestação falsa | bloqueada | papéis `AccessControlUnauthorizedAccount` |
| B13 | Ana aceita a proposta de Bruno, revogado depois de propor: **liquidação revertida, saldos intactos** | bloqueada | revalidação no aceite, `RecipientNotApproved` |
| R1–R5 | Restauração | aprovada | — |

As linhas M1–M11, B13, R3–R5 só rodam quando o endereço do mercado (Task 2) está em `deployments/84532.json`.

## Ensaio local (anvil, 28/11/2026)

Rodado com DeployCore + DeployReserve num anvil novo, antes da integração do mercado: **21 transações, 13 bloqueadas, todas com o resultado esperado**. Toda regra de transferência (0 a 7), a pausa de emissão por lastro e a atestação sem papel aparecem como transação falha. Gás de cada uma: `docs/gas.md`, seção 1.
