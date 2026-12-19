# 08. Segurança contra duplicidade e perda de documentos

## 1. O que está correto

| Mecanismo | Evidência | Situação |
|---|---|---|
| Reserva atômica de número | `rpc_reservar_emissao_fiscal` (SECURITY DEFINER, `search_path = ''`, `pg_advisory_xact_lock` por empresa e chave de idempotência), migrations 20260814165000, 20260816170000 e 20260819100000 | CONFORME |
| Chave de idempotência estável | NFC-e pelo id da venda; o banco mostra 73 emissões para 73 origens distintas | CONFORME |
| Claim da tentativa antes da Geranet | `claimTentativaEmissaoFiscal` vem antes de `chamarGeranet` em todas as rotas ativas (nfce-emitir-venda: linhas 1841 e 1875) | CONFORME. O teste estrutural `estresse-homologacao.test.ts:469` falha só porque procura o texto "await chamarGeranet" |
| HTTP 200 não basta | `classificarRespostaEmitir` exige `situacao = sucesso`, chave de 44 caracteres e protocolo | CONFORME |
| Erro de rede ou timeout depois do envio | `classificarErroFetchGeranet` com `transmissaoPodeTerSaido` leva a `aguardando_reconciliacao` | CONFORME |
| Sem retransmissão automática de documento ambíguo | A reconciliação consulta (logs da Geranet e SEFAZ direta) e não reenvia | CONFORME (testes `reconciliar-emissao`, `consulta-geranet-processando`) |
| XML e PDF em hex | `decodificarArquivoFiscal`, `xmlPareceAutorizado`, `bufferParecePdf` | CONFORME |
| cStat separado do HTTP | `geranet_http_status` e `cstat` gravados em colunas separadas | CONFORME |
| cStat não inventado | PARCIAL: [cstat.ts](../../lib/fiscal/geranet/cstat.ts) deduz o código do texto ("Rejeição 204") e **atribui 539 quando a mensagem contém "Duplicidade… diferença na chave"**, mesmo sem cStat. É dedução, não invenção, mas convém gravar à parte o cStat original e o deduzido |

## 2. Achados críticos

### F03. Pendências antigas sem desfecho (P0)

Dados de produção, lidos em modo somente leitura:

| Modelo | Números | Situação | Desde |
|---|---|---|---|
| NF-e 55, série 100 | 102, 103 | `erro_comunicacao` | 19/08/2026 |
| NF-e 55, série 1 | 104, 106, 107, 108, 111 | `erro_comunicacao` | 19/08/2026 |
| NF-e 55, série 1 | 109, 110, 112, 113 | `aguardando_reconciliacao` | 19/08/2026 |
| NF-e 55, série 1 | 121 | `aguardando_reconciliacao` (SEFAZ-MT HTTP 500) | 28/09/2026 |
| NFC-e 65, série 1 | 10 | `erro_comunicacao` | 19/08/2026 |
| NFC-e 65, série 1 | 11, 12, 14, 16 | `aguardando_reconciliacao` | 19/08/2026 |

Estão parados há 3 a 4 meses e não se sabe se foram autorizados. Três problemas impedem resolvê-los:

- **Os logs da Geranet guardam no máximo 3.000 registros e 60 dias.** A fonte principal da reconciliação ([consultar-emissao.ts](../../lib/fiscal/geranet/consultar-emissao.ts)) já não alcança essas tentativas.
- A consulta direta à SEFAZ só funciona com chave e em MT ([consulta-protocolo.ts:148](../../lib/fiscal/sefaz/consulta-protocolo.ts)). A maioria dessas emissões **não tem `chave_acesso` gravada**.
- `POST /api/v1/nfe/consultar` da Geranet, que consulta por chave em qualquer UF, não é usado.

Consequências possíveis: notas autorizadas sem registro local, que não aparecem para o contador nem no SPED, ou números não usados e sem inutilização. Recomendação:

1. Recompor a chave de cada pendência a partir dos dados reservados (cUF, AAMM da tentativa, CNPJ, modelo, série, número, tpEmis e cNF já gravado em `codigo_numerico`).
2. Consultar por chave (Geranet `nfe/consultar` ou SEFAZ).
3. Gravar o XML autorizado; para os números comprovadamente não usados, inutilizar.

### F04. Rejeição 539 tratada como rejeição comum (P0)

Em produção, as NFC-e 12, 14, 25 e 26 receberam "Duplicidade de NF-e com diferença na Chave de Acesso". A 539 quer dizer que **a SEFAZ já tem uma NFC-e autorizada com a mesma série e o mesmo número, mas com outra chave**. Esse documento não está registrado no UltraPDV. `classificarRespostaEmitir` manda a 539 para `rejeitada` (estado final). O correto é:

1. Ler a chave existente, que a SEFAZ costuma devolver no `xMotivo`.
2. Consultar a chave e importar o XML autorizado.
3. Só então decidir a venda.

Causas prováveis a investigar: testes ou outro emissor usando a mesma série; tentativas em meses diferentes (o AAMM entra na chave); troca de tpEmis entre a emissão normal e a offline. O código já tem `consolidarEvidencia539`, mas o desfecho final continua sendo "rejeitada".

### F16. Timeout de 45 segundos (P2)

[cliente-geranet.ts:524](../../lib/fiscal/geranet/cliente-geranet.ts) usa 45 segundos; o exemplo oficial da Geranet usa 120. Um timeout curto aumenta o número de resultados ambíguos. Na Vercel, o limite de duração da função também entra na conta.

### F19. Numeração editável (P2)

A policy `admin_edita_numeracoes` permite ao administrador fazer UPDATE em `fiscal_numeracoes.proximo_numero` direto pelo cliente, e existe reserva com número manual (migration 20260819100000). Voltar a numeração produz 539 ou 204. Recomendação: alteração só por RPC auditada, sem permitir número menor que o maior já usado.

## 3. Cenários

| Cenário | Comportamento | Situação |
|---|---|---|
| Duplo clique ou requisição repetida | A mesma chave de idempotência devolve a mesma emissão | CONFORME |
| Dois caixas | Advisory lock e número único por empresa, modelo, série e ambiente | CONFORME |
| Timeout da Geranet ou da SEFAZ | `aguardando_reconciliacao` | CONFORME na decisão, NÃO CONFORME na recuperação (F03) |
| Queda de energia ou reinício do servidor durante o envio | O claim fica registrado; a emissão fica pendente | CONFORME na decisão; depende da reconciliação |
| Resposta atrasada | O claim impede uma segunda tentativa paralela | CONFORME |
| Autorizado fora do UltraPDV | Detectado como 539, mas não importado | NÃO CONFORME (F04) |
| Cancelado fora do UltraPDV | Sem consulta periódica de situação das autorizadas | NÃO IMPLEMENTADO |
| Consulta antes de nova tentativa | Existe para logs e para a SEFAZ-MT | PARCIAL |
| Recuperação por chave, número, série e protocolo | Chave: SEFAZ-MT. Número e série: logs (60 dias). Protocolo: não | PARCIAL |

## 4. Certificados, credenciais e isolamento entre empresas

| Item | Situação | Evidência |
|---|---|---|
| Certificado A1 (PFX/P12 em hex, sem Base64) | CONFORME | Segredos no Vault por empresa (`fiscal_segredos_refs`: API Key, certificado, senha, CSC, CSRT); o payload persistido é sanitizado (`payloadTentativaContemSegredo`) |
| Certificado A3 e plugin (`usarplugin`) | NÃO IMPLEMENTADO | Nenhuma ocorrência no código |
| Validade e renovação do certificado | NÃO IMPLEMENTADO | Nenhum alerta de vencimento (`notAfter`) |
| API Key e Bearer | CONFORME | Header `Authorization: Bearer`; chave por empresa no Vault |
| CSC | NÃO CONFORME (exposição desnecessária) | Enviado à Geranet em campos não documentados, inclusive na NF-e 55, embora o QR v3 o dispense |
| Homologação e produção | CONFORME | Ambiente e numeração por empresa e ambiente (`fiscal_ambiente_alteracoes`) |
| RLS | CONFORME no efeito | `fiscal_emissoes` e `fiscal_emissao_eventos`: RLS ativa, só SELECT para `authenticated` com `tem_acesso_empresa(empresa_id)` |
| Grants | P3 | `anon` e `authenticated` têm GRANT de INSERT, UPDATE e DELETE em `fiscal_emissoes` (e `anon` também em `fiscal_emissao_eventos`). A RLS bloqueia, mas os grants deveriam ser revogados por defesa em profundidade |
| Escrita por `service_role` | A verificar por rota | As rotas usam `createAdminClient` depois de `exigirAcessoOperacional`. Esta auditoria não revisou todas as 20 rotas linha a linha |

## 5. Armazenamento e guarda

| Item | Situação |
|---|---|
| XML autorizado (com protocolo) | Gravado em `fiscal_emissoes.xml_hex`. Nas 31 autorizadas e 8 canceladas de produção, todas têm XML |
| XML de cancelamento e de eventos | Gravado em `fiscal_emissao_eventos.xml_hex` (8 cancelamentos com XML) |
| DANFE e DANFE NFC-e | `pdf_hex`, ou regenerado por `gerar-pdf` (que ativa a mensalidade do CNPJ na Geranet) |
| Imutabilidade | NÃO IMPLEMENTADO: não há trigger que impeça alterar `xml_hex`, `chave_acesso` ou `protocolo` de uma emissão autorizada |
| Integridade | Validação de formato na gravação; não há hash (SHA-256) guardado para provar a integridade depois |
| Backup e guarda por 5 anos (art. 173 do CTN; guarda do XML) | Depende só do backup do Supabase; não há cópia em Storage nem exportação programada |
| Exportação para o contador e organização por competência | IMPLEMENTADO: `/contabilidade/xmls` e `app/api/contabilidade/zip` (`zip-competencia.ts`), separado por empresa |
| Dependência da Geranet | Baixa para as autorizadas (o XML fica local). Alta para as pendentes (logs de 60 dias) |
| Reimpressão | Usa o PDF e o XML gravados, sem recalcular |
