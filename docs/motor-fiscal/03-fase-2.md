# Fase 2: tributos tradicionais no motor tributário (relatório)

Data: 18/12/2026. Situação: **implementada localmente**. Nada aplicado em produção, sem commit, push ou deploy, sem emissão real.

Conformidade fiscal **não** está declarada. Os cálculos conferem com valores calculados à mão nos testes, mas falta validação contábil e homologação (itens 9 e 10).

## 1. Tributos implementados

Todo o cálculo é feito em `lib/fiscal/motor-tributario/calculo/`, em aritmética decimal: BigInt com escala 10 e arredondamento meio-para-cima só no valor final (`decimal.ts`). Não usa ponto flutuante.

- **ICMS próprio:** CST 00, 10, 20, 51, 70 e 90; CSOSN 101, 102, 103, 201, 202, 203, 300, 400, 500 e 900.
  - A base é valor do produto + frete + seguro + outras − desconto, e inclui o IPI quando o destinatário não é contribuinte ou o uso é consumo.
  - Redução de base (pRedBC), diferimento (pDif, CST 51), desoneração (vICMSDeson e motDesICMS, CST 20/70/90) e código de benefício (cBenef).
- **ICMS-ST:** modalidades 0–6, MVA, redução da base ST e pauta. FCP-ST. A ST é calculada como base ST × alíquota − ICMS próprio.
- **FCP** próprio.
- **DIFAL:** só **estimativa** no simulador (`estimarDifal`), nunca enviada. A Geranet calcula o DIFAL quando nenhum campo de DIFAL é enviado (OpenAPI, `vBCUFDest`).
- **PIS/COFINS:** CST 01/02 (alíquota) com valores enviados. CST 04–09 e 49+ sem valor. Alíquota vazia é erro; zero só quando explícito.
- **IPI:** CST 00/49/50/99 tributados, com alíquota e enquadramento (cEnq) validados e valor calculado. A NFC-e não leva IPI.
- **Crédito do Simples:** pCredSN/vCredICMSSN para CSOSN 101/201/900.
- **Monofásico:** PIS/COFINS CST 04 sem valor. ICMS monofásico de combustíveis (CST 02/15/53/61) **não implementado**: os campos não existem na OpenAPI da Geranet.

Nenhuma alíquota é inventada. A regra vem do grupo fiscal ou do snapshot da venda, com a matriz da empresa aplicada por cima. Valor zerado nunca entra como solução genérica: falta de alíquota exigida gera erro impeditivo.

## 2. Campos enviados à Geranet (`POST /api/v1/nfe/emitir`)

Todos conferidos com a OpenAPI (sha256 `2edf9066447e…`). A lista de campos está em `lib/fiscal/geranet/contrato/openapi-nfe-emitir-campos.json`, e um teste (`calculo.test.ts`) exige que o item montado não tenha **nenhum** campo fora dela.

| Grupo | Campos | Quem calcula |
|---|---|---|
| ICMS | `icmsCst`/`icmsCsosn`, `icmsModBc`, `icmsBc`, `icmsRedBc`, `icmsAliquota`, `icmsValor`, `icmsManual`, `codigoBeneficio`, `icmsValorDesonerado`, `icmsMotivoDesoneracao`, `pDif`, `vICMSDif` | UltraPDV (a Geranet não calcula ICMS) |
| ICMS-ST/FCP | `icmsModBcSt`, `icmsMva`, `icmsRedBcSt`, `icmsBcSt`, `icmsStAliquota`, `icmsStValor`, `icmsFcpBc`/`icmsFcpAliquota`/`icmsFcpValor`, `icmsFcpStBc`/`icmsFcpStAliquota`/`icmsFcpStValor` | UltraPDV |
| Simples | `pCredSN`, `vCredICMSSN` | UltraPDV |
| PIS/COFINS | `pisCst`, `pisBc`, `pisAliquota`, `pisValor`, e o mesmo conjunto de `cofins*` | UltraPDV |
| IPI | `ipiCst`, `ipiEnquadramento`, `ipiAliquota`, `ipiBc`, `ipiValor` | UltraPDV |
| DIFAL | **nenhum** | Geranet, automaticamente |
| Totais e vTotTrib | **nenhum** | Geranet |

**Revisão de `ipiManual`.** O campo **não existe** na OpenAPI; aparece só num exemplo da documentação HTML. Foi **removido** de `resolver-ipi.ts`, `montar-item.ts` e `montar-item-devolucao.ts`.

- O teste de contrato passou de "tolera ipiManual" para "nenhum campo fora da OpenAPI".
- **Risco:** se a Geranet dependia do campo para não recalcular o IPI, o efeito aparece em homologação (cenário H10). Se isso acontecer, perguntar ao suporte da Geranet e reintroduzir o campo só com contrato documentado.

## 3. Pendentes

- ICMS monofásico de combustíveis (CST 02/15/53/61) e PIS/COFINS por quantidade (CST 03): ausentes da OpenAPI.
- ICMS efetivo (CST 60: `pRedBCEfet` existe na OpenAPI, mas não é preenchido) e partilha de FCP para não contribuinte: precisam de definição contábil por UF.
- Antes de qualquer UF entrar em uso, carregar em `fiscal_matriz_regras` as tabelas de alíquotas e MVA de cada UF. Isso é decisão da empresa e do contador; o sistema não traz alíquota pronta.
- O ponto de NF-e de devolução a fornecedor (`nfe-emitir-devolucao-fornecedor`) continua com a tributação de entrada própria (`montar-item-devolucao.ts`), fora da matriz.

## 4. Arquivos modificados (Fase 2)

**Novos**

- `lib/fiscal/motor-tributario/calculo/{decimal,calcular-item,campos-geranet}.ts`
- `lib/fiscal/motor-tributario/`:
  - `aplicar-emissao.ts`, `aplicar-grupo-vivo.ts`, `base-tributaria.ts`, `carregar-regras.ts`;
  - `decisao-fiscal.ts`, `persistir-decisao.ts`;
  - `pre-validar-venda.ts`, `pre-validar-carrinho-servidor.ts`;
  - `simulador.ts`, `formulario-regra.ts`.
- `lib/fiscal/emitir-com-revalidacao.ts`
- `lib/fiscal/geranet/contrato/openapi-nfe-emitir-campos.json`
- `app/configuracoes/fiscal/matriz/*`
- Testes:
  - `calculo.test.ts`, `cenarios-nacionais.test.ts`, `integracao-rotas.test.ts`;
  - `motor-tributario.test.ts` (ampliado).

**Alterados**

- Rotas: `nfce-emitir-venda`, `nfce-contingencia-venda`, `nfce-emitir`, `nfce-preview`, `item-preview`, `nfe-emitir`, `nfe55-emitir`, `nfe-emitir-venda`, `nfe-emitir-operacao`.
- Preparo e payload da NF-e: `preparar-nfe-venda.ts`, `preparar-nfe-operacao.ts`, `payload-nfe-venda.ts`, `payload-nfe-operacao.ts`.
- Montagem para a Geranet: `montar-item.ts`, `montar-payload-nfce.ts`, `montar-payload-nfe.ts`, `resolver-ipi.ts`, `resolver-icms-geranet.ts`, `montar-item-devolucao.ts`.
- PDV e pagamento: `app/pdv/actions.ts`, `app/pdv/tributacao-actions.ts`, a rota de PIX Geranet do PDV, `pdv-shell.tsx`, `pix-geranet-checkout.tsx`, `chamar-emissao-nfce-venda.ts`.
- Telas de emissão: `emitir-nfce-venda-button.tsx`, `emitir-nfe-venda-button.tsx`, `nfe-emissao-form.tsx`, `operacao-fiscal-editor.tsx`.
- Configurações: `app/configuracoes/fiscal/{actions,page}.tsx` e `fiscal-config-tabs.tsx`.

## 5. Migrations necessárias (não aplicadas)

1. `20261218150000_fiscal_matriz_tributaria.sql` (Fase 1): matriz e versões de tabela.
2. `20261218160000_fiscal_motor_fase2_fase4.sql`:
   - novas colunas da matriz;
   - `empresas_fiscal.tp_regime_ibscbs`;
   - `fiscal_decisoes_tributarias`, imutável, com RLS;
   - `fiscal_tabelas_oficiais_itens` e `rpc_importar_tabela_oficial`, só para `service_role`.

Validadas em PG17 local descartável (banco novo em 18/12):

- as duas aplicam e a reaplicação é idempotente;
- os 20 erros esperados ocorreram: checks, unicidade, imutabilidade, permissões e atomicidade da RPC;
- roteiro em `docs/motor-fiscal/verificacao-local-fase2-fase4.sql`.

Sem as migrations o sistema continua funcionando:

- a matriz ausente é tratada como "sem regras";
- `tp_regime_ibscbs` ausente é ignorado;
- o registro da decisão falha com mensagem clara, e as rotas de venda bloqueiam só quando a tabela existe e há divergência.

## 6. Resultados dos testes

- `npx tsc --noEmit --incremental false`: sem erros.
- Suíte web completa: **2592 testes, 19 falhas**, exatamente as mesmas da linha de base (diff vazio), mais os testes novos, que passam.
  - As 19 estão investigadas e documentadas em `05-falhas-preexistentes.md`. São testes de texto do PDV, TEF, impressão e Connector, anteriores a esta fase. Nenhum teste foi enfraquecido.
- Testes direcionados:
  - `calculo` 21/21 (inclui contrato OpenAPI, DIFAL não enviado e campos da Reforma);
  - `cenarios-nacionais` 12/12, `motor-tributario` 21/21, `integracao-rotas` 4/4;
  - testes com IPI 338/338; reforma e geranet 126/126; `importar` 8/8.
- Cenários com valores calculados à mão (`cenarios-nacionais.test.ts`):
  - Simples MT, Lucro Real SP (interno e interestadual com desconto e frete), Presumido PR com redução, MEI;
  - mesmo produto com tributação diferente; vigências; filial de outra empresa;
  - centavos (0,01, 0,03, 0,375 × 12,90) e valores grandes; concorrência na decisão.
- Lint: os erros que aparecem nos arquivos tocados já existiam no HEAD.

## 7. Impactos nos clientes atuais (após deploy)

- **PIS/COFINS passam a ser enviados com valor** (CST 01/02). Antes iam sem valor. Empresa com alíquota cadastrada errada passa a destacar valor errado: revisar os grupos fiscais antes.
- **IPI sem `ipiManual`.** Verificar em homologação (H10).
- **CRT 3 com alíquota IBS/CBS vazia passa a falhar** na emissão, com mensagem clara (Fase 4).
- **Pré-validação antes de TEF e PIX integrado,** quando a NFC-e automática está ligada: um carrinho com tributação impeditiva (inclusive avulso sem produto fiscal padrão) não inicia a cobrança. Dinheiro e PIX Local seguem. Sem NFC-e automática, nada muda.
- **Revalidação.** Se a tributação mudou entre a primeira tentativa e a reemissão, a emissão manual pede confirmação. A automática do PDV não confirma e orienta a emitir em Vendas.
- Sem regras na matriz, o resultado é idêntico ao grupo fiscal atual (a matriz é aditiva).

## 8. Compatibilidade nacional

- Nada no motor fixa UF, regime ou segmento. A UF, o CRT, a finalidade, o tipo de nota e o destinatário vêm da empresa e da operação.
- Regras por UF de origem e destino, NCM, CEST, CFOP, segmento, destinatário (contribuinte ou consumidor final) e vigência estão na matriz.
- Regimes: CRT 1, 2, 3 e **4 (MEI)**, agora aceitos na configuração e em todas as rotas.
- Nenhuma tabela de alíquota estadual vem embutida. Cada empresa ou contador cadastra a sua, o que vale para as 27 UFs sem privilegiar nenhuma. Não há referência à UltraCell ou a outra empresa como padrão.

## 9. Pendências de homologação

Os cenários H1 a H12 e F1 a F10 de `06-roteiro-homologacao.md`. Destaques:

- CRT 4 com a Geranet;
- IPI sem `ipiManual`;
- DIFAL automático comparado ao simulador;
- PIS/COFINS com valor;
- ST com MVA.

## 10. Pendências de validação contábil

- Base do ICMS com IPI e frete por tipo de destinatário.
- Arredondamento por item vs. total.
- Redução de 33,33% (BC 133,34).
- Crédito do Simples.
- Desoneração (abate ou não do total) e diferimento parcial.
- ST com redução e pauta.
- Alíquotas e MVA de cada UF a cadastrar.

## 11. Próximas etapas

1. Autorização para aplicar as duas migrations num ambiente de teste e depois em produção.
2. Deploy em prévia e homologação (roteiro 06), com XML arquivado e conferência do contador.
3. Ainda na Fase 2: monofásico de combustíveis e PIS/COFINS por quantidade, quando a Geranet expuser os campos.
4. Fase 6 (vinculação fiscal dos pagamentos) e Fase 7 (compatibilidade nacional, cargas de tabelas por UF).

## Revisão de 19/12/2026: documentação atual da Geranet e cópia da estrutura de produção

OpenAPI baixada de novo (sha256 `6f2e498d890a…`, antes `2edf9066447e…`).

**Mudanças na documentação:**
- descrições de `pisCst`/`cofinsCst` (comportamento a partir de 2027);
- carta de correção: o DACCE só é gerado com `xmlNfe`;
- `tpRegimeIBSCBS` detalhado conforme a NT 2026.005.

| Tributo/campo | Geranet calcula? | UltraPDV |
|---|---|---|
| ICMS próprio (`icmsManual`) | Não. "0" ou omitido já usa os campos enviados | calcula e envia |
| ICMS-ST, FCP, FCP-ST, desoneração, diferimento, ICMS efetivo | Não | calcula e envia |
| Crédito do Simples (`pCredSN`/`vCredICMSSN`) | Não ("não é calculado automaticamente") | calcula e envia |
| DIFAL | **Sim**, quando nenhum campo de DIFAL é enviado | não envia (só estimativa no simulador) |
| PIS/COFINS | Não (informar o CST habilita os valores manuais) | calcula e envia; a partir de 2027 o CST vazio omite o grupo |
| IPI (`ipiManual`) | Não. `ipiManual` não existe na OpenAPI | calcula e envia, sem `ipiManual` |
| IBS/CBS regular | **Sim**, os valores a partir das alíquotas (`ibscbsManual` "0") | envia CST, cClassTrib, alíquotas e reduções |
| IBS/CBS do Simples (`gTribSN`) | **Sim**, os valores a partir de pIBSSN/pCBSSN | aguarda norma de vigência (CRT 1, 2 e 4) |
| Imposto Seletivo | Não existe na OpenAPI | bloqueio impeditivo |
| Totais e vTotTrib | Sim | não envia |

**Correções feitas:**
- `tpRegimeIBSCBS` agora segue a NT 2026.005:
  - 1 só para CRT 1 ou 2;
  - 2, 3 e 4 só para CRT 3;
  - o campo é omitido nos demais casos (inclusive MEI);
  - validado na tela, no payload e no banco.
- PIS/COFINS: a partir de 2027-01-01 o CST vazio deixa de ser erro e omite o grupo (`lib/fiscal/reforma/pis-cofins-2027.ts`). Até 2026 continua obrigatório.
- Carta de correção: envia o XML autorizado em `xmlNfe`, só na chamada à Geranet e nunca no resumo persistido.
- **Migration 160000:** a cópia real mostrou que `empresas_fiscal_crt_valido` aceitava só CRT 1–3, o que bloquearia o MEI no banco. A restrição foi recriada com 1–4, e foi criada `empresas_fiscal_tp_regime_crt_check`.

**Teste na cópia da estrutura real:** feito com `pg_dump --schema-only`, sem dados; roteiro em `verificacao-copia-estrutura-producao.sql`.
- As duas migrations aplicam e a reaplicação é idempotente.
- Os 23 erros esperados ocorreram.
- RLS: o usuário da empresa A não vê dados da B.
