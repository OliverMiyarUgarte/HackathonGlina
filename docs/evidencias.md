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
Gerado por `npm run evidence` em 2026-11-29 12:47 UTC, rede 84532.

| # | Operacao | Resultado esperado | Resultado on-chain | Regra acionada | Transacao |
|---|---|---|---|---|---|
| A1 | Transferencia aprovada: Ana envia 10 COTA para Bruno | aprovada | sucesso | - | [0xff192003…](https://sepolia.basescan.org/tx/0xff1920033e1c78578ffe88d82ebbc30234a848f0636308bfca805e0494f4ff74) |
| A2 | Atestacao de lastro saudavel (tEUR, 1.000.000) | aprovada | sucesso | - | [0xaf8284c2…](https://sepolia.basescan.org/tx/0xaf8284c2ca11982dca4f8cc20b13a9d32e53cf542bde580e715a18651f17d5fe) |
| A3 | Emissao aprovada: 1 tEUR para a Tesouraria (lastro valido) | aprovada | sucesso | - | [0x64936f96…](https://sepolia.basescan.org/tx/0x64936f96954b66a24f4e02cf6ea1361c312eac80937b0d9c2729a00feb658af9) |
| P1 | Preparo: Gestora pausa o tGBP (para mostrar TokenPaused) | aprovada | sucesso | - | [0x847037dd…](https://sepolia.basescan.org/tx/0x847037dd62359e3c776f0e7aa2afc526d239995a51507926e123470af8d9e24e) |
| P2 | Preparo: Elisa autoriza Ana a movimentar 10 COTA (para testar transferFrom) | aprovada | sucesso | - | [0x27ab14a0…](https://sepolia.basescan.org/tx/0x27ab14a09ac9cd2043957f7e45e57b01e51832e84755ed3ae95e17db3639647d) |
| M1 | Cotacao de tela publicada: 1 tEUR = 1,0800 tUSD | aprovada | sucesso | - | [0x86f6b9f0…](https://sepolia.basescan.org/tx/0x86f6b9f0a45ff23bcaf052adbdf876987d4d986a38a02980a68e919e541df196) |
| M2 | Ana autoriza o mercado a liquidar 30 tEUR | aprovada | sucesso | - | [0x41935d4d…](https://sepolia.basescan.org/tx/0x41935d4d961687e92bdd561b874f2e66b8422cf8e80f61a322bc50cc85ffc090) |
| M3 | Oferta: Ana vende 30 tEUR, recebe em tUSD | aprovada | sucesso | - | [0x5c6402a1…](https://sepolia.basescan.org/tx/0x5c6402a199dd46efb5983647a95217c76b7a13bf7e2ae7cdb84eeeb77b7fc5c3) |
| M4 | Bruno autoriza o mercado a cobrar 32,10 tUSD | aprovada | sucesso | - | [0x971b4764…](https://sepolia.basescan.org/tx/0x971b47642cd3958fb1e2b12052290f414f9dc1b9e727ab4d516a2870eda0bac9) |
| M5 | Proposta: Bruno paga 1,0700 tUSD por tEUR | aprovada | sucesso | - | [0x25212bae…](https://sepolia.basescan.org/tx/0x25212bae080243bef49d0d7d4582c2c4898606d7a46d69829d076180219edd2f) |
| M6 | Negociacao aprovada: Ana aceita, liquidacao atomica das duas pernas + taxa | aprovada | sucesso | - | [0x5616b145…](https://sepolia.basescan.org/tx/0x5616b145ead905abc758f4c2d07b8dab77994986de395f780219c19c2eed2a43) |
| M7 | Ana autoriza o mercado a liquidar 10 tEUR (segunda oferta) | aprovada | sucesso | - | [0x96a6dcb0…](https://sepolia.basescan.org/tx/0x96a6dcb03bd42be6225f0495a34761c3df335d7c3b09b1c25e8bb7ba4d739ac9) |
| M8 | Segunda oferta: Ana vende 10 tEUR | aprovada | sucesso | - | [0xe0b39914…](https://sepolia.basescan.org/tx/0xe0b39914c73e6aaf2da8e3ed03ac875fe9321e55aa4b47acc0a928651f27d031) |
| M9 | Bruno autoriza o mercado a cobrar 10,70 tUSD | aprovada | sucesso | - | [0xb0afad7f…](https://sepolia.basescan.org/tx/0xb0afad7f9e682050f37becc8a4ee2ab4b2b8d2fe6ce4f4531b86c8031fe6757c) |
| M10 | Bruno propoe na segunda oferta (ainda aprovado) | aprovada | sucesso | - | [0x9139f39c…](https://sepolia.basescan.org/tx/0x9139f39cf19306d9a25bfa5c5e7669d41fe32f8d3cc85c46461689e6c54aa910) |
| H1 | Atestacao com queda na custodia (50% do emitido): emissao de tEUR pausada automaticamente | aprovada | sucesso | - | [0x6f250c40…](https://sepolia.basescan.org/tx/0x6f250c40cccad23aaa8f4c8c8cc679743fe5137cd60683c3bb9aec7da2baa220) |
| B0 | Ana envia tGBP com o ativo pausado | bloqueada | falhou (revert) | 0 Pausa (TokenPaused) | [0xa81b07df…](https://sepolia.basescan.org/tx/0xa81b07dffb98587049a49700cd42a4e613ffa5f14fd696e8737c3a755616823e) |
| B1 | Carla (sem cadastro) envia COTA | bloqueada | falhou (revert) | 1 Remetente aprovado (SenderNotApproved) | [0xbc7aa4d6…](https://sepolia.basescan.org/tx/0xbc7aa4d640fc042dac1c7afbaca22c7e22237cccc44bd0af1ea4320acbad5ed5) |
| B2 | Diego (aprovacao revogada) envia COTA | bloqueada | falhou (revert) | 1 Remetente aprovado (SenderNotApproved) | [0x11b474cb…](https://sepolia.basescan.org/tx/0x11b474cbc8c03eb9e459abfa8d073a1ea559a957baaba753496b634268be0ef8) |
| B3 | Gabriel (verificacao vencida) envia COTA | bloqueada | falhou (revert) | 2 Cadastro do remetente valido (SenderApprovalExpired) | [0x2e229d7a…](https://sepolia.basescan.org/tx/0x2e229d7a484073ae180c1b2e97d74fc8974f0736c58118337aee1acbefec0cf4) |
| B4 | Ana envia COTA para Carla (sem cadastro) | bloqueada | falhou (revert) | 3 Destinatario aprovado (RecipientNotApproved) | [0xd7248b24…](https://sepolia.basescan.org/tx/0xd7248b2464c2a0f82fe3989ca3c014347c9cd892ff6370bae8f054a5237cb4a1) |
| B5 | Ana envia COTA para Diego (revogado) | bloqueada | falhou (revert) | 3 Destinatario aprovado (RecipientNotApproved) | [0x77d2d67a…](https://sepolia.basescan.org/tx/0x77d2d67a139b0711b002b5d2286a696638f26ef7063d987df04e07c3945f2e7b) |
| B6 | Ana envia COTA para Gabriel (vencido) | bloqueada | falhou (revert) | 4 Cadastro do destinatario valido (RecipientApprovalExpired) | [0xafd14fd2…](https://sepolia.basescan.org/tx/0xafd14fd28590220f0a9f6e35b8df6b6427109681f7f79ed54d0f433d6c6df034) |
| B7 | Ana envia COTA para Fabio (US, nao permitida) | bloqueada | falhou (revert) | 5 Jurisdicao (JurisdictionNotAllowed) | [0x3964f622…](https://sepolia.basescan.org/tx/0x3964f622dd613e9ac0edbabed6e0b9f97e401d7ce50d8fbe648ff68f6d69cb2d) |
| B8 | Elisa envia COTA durante a carencia de 30 dias | bloqueada | falhou (revert) | 6 Carencia (LockupActive) | [0x6d577ef8…](https://sepolia.basescan.org/tx/0x6d577ef869fef7afbed6b7cf5256033f06a2b6122645ef24b675cf5321994f44) |
| B9 | Ana usa a autorizacao de Elisa (transferFrom): mesma regra, nao contornavel | bloqueada | falhou (revert) | 6 Carencia via transferFrom (LockupActive) | [0x7fc359c8…](https://sepolia.basescan.org/tx/0x7fc359c8551862dbd1e519ea2d0a8d1af3e35daa01610c9c48cd436d7d8bcebd) |
| B10 | Ana envia para Bruno 1 COTA alem do limite de 10.000 | bloqueada | falhou (revert) | 7 Limite de concentracao (ConcentrationLimitExceeded) | [0xa9888920…](https://sepolia.basescan.org/tx/0xa988892000b5fa22c1ee87a0c41c231f638e0283c61b48f1e4f9e6f8fed91a17) |
| B11 | Gestora tenta emitir tEUR com a emissao pausada por falta de lastro | bloqueada | falhou (revert) | Lastro (MintingIsHalted) | [0x592a2dcd…](https://sepolia.basescan.org/tx/0x592a2dcd55075d3540dba6ff5887a8db03f9871efb08c55a64d382f5869167dc) |
| B12 | Carla (sem papel) tenta publicar uma atestacao falsa | bloqueada | falhou (revert) | Papeis (AccessControlUnauthorizedAccount) | [0x7c11830a…](https://sepolia.basescan.org/tx/0x7c11830afadd96b339cb11ede0172a3ac1cec017060addc394a81cf6c58dfd4b) |
| M11 | Preparo: Gestora revoga a aprovacao de Bruno antes do aceite | aprovada | sucesso | - | [0xdf898f66…](https://sepolia.basescan.org/tx/0xdf898f661f6e850af43183f9e676530c1e8e342a0a21b89984db1882d18e0f77) |
| B13 | Ana aceita a proposta de Bruno, revogado depois de propor: liquidacao revertida, saldos intactos | bloqueada | falhou (revert) | Revalidacao no aceite (RecipientNotApproved) | [0xd8a6d6b4…](https://sepolia.basescan.org/tx/0xd8a6d6b445cf46576071e4474a786ec182bfd1513b9251862777838faa723162) |
| R1 | Restauracao: Gestora retoma o tGBP | aprovada | sucesso | - | [0x59e82f1e…](https://sepolia.basescan.org/tx/0x59e82f1e73f70053ebda7b01c9158ea494a4272a06577e805bed61d934cd4246) |
| R2 | Custodia restabelecida: emissao de tEUR retomada (MintingResumed) | aprovada | sucesso | - | [0x0b7f6a6f…](https://sepolia.basescan.org/tx/0x0b7f6a6f341cee8cdc57f7c7f4b859b8a7d7f3d7bd1f70b447a79f30008a03b7) |
| R3 | Restauracao: Bruno aprovado novamente | aprovada | sucesso | - | [0x8fc15e24…](https://sepolia.basescan.org/tx/0x8fc15e24c235d4722d099cb0a679de81fe90bb39172e48bcc554a7ca723b5c3f) |
| R4 | Restauracao: Ana cancela a segunda oferta | aprovada | sucesso | - | [0xaf4fa5c0…](https://sepolia.basescan.org/tx/0xaf4fa5c02ac260b23db2ab1775aa777da6eaed01e6814ff7a20cc208bc6601f5) |
| R5 | Restauracao: reposicao de 30 tEUR para Ana (sem nova carencia) | aprovada | sucesso | - | [0x73a29fc9…](https://sepolia.basescan.org/tx/0x73a29fc9e245e6a86cb7c92f6a6f62b9a628e82516428ade001434c5b3ed67db) |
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
