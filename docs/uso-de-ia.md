# Declaração de uso de IA

A equipe usou inteligência artificial de forma intensa neste projeto e declara isso abertamente.

## Ferramenta

- **Claude Code** (Anthropic), com o modelo **Claude Opus 5.5**, rodando no terminal dentro do repositório.

## O que a IA fez

- **Código:** escreveu a maior parte dos contratos Solidity, dos testes (unitários, fuzz e invariantes), dos scripts de deploy e de evidências, do serviço de lastro, da simulação econômica e da interface React.
- **Documentação:** redigiu os documentos em `docs/`, este README e as mensagens de erro em português.
- **Análises:** rodou e triou o Slither, fez a revisão de pontos de entrada, de *sharp edges* e de unidades (*dimensional analysis*) com plugins de auditoria da Trail of Bits, e mediu o gás.
- **Operação:** fez o deploy e a verificação dos contratos no Base Sepolia, rodou o script de evidências e configurou o CI, a atestação periódica e o GitHub Pages.
- **Design da interface:** propôs a direção visual a partir da paleta escolhida pela equipe, com apoio das skills *ui-ux-pro-max* e *unslop* (Damir Sokolovsky, CC BY 4.0). As duas foram usadas só como guia de design; nada delas é distribuído com a solução.

## O que a equipe fez

- Escolheu o desafio, definiu a meta (todos os requisitos, inclusive o nível difícil), dividiu o trabalho em quatro frentes e escolheu a paleta e a direção visual.
- Revisou e aprovou as mudanças por pull request antes do merge em `main`. Os commits escritos com a IA trazem a linha `Co-Authored-By: Claude`.
- Testou a demo no navegador, conferiu as transações no explorador e decidiu o que entrava e o que ficava como limitação.
- Gravou o vídeo e preencheu a página do projeto.

## Como garantimos a qualidade do que a IA produziu

- Toda regra tem teste na fronteira (exatamente no limite e um acima; carência antes, no instante e depois).
- As invariantes usam um modelo próprio das regras, independente do código do token, e um teste de mutação mostrou que cada regra desligada derruba a invariante certa ([`invariantes.md`](invariantes.md)).
- As evidências on-chain são conferidas pelo recibo de cada transação, não pela saída do script.
- O CI roda todos os testes a cada push.

## Dados

Nenhum dado pessoal real foi fornecido à IA. Todas as pessoas, carteiras, cotações e posições usadas são fictícias.
