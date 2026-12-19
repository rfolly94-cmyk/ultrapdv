# Fase 0: proteções imediatas e validações fiscais

Data: 18/12/2026. Alterações **somente locais**. Sem commit, push, deploy, migration, emissão ou chamada externa. Documentos fiscais antigos e as 18 pendências ficaram fora do escopo, conforme a diretriz.

## Entregas

| # | Proteção | Arquivos | Efeito |
|---|---|---|---|
| 1 | **Vigência do IBS/CBS por regime, sem data global fixa** | `lib/fiscal/reforma/vigencias-ibscbs.ts` (novo), `lib/fiscal/geranet/resolver-politica-ibscbs.ts` | Tabela com regimes, início, fonte e grau de confirmação; detecta conflito e ausência. O Simples, o sublimite e o MEI passam de 04/01/2027 para **01/03/2027** (Ato Conjunto RFB/CGIBS 7/2026, publicado no DOU em 13/11/2026). O texto oficial não pôde ser lido (o portal nacional e o DOU recusaram o acesso automatizado); várias fontes secundárias concordam. O regime normal mantém o comportamento atual |
| 2 | **Bloqueio temporário dos códigos de ICMS que exigem valores** | `lib/fiscal/motor/suporte-icms.ts` (novo), `lib/fiscal/geranet/resolver-icms-geranet.ts` | CST 00, 02, 10, 15, 20, 30, 51, 53, 61, 70 e 90 e CSOSN 101, 201, 202, 203 e 900 não emitem. A mensagem diz o motivo, que o bloqueio é temporário (Fase 2) e para não trocar o código só para emitir. Seguem liberados: CSOSN 102, 103, 300, 400 e 500 e CST 40, 41, 50 e 60. Vale para NF-e, NFC-e e devolução, porque todas passam pelo mesmo resolvedor |
| 3 | **Bloqueio visível antes da venda** | `lib/fiscal/status-fiscal-produto.ts`, `app/produtos/grupos-fiscais/grupo-fiscal-form.tsx` | Produto com código bloqueado aparece como "Fiscal pendente" com o motivo. No grupo fiscal, o código aparece como "(emissão temporariamente indisponível)". A configuração continua podendo ser salva: a decisão tributária é da empresa |
| 4 | **GTIN validado** | `lib/fiscal/gtin.ts` (novo), `lib/fiscal/geranet/montar-item.ts`, `lib/fiscal/entrada/montar-item-devolucao.ts` | Só GTIN-8, 12, 13 ou 14 com dígito verificador válido, fora das faixas de circulação restrita, vai no cEAN/cEANTrib. Antes, o código de barras era enviado como estava (até com letras). Código interno ou inválido sai como "SEM GTIN" |
| 5 | **CNPJ alfanumérico recusado, nunca truncado** | `lib/fiscal/documento/cnpj-alfanumerico.ts` (novo), `montar-payload-nfce.ts`, `montar-payload-nfe.ts` | Validador oficial do DV (exemplo da Receita: 12.ABC.345/01DE-35), base para a Fase 4. Na emissão, um CNPJ alfanumérico interrompe a montagem com mensagem clara, em vez de perder as letras. Hoje o cadastro e o onboarding só aceitam CNPJ numérico, então não havia corrupção em produção |

## Itens avaliados e não alterados (com motivo)

- **Rejeição 539:** o estado operacional (`resolverEstadoOperacionalFiscal`) já trata a 539 como ambígua, bloqueia nova tentativa e oferece reconciliação. O achado F04 da auditoria estava parcialmente exagerado. O que falta é extrair a chave existente e consultá-la, o que depende de `POST /nfe/consultar` (Fase 5).
- **Rotas antigas de emissão:** a tela de emissão de teste (`/configuracoes/fiscal/integracao/emissao-teste`) usa `nfce-emitir`, e cerca de dez testes conferem os guards dessas rotas. Desativar agora quebraria funcionalidade. Vão para a Fase 5.
- **PIX 17/20 e vinculação:** exige migration e dados reais dos provedores (Fase 6).
- **CSC:** depende da confirmação da Geranet (Fase 5).
- **Empresas existentes:** consultei a produção só por leitura. O único grupo fiscal ativo usa CSOSN 500, que segue liberado. Nenhuma empresa existente é afetada pelo bloqueio.

## Testes

- Novo: `lib/fiscal/fase0-protecoes.test.ts`, com **14 testes, todos aprovados**. Usa seis empresas fictícias: Simples MT, Simples SP, MEI BA, Lucro Presumido RS, Lucro Real PR e excesso de sublimite GO, com o mesmo produto e tributação diferente. Cobre vigências e conflitos, bloqueio temporário de todos os códigos sem suporte, independência entre empresas, status no cadastro, GTIN e CNPJ alfanumérico.
- Ajustado: `lib/fiscal/geranet/resolver-icms-geranet.test.ts`. Três casos usavam CST 00, agora bloqueado de propósito. Passaram a usar CST 40, 41 ou 60, com o mesmo objetivo (CRT 2/3 → `icmsCst`, isolamento entre empresas), e ganharam o caso D2, que confirma o bloqueio do CST 00.
- Suíte completa (`lib/**/*.test.ts`): **2.523 testes, 2.504 aprovados, 19 falhas.** As 19 são exatamente as falhas já conhecidas da linha de base, em PDV, Connector, caixa e impressão, todas verificações de texto e fora dos arquivos alterados.
- `npx tsc --noEmit`: sem erros. ESLint nos arquivos alterados: sem erros (1 aviso antigo em `montar-payload-nfce.ts`).
- Não validado: XSD (sem schemas), homologação Geranet/SEFAZ (proibida nesta etapa), isolamento por RLS no banco (as novas regras são puras e não tocam no banco).

## Riscos e pendências

1. **Confirmar a data de 01/03/2027** no texto oficial do Ato Conjunto 7/2026 antes de publicar. Se a data for outra, basta mudar uma linha em `vigencias-ibscbs.ts`.
2. Até a Fase 4, o Simples emitirá IBS/CBS a partir de 01/03/2027 **sem** `gTribSN`, `cAtivSN` e `tpRegimeIBSCBS`. A Fase 4 precisa estar pronta antes dessa data.
3. O bloqueio temporário impede emissão para clientes de regime normal com CST tributado. É intencional e assim fica até a Fase 2.
4. A validação do GTIN não consulta o Cadastro Centralizado de GTIN (prefixos 789/790). Um GTIN bem formado, mas não cadastrado, ainda pode ser rejeitado pela SEFAZ.
5. A pré-validação no PDV antes da cobrança TEF fica para a Fase 1. Na Fase 0, o aviso aparece no cadastro do produto.
