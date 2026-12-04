# Só passa se puder

**Desafio D-9 · Hacklab Glina 2026 · "Transferência que só passa se puder"**

Cotas e moedas tokenizadas fictícias em que as regras de transferência moram **dentro do próprio contrato do ativo**. Toda movimentação (transferência direta, autorização delegada, emissão, resgate e liquidação no mercado secundário) passa pelas mesmas 8 regras. Quando uma operação é barrada, a interface explica em português o motivo e o que fazer, **antes** de a pessoa assinar.

- **Demo (sem instalar nada, sem MetaMask, sem cadastro):** https://olivermiyarugarte.github.io/HackathonGlina/
- **Rede:** Base Sepolia (chain id 84532), contratos verificados no Basescan, no Blockscout e no Sourcify
- **Evidências on-chain:** [`docs/evidencias.md`](docs/evidencias.md): 36 transações, cada regra barrando ao menos uma vez

## O que o projeto faz

| Requisito | Onde está |
|---|---|
| R1. Regras no contrato (8: pausa, remetente aprovado, remetente com cadastro válido, destinatário aprovado, destinatário com cadastro válido, jurisdição, carência, limite de concentração) | `contracts/src/RestrictedToken.sol` (`_update`), [`docs/design.md`](docs/design.md) §3 |
| R2. Transferência direta entre clientes aprovados e bloqueio quando um dos dois não está aprovado | Tela **Carteira**; evidências A1, B1–B7 |
| R3. Mercado secundário de câmbio: oferta, proposta, aceite, liquidação atômica e histórico | `contracts/src/SecondaryMarket.sol`, tela **Mercado**; evidências M1–M11 |
| R4. Regra de preço com a conta aberta (tela, spread, penalidade) | [`docs/economia.md`](docs/economia.md), telas **Mercado** e **Economia** |
| R5. Operações aprovadas e bloqueadas no explorador | [`docs/evidencias.md`](docs/evidencias.md), tela **Evidências** |
| R6. Motivo e ação sugerida em português antes de assinar | `checkTransfer` (view com todos os motivos) + `app/src/lib/reasons.ts` |
| R7. Testes unitários por regra, fuzzing e invariantes documentadas | `contracts/test/`, [`docs/invariantes.md`](docs/invariantes.md) |
| R8. Nenhum dado pessoal on-chain | `IdentityRegistry`: endereço → situação, jurisdição (código de 2 letras) e validade. [`docs/design.md`](docs/design.md) §2 |
| R9 / H6. Prova de lastro com pausa automática de emissão | `contracts/src/ReserveAttestor.sol`, `services/attestor/`, tela **Lastro** |
| H1. Regras configuráveis sem programar | Tela **Gestora** (aprovar, suspender, pausar, agendar regra, publicar cotação) |
| H2. Fuzzing e invariantes de segurança | 9 invariantes (I1–I9), teste de mutação em [`docs/invariantes.md`](docs/invariantes.md) |
| H3. Papéis e atualização segura | OpenZeppelin `AccessControl`, mudanças de regra com atraso obrigatório. [`docs/seguranca.md`](docs/seguranca.md) |
| H4. Análise de gás | [`docs/gas.md`](docs/gas.md): as 8 regras custam ≈ 20 mil de gás por transferência |
| H5. Regra econômica simulada e argumento | `sim/`, [`docs/economia.md`](docs/economia.md), tela **Economia** |

### Como funciona, em uma frase por peça

- **`IdentityRegistry`**: guarda, para cada endereço, só um sim ou não, a jurisdição e até quando a aprovação vale. Nome, documento e qualquer dado pessoal ficam fora da blockchain.
- **`RestrictedToken`**: ERC-20 (OpenZeppelin 5.6.1) com as 8 regras em `_update`, por onde passam todos os caminhos. Cada bloqueio é um *custom error* com os dados para a mensagem. A view `checkTransfer` devolve **todos** os motivos de uma vez para a interface.
- **`SecondaryMarket`**: não guarda tokens. No aceite, chama `transferFrom` nos próprios tokens, então as regras valem de novo **no momento da liquidação** (se a aprovação do comprador foi revogada depois da proposta, a liquidação reverte e os saldos ficam intactos). O preço precisa estar na banda `[S × (1 − p_max), S × (1 + s_p)]`.
- **`FxOracle`**: cotação de tela publicada pela gestora, com validade máxima.
- **`ReserveAttestor`** + **`services/attestor`**: o serviço compara o total emitido com a posição de um custodiante simulado, publica a atestação on-chain (com o hash do relatório) e, se a cobertura cair abaixo do mínimo ou a atestação vencer, novas emissões param sozinhas. Transferências entre clientes continuam. Um GitHub Action agendado a cada 6 horas reatesta com validade de 96 horas, para a demo não depender de toda execução agendada acontecer no horário.

## Como testar (sem instalar nada)

Abra a demo. Na barra lateral, em **Entrar como**, escolha uma persona. Cada persona é uma carteira de teste pública embutida no navegador.

| Persona | Situação | O que experimentar |
|---|---|---|
| Ana | Aprovada (BR), fora da carência | Enviar COTA para Bruno (passa); para Carla, Diego, Gabriel ou Fábio (barra, cada um por uma regra diferente) |
| Bruno | Aprovado (PT), perto do limite de COTA | Receber mais de 500 COTA barra pelo limite de concentração |
| Carla | Sem cadastro | Não envia nem recebe |
| Diego | Aprovação revogada | Precisa de nova aprovação |
| Elisa | Aprovada, em carência | Mostra quantos dias faltam |
| Fábio | Aprovado, jurisdição US (não permitida para COTA) | Bloqueio por jurisdição |
| Gabriel | Cadastro vencido | Precisa refazer a verificação |
| Gestora | Papéis de gestão | Aprovar/suspender carteiras, pausar ativos, agendar mudança de regra (espera de 120 s), publicar cotação, atestar lastro |
| Tesouraria | Recebe as taxas do mercado | — |

Roteiro curto:

1. **Início:** escolha um cenário no teste ao vivo. A página consulta o contrato sem assinar nada e mostra regra por regra.
2. **Carteira** como Ana: escolha Carla como destino e veja o motivo e a ação sugerida. Use **Enviar mesmo assim** para gravar a tentativa recusada no explorador.
3. **Mercado:** há uma oferta de Ana (30 tEUR por tUSD) com proposta de Bruno. Entre como Ana e aceite: a liquidação é atômica. Para ver a revalidação no aceite, suspenda Bruno como Gestora antes de aceitar.
4. **Lastro:** como Gestora, use "Simular queda na custódia" e tente emitir. A emissão para. Atestar de novo retoma.
5. **Evidências:** links do explorador para cada operação aprovada e bloqueada, resumo dos testes e eventos recentes.

## Tecnologias

- **Contratos:** Solidity 0.8.28, Foundry (forge, anvil, cast), OpenZeppelin Contracts **5.6.1** (versão fixada em submódulo)
- **Rede:** Base Sepolia (84532)
- **Interface:** Vite, React 19, TypeScript, viem 2.58.8 (carteiras de demonstração embutidas), lucide-react (ícones), publicada no GitHub Pages
- **Serviço de lastro:** TypeScript + viem, executado por GitHub Actions (agendado a cada 6 horas)
- **Simulação econômica:** TypeScript puro (`sim/`), sem dependências de execução
- **Análise estática:** Slither

## Testes executados

| Conjunto | Resultado | Como rodar |
|---|---|---|
| Contratos (unitários, fuzz com 1.000 execuções, invariantes 256 × 64) | **99 testes em 10 suítes, 0 falhas** | `cd contracts && forge test` |
| Invariantes em campanha profunda (2.000 × 128 = 256 mil chamadas) | 0 violações | ver [`docs/invariantes.md`](docs/invariantes.md) |
| Teste de mutação (5 regras desligadas uma a uma) | cada mutação derrubada pela invariante certa | ver [`docs/invariantes.md`](docs/invariantes.md) |
| Interface (mensagens, motivos, formatação, conta do mercado) | 66 aprovados, 1 ignorado (depende de rede local) | `cd app && npm ci && npm test` |
| Simulação econômica, incluindo propriedade em 200 trajetórias | 6 aprovados | `cd sim && npm ci && npm test` |
| Serviço de lastro (cobertura e hash do relatório) | 9 aprovados | `cd services/attestor && npm ci && npm test` |
| Evidências on-chain | 36 transações no Base Sepolia, cada resultado conferido pelo recibo | `cd services/attestor && RPC_URL=… npm run evidence` |
| Slither | 31 achados, todos triados, nenhum exige mudança | ver [`docs/seguranca.md`](docs/seguranca.md) |

O CI (`.github/workflows/ci.yml`) roda os contratos e os três pacotes npm a cada push.

## Rodar localmente (opcional)

```bash
git clone --recurse-submodules https://github.com/OliverMiyarUgarte/HackathonGlina
cd HackathonGlina/contracts
anvil &                                                     # rede local
forge script script/DeployCore.s.sol   --rpc-url http://127.0.0.1:8545 --broadcast
forge script script/DeployMarket.s.sol  --rpc-url http://127.0.0.1:8545 --broadcast
forge script script/DeployReserve.s.sol --rpc-url http://127.0.0.1:8545 --broadcast
cast rpc evm_increaseTime 121 && cast rpc evm_mine          # atraso obrigatório de regra (120 s)
forge script script/DeployReserve.s.sol --sig "applyConfig()" --rpc-url http://127.0.0.1:8545 --broadcast
cd ../app && npm ci && npm run abi && npm run dev           # em modo dev a interface usa a rede local
```

## Contratos no Base Sepolia

| Contrato | Endereço |
|---|---|
| IdentityRegistry | [`0xC24F5E18C3d03c4E768f2C736B998fE320c71088`](https://sepolia.basescan.org/address/0xC24F5E18C3d03c4E768f2C736B998fE320c71088#code) |
| COTA (cota do fundo fictício) | [`0xce1b01b19F0224e3B1cd3d4B1587616e3C5B9051`](https://sepolia.basescan.org/address/0xce1b01b19F0224e3B1cd3d4B1587616e3C5B9051#code) |
| tEUR | [`0xc2538cfB50eE95c2B5E69Dc05E1E1db47f7661E0`](https://sepolia.basescan.org/address/0xc2538cfB50eE95c2B5E69Dc05E1E1db47f7661E0#code) |
| tGBP | [`0x14bE3C429f1f4978E153103F4A5e63E44fD6931f`](https://sepolia.basescan.org/address/0x14bE3C429f1f4978E153103F4A5e63E44fD6931f#code) |
| tUSD | [`0x5D142acC6C12502ee8F2290bBf321AC70f3389A0`](https://sepolia.basescan.org/address/0x5D142acC6C12502ee8F2290bBf321AC70f3389A0#code) |
| ReserveAttestor | [`0x3c52Ef061E5Cab07d3834D717DAf1eA13501999f`](https://sepolia.basescan.org/address/0x3c52Ef061E5Cab07d3834D717DAf1eA13501999f#code) |
| FxOracle | [`0xdd2418610B121B8eBCFCea9f9C0eaD9196ec7c10`](https://sepolia.basescan.org/address/0xdd2418610B121B8eBCFCea9f9C0eaD9196ec7c10#code) |
| SecondaryMarket | [`0x3e8709A7E1c58E3083763d46a62E790608eeF6C0`](https://sepolia.basescan.org/address/0x3e8709A7E1c58E3083763d46a62E790608eeF6C0#code) |

Os mesmos endereços também estão verificados no Blockscout (`base-sepolia.blockscout.com`). Lista completa, com as carteiras de demonstração, em `contracts/deployments/84532.json`.

## Limitações

- **Não é certificação regulatória.** Implementar um padrão de token com regras não comprova lastro jurídico nem autorização de órgão regulador.
- **Carteiras de demonstração públicas.** As chaves das personas estão no repositório de propósito, para a demo funcionar sem MetaMask. Qualquer pessoa pode usá-las na rede de teste, por isso o estado da demo pode mudar durante a avaliação. A tela **Gestora** permite restaurá-lo.
- **Uma oferta semeada por vez.** A oferta de demonstração no mercado tem validade; quando alguém a aceita, é preciso criar outra (qualquer persona aprovada pode fazer isso pela tela **Mercado**).
- **Gestão centralizada.** Os papéis de gestão estão numa carteira só, para a demo. Em produção seriam separados e protegidos por multisig. Ver [`docs/seguranca.md`](docs/seguranca.md) §2.
- **Custodiante simulado.** A posição de custódia vem de um arquivo JSON, não de um custodiante real. O modelo de confiança da atestação está em [`services/attestor/README.md`](services/attestor/README.md).
- **Simulação econômica com procura fixa.** O modelo compara os mesmos clientes com e sem secundário. Um possível aumento de procura pela liquidez de saída não está modelado ([`docs/economia.md`](docs/economia.md)).
- **Invariantes do token e do mercado em handlers separados** ([`docs/invariantes.md`](docs/invariantes.md), "Limitação conhecida").
- `contracts/test/mocks/MockReserveAttestor.sol` só é usado nos testes unitários do token; o deploy usa o `ReserveAttestor` real.

## Dados fictícios

Todas as pessoas (Ana, Bruno, Carla, Diego, Elisa, Fábio, Gabriel), ativos (COTA, tEUR, tGBP, tUSD), cotações, taxas, saldos e posições de custódia são **fictícios** e existem só na rede de teste, sem valor real. Os nomes das personas existem só na interface: na blockchain há apenas endereço, situação, jurisdição e validade. Os exemplos não descrevem produtos, taxas ou políticas reais da Glina.

## Componentes de terceiros e licenças

Nenhum componente distribuído com a solução tem licença copyleft. `node app/scripts/check-licenses.mjs` falha se aparecer alguma (são 38 dependências de produção na interface, todas MIT, ISC ou Apache-2.0).

| Componente | Uso | Licença |
|---|---|---|
| OpenZeppelin Contracts 5.6.1 | ERC-20, AccessControl, SafeERC20, ReentrancyGuard | MIT |
| forge-std | Testes dos contratos | MIT ou Apache-2.0 |
| viem | Leitura e envio de transações (interface e serviço) | MIT |
| React, React DOM | Interface | MIT |
| lucide-react | Ícones | ISC |
| IBM Plex Sans, IBM Plex Mono, Newsreader (Google Fonts) | Tipografia | SIL Open Font License 1.1 |
| Vite, Vitest, @vitejs/plugin-react | Build e testes (desenvolvimento) | MIT |
| TypeScript, tsx | Linguagem e execução do serviço | Apache-2.0 / MIT |
| Foundry (forge, anvil, cast) | Compilação, testes e deploy (ferramenta, não distribuída) | MIT ou Apache-2.0 |
| Slither | Análise estática (ferramenta, não distribuída nem importada) | AGPL-3.0 |

As árvores completas estão nos `package-lock.json` de `app/`, `sim/` e `services/attestor/`.

## Uso de IA

Declaração completa em [`docs/uso-de-ia.md`](docs/uso-de-ia.md).

## Documentação

- [`docs/design.md`](docs/design.md): desenho da solução, regras, matriz de decisões e estados do mercado
- [`docs/economia.md`](docs/economia.md): regra de preço, exemplo numérico e simulação
- [`docs/invariantes.md`](docs/invariantes.md): o que nunca pode acontecer e o teste que prova
- [`docs/seguranca.md`](docs/seguranca.md): papéis, modelo de confiança, Slither e revisão manual
- [`docs/gas.md`](docs/gas.md): custo das regras
- [`docs/evidencias.md`](docs/evidencias.md): transações no Base Sepolia

## Licença

MIT. Ver [`LICENSE`](LICENSE).
