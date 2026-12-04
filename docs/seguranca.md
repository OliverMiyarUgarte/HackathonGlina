# Segurança: papéis, modelo de confiança, análise estática e revisão

Escopo: `contracts/src/` (`IdentityRegistry`, `RestrictedToken`, `ReserveAttestor`). `SecondaryMarket` e `FxOracle` foram incluídos depois da integração do mercado (seção 3, achados 15 a 31).
Ferramentas: Slither 0.11.6, `slither-check-erc`, e as skills da Trail of Bits `entry-point-analyzer`, `sharp-edges` e `building-secure-contracts:secure-workflow-guide`. Tudo isso é ferramenta de desenvolvimento e não vai na solução.

## 1. Pontos de entrada que mudam estado (entry-point-analyzer)

Obtido com `slither . --print entry-points` e conferido à mão. Funções `view`/`pure` estão excluídas.

### Públicas (qualquer um)

| Contrato | Função | Por que é seguro ser pública |
|---|---|---|
| RestrictedToken | `transfer`, `transferFrom`, `approve` | ERC-20 padrão. Todo movimento passa por `_update`, que aplica as 8 regras (I2–I4). |
| RestrictedToken | `applyConfig()` | Só aplica o que o `RULE_MANAGER` agendou, e só depois de `configDelay` (I9). |
| ReserveAttestor | `applyMinCoverage()` | Idem, para a cobertura mínima. |
| todos | `renounceRole(role, self)` | O chamador só pode abrir mão do próprio papel. |

### Restritas por papel

| Contrato | Função | Papel | Efeito | Atraso |
|---|---|---|---|---|
| IdentityRegistry | `approveInvestor` | `COMPLIANCE_OFFICER` | aprova, renova ou muda a jurisdição de uma carteira | imediato |
| IdentityRegistry | `suspendInvestor` | `COMPLIANCE_OFFICER` | revoga a aprovação | imediato |
| RestrictedToken | `scheduleConfig` | `RULE_MANAGER` | agenda carência, limite, jurisdições e atestador | 120 s (demo) |
| RestrictedToken | `cancelConfig` | `RULE_MANAGER` | cancela a mudança agendada | imediato |
| RestrictedToken | `pause` / `unpause` | `PAUSER` | emergência | imediato |
| RestrictedToken | `mint` | `ISSUER` | emissão primária (regras do destinatário + lastro + início da carência) | imediato |
| RestrictedToken | `migrateHolding` | `ISSUER` | registra saldo legado com carência contada da data de aquisição | imediato |
| RestrictedToken | `redeem` | `ISSUER` | resgate pela estrutura (bloqueado por pausa e carência) | imediato |
| ReserveAttestor | `attest` | `ATTESTOR` | publica a posição do custodiante; pausa ou retoma a emissão | imediato |
| ReserveAttestor | `scheduleMinCoverage` / `cancelMinCoverage` | `RULE_MANAGER` | cobertura mínima entre 90% e 200% | 120 s (demo) |
| todos | `grantRole` / `revokeRole` | `DEFAULT_ADMIN_ROLE` | concede e revoga papéis | imediato |

`slither --print vars-and-auth` confirma que nenhuma variável de regra, registro ou atestação é escrita fora dessas funções. A invariante **I9** prova com fuzzing que um endereço sem papel nunca consegue chamar nenhuma delas: 16 funções testadas, 0 sucessos.

## 2. Papéis na demo e modelo de confiança

| Papel | Quem tem (demo) | O que uma chave comprometida consegue fazer | O que ela **não** consegue |
|---|---|---|---|
| `DEFAULT_ADMIN_ROLE` | deployer (chave privada, `.env`) | conceder qualquer papel a si mesmo, ou seja, tudo o que está abaixo | contornar o atraso de regra; trocar o código (não há proxy) |
| `COMPLIANCE_OFFICER` | deployer, Gestora | aprovar carteiras arbitrárias ou suspender clientes legítimos | furar carência, limite ou jurisdição; emitir |
| `RULE_MANAGER` | Gestora | agendar regras ruins, **inclusive um atestador falso** | aplicar antes de 120 s; sair dos limites rígidos (carência ≤ 365 dias, cobertura 90–200%, ≤ 32 jurisdições) |
| `ISSUER` | deployer, Gestora | emitir até o lastro atestado; resgatar de quem já passou da carência | emitir sem atestação válida ou acima da cobertura (I8) |
| `PAUSER` | Gestora | pausar o ativo (negação de serviço) | mover saldos |
| `ATTESTOR` | deployer, Gestora | publicar uma reserva falsa e destravar emissão até ela | emitir (precisa também de `ISSUER`) |

**Risco aceito na demo (design §10):** a chave da persona Gestora é pública no site, para o avaliador operar sem instalar nada. Na rede de teste, qualquer pessoa pode fazer o que a Gestora faz: aprovar carteiras, emitir até o lastro, publicar atestação. Em especial, **a Gestora também tem `ATTESTOR` na demo** (para o botão "simular queda na custódia"), o que tira a independência do atestador. Mitigações: o `DEFAULT_ADMIN_ROLE` fica só com o deployer, então ninguém toma os contratos; o restabelecimento do estado é previsto (`reset-demo`, design §10; `Evidence.s.sol restore()` já desfaz o que as evidências mudam); os tokens não têm valor.

**Em produção:**
- `DEFAULT_ADMIN_ROLE` num multisig, com `AccessControlDefaultAdminRules` (troca de admin com atraso).
- `ATTESTOR` só com o custodiante ou auditor independente, nunca com quem emite: separação entre emissor e atestador.
- `configDelay` em dias, não 2 minutos.
- O painel destaca qualquer mudança agendada de `reserveAttestor` (ver S3).

### Por que não há proxy nem upgrade
O que muda são **parâmetros**, com limites rígidos e atraso. O código é imutável. Isso elimina toda a classe de ataques de troca de implementação (implementação maliciosa, colisão de storage, inicializador desprotegido), e o comportamento testado é exatamente o que roda. Para corrigir um bug grave: pausar, implantar a nova versão, migrar saldos com `migrateHolding` (que preserva a data de aquisição e, portanto, a carência) e trocar os endereços na interface.

### Processo seguro de mudança de regra
1. `RULE_MANAGER` chama `scheduleConfig(nova)`, que emite `ConfigScheduled(nova, executavelEm)`. O painel mostra a contagem regressiva.
2. Durante o atraso, qualquer pessoa vê a mudança no explorador; o `RULE_MANAGER` pode desfazer com `cancelConfig()`.
3. Depois do atraso, qualquer pessoa chama `applyConfig()`, que emite `ConfigApplied`.
4. Limites rígidos no código: uma configuração fora deles é recusada já no agendamento.
5. A pausa é a única ação imediata (emergência) e não move saldos.

## 3. Slither: triagem de todos os achados

Comando: `slither . --filter-paths "lib/|test/|script/"`, rodado de novo em 04/12/2026 com os cinco contratos. **31 achados**, nenhum exige mudança de código:

| # | Detector | Onde | Classificação | Justificativa / ação |
|---|---|---|---|---|
| 1 | `incorrect-equality` | `ReserveAttestor.applyMinCoverage`: `executableAt == 0` | falso positivo | `0` é o marcador de "nada pendente". Não é saldo nem valor que um atacante controle; `block.timestamp + delay` nunca é 0. |
| 2–13 | `timestamp` (12 ocorrências) | `IdentityRegistry.isVerified`, `ReserveAttestor.attest/checkMint/applyMinCoverage/cancelMinCoverage`, `RestrictedToken.checkTransfer/applyConfig/migrateHolding/_update/_senderReasons/_recipientReasons/_extendLockup` | aceito por design | Carência, validade de cadastro, validade de atestação e atraso de regra **são** prazos de tempo. Na Base, o sequenciador define o timestamp com folga de segundos, irrelevante para prazos de horas ou dias. O atraso de 120 s da demo é o caso mais apertado e continua aceitável. |
| 14 | `cache-array-length` | `RestrictedToken._setActive` (`_jurisdictions.length` no laço) | informativo, código da Task 1 | No máximo 32 iterações, só na aplicação de regra. **Reportado ao dono da Task 1**, sem edição aqui. |
| 15–17 | `arbitrary-send-erc20` | `SecondaryMarket.accept`: `safeTransferFrom(o.seller, …)` e `safeTransferFrom(p.buyer, …)` | falso positivo | Só o vendedor da oferta chama `accept` (`NotOfferOwner`). Os fundos do comprador saem conforme a proposta que ele mesmo assinou (preço fixo, quantidade da oferta) e a autorização que ele deu ao mercado. Nenhum terceiro escolhe o `from`. O token ainda revalida as 8 regras nas três transferências. |
| 18 | `incorrect-equality` | `SecondaryMarket.applyConfig`: `_executableAt == 0` | falso positivo | Mesmo padrão do achado 1: `0` marca "nada pendente". |
| 19–20 | `unused-return` | `SecondaryMarket.createOffer` e `previewTrade` chamam `oracle.getQuote` | intencional | Em `createOffer` a chamada só serve para reverter se o par não tiver cotação válida. Em `previewTrade` a validade da cotação já é conferida dentro de `getQuote`. |
| 21–31 | `timestamp` | `FxOracle.getQuote`; `SecondaryMarket` (validade de oferta, proposta, cotação e atraso de configuração) | aceito por design | Mesma justificativa das linhas 2–13: são prazos de horas, e o atraso mínimo de configuração é 120 s. |

`forge lint` aponta também `unsafe-typecast` em `uint64(block.timestamp)`: falso positivo, porque um timestamp em segundos só passa de `2^64` daqui a centenas de bilhões de anos. Os avisos `block-timestamp` do lint são os mesmos das linhas 2–13 acima.

`slither-check-erc . RestrictedToken --erc ERC20`: todas as funções e eventos ERC-20 conformes. Único aviso: "not protected for the ERC20 approval race condition", padrão do ERC-20. Mitigação: a interface e o mercado pedem `approve` do valor exato da operação.

## 4. Sharp edges e revisão manual

| # | Ponto | Severidade | Situação |
|---|---|---|---|
| S1 | Chave pública da Gestora acumula todos os papéis operacionais, inclusive `ATTESTOR` | risco aceito (demo) | documentado na seção 2 |
| S2 | `DEFAULT_ADMIN_ROLE` é uma única chave, sem atraso para conceder papéis: quem a tiver aprova carteiras e emite na hora | médio em produção | produção: multisig + `AccessControlDefaultAdminRules` |
| S3 | O atestador é um campo da `Config` do token: uma mudança de regra comum pode trocá-lo por um contrato que aprova tudo | médio | protegido pelo atraso e visível no evento `ConfigScheduled`; o painel da Gestora (Task 4) deve destacar mudança de `reserveAttestor`. Se o novo endereço não tiver código, a emissão falha (a chamada `checkMint` reverte), ou seja, falha segura. |
| S4 | `migrateHolding` permite ao `ISSUER` emitir com data de aquisição no passado, o que encurta ou anula a carência | baixo | necessário para saldos legados. Sugestão à Task 1: um interruptor "migração encerrada" depois do deploy. **Reportado ao dono da Task 1.** |
| S5 | Design §6 diz "`cancelConfig()` pelo admin", mas o código exige `RULE_MANAGER` | divergência spec × código | o admin pode conceder `RULE_MANAGER` a si mesmo, então o efeito é o mesmo; ajustar o texto do design ou o código. **Reportado ao dono da Task 1.** |
| S6 | `mintingHalted` é decidido com a cobertura mínima vigente **na atestação**. Mudar o mínimo depois não reavalia o flag. | baixo | falha segura nos dois sentidos: subir o mínimo endurece `checkMint` na hora (teste `test_minCoverage_raiseTightensMint`); baixar não destrava sem nova atestação. Resgates também não destravam: a retomada exige nova atestação, de propósito. |
| S7 | Atestação com validade 0 ou no passado | tratado | `attest` recusa `validUntil <= now` e `> now + 30 dias` (sem "0 = para sempre"). |
| S8 | Histórico de atestações cresce sem limite | informativo | só o `ATTESTOR` acrescenta; nenhum laço on-chain percorre o histórico. |
| S9 | Corrida entre `attest` (queda) e `mint` no mesmo bloco | informativo | a atestação é um retrato periódico; uma emissão ordenada antes da atestação de queda usa a atestação anterior, ainda válida. |
| S10 | `renounceRole` permite ao admin renunciar e travar a governança | informativo | comportamento padrão da OpenZeppelin; documentado. |
| S11 | Dado pessoal on-chain | conferido | registro guarda só status, país e validade; relatórios de custódia são fictícios e só o hash vai on-chain. |
| S12 | Aleatoriedade, assinaturas, criptografia própria | não se aplica | nenhum uso; conferido com busca no código (`ecrecover`, `blockhash`, `prevrandao`: 0 ocorrências em `src/`). |

## 5. Checklist do secure-workflow-guide

- [x] **Passo 1:** Slither rodado e 14 achados triados (seção 3).
- [x] **Passo 2:** sem proxy ou upgrade (`slither-check-upgradeability` não se aplica, e foi conferido que não há `delegatecall` em `src/`); conformidade ERC-20 conferida.
- [x] **Passo 3:** herança (`RestrictedToken is Pausable, AccessControl, ERC165, ERC20`; sem sombreamento) e "variables and authorization" conferidas (seção 1).
- [x] **Passo 4:** propriedades documentadas e testadas por fuzzing (`docs/invariantes.md`, I1–I4, I8, I9; Foundry invariant testing no lugar de Echidna).
- [x] **Passo 5:** revisão manual (seção 4): privacidade, front-running, criptografia, oráculo (o do mercado entra com a Task 2).

## 6. Integração do mercado (concluída)

- Slither rodado de novo com `SecondaryMarket` e `FxOracle` (seção 3, achados 15 a 31).
- Reentrância: `accept` usa `nonReentrant` e grava o estado final antes das transferências.
- O mercado nunca guarda saldo (invariante I6), a taxa é arredondada para cima e a liquidação conserva valor (I7).
- Cotação vencida no aceite reverte com `QuoteStale`; o aceite revalida as duas carteiras no token.
