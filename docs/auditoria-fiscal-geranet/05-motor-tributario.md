# 05. Motor tributário

## 1. Quem calcula o quê

| Tributo | Quem calcula hoje | Fonte |
|---|---|---|
| ICMS próprio (vBC, pICMS, vICMS) | **Ninguém.** O UltraPDV envia só `icmsCst`/`icmsCsosn`, e a Geranet "não calcula o ICMS" (OpenAPI, descrição de `icmsManual`) | [montar-item.ts:670](../../lib/fiscal/geranet/montar-item.ts), [resolver-icms-geranet.ts:94](../../lib/fiscal/geranet/resolver-icms-geranet.ts) |
| ICMS-ST, MVA, FCP, FCP-ST, ST retido | Ninguém. Os campos não existem no grupo fiscal nem no payload | Colunas de `grupos_fiscais` em produção (lista abaixo) |
| DIFAL (EC 87/2015) | **Incerto.** O OpenAPI diz que, com `tipoItem = 09`, "o motor não calcula o DIFAL automaticamente", o que sugere cálculo automático nos demais casos. Não documentado | Esclarecer com a Geranet |
| Crédito do Simples (pCredSN, vCredICMSSN) | Ninguém | CSOSN 101 aceito sem os campos (teste E3) |
| PIS e COFINS | O UltraPDV envia CST e alíquota; o cálculo do valor pela Geranet a partir da alíquota não está documentado (o OpenAPI diz que informar o CST "habilita os valores manuais") | Esclarecer com a Geranet |
| IPI | O UltraPDV envia CST, enquadramento e alíquota, conforme o perfil do IPI | [ipi.ts](../../lib/fiscal/ipi.ts), [resolver-ipi.ts](../../lib/fiscal/geranet/resolver-ipi.ts) |
| IBS e CBS | A Geranet calcula (`ibscbsManual = "0"`) com as alíquotas e reduções do grupo fiscal | [montar-item.ts:398](../../lib/fiscal/geranet/montar-item.ts) |
| vTotTrib (IBPT) | Geranet (`ibptAutomatico = sim`) | CONFORME |

Colunas de `grupos_fiscais` em produção: `cfop_interno, cfop_interestadual, icms_cst_csosn, icms_aliquota, pis_cst, pis_aliquota, cofins_cst, cofins_aliquota, ipi_cst, ipi_aliquota, ipi_aplicavel, ipi_enquadramento, cst_ibscbs, classificacao_ibscbs, aliquota_ibs_uf, aliquota_ibs_municipio, aliquota_cbs, percentual_reducao_*, ibscbs_manual`.

**`icms_aliquota` é gravada no cadastro e no snapshot da venda ([snapshot-tributario-venda.ts:312](../../lib/fiscal/snapshot-tributario-venda.ts)), mas nunca chega ao payload.**

## 2. Achados

### F01. ICMS próprio não é enviado (P0, NÃO CONFORME)

[cst.ts](../../lib/fiscal/motor/cst.ts) aceita qualquer CST de ICMS para CRT 2 e 3 (00, 10, 20, 51, 70, 90…). O item sai sem `icmsBc`, `icmsAliquota`, `icmsValor` e `icmsModBc` (teste E1). Como a Geranet não calcula, a nota de uma empresa de regime normal com CST 00 sai com ICMS zerado ou é rejeitada. É risco fiscal direto: imposto destacado a menor. Hoje é latente, porque a única empresa em produção é CRT 1 com CSOSN 500, mas passa a ser real no primeiro cliente de Lucro Presumido, Lucro Real ou Simples com excesso de sublimite.

### F02. Substituição tributária, FCP, redução, diferimento, desoneração e cBenef inexistentes (P0)

São aceitos CST e CSOSN que exigem esses grupos (10, 20, 30, 51, 70, 90, 101, 201, 202, 203, 900), mas o sistema não tem onde guardar os dados nem os envia (testes E2 e E3):

- MVA, base e alíquota de ST;
- FCP;
- redução de base de cálculo (`pRedBC`);
- diferimento (`pDif`);
- desoneração;
- cBenef.

`CSOSN_CONTRATO_GERANET` ([resolver-icms-geranet.ts:14](../../lib/fiscal/geranet/resolver-icms-geranet.ts)) deveria restringir os códigos aos que o UltraPDV consegue preencher: 102, 103, 300, 400 e 500.

### F25. Matriz tributária sem dimensões (P1)

O grupo fiscal é uma linha por produto, com dois CFOP. A matriz não considera:

- UF de destino;
- tipo de destinatário (contribuinte ou não contribuinte);
- natureza da operação, exceto na coerência de CFOP;
- vigência.

Não existe tabela de alíquotas internas e interestaduais (4%, 7%, 12%), nem de FCP ou de MVA por UF. Uma empresa que vende para outra UF ou para contribuinte não tem como receber regras diferentes.

### Regimes

| Regime | Situação |
|---|---|
| MEI (CRT 4) | PARCIAL: CSOSN 102, 300, 400 e 900 aceitos (a Geranet orienta esses para MEI). Não há bloqueio de CSOSN 101, 201 ou 500 para MEI |
| Simples Nacional (CRT 1) | CONFORME só com CSOSN sem destaque (102, 103, 300, 400, 500). NÃO CONFORME com 101, 201, 202, 203 e 900 |
| Simples com excesso de sublimite (CRT 2) | NÃO CONFORME: usa CST, e o ICMS não é enviado |
| Lucro Presumido, Lucro Real e regime normal de ICMS (CRT 3) | NÃO CONFORME (F01, F02) |

### Valores fixos e padrões

- Todo item sai com `federaisRetido: "nao"`, PIS/COFINS em 49 quando o grupo omite o CST (padrão da Geranet), `numeroPedido` vazio e `tipoItem` "00" por padrão.
- **Não há regra padrão silenciosa de imposto:** sem grupo fiscal, CFOP, CST ou cClassTrib, a emissão é bloqueada (`obrigatorio(...)` em `montar-item.ts`; teste E7). Está CONFORME.
- O snapshot tributário da venda (`snapshot-tributario-venda.ts`) congela o grupo no momento da venda. Ele é usado na emissão posterior e na reimpressão (pelo XML). Está CONFORME.

### Arredondamentos e totais

Valores com 8 casas por item, `valorTotal` bruto com 2 casas e `aplicarValorTotalNotaGeranet` conferindo vNF. Há testes em `valores-comerciais-nfe.test.ts` e `montar-item-totais.test.ts`. Como o UltraPDV não calcula ICMS nem ST, os totais desses tributos ficam zerados.

## 3. Dados de produção que pedem validação contábil

- Há um único grupo fiscal ativo, com CSOSN 500 (ICMS cobrado anteriormente por ST) e CFOP 5405, aplicado a todos os produtos. Só está correto se **todos** os produtos estiverem sujeitos à ST.
- O grupo tem PIS CST 49 e COFINS CST 07. É uma combinação incomum e precisa da confirmação do contador.
- IBS/CBS no grupo: CST 000, cClassTrib 000001, com todas as alíquotas zeradas. Ver o relatório 06.
