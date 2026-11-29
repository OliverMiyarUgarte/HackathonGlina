# D-9 · Transferência que só passa se puder (Difícil)

Fonte: catálogo "Os 10 desafios" v3 (hacklabglina.com/assets/docs/desafios-v3.pdf), área de recursos do desafio e Edital nº 01/2026 (revisado em 27/11/2026). Texto copiado para referência da equipe; em caso de divergência, vale o Edital.

Perfis: Solidity · Web3 · Security · Backend
Tags: Smart contract · Peer-to-peer · Mercado secundário · Testes · Prova de lastro

## Enunciado

Uma cota não pode ir para qualquer um: só para investidores verificados, depois da carência, dentro do limite por pessoa. Hoje essas regras vivem em PDFs, e quando o sistema bloqueia, o investidor recebe apenas um código de erro. Seu desafio é colocar as regras no próprio contrato do ativo, explicar em português por que uma operação não passou, e depois abrir o passo seguinte: transferências diretas entre clientes verificados e um mercado secundário em que uma pessoa oferece moeda tokenizada, outra dá o preço, e a troca só acontece entre carteiras aprovadas.

### Como poderíamos…

Como poderíamos colocar as regras de transferência no próprio contrato, explicar em português por que uma operação não passou, e permitir que clientes verificados troquem ativos entre si em um mercado secundário que continua dentro das regras?

### O problema

Ativos regulados não podem circular livremente. Regras como investidor habilitado, período de carência, limite de concentração por pessoa e jurisdição precisam ser aplicadas sempre do mesmo jeito, em toda transferência, sem depender de alguém conferir uma planilha. Hoje essas regras vivem em documentos e são conferidas manualmente, e quando o sistema bloqueia uma operação o investidor recebe apenas um código de erro, sem explicação.

O passo seguinte é a transferência direta entre dois clientes e a troca de tokens em um mercado secundário. Um mercado totalmente livre acabaria com o papel da estrutura, mas um mercado fechado a carteiras que passaram pelo cadastro continua dentro das regras: um contrato mantém a lista de endereços aprovados e só eles negociam entre si. Para não misturar com o produto de investimento, o cenário do mercado secundário aqui é câmbio: moedas tokenizadas fictícias (euro, libra, dólar). Alguém oferece 30 euros em tokens, outra pessoa dá um preço abaixo da cotação de tela, o vendedor aceita ou não. Há spread, há penalidade para quem sai antes do prazo e há a pergunta que a estrutura não responde sozinha: o que torna esse mercado atraente sem esvaziar a entrada de novos clientes?

Um simples `require` no contrato não basta se o sistema puder ser contornado por outro caminho, se as regras não puderem ser atualizadas com segurança ou se ninguém conseguir provar, com testes, que as operações proibidas realmente não passam. Colocar as regras na lógica do próprio ativo é só metade do trabalho. A outra metade é torná-las verificáveis e compreensíveis.

### Sua missão

Construir ou adaptar um contrato em rede de teste para aplicar pelo menos quatro regras de transferência, explicar ao usuário em português por que uma operação foi bloqueada e o que ele pode fazer, e permitir transferências diretas entre carteiras aprovadas.

Depois, monte o mercado secundário de moedas tokenizadas: um cliente publica uma oferta de venda, outro faz uma proposta de compra, e o contrato só fecha a troca se as duas carteiras estiverem na lista de aprovados e se as regras permitirem. Proponha a regra econômica: como a cotação de tela, o spread da estrutura e a penalidade de saída antecipada aparecem no preço, e por que alguém prefere vender ali a resgatar. Prove, com testes automatizados, que cada regra bloqueia o que deve bloquear e permite o que deve permitir. Nenhum dado pessoal pode ir para a blockchain: uma carteira aprovada é um endereço com um sim ou um não.

## O que é esperado na solução (checklist de requisitos)

- [ ] R1. Pelo menos quatro regras de transferência implementadas, por exemplo: carteira aprovada, carência, limite de concentração e jurisdição.
- [ ] R2. Transferência direta entre dois clientes verificados, e bloqueio quando um dos dois não está na lista.
- [ ] R3. Mercado secundário fictício de moedas tokenizadas: oferta de venda, proposta de compra, aceite e liquidação só entre carteiras aprovadas, com histórico das ofertas.
- [ ] R4. Uma regra de preço explicada: cotação de tela, spread da estrutura e penalidade de saída antecipada, com a conta aberta em um exemplo numérico.
- [ ] R5. Operações aprovadas e bloqueadas demonstráveis, visíveis no explorador da rede de teste.
- [ ] R6. Mensagens de erro legíveis na interface, com o motivo do bloqueio e a ação sugerida ("faltam 12 dias de carência").
- [ ] R7. Testes unitários para cada regra e testes baseados em propriedades ou fuzzing no nível avançado, com invariantes documentadas: o que nunca pode acontecer, e o teste que prova isso.
- [ ] R8. Nenhum dado pessoal sensível gravado on-chain; explicação de como a aprovação da carteira é registrada sem expor a pessoa.
- [ ] R9. No nível difícil: prova de lastro com atestações on-chain e pausa automática de emissões quando tokens e custódia divergem.

## Níveis de solução

**Fácil, explorar:** Modelagem das regras, dos estados e dos casos de teste (quais transferências e trocas passam, quais não, e por quê), mais uma proposta escrita de como o mercado secundário de câmbio funcionaria: quem oferece, quem compra, como o preço se forma e onde a estrutura ganha.

**Médio, construir:** Contrato em rede de teste com pelo menos 4 regras, lista de carteiras aprovadas, transferência direta entre clientes, mercado secundário simples de moedas tokenizadas (oferta, proposta, aceite), transações aprovadas e bloqueadas visíveis no explorador, interface que explica o bloqueio em português e testes unitários de cada regra.

**Difícil, ir além (nossa meta — tudo isto):**
- [ ] H1. Regras configuráveis por um gestor sem programar.
- [ ] H2. Fuzzing e invariantes de segurança documentadas.
- [ ] H3. Papéis e atualização segura das regras.
- [ ] H4. Análise de gás.
- [ ] H5. Regra econômica do mercado secundário testada em simulação (spread, penalidade, deságio de um câmbio futuro) com o argumento de por que ela não esvazia a entrada de novos clientes.
- [ ] H6. Prova de lastro: um serviço que compara a quantidade de tokens emitidos com a posição de um custodiante simulado, publica atestações on-chain e pausa novas emissões quando a cobertura cai abaixo do limite.

## Guia de recursos (Explore · prepare · teste)

Objetivo: mostrar que uma transferência só é executada quando as regras são satisfeitas, mesmo fora da interface do site.

### Por onde começar
- Escreva as quatro regras e sua ordem de avaliação antes do contrato. Defina remetente, destinatário, jurisdição fictícia, carência e limite de concentração com unidades e fronteiras claras.
- Faça o contrato verificar as regras nos caminhos relevantes, inclusive transferências delegadas. Esconder um botão não impede alguém de chamar o contrato diretamente.
- Modele o mercado secundário: oferta, aceite, cancelamento, expiração e liquidação. Revalide as condições no momento da execução, pois a aprovação de uma carteira pode ter mudado.
- Separe preço, custo e elegibilidade. O usuário deve entender tanto a conta quanto o motivo de uma operação negada. Não trate implementação de um padrão como certificação regulatória.

### Dados e materiais para preparar
- Carteiras TESTE aprovadas, não aprovadas, revogadas, em carência e de jurisdição não permitida. A lista pública pode conter endereços e estados técnicos, sem documentos ou dados pessoais.
- Matriz de decisões com entrada, regra acionada, código e mensagem amigável. Inclua casos em que mais de uma regra falha.
- Preço fictício, spread, penalidade e quem paga cada custo. Publicar memória de cálculo e estados da oferta para que outra equipe reproduza.
- Nível de lastro: atestação fictícia com emissor, data, validade e quantidade. Explicar a fonte de confiança e o que acontece se a atestação expirar.

### Exemplo: aprovação muda entre oferta e aceite
A carteira A anuncia 20 cotas. B está aprovada quando vê a oferta, mas sua aprovação é revogada antes do aceite. A execução deve recusar a liquidação e manter saldos consistentes. Motivo exibido: "A carteira compradora precisa de nova aprovação", com orientação de revisão, sem expor documentos do participante.

### Como testar
- Cada regra isolada e em combinação, incluindo exatamente o limite e um valor acima. Carência antes, no instante e depois da liberação.
- Chamar diretamente `transfer` e `transferFrom`; confirmar que a política não é contornável por outro caminho.
- Liquidar a mesma oferta duas vezes; aceites concorrentes, cancelamento e aprovação revogada. Nunca devem surgir cotas extras.
- Invariantes: conservação de saldo em transferências, oferta liquidada no máximo uma vez, destinatário elegível em toda transferência válida. Fuzzing explora sequências de ações, não apenas valores soltos.

### Referências
- ERC-3643 (identity registry + compliance) — referência, não obrigatória.
- ERC-20 — interface técnica; não comprova lastro, direitos jurídicos nem autorização regulatória.
- OpenZeppelin Access Control — quem pode emitir, bloquear ou alterar regras; fixar versão da biblioteca.
- Foundry — Invariant Testing.

Usar dados sintéticos; os exemplos não descrevem produtos, taxas ou políticas reais da Glina.
