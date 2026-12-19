# 06. Reforma Tributária (IBS, CBS e IS): 2026 e 2027

## 1. Fontes e grau de confirmação

| Fato | Fonte | Grau |
|---|---|---|
| NT 2025.002-RTC versão **1.61, de dezembro de 2026**, com histórico até a 1.61 | PDF oficial no portal SVRS (`dfe-portal.svrs.rs.gov.br`, `NT_2025.002_v1.61_RTC_NF-e_IBS_CBS_IS.pdf`), texto extraído localmente | Confirmado |
| Regra **UB12-10** (grupo IBSCBS obrigatório): "implementação em homologação para NFe com data de emissão maior ou igual a 01/07/2026 e emitente com CRT 3"; "implementação futura para produção" | Mesma NT, seção 7, grupo UB | Confirmado |
| Novas regras da 1.60: homologação em 22/02/2027 e produção em 22/03/2027; outro bloco com homologação em 29/03/2027 e produção em 26/04/2027 | Mesma NT, cronograma | Confirmado (a coluna de datas foi lida do PDF diagramado; conferir no original) |
| As regras de IBS/CBS só são aplicadas a documentos que trazem os campos; a validade jurídica segue a legislação | Mesma NT, notas do cronograma | Confirmado |
| NT 2026.005 (IBS/CBS no Simples): leiaute em produção em 14/12/2026; obrigatoriedade do Simples na NF-e/NFC-e passou de 01/01/2027 para **01/03/2027** pelo Ato Conjunto RFB/CGIBS nº 7/2026 | Fontes secundárias (Tax360, NS Tecnologia, Gerador DANFE) | **A confirmar no texto oficial** |
| 2026: CBS de 0,9% e IBS de 0,1%, com recolhimento dispensado para quem cumprir as obrigações acessórias | LC 214/2025 (fontes secundárias) | A confirmar no texto da LC |
| 2027: extinção de PIS e COFINS e início da CBS; IBS de 0,05% estadual + 0,05% municipal. A alíquota de referência da CBS diverge entre as fontes | Fontes secundárias | A confirmar (Resolução do Senado) |
| CNPJ alfanumérico: IN RFB 2.229/2024, atribuído a novas inscrições a partir de julho de 2026 | gov.br/receitafederal | Confirmado |
| Geranet: campos IBS/CBS, IS, gTribSN (NT 2026.005), `tpRegimeIBSCBS`, `pgtoVinc`, `cMunFGIBS`, `compraGoverno`, CNPJ e chave alfanuméricos | OpenAPI da Geranet | Confirmado |

O Portal Nacional da NF-e (`nfe.fazenda.gov.br`) recusou o acesso automatizado (erro de certificado TLS e laço de redirecionamento). Por isso, MOC, pacote de schemas e a lista completa de NTs ficaram **NÃO VALIDADOS**.

## 2. Situação do UltraPDV

| Item | Geranet | UltraPDV | Situação |
|---|---|---|---|
| CST IBS/CBS e cClassTrib | Sim | Sim, no grupo fiscal; formato validado (3 e 6 dígitos) | PARCIAL: não verifica se o cClassTrib existe na tabela vigente, embora existam `fiscal_cclasstrib_catalogo` e `fiscal_cst_ibscbs_catalogo` |
| Alíquotas IBS UF, IBS município e CBS | Sim | Sim, digitadas por grupo | PARCIAL: alíquota fixa no grupo, sem vigência; risco de "alíquota futura antecipada" ou desatualizada |
| Reduções (gRed) | Sim | Sim | CONFORME no formato |
| Diferimento, crédito presumido, transferência de crédito, estorno, ajuste de competência | Sim (`ibsCbs.*`) | Não | NÃO IMPLEMENTADO |
| Monofasia (combustíveis) | Sim | Não | NÃO APLICÁVEL hoje |
| Imposto Seletivo | Sim (`cstIs`, `cClassTribIs`, `aliquotaIs`) | Não | NÃO IMPLEMENTADO (obrigação futura, por NCM) |
| Totais IBSCBSTot | Calculados pela Geranet | — | Depende da Geranet |
| `cMunFGIBS` | Sim | Não | Obrigação condicional |
| Finalidades crédito e débito (5 e 6) | Sim | Indisponíveis | NÃO IMPLEMENTADO |
| Simples: `tpRegimeIBSCBS`, `cAtivSN`, `gTribSN` (NT 2026.005) | Sim | **Não** (teste E6) | NÃO IMPLEMENTADO: OBRIGAÇÃO FUTURA IMINENTE |
| Pagamento vinculado e split payment (`pgtoVinc`) | Sim (preparatório) | Não | OBRIGAÇÃO FUTURA |
| CNPJ alfanumérico | Sim | **Não**: `somenteDigitos` em CNPJ e chave (teste E9) e regex `\d{44}` em [documento-fiscal.ts:218](../../lib/fiscal/documento-fiscal.ts) (teste E14). A classificação da resposta faz `replace(/\D/g, "")` na chave | NÃO CONFORME (vigente desde julho de 2026 para novas inscrições) |
| Chave de acesso alfanumérica | Sim | Não | NÃO CONFORME |
| DANFE com IBS/CBS | Gerado pela Geranet | — | Depende da Geranet |

## 3. Achado crítico de prazo (P0): a data de 04/01/2027 está fixa no código

[resolver-politica-ibscbs.ts:34](../../lib/fiscal/geranet/resolver-politica-ibscbs.ts) define `INICIO_IBSCBS_SIMPLES_NFE = "2027-01-04"`. A partir dessa data (17 dias depois desta auditoria), todo emitente CRT 1, 2 ou 4 passa a enviar o grupo IBS/CBS (teste E5), com três problemas:

1. Sem `gTribSN`, `cAtivSN` e `tpRegimeIBSCBS`, que são os campos próprios do Simples na NT 2026.005 (teste E6).
2. Com as alíquotas do grupo fiscal, que em produção estão **zeradas** (CST 000, cClassTrib 000001).
3. Com a obrigatoriedade possivelmente adiada para 01/03/2027 (Ato Conjunto 7/2026, a confirmar).

Risco: rejeições em massa ou documentos com IBS/CBS incorretos a partir de 04/01/2027, sem que nenhuma alteração seja publicada. Recomendação: antes de 04/01/2027, validar em homologação ou adiar a data após confirmar a norma (relatório 12).

Para CRT 3, o grupo IBS/CBS já é enviado em 2026 (modo "normal"), o que a NT permite como facultativo. Não foi validado em homologação com alíquotas de teste.

## 4. Cronograma consolidado

| Data | Evento | Tipo | Fonte |
|---|---|---|---|
| 01/07/2026 | UB12-10 em homologação (CRT 3) | Homologação | NT 2025.002 v1.61 |
| Julho de 2026 | Primeiros CNPJ alfanuméricos | Vigente | IN RFB 2.229/2024 |
| 03/11/2026 | VC02-14 (devolução com DFeReferenciado) em produção | Vigente | NT 2025.002 v1.61 |
| 14/12/2026 | Leiaute da NT 2026.005 em produção | Vigente (facultativo) | Secundária |
| 01/01/2027 | CBS e IBS reais; fim de PIS e COFINS | Obrigação futura | LC 214/2025 |
| 04/01/2027 | **Ativação interna do UltraPDV para CRT 1, 2 e 4** | Regra do código | `resolver-politica-ibscbs.ts` |
| 01/03/2027 | Obrigatoriedade IBS/CBS do Simples na NF-e/NFC-e (a confirmar) | Obrigação futura | Ato Conjunto 7/2026 (secundária) |
| 22/02/2027 e 22/03/2027 | Novas regras da v1.60 (homologação e produção) | Obrigação futura | NT 2025.002 v1.61 |
| 29/03/2027 e 26/04/2027 | Segundo bloco de regras da v1.60 | Obrigação futura | NT 2025.002 v1.61 |
| A definir | UB12-10 em produção | Obrigação futura | NT 2025.002 v1.61 |

Nenhuma alíquota futura deve ser aplicada antecipadamente. O sistema atual não aplica nenhuma automaticamente: usa o que está no grupo fiscal.
