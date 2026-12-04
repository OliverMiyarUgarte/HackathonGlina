# Quanto custa sair de uma posição de câmbio?

Ana pode resgatar 30 tEUR por **31,914 tUSD** ou vendê-los a Bruno por **32,01975 tUSD líquidos**. Na venda, ela recebe 0,10575 tUSD a mais, Bruno economiza 0,624 tUSD e a tesouraria recebe 0,08025 tUSD. Os valores e as pessoas deste exemplo são fictícios.

## Da cotação ao preço de liquidação

Seja `S` a cotação de tela em unidades da moeda de pagamento por unidade da moeda vendida. Seja `Q` a quantidade vendida. O spread de entrada é `s_p`, a penalidade máxima de saída é `p_max` e a taxa do secundário é `f`. As taxas nas fórmulas são frações.

| Operação | Cálculo em moeda de pagamento |
|---|---|
| Compra primária | `Q × S × (1 + s_p)` |
| Resgate com D dias restantes de um prazo T | `Q × S × (1 − p_max × D/T)` |
| Preço unitário permitido no secundário | De `S × (1 − d_max)` até `S × (1 + s_p)`, inclusive. Na demo, `d_max = p_max`. |
| Valor bruto do aceite | `Q × P`, sendo P o preço unitário proposto pelo comprador |
| Remuneração da estrutura | `bruto × f`, arredondada para cima ao próximo wei da moeda de pagamento |
| Valor líquido do vendedor | `bruto − taxa` |

Os tokens têm 18 casas decimais. No contrato, `gross = floor(amountWei × priceWad / 10¹⁸)`. O piso da banda sobe ao primeiro preço representável e o teto desce ao último. A taxa em pontos-base usa `ceil(gross × feeBps / 10.000)`. Uma cotação de tEUR/tUSD expressa quantos tUSD compram um tEUR. A direção inversa precisa de cotação própria. O aceite usa a cotação vigente e verifica a validade dela.

### Exemplo reproduzido pelos testes

Faltam 90 de 180 dias. A tela indica 1,0800 tUSD/tEUR, o spread primário é 1%, a penalidade máxima é 3% e a taxa do secundário é 0,25%. A proposta de Bruno, 1,0700, está dentro da banda de 1,0476 a 1,0908.

| Destino dos 30 tEUR | Conta | tUSD |
|---|---|---:|
| Ana resgata, com penalidade de 1,5% | 30 × 1,08 × (1 − 0,03 × 90/180) | 31,914 |
| Bruno compra direto da estrutura | 30 × 1,08 × 1,01 | 32,724 |
| Bruno paga no secundário | 30 × 1,07 | 32,100 |
| Tesouraria recebe | 32,100 × 0,0025 | 0,08025 |
| Ana recebe | 32,100 − 0,08025 | 32,01975 |

O vendedor aceita a proposta inteira. Os três movimentos de saldo ocorrem na mesma transação. Se a aprovação de Bruno tiver sido revogada ou uma transferência falhar, Ana conserva a posição e a oferta continua aberta até o vencimento ou cancelamento.

## Simulação de 180 dias

`simulate(params, seed)` compara os mesmos clientes aprovados, com as mesmas datas de entrada e saída, nos dois cenários. Cada pessoa busca uma unidade de tEUR, pode entrar uma vez e pode sair a partir do dia seguinte. A cada dia, as entradas encontram as saídas em ordem de cadastro. Cada vendedor sem comprador resgata, e cada comprador sem vendedor compra da estrutura.

O valor a termo para `t = D/365` anos é `F = S × (1 + r_quote × t) / (1 + r_base × t)`. O modelo propõe o ponto médio entre o resgate por unidade e F. Só há negócio quando a proposta cabe na banda da tela e o líquido cobre o resgate. Com juros anuais de 2,5% em tUSD e 4% em tEUR, a 90 dias F vale 1,07604449 e a proposta simulada vale 1,06992225. Um deságio maior pode levar a proposta abaixo do piso. Os juros influenciam a proposta, enquanto o contrato aplica a banda sobre S.

Parâmetros de referência exportados em `demoParams` do pacote `@glina/economia` (entrada TypeScript em `sim/src/index.ts`). Usamos as taxas e a tela do exemplo, 1.000 clientes, probabilidade diária de entrada de 0,8% por cliente que ainda não entrou e probabilidade diária de saída de 0,15% por participante ativo. A tabela usa a semente **42**.

| Indicador em 180 dias | Sem secundário | Com secundário |
|---|---:|---:|
| Compras primárias de 1 tEUR | 769 | 681 |
| Volume secundário (tEUR) | 0 | 88 |
| Resgates de 1 tEUR | 109 | 21 |
| Custódia no fim do período (tEUR) | 660 | 660 |
| Valor líquido médio por cliente que saiu (tUSD) | 1,059568 | 1,064070 |
| Receita da estrutura no período (tUSD) | 10,53234 | 7,90010 |

## Por que o secundário não esvazia a entrada de novos clientes

O argumento não depende de uma semente favorável. Ele vem de três limites que valem para qualquer trajetória:

1. **Só vende quem já está saindo.** Todo negócio no secundário precisa de um cliente que queira sair naquele dia. Por isso o volume secundário nunca passa do número de saídas, e cada negócio troca exatamente uma emissão por um resgate evitado: `primárias com secundário + volume secundário = primárias sem secundário`. A procura não muda; muda só de quem o novo cliente recebe a posição.
2. **Só compra quem passou pelo cadastro.** O token recusa qualquer destinatário fora do registro de identidade, inclusive no aceite. O secundário não abre uma porta lateral: quem entra por ele passou pela mesma aprovação de quem compra da estrutura.
3. **A banda impede que o secundário fique muito mais barato.** O preço aceito fica entre `S × (1 − p_max)` e `S × (1 + s_p)`. O desconto máximo para o comprador é o mesmo que o vendedor pagaria de penalidade ao resgatar, então o secundário nunca derruba o preço da entrada primária além disso.

O teste `o secundário só substitui emissão por saída, para qualquer semente e taxa` (em `sim/test/economia.test.ts`) verifica os itens 1 e a custódia em 200 trajetórias com taxas de entrada e saída diferentes: a soma acima fecha sempre, o volume secundário nunca excede as saídas e a custódia final é a mesma nos dois cenários.

### O que isso significa nos números de referência

Dos 769 novos clientes, 88 encontraram alguém disposto a sair no mesmo dia e a um preço aceitável. Os outros 681 compraram da estrutura, ou **88,56%** das compras primárias de referência. Nos dois cenários, as 109 pessoas que quiseram sair conseguiram. O secundário evitou 88 resgates e 88 emissões de reposição, e a custódia final coincide (660 tEUR).

A estrutura não perde clientes nem custódia: perde margem. A receita cai de 10,53 para 7,90 tUSD porque cada negócio secundário troca o spread da entrada e a penalidade do resgate pela taxa de 0,25%. Em troca, 88 saídas deixam de consumir caixa da estrutura, e quem sai recebe em média 1,064070 tUSD em vez de 1,059568. É uma escolha de produto: a estrutura cobra menos por cliente que troca de mãos e não precisa desmontar posição para pagar quem sai. Se a gestora quiser recuperar parte da margem, o parâmetro é a taxa do secundário, que ela altera pelo painel com espera obrigatória.

O que o modelo não afirma: a procura é a mesma nos dois cenários, para que a comparação seja justa. Um aumento de procura por causa da liquidez de saída é plausível, mas não está modelado e não entra no argumento.

### Quando a oferta de saída cresce

A proporção primária depende só de quantas saídas encontram comprador. O teste de referência exige ao menos 80% de compras primárias com as sementes 1, 42, 2026 e 84532. Elevando só a probabilidade diária de saída de 0,15% para 1,5%, com semente 42, **361 de 764** compras continuam primárias (47,25%). Mesmo nesse caso a regra 1 vale: as 403 entradas que vieram do secundário correspondem a 403 clientes que saíram sem resgatar, e a custódia não diminui.

### Reprodução e dependências

Em `sim/`, execute `npm ci` e `npm test`. Para reproduzir a tabela com Node 22.6 ou posterior, execute também

```sh
node --experimental-strip-types --input-type=module -e "import {simulate,demoParams} from './src/index.ts'; console.table(simulate(demoParams,42))"
```

O simulador roda no navegador sem dependências de execução. A simulação usa números de ponto flutuante para agregar cenários. A função `settle` usa inteiros de 18 casas para reproduzir a liquidação do contrato em wei. Vitest (MIT) é a única dependência direta de desenvolvimento. Sua árvore de testes inclui componentes MIT, ISC, BSD-3-Clause e Apache-2.0, registrados em `sim/package-lock.json`.
