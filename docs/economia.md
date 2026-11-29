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

Dos 769 novos clientes, 88 encontraram alguém disposto a sair no mesmo dia e a um preço aceitável. Os outros 681 compraram da estrutura, ou **88,56%** das compras primárias de referência. Nos dois cenários, as 109 pessoas que quiseram sair conseguiram. O secundário evitou 88 resgates e 88 emissões de reposição. A custódia final coincide porque cada novo cliente recebeu uma unidade e cada cliente que saiu entregou uma unidade.

A receita soma o spread das entradas primárias, as penalidades de resgate e as taxas de negociação. Nesta trajetória, a receita cai mesmo com a nova taxa. O benefício observado está no maior valor médio de saída e nas 88 posições que trocaram de mãos sem desmontar a custódia. O modelo mantém a procura igual para permitir a comparação. Um possível aumento de procura por causa da liquidez exige evidência adicional.

### Quando a oferta de saída cresce

O teste de referência exige que ao menos 80% das compras permaneçam primárias com as sementes 1, 42, 2026 e 84532. Esse limiar pertence ao cenário. Elevando só a probabilidade diária de saída de 0,15% para 1,5%, com semente 42, **361 de 764** compras continuam primárias (47,25%). A banda limita o desconto em cada negócio. O volume que pode substituir a emissão depende de quantos vendedores encontram compradores.

### Reprodução e dependências

Em `sim/`, execute `npm ci` e `npm test`. Para reproduzir a tabela com Node 22.6 ou posterior, execute também

```sh
node --experimental-strip-types --input-type=module -e "import {simulate,demoParams} from './src/index.ts'; console.table(simulate(demoParams,42))"
```

O simulador roda no navegador sem dependências de execução. A simulação usa números de ponto flutuante para agregar cenários. A função `settle` usa inteiros de 18 casas para reproduzir a liquidação do contrato em wei. Vitest (MIT) é a única dependência direta de desenvolvimento. Sua árvore de testes inclui componentes MIT, ISC, BSD-3-Clause e Apache-2.0, registrados em `sim/package-lock.json`.
