# Invariantes: o que nunca pode acontecer (R7, H2)

Cada invariante abaixo é verificada por **Foundry invariant testing**. Um *handler* executa sequências aleatórias de ações contra os contratos reais (registro, token, atestador) e, depois de cada passo, confere a propriedade. O handler mantém um **modelo próprio** das regras ("ghost state"): a configuração em vigor (que ele mesmo agendou), as carências calculadas a partir de cada emissão e o estado de pausa. Para decidir se uma transferência bem-sucedida era permitida, ele **não usa** o `checkTransfer` do token: a aprovação vem do registro e o limite e as jurisdições vêm do modelo. Assim, um erro na regra do token não passa despercebido por um erro igual no teste.

## Tabela

| ID | O que nunca pode acontecer | Teste que prova | Como rodar |
|---|---|---|---|
| I1 | A soma dos saldos ser diferente do `totalSupply` | `invariant_I1_sumOfBalancesEqualsTotalSupply` (`test/invariant/token/TokenInvariants.t.sol`) | `forge test --match-contract TokenInvariantsTest` |
| I2 | Uma transferência, `transferFrom` ou emissão bem-sucedida chegar a um destinatário que, **naquele instante**, não estava aprovado, estava com cadastro vencido ou era de jurisdição não permitida (o remetente é conferido do mesmo jeito) | `invariant_I2_recipientEligibleAtTransferTime` | idem |
| I3 | Uma transferência ou emissão deixar o destinatário acima do limite de concentração em vigor | `invariant_I3_concentrationLimit` | idem |
| I4 | Um token sair de uma carteira (`transfer`, `transferFrom` ou resgate) antes do fim da carência; nada se move com o token pausado | `invariant_I4_noTransferDuringLockup` | idem |
| I5 | Uma oferta ser liquidada mais de uma vez; um estado final voltar atrás | `invariant_I5_finalStatesAndSingleSettlement` (`test/invariant/market/MarketInvariant.t.sol`) | `forge test --match-contract MarketInvariantTest` |
| I6 | O mercado ter saldo de algum token | `invariant_I6_noCustody` | idem |
| I7 | Numa liquidação, vendedor + tesouraria receberem algo diferente do que o comprador pagou | `invariant_I7_paymentConservation` | idem |
| I8 | Uma emissão acontecer sem atestação válida, com emissão pausada por lastro ou com `totalSupply > reserva × 10.000 / coberturaMínimaBps` | `invariant_I8_noMintWithoutCoverage` | `forge test --match-contract TokenInvariantsTest` |
| I9 | Um endereço sem papel alterar regras, registro, atestações ou papéis; uma mudança de regra ser aplicada antes do atraso | `invariant_I9_noUnauthorizedChange` | idem |

As invariantes do mercado (I5–I7) rodam num handler próprio; ver "Limitação conhecida".

## O que o handler faz (`test/invariant/token/TokenHandler.sol`)

Ações sorteadas a cada passo:

- **Token:** `mint`, `transfer`, `approve`, `transferFrom` (o dono dá a autorização antes, como o vendedor faz para o mercado), `redeem`, `pause`/`unpause`.
- **Governança:** `scheduleConfig` (carência 0/1/30/90 dias, limite 1.000 a 50.000, qualquer subconjunto de BR/PT/ES/US), `applyConfig`, `cancelConfig`, `scheduleMinCoverage`/`applyMinCoverage` (90% a 200%).
- **Registro:** aprovar (inclusive com validade já vencida, ou seja, cadastro expirado), suspender.
- **Lastro:** `attest` com reserva de 0% a 200% do emitido, o que provoca pausas e retomadas da emissão, e validade de 1 s a 30 dias.
- **Tempo:** `warp`, na maioria das vezes de minutos a 2 dias e às vezes até 40 dias, para cruzar carências e validades.
- **Atacante (I9):** um endereço aleatório sem papel tenta 16 funções privilegiadas: aprovar ou suspender carteira, agendar ou cancelar regra, pausar, emitir, migrar saldo, resgatar, conceder ou revogar papel, atestar, mudar a cobertura mínima.

Carteiras: 8 atores. Quatro estão aprovados (BR/PT), um nunca teve cadastro, um está suspenso, um é US (não permitido) e um é ES (permitido só depois de uma mudança de regra). Bruno começa com 9.500 dos 10.000 do limite.

## Resultados

Configuração padrão (`foundry.toml`): **256 runs × profundidade 64 = 16.384 chamadas** por campanha, `fail_on_revert = false`. O handler também passa com `FOUNDRY_INVARIANT_FAIL_ON_REVERT=true` (0 reverts do handler: ele captura toda falha esperada).

| Campanha | Runs | Profundidade | Chamadas | Violações | Tempo |
|---|---|---|---|---|---|
| Padrão (CI) | 256 | 64 | 16.384 | 0 | ~6 s |
| Profunda (manual) | 2.000 | 128 | 256.000 | 0 | ~85 s |

```bash
cd contracts
forge test --match-contract TokenInvariantsTest                                   # padrão
FOUNDRY_INVARIANT_RUNS=2000 FOUNDRY_INVARIANT_DEPTH=128 forge test --match-contract TokenInvariantsTest
FOUNDRY_INVARIANT_FAIL_ON_REVERT=true forge test --match-contract TokenInvariantsTest   # handler sem reverts
forge test --match-contract TokenInvariantsTest -vv    # imprime chamadas/sucessos por ação e bloqueios por regra
```

**As ações realmente acontecem.** Amostra de 25 sementes × 64 passos (`--fuzz-seed 1..25`, `-vv`), somando chamadas e sucessos:

| Ação | Chamadas | Sucessos |
|---|---|---|
| mint | 117 | 16 |
| transfer | 88 | 26 |
| transferFrom | 95 | 19 |
| redeem | 106 | 69 |
| applyConfig (regra nova em vigor) | 104 | 17 |
| attest | 102 | 102 |
| attack (atacante sem papel) | 110 | **0** |

Transferências bloqueadas por regra na mesma amostra (uma transferência pode ser barrada por várias regras): pausa 30, remetente não aprovado 37, remetente vencido 11, destinatário não aprovado 28, destinatário vencido 12, jurisdição 43, carência 34, concentração 15. **Todas as 8 regras são exercitadas.**

## Prova de que os testes pegam erros (mutação)

Para conferir que as invariantes não passam "por vacuidade", cada regra foi desligada de propósito, uma por vez, numa cópia local (não commitada), e a campanha foi rodada de novo:

| Mutação (removida temporariamente) | Invariante que falhou |
|---|---|
| checagem de carência em `RestrictedToken.checkTransfer` | **I4** |
| checagem `mintingHalted` em `ReserveAttestor.checkMint` | **I8** |
| checagem de jurisdição em `RestrictedToken._recipientReasons` | **I2** |
| checagem de limite de concentração em `checkTransfer` | **I3** |
| `onlyRole(ATTESTOR)` em `ReserveAttestor.attest` | **I9** |

Em todos os casos, só a invariante correspondente falhou. As outras continuaram verdes.

## Testes unitários de fronteira (complementam as invariantes)

`test/unit/reserve/ReserveAttestor.t.sol` (22 testes, inclusive 1 fuzz com 1.000 runs):

- cobertura **exatamente no mínimo passa, 1 wei acima bloqueia** (`test_mint_coverageBoundary_100pct`, `_110pct`);
- `now == validUntil` passa, `validUntil + 1` bloqueia (`test_mint_validUntilBoundary`);
- cobertura igual ao mínimo não pausa, 1 wei de reserva a menos pausa (`test_halt_boundary`);
- pausa e retomada, sem bloquear transferências nem resgates (`test_halt_thenResume`, `test_redeem_notBlockedByHalt`);
- limites da cobertura mínima 8.999/9.000/20.000/20.001 e o ciclo agendar → `t−1` falha → `t` aplica (`test_minCoverage_*`);
- `testFuzz_checkMint_matchesFormula`: o contrato decide igual à fórmula `novoTotal ≤ reserva × 10.000 / mínimo`.

As fronteiras das regras de transferência (carência `t−1`/`t`/`t+1`, limite e limite + 1 wei, validade) estão em `test/unit/token/`.

## Limitação conhecida

Os handlers do token e do mercado são separados. Ainda não existe um handler combinado que crie ofertas, proponha, aceite, cancele, retire e mude cotação para rodar I1–I4/I8/I9 junto com I5–I7 no mesmo estado. Nesse caso I9 passaria a incluir `FxOracle.setQuote` e a configuração do mercado. Hoje esses papéis são cobertos por testes unitários (`MarketGovernanceTest`).
