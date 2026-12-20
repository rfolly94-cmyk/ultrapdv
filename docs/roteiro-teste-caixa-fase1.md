# Roteiro de teste manual: caixa, fase 1

## Antes de começar

O `localhost:3000` usa o Supabase atual, o mesmo do site publicado. Os dados são de teste (confirmado em 19/12/2026).

- As migrations `20261219110000`, `20261219111000` e `20261219120000` precisam estar aplicadas. Sem a última, o código novo não vende nem opera o caixa.
- A `20261219130000` não deve ser aplicada nesta etapa.
- Durante os testes, use só o localhost. O site publicado ainda tem o código antigo, que cancela e edita vendas sem registrar a devolução.
- Use uma empresa, com emissão automática de NFC-e desligada. Não use TEF nem PIX integrado neste roteiro.
- Cadastre um produto de R$ 10,00 com estoque 100.
- Tenha dois usuários: um administrador e um com perfil Operador.
- Comece com o caixa fechado, o controle de caixa ativo e o fechamento cego desligado.

Pare se algum resultado for diferente e anote o passo e o número da venda.

## Roteiro com o administrador

A coluna da direita é o dinheiro físico esperado no Caixa.

| # | Faça | Confira | Dinheiro |
|---|---|---|---|
| 1 | Abra o caixa com R$ 100,00 | Caixa aberto | 100,00 |
| 2 | Suprimento de R$ 50,00, com duplo clique no botão | Um só movimento | 150,00 |
| 3 | Sangria de R$ 30,00, com duplo clique no botão | Um só movimento | 120,00 |
| 4 | Sangria de R$ 999,00 | Recusada, nada lançado | 120,00 |
| 5 | Venda A: 2 unidades em dinheiro | Movimento de R$ 20,00 | 140,00 |
| 6 | Venda B: 5 unidades, recebendo R$ 100,00 | Troco de R$ 50,00 e movimento de R$ 50,00 | 190,00 |
| 7 | Venda C: 3 unidades em outra forma, sem TEF | Entra na venda, não no dinheiro | 190,00 |
| 8 | Edite a venda A para 1 unidade e R$ 10,00 | "Edição de venda" com saída de R$ 10,00 | 180,00 |
| 9 | Salve a venda A de novo sem mudar nada | Nenhum movimento novo | 180,00 |
| 10 | Cancele a venda B **sem** marcar "Entreguei o dinheiro" | Estoque volta 5; R$ 50,00 em "Devoluções pendentes" | 180,00 |
| 11 | Em "Devoluções pendentes", registre a da venda B | Some da lista; "Devolução de venda" de R$ 50,00 | 130,00 |
| 12 | Venda D: 1 unidade em dinheiro; cancele **marcando** "Entreguei o dinheiro" | Saída na hora, sem pendência | 130,00 |
| 13 | Cancele a venda C e registre a devolução | O aviso diz que não há estorno na operadora | 130,00 |

## Fechamento cego

| # | Faça | Confira |
|---|---|---|
| 14 | Como administrador, ligue "Fechamento cego" no Caixa | O administrador continua vendo os valores |
| 15 | Entre como Operador e abra o Caixa | Sem saldo, totais por meio nem valores dos movimentos |
| 16 | Abra o Início e o relatório de Pagamentos | Aviso de fechamento cego; as vendas do caixa aberto não entram nos totais por forma |
| 17 | Abra a lista de Vendas e o detalhe da venda A | Consulta normal, com valor e pagamento |
| 18 | Tente uma sangria de R$ 999,00 | Recusada sem informar o saldo |
| 19 | Feche o caixa informando R$ 130,00 em dinheiro e zero nos demais meios | O esperado só aparece depois; diferença R$ 0,00 |

## Com o caixa fechado

| # | Faça (administrador) | Confira |
|---|---|---|
| 20 | Cancele a venda A | Permitido; R$ 10,00 pendente; sem opção de entregar o dinheiro |
| 21 | Veja "Devoluções pendentes" | Sem botão para registrar |
| 22 | Abra novo caixa com R$ 50,00 e registre a devolução | Saída no caixa novo; dinheiro R$ 40,00 |
| 23 | Abra o caixa anterior | Movimentos, contado e diferença iguais aos do passo 19 |

## Conferência rápida do que não mudou

- Recibo e reimpressão de uma venda.
- Receber fiado em dinheiro e estornar o recebimento.
- NF-e, NFC-e, TEF e PIX só em ambiente de homologação e com autorização própria.

## Resultados

Conferidos no banco, só leitura. Empresa SMARTCELL, caixas nº 7 e 8.

| # | Resultado | Conferência |
|---|---|---|
| Preparo | Aprovado | Caixa nº 6 fechado em 19/12/2026 às 22:42:32 (Cuiabá), diferença R$ 0,00 em todos os meios |
| 1 | Aprovado | Caixa nº 7 aberto em 19/12/2026 às 22:42:50 (Cuiabá) pelo administrador; saldo inicial R$ 100,00; um único movimento de abertura de R$ 100,00; um só caixa aberto |
| 2 | Aprovado | Um único suprimento de R$ 50,00 em 19/12/2026 às 22:44:59 (Cuiabá), com chave de idempotência; dinheiro R$ 150,00 |
| 3 | Aprovado | Clique duplo e 3 envios repetidos com a mesma chave: uma sangria de R$ 30,00; dinheiro R$ 120,00 |
| 4 | Aprovado | Recusada na tela e na chamada direta; nada gravado |
| 5 | Aprovado | Venda #174; 3 repetições devolveram a mesma venda; um movimento de R$ 20,00; dinheiro R$ 140,00 |
| 6 | Aprovado | Venda #175: recebido R$ 100,00, troco R$ 50,00; dinheiro R$ 190,00 |
| 7 | Aprovado | Venda #176 em Duplicata Mercantil (o PDV não lista essa forma; enviada pela ação real); dinheiro não mudou |
| 8 | Aprovado | Um ajuste de saída de R$ 10,00; dinheiro R$ 180,00; estoque 91 |
| 9 | Aprovado | Nenhum movimento novo; edição simultânea repetida foi recusada |
| 10 | Aprovado | Estoque +5; R$ 50,00 pendentes; dinheiro R$ 180,00. Corrigido: o quadro mostrava "Pago na venda R$ 0,00" sem cliente identificado |
| 11 | Aprovado | 3 envios simultâneos: uma saída de R$ 50,00; dinheiro R$ 130,00 |
| 12 | Aprovado | Venda #177: saída imediata de R$ 10,00, sem pendência; dinheiro R$ 130,00 |
| 13 | Aprovado | Sem opção de entregar dinheiro; aviso de que nada é estornado na operadora; dinheiro R$ 130,00 |
| 14 | Aprovado | Administrador continua vendo R$ 130,00 |
| 15 | Aprovado | Operador sem saldo nem valores, na tela e nos dados enviados ao navegador |
| 16 | Aprovado após correção | O total "Recebido" do Início incluía o caixa aberto e revelava a diferença; agora bate com a soma das formas |
| 17 | Aprovado | Lista e detalhe da venda A normais |
| 18 | Aprovado | "Sangria maior que o dinheiro disponível no caixa.", sem o saldo |
| 19 | Aprovado após correção | Contado e esperado R$ 130,00, diferença R$ 0,00; 3 envios, um fechamento. A recusa do banco aparecia como mensagem genérica; corrigido e repetido no caixa nº 8 |
| 20 | Aprovado | R$ 10,00 pendentes; entrega de dinheiro não oferecida e recusada na chamada direta |
| 21 | Aprovado | Sem botão de registrar |
| 22 | Aprovado | 3 aberturas simultâneas: só o caixa nº 8 abriu; devolução nele; dinheiro R$ 40,00 |
| 23 | Aprovado | Caixa nº 7 idêntico ao do passo 19 |

Também conferido: só uma de duas sangrias simultâneas de R$ 80,00 foi aceita com saldo de R$ 130,00; Operador não cancela venda (403); Vendedor não acessa o Caixa; venda de outra empresa responde 404. Emissões fiscais, operações TEF e cobranças PIX não mudaram. Não testado pelas rotas reais: tentativa de escrita em dados de outra empresa.

**Conclusão:** os 23 resultados foram aprovados pelo responsável em 20/12/2026. Fase 1 validada.
