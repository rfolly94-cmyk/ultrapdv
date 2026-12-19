# 02. Integração com a API Geranet

Data da auditoria: 18/12/2026. Escopo: leitura de código, da documentação oficial da Geranet e do banco de produção (somente leitura, em transação `READ ONLY`). Nenhuma chamada foi feita à Geranet nem à SEFAZ.

## 1. Fontes da Geranet efetivamente lidas

| Fonte | Situação |
|---|---|
| `https://nfe.geranet.net/documentacao/introducao` | Lida integralmente |
| `https://nfe.geranet.net/llms.txt` | Lida integralmente |
| `https://nfe.geranet.net/api-v1-openapi.json` (1,68 MB, `info.version = 1.0.0`, sem data) | Baixada e processada localmente: 59 operações, 506 campos no corpo de `POST /api/v1/nfe/emitir` |
| `https://nfe.geranet.net/documentacao/nfe` (a página de NFC-e é a mesma) | Baixada e lida localmente (exemplos, contingência, eventos) |
| `https://nfe.geranet.net/documentacao/consulta-conta` | Lida integralmente (uso, cobranças, logs) |
| `https://nfe.geranet.net/documentacao/outros` | Lida integralmente (consulta de CNPJ) |
| `/documentacao/cte`, `/mdfe`, `/nfse`, `/gnre`, `/ciot`, `/nfcom` | Fora do escopo (o UltraPDV não emite esses documentos) |

Os caminhos `https://nfe.geranet.net/api/v1/openapi.json`, `/openapi.json`, `/documentacao/openapi` e `/documentacao/llms.txt` responderam 404.

## 2. Responsabilidades

| Responsável | O que faz |
|---|---|
| **UltraPDV** | Cadastro fiscal por empresa (CRT, grupo fiscal, CFOP, CST/CSOSN, NCM, CEST), reserva atômica de numeração, chave de idempotência, claim da tentativa, montagem do payload, guarda do certificado/CSC/API Key no Vault, gravação do XML/PDF retornado, reconciliação, cancelamento, CC-e, inutilização, impressão |
| **Geranet** | Validação do payload, geração e assinatura do XML (ACBr), cálculo de `vTotTrib` (IBPT automático), cálculo de IBS/CBS quando `ibscbsManual = "0"`, QR Code da NFC-e, transmissão à SEFAZ, DANFE/DANFE NFC-e em PDF, logs por 60 dias |
| **SEFAZ** | Autorização, rejeição, protocolo, eventos, consulta de situação. É a única fonte de verdade sobre a existência do documento |

Ponto crítico: segundo o próprio OpenAPI, a Geranet **não calcula o ICMS** (descrição de `icmsManual`: o comportamento padrão "já usa os campos informados e não calcula o ICMS"). O cálculo de ICMS, ST, FCP e DIFAL próprio é responsabilidade do emissor. Ver o relatório 05.

## 3. Chamadas feitas pelo UltraPDV

Cliente HTTP central: `chamarGeranet` em [cliente-geranet.ts:520](../../lib/fiscal/geranet/cliente-geranet.ts) (POST, `Authorization: Bearer`, `timeoutMs = 45_000` na linha 524). GET limitado a `/api/v1/logs` (linha 659).

| # | Arquivo e linha | Endpoint | Payload | Tratamento atual | Compatibilidade | Melhorias |
|---|---|---|---|---|---|---|
| 1 | [nfce-emitir-venda/route.ts:1878](../../app/api/fiscal/geranet/nfce-emitir-venda/route.ts) | `POST /api/v1/nfe/emitir` (modelo 65) | `montarPayloadNfceGeranet` + itens e pagamentos substituídos (linhas 1815-1829) | Reserva, claim e classificação (`classificarRespostaEmitir`); erro de rede vira `aguardando_reconciliacao` | Compatível, com campos não documentados (CSC) e sem ICMS próprio | Ver relatórios 04, 05 e 07 |
| 2 | [nfce-contingencia-venda/route.ts:2220](../../app/api/fiscal/geranet/nfce-contingencia-venda/route.ts) | `POST /api/v1/nfe/emitir` com `contingencia = "sim"` | Mesmo montador, offline (tpEmis 9) | Grava `xml_contingencia_hex` | Compatível com a documentação de contingência offline | Validar o HTTP 202 `contingencia_pendente` documentado |
| 3 | [transmitir-contingencia.ts:449](../../lib/fiscal/contingencia/transmitir-contingencia.ts) | `POST /api/v1/nfe/emitir` com `acao = "transmitirContingencia"` | `xmlContingencia` em hex | Transmissão posterior | Compatível com o exemplo oficial | Sem achados novos |
| 4 | [nfe-emitir-venda/route.ts:1016](../../app/api/fiscal/geranet/nfe-emitir-venda/route.ts) | `POST /api/v1/nfe/emitir` (modelo 55) | `montarPayloadNfeGeranet` | Reserva, claim e classificação | Compatível, sem ICMS próprio | Relatório 03 |
| 5 | [nfe-emitir-operacao/route.ts:392](../../app/api/fiscal/geranet/nfe-emitir-operacao/route.ts) | `POST /api/v1/nfe/emitir` (55, operações) | Remessa, transferência, bonificação etc. | Igual ao 4 | Igual ao 4 | Relatório 03 |
| 6 | [nfe-emitir-devolucao-fornecedor/route.ts:974](../../app/api/fiscal/geranet/nfe-emitir-devolucao-fornecedor/route.ts) | `POST /api/v1/nfe/emitir` (55, finalidade 4) | Com `documentoFiscalReferenciado` por item | Igual ao 4 | Compatível com a VC02-14 (NT 2025.002) | Validar `icmsModBc = 3` recomendado pela Geranet em devolução |
| 7 | [cancelar/route.ts:1035](../../app/api/fiscal/emissoes/[id]/cancelar/route.ts) | `POST /api/v1/nfe/cancelar` | Chave, protocolo, justificativa (mínimo 15 caracteres) | Evento em `fiscal_emissao_eventos` com XML | Compatível (evento 110111) | 110112 (substituição) não implementado |
| 8 | [carta-correcao/route.ts:765](../../app/api/fiscal/emissoes/[id]/carta-correcao/route.ts) | `POST /api/v1/nfe/carta-correcao` | Chave, sequência, texto | Evento com XML | Compatível (cStat 135) | Sem achados novos |
| 9 | [inutilizar-numeracao.ts:278](../../lib/fiscal/inutilizar-numeracao.ts) | `POST /api/v1/nfe/inutilizar-numeracao` | Faixa, justificativa | Classificação própria | Compatível (cStat 102) | Usar nas pendências antigas (relatório 08) |
| 10 | [obter-documento-fiscal.ts:356](../../lib/fiscal/obter-documento-fiscal.ts) | `POST /api/v1/nfe/gerar-pdf` | XML autorizado | Regenera o DANFE | Compatível | Cada PDF gerado ativa a mensalidade do CNPJ no mês (página "Uso e cobranças") |
| 11 | [consultar-emissao.ts](../../lib/fiscal/geranet/consultar-emissao.ts) | `GET /api/v1/logs` e `/logs/{id}` | Filtro por CNPJ e endpoint | Fonte principal da reconciliação | Compatível, porém frágil: logs limitados a 3.000 itens e 60 dias | Usar `POST /api/v1/nfe/consultar` |
| 12 | `testar-conexao/route.ts` | `GET /api/v1/user` | — | Valida a API Key | Compatível | Sem achados novos |
| 13 | [nfce-emitir/route.ts:1552](../../app/api/fiscal/geranet/nfce-emitir/route.ts), [nfe-emitir/route.ts:1742](../../app/api/fiscal/geranet/nfe-emitir/route.ts), `nfe55-emitir/route.ts:1536` | `POST /api/v1/nfe/emitir` com `fetch` direto | Rotas antigas | Não são chamadas pela interface (nenhum `fetch` em `components/`), mas continuam publicadas | Duplicam o cliente HTTP | Desativar com 410 (achado F18) |

**Consulta direta à SEFAZ (fora da Geranet):** [consulta-protocolo.ts:148](../../lib/fiscal/sefaz/consulta-protocolo.ts) monta `consSitNFe` por SOAP com mTLS usando o certificado da empresa, **somente para chaves de MT (cUF 51)**. É compatível com a Geranet porque apenas consulta, mas não serve a outras UFs.

## 4. Recursos da Geranet que o UltraPDV não usa

| Recurso | Endpoint ou campo | Relevância |
|---|---|---|
| Consulta de situação por chave | `POST /api/v1/nfe/consultar` | **Alta.** O comentário em [consultar-emissao.ts:278](../../lib/fiscal/geranet/consultar-emissao.ts) afirma que o OpenAPI "não expõe consulta"; hoje expõe. Resolve a reconciliação em qualquer UF |
| ICMS próprio, ST, FCP, DIFAL, desoneração, diferimento | `icmsBc`, `icmsAliquota`, `icmsValor`, `icmsManual`, `icmsModBcSt`, `icmsMva`, `icmsFcp*`, `pICMSUFDest` etc. | **Crítica** (relatório 05) |
| Crédito do Simples | `pCredSN`, `vCredICMSSN` | Alta (CSOSN 101/201/900) |
| cBenef | `codigoBeneficio` | Alta em UFs que exigem |
| IBS/CBS do Simples (NT 2026.005) | `empresa.tpRegimeIBSCBS`, `itens[].cAtivSN`, `itens[].gTribSN` | **Crítica para 2027** |
| Pagamentos vinculados (split payment preparatório) | `pagamento.pgtoVinc[]` | Futuro |
| Município do fato gerador do IBS | `nfe.cMunFGIBS` | Futuro ou condicional |
| Compras governamentais | `nfe.compraGoverno` | Baixa no varejo |
| SVC-AN e SVC-RS (contingência da NF-e) | `contingencia = "svc-an"` ou `"svc-rs"` | Média |
| Cancelamento por substituição (110112) | `chaveSubstituta` | Média (NFC-e) |
| Manifestação e distribuição DF-e | `/nfe/manifestar`, `/nfe/consultar-notas` | Média (entrada de mercadorias) |
| Consulta cadastral de CNPJ | `POST /api/v1/cnpj/consultar` | Média (cadastro de clientes e IE) |
| Certificado A3 via plugin | `usarplugin = "sim"` | Comercial |
| Unidade tributável | `unidadeTributavel`, `quantidadeTributavel`, `valorUnitarioTributavel` | Média |
| Rastro, medicamentos, combustíveis, veículos | `rastro[]`, `med[]`, `codigoAnp`, `veicProd` | Por segmento |
| Autorizados a baixar o XML | `autorizadosXml[]` | Baixa (contador) |
| Retenções de PIS/COFINS | `retencoes` | Baixa |
| DANFE simplificado (NT 2026.003) | `tpImp = 6` | Baixa |

## 5. Campos enviados que não constam da documentação

Comparação automática entre as chaves do payload e as 504 chaves do OpenAPI e dos exemplos:

| Campo enviado | Onde | Observação |
|---|---|---|
| `idCsc` e `csc` (na raiz) | [montar-payload-nfce.ts:294](../../lib/fiscal/geranet/montar-payload-nfce.ts) | Não documentado. O XML autorizado em produção usa **QR Code versão 3** (`...|3|1`), que dispensa o CSC (NT 2025.001) |
| `empresa.idCodigoSegurancaContribuinte` e `empresa.codigoSegurancaContribuinte` | [montar-payload-nfce.ts:205](../../lib/fiscal/geranet/montar-payload-nfce.ts) e [montar-payload-nfe.ts:904](../../lib/fiscal/geranet/montar-payload-nfe.ts) | Não documentados. Na NF-e 55 o CSC não tem função e é transmitido sem necessidade |
| `nfe.fusoHorario` | NFC-e e NF-e | A documentação diz que "não é usado". É inofensivo |
| `nfe.modelo` e `nfe.ambiente` (dentro de `nfe`) | NFC-e | Aparecem nos exemplos; são redundantes com a raiz |

Não foram encontrados campos obsoletos rejeitados.

## 6. Tratamento de respostas

Ver o relatório 08. Em resumo: o HTTP 200 sozinho não autoriza; exige-se `situacao = sucesso`, chave de 44 caracteres e protocolo ([classificar-emissao.ts](../../lib/fiscal/geranet/classificar-emissao.ts), `classificarRespostaEmitir`). A cStat 539 é tratada como rejeição terminal, o que é incorreto (achado F04).
