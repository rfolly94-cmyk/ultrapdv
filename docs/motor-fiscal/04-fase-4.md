# Fase 4: Reforma Tributária (IBS/CBS) (relatório)

Data: 18/12/2026. Situação: **implementada localmente**. Nada aplicado em produção, sem commit, push ou deploy, sem emissão real. Conformidade fiscal não declarada.

## 1. Tributos implementados

- **IBS (UF e município) e CBS** no grupo regular do item:
  - `cstIbscbs` e `cClassTribIbscbs`;
  - alíquotas `aliquotaIbsUf`, `aliquotaIbsMun` e `aliquotaCbs`, formatadas com 4 casas;
  - reduções `percentualReducaoIbsUf`, `percentualReducaoIbsMun` e `percentualReducaoCbs`;
  - `ibscbsManual = "0"`: a Geranet calcula os valores.
- **Vigência por regime** (`lib/fiscal/reforma/vigencias-ibscbs.ts`), sem data global de ativação:
  - CRT 3: oficial desde 01/01/2026, ano de teste (NT 2025.002).
  - CRT 1, 2 e 4: `inicio: null`, com situação **pendente de norma oficial**.
    - A NT 2025.002 v1.61 (p. 8) diz só "a partir de 2027", com regras numa NT futura.
    - **01/03/2027 não está confirmado** e não foi usado em nenhum lugar do código. O plano técnico foi corrigido para não tratar essa data como prazo legal.
- **Empresa:** `tpRegimeIBSCBS` (OpenAPI, grupo empresa), configurável em Configurações → Fiscal. É enviado só com valor 1–4.
- **Simples (gTribSN e cAtivSN):** os campos existem na OpenAPI, mas não são preenchidos enquanto a vigência dos CRTs 1, 2 e 4 estiver pendente.
- **Bloqueios explícitos.** Erro impeditivo, nunca zero silencioso, para:
  - IS (Imposto Seletivo), que não existe na OpenAPI;
  - gDif e crédito presumido;
  - CRT 4 com vigência ativa sem regra publicada;
  - CRT 3 com alíquota IBS/CBS vazia (zero só quando explícito).

## 2. Campos enviados à Geranet

Todos presentes na OpenAPI. O teste `calculo.test.ts` ("DIFAL fica com a Geranet e campos da Reforma existem na OpenAPI") e `reforma.test.ts` conferem isso.

| Campo | Origem | Observação |
|---|---|---|
| `cstIbscbs`, `cClassTribIbscbs` | grupo/snapshot + matriz | validados contra as tabelas de código |
| `aliquotaIbsUf`, `aliquotaIbsMun`, `aliquotaCbs` | grupo/snapshot + matriz | 4 casas (`"0.9000"`); vazio é erro para CRT 3 |
| `percentualReducaoIbsUf`, `percentualReducaoIbsMun`, `percentualReducaoCbs` | grupo/snapshot + matriz | |
| `ibscbsManual` | fixo `"0"` | os valores de IBS/CBS ficam com a Geranet (não duplicar cálculo) |
| `empresa.tpRegimeIBSCBS` | `empresas_fiscal.tp_regime_ibscbs` | omitido se não configurado |
| `gTribSN.*`, `cAtivSN` | não enviados | aguardam norma para o Simples |
| Grupo IS | não existe | bloqueio |

## 3. Pendentes

- Regras do Simples/MEI na NF-e (gTribSN, cAtivSN, pIBSSN, pCBSSN): só depois da NT oficial que fixar data e leiaute.
- IS, diferimento (gDif), crédito presumido, compras governamentais (`gTribCompraGov`) e tributação regular (`gTribRegular`): os campos existem parcialmente na OpenAPI, mas faltam regras de negócio e decisão contábil.
- Tabelas oficiais de cClassTrib e CST IBS/CBS: a importação está pronta (item 4), mas **nenhuma carga foi feita**. Os arquivos oficiais ainda precisam ser obtidos, sem dados fictícios.

## 4. Arquivos modificados (Fase 4)

**Novos**

- `lib/fiscal/reforma/{vigencias-ibscbs,campos-reforma-item,tp-regime-ibscbs}.ts` e `reforma.test.ts`.
- **Tabelas oficiais:**
  - `lib/fiscal/tabelas-oficiais/importar.ts` e `importar.test.ts`;
  - `app/api/master/fiscal/tabelas-oficiais/route.ts`: só Master, dry-run por padrão, `confirmar=true` para gravar.
  - Tabelas cobertas: NCM, CEST, CFOP, CST ICMS, CSOSN, CST PIS/COFINS, CST IPI, CST IBS/CBS, cClassTrib e cBenef.
  - Cada carga guarda versão com fonte, versão, publicação, vigência (início e fim), data de importação, nome e tamanho do arquivo, total de registros, sha256 e ambiente da carga (`producao`/`teste`). A RPC é atômica.

**Alterados**

- `resolver-politica-ibscbs.ts`, `montar-item.ts`, `montar-payload-nfce.ts`, `montar-payload-nfe.ts`.
- `payload-nfe-venda.ts`, `payload-nfe-operacao.ts`.
- `app/configuracoes/fiscal/{actions,page}.tsx`: regime federal, `tp_regime_ibscbs` e CRT 4.

## 5. Migrations necessárias (não aplicadas)

As mesmas da Fase 2, ambas validadas localmente (ver relatório da Fase 2, item 5):

- `20261218150000_fiscal_matriz_tributaria.sql`
- `20261218160000_fiscal_motor_fase2_fase4.sql`, que inclui `tp_regime_ibscbs`, `fiscal_tabelas_oficiais_itens`, as colunas novas de `fiscal_tabelas_versoes` e `rpc_importar_tabela_oficial`.

## 6. Resultados dos testes

- tsc limpo. Suíte completa: 2592 testes, as mesmas 19 falhas preexistentes, documentadas em `05-falhas-preexistentes.md`.
- `reforma` e `geranet`: 126/126. `importar`: 8/8, cobrindo:
  - hash;
  - CSV com aspas;
  - pontos removidos dos códigos;
  - tabela inválida;
  - carga de produção sem hash;
  - duplicidade (23505 → "já foi importada").
- `cenarios-nacionais`: Lucro Real com `aliquotaCbs "0.9000"`; MEI sem campos da Reforma.

## 7. Impactos nos clientes atuais

- **CRT 3 com IBS/CBS vazio passa a ser bloqueado.** É preciso preencher as alíquotas de teste de 2026 (validar com o contador) nos grupos fiscais ou na matriz antes do deploy.
- `tpRegimeIBSCBS` só é enviado se configurado, então quem não configurar não vê mudança.
- Simples e MEI: nenhum campo novo é enviado até haver norma.

## 8. Compatibilidade nacional

IBS por UF e por município vem da regra (matriz por UF de destino e vigência), sem tabela fixa embutida. Vale para as 27 UFs e todos os CRTs. Não há data global: cada regime tem a sua vigência, e as pendentes ficam explicitamente nulas.

## 9. Pendências de homologação

- H1, H4 e H5 de `06-roteiro-homologacao.md`.
- Aceite do grupo IBS/CBS com CRT 3 em 2026.
- Aceite de `tpRegimeIBSCBS` pela Geranet.
- Ausência do grupo para CRT 1 e 4.

## 10. Pendências de validação contábil

- Alíquotas de teste de 2026 (CBS 0,9% e IBS 0,1%) e cClassTrib por produto ou operação.
- Valor de `tpRegimeIBSCBS` por empresa.
- Tratamento de reduções e de operações sem incidência.
- Data e regras do Simples e MEI, quando houver NT.

## 11. Próximas etapas

1. Obter os arquivos oficiais e rodar a importação em dry-run, depois em ambiente de teste.
2. Homologar o CRT 3 com IBS/CBS.
3. Acompanhar a NT do Simples e só então ligar as vigências dos CRTs 1, 2 e 4 (com a norma citada em `vigencias-ibscbs.ts`).
4. Depois de autorização: migrations, deploy em prévia e produção.
