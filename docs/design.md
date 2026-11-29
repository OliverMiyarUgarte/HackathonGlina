# Desenho da solução — D-9 "Transferência que só passa se puder"

> Status: **rascunho para revisão da equipe**. Nada aqui é código ainda. Cada decisão marcada com **[DECIDIR]** precisa de um sim/não da equipe.
> Requisitos referenciados: `docs/desafio-D9.md` (R1–R9, H1–H6).

## 1. Visão geral

Dois tipos de ativo, **o mesmo contrato** com regras embutidas (`RestrictedToken`):

| Token | O que representa (fictício) | Onde aparece |
|---|---|---|
| `COTA` | cota tokenizada da estrutura de investimento | transferência direta entre clientes (R2) |
| `tEUR`, `tGBP`, `tUSD` | moedas tokenizadas | mercado secundário de câmbio (R3) |

Por que um contrato só: as regras ficam **dentro do próprio ativo** (`_update` do ERC-20, por onde passam `transfer`, `transferFrom`, `mint` e `burn`). Não existe caminho que movimente token sem passar pelas regras. O mercado secundário não guarda tokens: ele chama `transferFrom` nos próprios tokens, então **herda todas as regras automaticamente**.

```
                  ┌────────────────────┐
                  │  IdentityRegistry  │  endereço → {status, jurisdição, validade}
                  └─────────▲──────────┘  (sem dado pessoal)
                            │ consulta
 ┌──────────┐   ┌───────────┴──────────┐   ┌──────────────────┐
 │ FxOracle │   │   RestrictedToken    │◄──│ ReserveAttestor  │ atestações de lastro
 │ cotação  │   │ COTA/tEUR/tGBP/tUSD  │   │ (pausa emissão)  │
 └────▲─────┘   │ regras em _update()  │   └────────▲─────────┘
      │         └───────────▲──────────┘            │
      │                     │ transferFrom (2 pernas)│ serviço custodiante simulado
 ┌────┴─────────────────────┴──┐                    │ (script off-chain)
 │      SecondaryMarket        │
 │ oferta → proposta → aceite  │
 └─────────────────────────────┘
```

Contratos: `IdentityRegistry`, `RestrictedToken` (4 instâncias), `FxOracle`, `SecondaryMarket`, `ReserveAttestor`. Sem proxies/upgrade de código: o que muda são **parâmetros**, com limites e atraso (seção 6). Isso elimina uma classe inteira de ataques (troca de implementação) e é mais fácil de provar com testes.

## 2. Identidade sem dado pessoal (R8)

On-chain, por endereço, só isto:

```solidity
struct Investor {
    Status status;        // None | Approved | Suspended (revogado)
    bytes2 jurisdiction;  // código de país fictício ISO-3166 alfa-2, ex. "BR"
    uint64 validUntil;    // validade da verificação (KYC vence)
}
```

- Nome, CPF, documentos e selfie ficam **off-chain** com o verificador (fora do escopo; na demo, nem existem). A blockchain só sabe "este endereço pode / não pode".
- Os nomes das personas da demo (Ana, Bruno…) existem **apenas na interface**, como rótulos locais.
- Jurisdição é guardada como país (granularidade grossa), porque a regra precisa dela; sozinha não identifica ninguém.
- Quem escreve no registro: papel `COMPLIANCE_OFFICER`. Eventos `InvestorApproved / InvestorSuspended / InvestorUpdated` formam a trilha de auditoria.

## 3. Regras de transferência (R1) — e ordem de avaliação

Aplicadas a toda movimentação (`from → to`, `amount`). Emissão (`mint`) aplica as regras do destinatário; resgate (`burn`) aplica as do remetente.

| # | Regra | Parâmetro (por token) | Falha quando |
|---|---|---|---|
| 0 | **Pausa** | `paused` | token pausado pelo `PAUSER` |
| 1 | **Remetente aprovado** | — | `from` não está `Approved` |
| 2 | **Remetente com cadastro válido** | — | `block.timestamp > from.validUntil` |
| 3 | **Destinatário aprovado** | — | `to` não está `Approved` |
| 4 | **Destinatário com cadastro válido** | — | `block.timestamp > to.validUntil` |
| 5 | **Jurisdição** | `allowedJurisdiction[bytes2]` | jurisdição de `to` não permitida neste token |
| 6 | **Carência** | `lockupPeriod` (s) | `block.timestamp < lockedUntil[from]` |
| 7 | **Limite de concentração** | `maxBalancePerHolder` | `balanceOf(to) + amount > maxBalancePerHolder` |

Detalhes e fronteiras (o que os testes verificam):
- **Carência**: começa na **emissão primária** (`lockedUntil[to] = max(atual, now + lockupPeriod)`). Tokens comprados no secundário não reiniciam a carência. Liberado **no instante** `now == lockedUntil` (teste: `t-1` bloqueia, `t` passa, `t+1` passa).
- **Concentração**: limite absoluto por carteira, em unidades do token. `saldo + amount == limite` passa; `limite + 1 wei` bloqueia.
- **Validade**: `now == validUntil` passa; `validUntil + 1` bloqueia.
- **Ordem**: a regra de menor número que falhar é a do `revert`. Para a interface mostrar **todas** as falhas de uma vez, existe a view `checkTransfer(from, to, amount) → uint256 reasons` (bitmask). Ex.: carteira revogada **e** em carência → a tela mostra os dois motivos.

Cada falha é um *custom error* com os dados necessários para a mensagem:

```solidity
error TokenPaused();
error SenderNotApproved(address from);
error SenderApprovalExpired(address from, uint64 expiredAt);
error RecipientNotApproved(address to);
error RecipientApprovalExpired(address to, uint64 expiredAt);
error JurisdictionNotAllowed(address to, bytes2 jurisdiction);
error LockupActive(address from, uint64 unlocksAt);
error ConcentrationLimitExceeded(address to, uint256 resultingBalance, uint256 maxBalance);
```

## 4. Matriz de decisões e mensagens (R6)

A interface decodifica o erro e mostra **motivo + ação sugerida**. Antes de assinar, a interface chama `checkTransfer` e já avisa — o usuário não precisa nem tentar.

| Código | Entrada de exemplo | Mensagem (pt-BR) | Ação sugerida |
|---|---|---|---|
| `TokenPaused` | qualquer transferência com token pausado | "As operações com este ativo estão temporariamente suspensas pela gestora." | "Aguarde o aviso de retomada. Seu saldo não foi alterado." |
| `SenderNotApproved` | Carla (não cadastrada) envia | "Sua carteira ainda não está aprovada para operar este ativo." | "Conclua o cadastro e a verificação para liberar sua carteira." |
| `SenderApprovalExpired` | cadastro de Ana venceu | "Sua verificação venceu em {data}." | "Refaça a verificação para voltar a operar." |
| `RecipientNotApproved` | Ana → Carla | "A carteira de destino não está aprovada para receber este ativo." | "Peça para a pessoa concluir o cadastro, ou escolha outra carteira aprovada." |
| `RecipientNotApproved` (revogada) | Ana → Diego (suspenso) | "A carteira de destino precisa de nova aprovação." | "A pessoa deve procurar a gestora para revisar o cadastro." |
| `RecipientApprovalExpired` | destino com KYC vencido | "A verificação da carteira de destino venceu em {data}." | "A pessoa precisa refazer a verificação." |
| `JurisdictionNotAllowed` | Ana → Fábio (jurisdição "XX") | "Este ativo não pode ser enviado para investidores da jurisdição {país}." | "Escolha uma carteira de uma jurisdição permitida: {lista}." |
| `LockupActive` | Elisa envia 10 dias após a compra, carência 30 | "Este ativo ainda está em período de carência." | "Faltam {N} dias (liberação em {data})." |
| `ConcentrationLimitExceeded` | Bruno receberia 12.000 com limite 10.000 | "Com esta operação, a carteira de destino passaria do limite por pessoa." | "O máximo que ela pode receber agora é {limite − saldo}." |
| múltiplas | Diego (suspenso, em carência) envia | lista com todos os motivos do bitmask | uma ação por motivo |

Erros do mercado secundário seguem a mesma tabela (seção 5.4).

## 5. Mercado secundário de câmbio (R3)

### 5.1 Fluxo
1. **Oferta** (vendedor): "vendo 30 tEUR, recebo em tUSD, válida até {data}". Opcional: preço pedido de referência. O vendedor dá `approve` ao mercado (sem depósito/escrow).
2. **Proposta** (comprador): "pago 1,0700 tUSD por tEUR, válida até {data}". O comprador dá `approve` do tUSD.
3. **Aceite** (vendedor escolhe uma proposta) → **liquidação atômica** na mesma transação:
   - `tEUR.transferFrom(vendedor → comprador, 30)`
   - `tUSD.transferFrom(comprador → vendedor, valor − taxa)`
   - `tUSD.transferFrom(comprador → tesouraria, taxa)`
   Se qualquer perna falhar, **tudo** é revertido.
4. **Cancelamento** (vendedor cancela oferta; comprador retira proposta) e **expiração** (por tempo).

Sem escrow é deliberado: o mercado **nunca tem saldo**, então não precisa ser uma carteira "isenta" das regras, e as regras são aplicadas às duas partes reais no momento da liquidação. Contrapartida: se o vendedor gastar o saldo antes do aceite, a liquidação falha com mensagem clara ("o vendedor não tem mais saldo suficiente").

**[DECIDIR]** Só preenchimento total (oferta de 30 → proposta de 30). Mais simples de provar ("liquidada no máximo uma vez"). Preenchimento parcial fica como melhoria futura.

### 5.2 Estados

```
Oferta:    Open ──aceite──► Filled
             │──cancel────► Cancelled
             └──tempo──────► Expired (derivado: now > expiresAt)

Proposta:  Pending ──aceita──► Accepted
              │──retirada────► Withdrawn
              │──outra aceita/oferta fechada──► Void
              └──tempo──────► Expired
```
Estados finais nunca voltam. Histórico completo vem dos eventos (`OfferCreated`, `ProposalMade`, `ProposalWithdrawn`, `OfferCancelled`, `TradeSettled`), lidos pela interface e visíveis no explorador.

### 5.3 Revalidação no aceite
No aceite o contrato revalida **tudo de novo**: oferta `Open` e não expirada; proposta `Pending` e não expirada; cotação do oráculo recente; preço dentro da banda; e as regras dos dois tokens (via `transferFrom`). Caso do guia: B aprovado ao propor, revogado antes do aceite → `RecipientNotApproved` → "A carteira compradora precisa de nova aprovação", saldos intactos.

### 5.4 Erros do mercado
`OfferNotOpen`, `OfferExpired`, `ProposalNotPending`, `ProposalExpired`, `NotOfferOwner`, `SelfTrade`, `QuoteStale(updatedAt)`, `PriceOutOfBand(price, min, max)`, `InsufficientAllowance` — cada um com mensagem e ação, mesma tabela da seção 4.

## 6. Papéis e atualização segura das regras (H1, H3)

OpenZeppelin `AccessControl` (versão fixada).

| Papel | Pode | Na demo |
|---|---|---|
| `DEFAULT_ADMIN_ROLE` | conceder/revogar papéis | conta da gestora |
| `COMPLIANCE_OFFICER` | aprovar/suspender carteiras, jurisdição, validade | persona "Gestora" |
| `RULE_MANAGER` | **agendar** mudança de parâmetros | persona "Gestora" |
| `ISSUER` | emitir/resgatar | persona "Gestora" |
| `PAUSER` | pausar/retomar (imediato) | persona "Gestora" |
| `ORACLE` | publicar cotação de tela | script / persona |
| `ATTESTOR` | publicar atestação de lastro | serviço custodiante |

Mudança de regra (carência, limite, jurisdições, taxas, banda de preço):
1. `scheduleConfig(novo)` → evento `ConfigScheduled(novo, executavelEm)`.
2. Após `configDelay`, qualquer um chama `applyConfig()`.
3. `cancelConfig()` pelo admin antes de aplicar.
- **Limites rígidos no código** (não dá para configurar fora): carência ≤ 365 dias; taxa ≤ 1%; banda ≤ 10%; atraso ≥ valor mínimo.
- Pausa é imediata (emergência), retomada também.
- **[DECIDIR]** `configDelay` na demo: 2 minutos (para o avaliador ver o ciclo completo) — em produção seriam dias.

"Configurável por um gestor sem programar" (H1) = painel **Gestora** na interface: formulários para agendar/aplicar mudanças, aprovar/suspender carteiras, pausar, ver mudanças pendentes com contagem regressiva.

## 7. Regra econômica (R4, H5)

### 7.1 Componentes
- **Cotação de tela** `S`: publicada pelo `FxOracle` (fictícia), ex. 1 EUR = 1,0800 USD.
- **Spread de entrada da estrutura** `s_p`: quem compra moeda direto da estrutura paga `S × (1 + s_p)`. Ex.: 1,00%.
- **Penalidade de saída antecipada** `p(t)`: quem resgata antes do prazo recebe `S × (1 − p(t))`, com `p(t) = p_max × (dias restantes / prazo)`. Ex.: `p_max` = 3%, prazo 180 dias.
- **Taxa do secundário** `f`: a estrutura cobra sobre o valor da troca, paga pelo vendedor. Ex.: 0,25%.
- **Banda de preço**: o preço `P` aceito no secundário precisa estar em `[S × (1 − d_max), S × (1 + s_p)]`, com `d_max = p_max`. Abaixo disso, o secundário canibalizaria a entrada; acima, ninguém compraria dali.

### 7.2 Exemplo numérico (conta aberta)
Ana tem **30 tEUR**, faltam **90 de 180 dias** do prazo. `S = 1,0800`.

| | Conta | Resultado |
|---|---|---|
| Penalidade hoje | 3% × 90/180 | **1,50%** |
| **Resgatar** na estrutura | 30 × 1,0800 × (1 − 0,015) | **31,914 tUSD** |
| Bruno **comprar da estrutura** | 30 × 1,0800 × (1 + 0,01) | **32,724 tUSD** |
| Bruno propõe no secundário | P = 1,0700 (0,93% abaixo da tela) | 30 × 1,07 = **32,100 tUSD** |
| Taxa da estrutura (vendedor paga) | 32,100 × 0,25% | **0,08025 tUSD** |
| Ana recebe | 32,100 − 0,08025 | **32,01975 tUSD** |

- Ana ganha **+0,10575 tUSD** vendendo em vez de resgatar.
- Bruno economiza **0,624 tUSD** em relação a comprar da estrutura.
- A estrutura ganha **0,08025 tUSD** de taxa **e não perde o ativo sob custódia** (não há resgate, nem desmontagem de posição de câmbio).
- Banda em vigor: `[1,0476 ; 1,0908]` → 1,0700 está dentro.

Arredondamento: valores em 18 casas; taxa arredondada **para cima** (a favor da estrutura), valor do vendedor = bruto − taxa. Documentado e testado (`dimensional-analysis` revisa as unidades).

### 7.3 Por que não esvazia a entrada de novos clientes
1. **A oferta do secundário é limitada a quem está saindo.** Só existe papel à venda quando alguém quer sair; a entrada primária continua sendo a fonte da maior parte do volume.
2. **Para comprar no secundário é preciso ser cliente aprovado.** O secundário é um funil de cadastro, não um atalho.
3. **A banda limita o desconto** a no máximo `p_max`; o secundário nunca fica arbitrariamente mais barato que a entrada.
4. **Liquidez de saída torna a entrada mais atraente.** Quem sabe que pode sair sem pagar a penalidade cheia entra com mais confiança.
5. **Saída via secundário mantém o ativo sob custódia** e gera taxa; o resgate gera saída de caixa.

H5: um **simulador** (TypeScript, determinístico com semente, roda no navegador e em teste) com N clientes entrando e saindo ao longo do prazo compara "sem secundário" vs "com secundário" e mostra: receita da estrutura, ativo sob custódia, compras primárias, resultado de quem sai. Inclui o **deságio de câmbio futuro**: posição com vencimento vale hoje `S × (1 + r_USD × t) / (1 + r_EUR × t)` (paridade coberta), e o simulador mostra o efeito na banda. Página "Economia" com controles deslizantes para o avaliador mexer.

## 8. Prova de lastro (R9, H6)

- **Custodiante simulado**: JSON/endpoint fictício com a posição (ex.: "EUR 1.000.000 em custódia").
- **Serviço atestador** (script Node agendado, ou botão na demo): lê a posição, compara com `totalSupply` e publica `attest(token, reserveAmount, reportHash, validUntil)` no `ReserveAttestor`.
- Atestação on-chain: `{emissor (ATTESTOR), data, validade, quantidade, hash do relatório}`. Fonte de confiança: a chave do atestador (em produção, um auditor/custodiante independente); o hash permite conferir o relatório off-chain.
- **Pausa automática de emissão**: `mint` exige atestação **válida** e `(totalSupply + amount) ≤ reserva × 10.000 / coberturaMínimaBps`. Se a atestação mostrar cobertura abaixo do limite, o contrato marca `mintingHalted` e emite `MintingHalted(cobertura)`. Atestação **vencida** também bloqueia emissão ("Lastro sem atestação válida desde {data}").
- Transferências entre clientes **não** são bloqueadas por falta de lastro (não prejudicar quem já tem o ativo); só novas emissões.
- Página "Lastro": medidor de cobertura, histórico de atestações, botão "simular queda na custódia".

## 9. Invariantes (R7, H2) — o que nunca pode acontecer

Provadas com **Foundry invariant testing**: um *handler* executa sequências aleatórias de ações (emitir, transferir, `transferFrom`, aprovar/suspender, avançar o tempo, criar oferta, propor, aceitar, cancelar, mudar cotação, atestar, agendar/aplicar regra).

| ID | Invariante | Como é provada |
|---|---|---|
| I1 | Soma dos saldos == `totalSupply` (conservação) | soma via ghost de holders |
| I2 | Todo destinatário de transferência bem-sucedida estava aprovado, válido e em jurisdição permitida **naquele instante** | ghost registra cada transferência e o estado do registro |
| I3 | Nenhuma transferência faz um saldo passar do limite de concentração vigente | ghost compara saldo pós-transferência com o limite |
| I4 | Nenhum token sai de uma carteira antes do fim da carência | ghost de `lockedUntil` × timestamps |
| I5 | Uma oferta é liquidada no máximo uma vez; estados finais nunca voltam | contador de liquidações por oferta |
| I6 | O mercado nunca tem saldo de nenhum token | `balanceOf(market) == 0` |
| I7 | Toda liquidação: vendedor + tesouraria recebem exatamente o que o comprador pagou | ghost de pernas |
| I8 | Nenhuma emissão com cobertura abaixo do mínimo ou atestação vencida | ghost de mint × atestação |
| I9 | Nenhum endereço sem papel altera regras, registro, cotação ou atestação | handler tenta como atacante; nunca passa |

Além disso: testes unitários por regra nas fronteiras (seção 3), teste explícito de `transfer` × `transferFrom` × mercado para cada regra (não contornável), e liquidação dupla / aceites concorrentes / revogação entre oferta e aceite. Ferramentas extras: `slither` (análise estática), relatório de cobertura, `forge snapshot` para gás (H4).

## 10. Interface (demo sem instalar nada)

Vite + React + TypeScript + viem, hospedada estática. **Carteiras de teste embutidas**: o avaliador escolhe uma persona e opera; nada de MetaMask.

| Persona (só rótulo local) | Estado técnico on-chain | Demonstra |
|---|---|---|
| Ana | aprovada, BR, fora da carência | caminho feliz, vendedora |
| Bruno | aprovado, PT, perto do limite | comprador, limite de concentração |
| Carla | sem cadastro | `NotApproved` |
| Diego | suspenso (revogado) | "precisa de nova aprovação" |
| Elisa | aprovada, em carência | "faltam N dias" |
| Fábio | aprovado, jurisdição não permitida | `JurisdictionNotAllowed` |
| Gestora | papéis de admin | painel sem código, pausa, regras |

Telas: **Carteira** (saldo, enviar com pré-checagem), **Mercado** (ofertas, propor, aceitar, histórico), **Gestora** (regras, carteiras, pendências), **Lastro**, **Economia** (exemplo e simulador), **Evidências** (lista de transações aprovadas/bloqueadas com link do explorador, resultados dos testes).

Bloqueadas visíveis no explorador (R5): o botão "enviar mesmo assim" manda a transação com gás fixo, para ela aparecer como falha no Basescan; o script de deploy também gera um conjunto de transações aprovadas e bloqueadas e grava os links em `docs/evidencias.md`.

**Risco aceito [DECIDIR]:** as chaves das personas ficam públicas no site (rede de teste, sem valor). Qualquer pessoa pode bagunçar o estado da demo. Mitigação: script `reset-demo` que reconstrói o estado inicial em um comando, e redeploy antes da avaliação (05/12).

## 11. Plano (prazo: sex 04/12 23h59)

| Dia | Entrega |
|---|---|
| Sáb 28 | este desenho aprovado; esqueleto Foundry |
| Dom 29 | `IdentityRegistry` + `RestrictedToken` com as 8 regras + testes unitários |
| Seg 30 | `SecondaryMarket` + `FxOracle` + `ReserveAttestor` + invariantes |
| Ter 01 | deploy Base Sepolia, verificação, script de evidências; início da interface |
| Qua 02 | interface: carteira, mercado, mensagens |
| Qui 03 | Gestora, Lastro, Economia/simulador, gás, slither, revisão de segurança |
| Sex 04 | README, vídeo ≤ 3 min, página do projeto — **enviar até 20h**, folga até 23h59 |
