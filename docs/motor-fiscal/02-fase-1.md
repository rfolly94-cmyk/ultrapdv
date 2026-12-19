# Fase 1: arquitetura tributária multiempresa

Data: 18/12/2026. Alterações **somente locais**: sem commit, push, deploy, emissão nem escrita no banco remoto. A migration foi **preparada e validada num Postgres 17 local descartável**, mas **não foi aplicada**.

## 1. O que foi entregue

### 1.1 Modelo de dados (migration preparada)
`supabase/migrations/20261218150000_fiscal_matriz_tributaria.sql`

| Objeto | Escopo | Finalidade |
|---|---|---|
| `fiscal_matriz_regras` | Por empresa, com RLS | Regras com critérios (CRT, grupo, produto, NCM por prefixo, CEST, origem, natureza, modelo, finalidade, operação, UF e município de destino, tipo de destinatário, consumidor final) e resultado (CFOP, CST/CSOSN, ICMS, ST/MVA, FCP, cBenef, diferimento, desoneração, PIS, COFINS, IPI, IBS/CBS, informação adicional), com vigência e versão |
| `fiscal_matriz_regras_historico` | Por empresa | Cada versão anterior, gravada por trigger, sem possibilidade de alteração |
| `fiscal_regras_uf` | Global, versionada | Exigências estaduais parametrizadas (prazos, limites da NFC-e, cBenef, pagamentos, contingência) com fonte |
| `fiscal_aliquotas_icms_uf`, `fiscal_mva`, `fiscal_beneficios_uf` | Global, versionada | Alíquotas internas e interestaduais com FCP, MVA por protocolo e cBenef por UF |
| `fiscal_tabelas_versoes` | Global | Versão, fonte, hash SHA-256 e vigência de cada carga de tabela oficial |
| `empresas_fiscal.regime_federal` | Por empresa | Regime federal (MEI, Simples, Presumido, Real), separado do CRT |

Segurança, verificada no banco local:

- Uma regra não pode referenciar grupo, produto ou natureza de outra empresa, nem mudar de empresa (trigger com `search_path = ''`).
- O cliente só lê; quem escreve é o servidor (`service_role`), sem DELETE.
- Tabelas oficiais aceitam só inserção de nova versão; a única alteração permitida é encerrar a vigência.
- `anon` não tem acesso a nada.
- A regra precisa definir ao menos um resultado. Os percentuais têm limites e os códigos têm formato validado.
- **Nenhuma alíquota, MVA ou benefício é inserido**: nada é inventado. A carga com fonte oficial fica para a Fase 7.

### 1.2 Motor único de resolução: `lib/fiscal/motor-tributario/`

| Arquivo | Papel |
|---|---|
| `tipos.ts` | Contexto da operação (sempre uma empresa), item, regra e resultado |
| `resolver-regras.ts` | Seleção determinística: critério nulo vale qualquer valor; especificidade por pesos (potências de 2, de modo que um critério mais forte sempre vence combinações dos mais fracos); aplicação em camadas, da regra mais geral para a mais específica; **empate com valores diferentes é conflito e bloqueia**; análise estática de conflitos da matriz |
| `resolver-tributacao.ts` | `resolverTributacaoOperacao`: regra base (snapshot ou grupo) mais a matriz, com validações acumuladas (contexto, NCM, CEST, origem, CFOP × operação × entrada/saída, NFC-e só interna e para consumidor final, CRT × CST/CSOSN, bloqueio temporário de ICMS, CST de PIS/COFINS, IBS/CBS conforme a vigência, cBenef). Avisa quando a matriz define campos que ainda não vão à Geranet. Produz a entrada atual do montador Geranet e o resumo da decisão (versão do motor e regras com versão) para o snapshot |
| `base-tributaria.ts` | Regra base: snapshot congelado; na falta dele, o grupo fiscal atual no mesmo formato; na falta dos dois, `null` (vira erro) |
| `carregar-regras.ts` | Lê só a empresa da sessão (filtro explícito). Tabela ausente (migration não aplicada) → segue só com a regra base. Qualquer outro erro, ou regra de outra empresa, bloqueia |
| `pre-validar-venda.ts` | Pré-validação da venda de PDV (NFC-e) sobre dados já filtrados pela empresa |

**Responsabilidades (sem cálculo em duplicidade):** nesta fase o motor decide **qual** tributação vale e valida. Não calcula valores. O cálculo de ICMS, ST, FCP e DIFAL entra na Fase 2, sobre este mesmo resultado. IBS/CBS e IBPT continuam calculados pela Geranet.

### 1.3 Pré-validação antes da cobrança no PDV
- `app/pdv/tributacao-actions.ts` (nova server action, só leitura):
  - sessão, vínculo ativo e permissão `pdv.finalizar_venda` conferidos no servidor;
  - empresa vinda da sessão;
  - todas as leituras filtradas por `empresa_id`;
  - sem admin client;
  - só se aplica quando a própria empresa emite NFC-e automaticamente (decisão do servidor).
- `components/pdv/pdv-shell.tsx`: ao abrir o pagamento, a conferência roda em segundo plano. Se houver problema, o modal de pagamento mostra um aviso âmbar com as pendências **antes de cobrar**. A venda não é bloqueada, porque falha de NFC-e não desfaz venda. Também não muda nada no pagamento, no TEF nem na finalização. Uma resposta atrasada é descartada se o operador reabrir o pagamento.

## 2. Decisões de arquitetura
1. **Estabelecimento = empresa (CNPJ).** Não existe hoje um conceito de organização ou filial: cada filial é uma `empresa` com certificado, IE, séries e numeração próprios, o que é correto do ponto de vista fiscal. Nenhuma regra é herdada entre CNPJs. Uma camada opcional de "organização", só para copiar cadastros, fica registrada como evolução e não é pré-requisito.
2. **A matriz é aplicada na emissão, com o contexto da operação.** Destino, contribuinte e natureza só são conhecidos nesse momento. O snapshot da venda continua congelando a regra base (grupo). A decisão da matriz (regras e versões) é gravada com a emissão pelo `resumoDecisaoTributaria` (ligação às rotas na Fase 2).
3. **Ligação às rotas de emissão adiada para a Fase 2.** Sem a migration aplicada e sem a tela de cadastro de regras (Fase 3), não há regras para aplicar. O teste "sem regras, o motor reproduz exatamente o grupo fiscal atual" garante que a troca nas rotas na Fase 2 não muda o comportamento de quem não usa a matriz.

## 3. Testes
- Novo `lib/fiscal/motor-tributario/motor-tributario.test.ts`, com **19 testes, todos aprovados**:
  - equivalência com o comportamento atual;
  - snapshot prevalece sobre o grupo atual;
  - prioridade e camadas;
  - determinismo com 10 ordens embaralhadas;
  - conflito e análise estática;
  - vigência e regra inativa;
  - destinatário contribuinte e consumidor final;
  - CFOP incoerente e exterior;
  - NFC-e interestadual ou para contribuinte;
  - validações acumuladas e bloqueio temporário;
  - avisos de campos não transmitidos e resumo da decisão;
  - duas empresas (MT Simples e SP Lucro Real) com o mesmo produto e regras diferentes;
  - regra de outra empresa bloqueia;
  - 60 resoluções simultâneas de duas empresas (vários caixas) sem interferência;
  - carregador (filtro, tabela ausente, erro, dado de outra empresa);
  - pré-validação do PDV (válido, produto de outra empresa, código sem suporte, item avulso, fuso ausente);
  - guards da action conferidos no código-fonte.
- Banco local (Postgres 17, tabelas-esboço): migration aplicada sem erro, mais as verificações de segurança da seção 1.1. Roteiro em `docs/motor-fiscal/verificacao-local-matriz.sql`, só para banco descartável.
- Suíte completa: **2.542 testes, 2.523 aprovados, 19 falhas**. São as mesmas 19 falhas da linha de base, conferidas uma a uma (todas de texto, em PDV, Connector, caixa e impressão).
- `tsc` sem erros. ESLint sem erros nos arquivos novos. Os erros de `pdv-shell.tsx` já existiam e não estão nas linhas alteradas.

## 4. Riscos e pendências
- A migration precisa de autorização para ser aplicada. Até lá, o motor opera só com a regra base, e o PDV só valida a regra base (grupo).
- A conferência no PDV acrescenta algumas leituras ao abrir o pagamento, em segundo plano e sem bloquear. Falta medir em produção.
- Itens avulsos ainda não são pré-validados (a emissão valida). Fica para a Fase 3.
- Pré-validação da NF-e no formulário de emissão: Fase 2, junto com a ligação às rotas.
- Nada foi testado em homologação Geranet/SEFAZ (proibido nesta etapa).

## 5. Próximo passo: Fase 2 (tributos tradicionais), com a Fase 4 em paralelo
- Ligar o motor às rotas de NF-e, NFC-e, devolução e operações.
- Calcular ICMS próprio, ST/MVA, FCP, DIFAL, diferimento, desoneração, crédito do Simples, PIS, COFINS e IPI.
- Enviar esses grupos à Geranet e retirar cada código da lista de bloqueio temporário quando estiver testado.
- Em paralelo (Fase 4, prazo 01/03/2027): `tpRegimeIBSCBS`, `cAtivSN` e `gTribSN`.
