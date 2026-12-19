# Motor fiscal do UltraPDV: plano técnico (Fases 0 a 8)

Base: auditoria em `docs/auditoria-fiscal-geranet/` (18/12/2026) e as diretrizes de evolução do motor fiscal. A Geranet continua sendo o motor de emissão. Nenhuma regra da empresa hoje em produção (Simples, MT, CSOSN 500, CFOP 5405) serve de padrão para as demais.

Status: **Fases 0 e 1 implementadas localmente** (sem commit, migration aplicada ou deploy; ver `01-fase-0.md` e `02-fase-1.md`). As demais fases dependem de aprovação, uma de cada vez.

## 1. Princípios de arquitetura

1. **Isolamento por empresa.** Toda configuração fiscal tem `empresa_id`, RLS e guard no servidor. As tabelas oficiais (NCM, CEST, CFOP, CST, cClassTrib, alíquotas por UF) são globais, versionadas e só leitura para o cliente.
2. **Estabelecimento = CNPJ.** Hoje cada filial é uma `empresa` separada (com seu certificado, IE, séries e numeração). Não existe agrupamento de organização. Proposta (Fase 1): manter "empresa = estabelecimento fiscal" (porque certificado, IE, série e numeração são do CNPJ) e criar, se necessário, uma camada opcional `organizacoes` só para compartilhar cadastros. Nenhuma regra tributária é herdada automaticamente entre CNPJs; uma cópia explícita ("aplicar matriz da matriz na filial") gera registros próprios da filial.
3. **Quem calcula o quê** (contrato com a Geranet, OpenAPI v1.0.0):

| Tributo ou campo | Responsável | Observação |
|---|---|---|
| ICMS próprio, ST, FCP, FCP-ST, desoneração, diferimento, redução, crédito do Simples | **UltraPDV** | A Geranet "não calcula o ICMS" (`icmsManual`) |
| DIFAL (EC 87/2015) | **A confirmar com a Geranet** | O OpenAPI sugere cálculo automático, exceto com `tipoItem = 09`. Até a confirmação, o UltraPDV calcula e envia explicitamente (`icmsManual = 1` nos campos do DIFAL), para evitar cálculo em duplicidade |
| PIS, COFINS, IPI | UltraPDV calcula base e valor e envia | Hoje só vão CST e alíquota |
| IBS, CBS, IS | Geranet (`ibscbsManual = 0`) com CST, cClassTrib e alíquotas do UltraPDV | O UltraPDV simula para conferência e não envia valores calculados, para evitar duplicidade |
| vTotTrib (IBPT) | Geranet (`ibptAutomatico`) | Sem mudança |
| QR Code, assinatura, XML | Geranet | — |

4. **Motor determinístico.** Entrada: a operação (empresa, estabelecimento, destinatário, itens, natureza, modelo, finalidade, data). Saída: para cada item, a regra aplicada, os valores e os avisos, ou um erro explicativo. Mesma entrada → mesma saída. Sem configuração válida, a saída é erro, nunca um código ou alíquota padrão.
5. **Snapshot.** O resultado do motor é gravado na venda (evolução do `snapshot-tributario-venda.ts`), com a versão da matriz e das tabelas oficiais. A emissão e a reimpressão usam o snapshot.
6. **Vigência.** Toda regra, tabela oficial e obrigação tem `vigencia_inicio` e `vigencia_fim`. O padrão começou na Fase 0 (`lib/fiscal/reforma/vigencias-ibscbs.ts`).
7. **Parametrização por UF.** Exigências estaduais (prazos, limites da NFC-e, cBenef, vinculação de pagamento, contingência) ficam numa única tabela versionada `fiscal_regras_uf`, consultada por um único módulo. Não há `if (uf === "MT")` espalhado pelo código.

## 2. Fases, entregas e dependências

```
F0 ──► F1 ──► F2 ──► F3 ──► F5 ──► F8
         │      └──────► F7 ──┘
         ├──► F4 (pode correr em paralelo a F2, precisa estar pronta antes de 01/03/2027)
         └──► F6 (independe de F2; precisa de F1 para regras por UF)
```

Ajuste de ordem: a **Fase 4 (Reforma) foi antecipada**, para correr junto com a Fase 2, porque a Reforma alcança o Simples "a partir de 2027" (NT 2025.002 v1.61, p. 8). A data exata (01/03/2027 foi citada informalmente) **não está confirmada por norma oficial** e não é usada no código. A **Fase 6 (pagamentos)** pode começar logo depois da Fase 1, porque a rejeição 391 já ocorre em produção.

### Fase 0: proteções imediatas (FEITA LOCALMENTE)
Ver `01-fase-0.md`.

### Fase 1: arquitetura tributária multiempresa (FEITA LOCALMENTE, ver 02-fase-1.md)
- Modelo de dados (migrations preparadas, aplicadas só com autorização):
  - `fiscal_matriz_regras` (empresa_id, prioridade calculada, critérios, resultado, vigência, versão, ativo);
  - `fiscal_regras_uf` (global, versionada);
  - `fiscal_aliquotas_uf` (interna, interestadual, FCP; global, versionada);
  - `fiscal_mva` (global ou por empresa, conforme protocolo ou convênio);
  - `fiscal_beneficios` (cBenef por UF, global);
  - `fiscal_tabelas_versoes` (controle de carga das tabelas oficiais).
- Módulo `lib/fiscal/motor-tributario/` com interface única `calcularTributacaoOperacao(contexto)`, usada pelo PDV, pela NF-e, pela NFC-e, pela devolução e pelas operações. Os montadores Geranet passam a só traduzir o resultado em payload.
- Pré-validação fiscal **antes da cobrança**: o PDV chama o motor (server action com guard) ao entrar em "pagamento" e antes do TEF, e bloqueia com mensagem quando a NFC-e automática estiver ligada e a tributação for inválida.
- Isolamento: testes no harness `lib/multiempresa/` (cenário com várias empresas e RLS em memória). Revisão das RPCs e políticas das novas tabelas.
- Dependências: nenhuma além da Fase 0.

### Fase 2: tributos tradicionais (FEITA LOCALMENTE, ver 03-fase-2.md)
- ICMS próprio (bases com frete, seguro, outras despesas e desconto; redução; alíquota interna ou interestadual, incluindo 4% para importados pela Res. SF 13/2012).
- ST com MVA original ou ajustada, FCP e FCP-ST, ST retido (CST 60/CSOSN 500 com `vBCSTRet`, quando a UF exigir).
- DIFAL para não contribuinte (base única ou dupla, conforme a UF), desoneração, diferimento (`pDif`), crédito do Simples (`pCredSN`).
- PIS e COFINS (cumulativo e não cumulativo, monofásico, alíquota zero, suspensão), IPI.
- Arredondamento por item (2 casas no valor do imposto e 4 na alíquota) e conferência dos totais.
- Saída: retirar da lista de bloqueio temporário (`lib/fiscal/motor/suporte-icms.ts`) cada CST ou CSOSN quando o grupo correspondente estiver implementado e testado.
- Dependências: Fase 1.

### Fase 3: configurações e matriz tributária (telas) (TELA DA MATRIZ E SIMULADOR FEITOS LOCALMENTE)
- Evoluir as telas existentes: `/configuracoes/fiscal/empresa`, `/produtos/grupos-fiscais`, `/configuracoes/fiscal/naturezas`, cadastro de produto (aba fiscal), NF-e, NFC-e e contingência.
- Campos condicionais conforme CRT, CST/CSOSN e natureza: só aparecem MVA, redução, pDif e outros quando o código exige.
- Dois modos de uso:
  - "simples", com grupos prontos e revisados pelo contador da empresa (nunca prontos pelo sistema como regra universal);
  - "avançado", com a matriz completa.
- **Simulador**: dada uma operação (produto, destinatário, UF, natureza), mostra a regra escolhida, o motivo, os valores e os campos que irão à Geranet, sem emitir.
- Perfil "contador" com permissão para a matriz (usar `lib/permissoes`, sem registry paralelo).
- Aviso de GTIN inválido no cadastro (`avisoGtinCadastro` já existe).
- Dependências: Fases 1 e 2.

### Fase 4: Reforma Tributária (FEITA LOCALMENTE, ver 04-fase-4.md; Simples/MEI aguardam norma)
- `tpRegimeIBSCBS` (empresa), `cAtivSN` e `gTribSN` (item) da NT 2026.005, **antes de 01/03/2027**.
- Validação de cClassTrib contra o catálogo vigente (`fiscal_cclasstrib_catalogo`) e vigência das alíquotas, sem antecipar alíquotas futuras.
- Reduções, crédito presumido, diferimento, monofasia, Imposto Seletivo (por NCM), `cMunFGIBS`, finalidades de crédito e débito (5 e 6), novos eventos.
- Split payment (`pgtoVinc`) quando houver obrigação.
- CNPJ e chave alfanuméricos de ponta a ponta: cadastro, onboarding, destinatário, chave, consultas e máscaras. A base já existe em `lib/fiscal/documento/cnpj-alfanumerico.ts`.
- Mecanismo seguro de carga das tabelas oficiais: importação com hash, versão e vigência, aplicada só pelo Master.
- Dependências: Fase 1. Prazo: obrigação do Simples em 01/03/2027 (ainda falta conferir o texto oficial).

### Fase 5: adequação completa dos payloads Geranet
- Contrato tipado gerado do OpenAPI, com teste que falha se um campo enviado não existir no contrato.
- CSC: deixar de enviar (`csc`, `idCsc`, `empresa.codigoSegurancaContribuinte`) **depois que a Geranet confirmar** que o QR Code v3 é usado em todas as UFs.
- `POST /api/v1/nfe/consultar` como consulta principal da reconciliação, em qualquer UF, inclusive para extrair a chave existente numa 539.
- Consolidar as rotas antigas (`nfce-emitir`, `nfe-emitir`, `nfe55-emitir`) no cliente `chamarGeranet`: a tela de emissão de teste ainda usa `nfce-emitir`, e cerca de dez testes conferem os guards delas.
- Timeout calibrado com medição e coerente com o limite da função na Vercel.
- SVC-AN e SVC-RS na NF-e, cancelamento por substituição, unidade tributável.
- Validação XSD local dos XML de teste, com o pacote PL oficial guardado no repositório.
- Dependências: Fases 2 e 4 (para os grupos tributários).

### Fase 6: vinculação fiscal dos pagamentos
- Separar PIX estático (20) de PIX dinâmico (17) pelo provedor que confirmou o pagamento.
- PIX integrado (Geranet, C6): `tpIntegra 1`, CNPJ do PSP, e2eid validado e CNPJReceb.
- PIX PayGo: ler da resposta já existente da PGWebLib o e2eid e o CNPJ, sem alterar o motor TEF. Sem esses dados, bloquear a emissão.
- `idTermPag`: depende da Geranet. `tpIntegra 2` (POS) só onde a regra da UF permitir.
- Regras por UF em `fiscal_regras_uf`.
- Dependências: Fase 1. Migration nas formas de pagamento.

### Fase 7: compatibilidade nacional
- Preencher `fiscal_regras_uf` para as 27 UFs: prazos de cancelamento, limites e identificação na NFC-e, cBenef obrigatório, vinculação de pagamento, contingência, responsável técnico.
- Fonte oficial por linha e status de cada UF: implementado / testado / homologado.
- Matriz de compatibilidade em `docs/motor-fiscal/27-ufs.md`.
- Dependências: Fases 1, 2 e 6.

### Fase 8: testes, homologação e validação contábil
- Testes automatizados com empresas fictícias: diferentes UFs e regimes, mesmo produto com tributação diferente, séries iguais, caixas simultâneos, filiais, operação interna e interestadual, NF-e, NFC-e, Reforma, pagamentos, contingência e falhas de comunicação.
- XSD de todos os XML de teste.
- Homologação na Geranet/SEFAZ, **com autorização para cada bateria**, em pelo menos uma UF por autorizador.
- Roteiro de validação contábil, com casos para o contador conferir.
- Dependências: todas as anteriores, mas cada fase já entrega seus próprios testes.

## 3. Riscos do plano
- Data do Simples (01/03/2027) baseada em fontes secundárias concordantes: conferir o texto oficial antes de publicar.
- O DIFAL automático da Geranet ainda não foi esclarecido: há risco de cálculo em duplicidade, mitigado pelo envio explícito.
- Volume de dados oficiais por UF (MVA, FCP, benefícios): exige fonte confiável e manutenção.
- Novas tabelas exigem migrations, aplicadas só com autorização.
- Homologação depende de credenciamento por UF.
