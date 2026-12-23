# Roteiro de homologação: Fases 2 e 4 (motor tributário + Reforma)

Este roteiro **não foi executado**. Cada transmissão, mesmo em homologação, exige autorização explícita do usuário (CLAUDE.md). A Geranet continua sendo o emissor.

## 0. Pré-requisitos (nesta ordem, cada um autorizado separadamente)

1. Aplicar as migrations `20261218150000_fiscal_matriz_tributaria.sql` e `20261218160000_fiscal_motor_fase2_fase4.sql`.
   - Primeiro em um projeto Supabase de teste ou branch; só depois em produção.
   - Já foram validadas em PG17 local descartável (`docs/motor-fiscal/verificacao-local-fase2-fase4.sql`).
2. Deploy do código numa prévia (Vercel preview), nunca direto em produção.
3. Usar uma empresa de teste por regime, cada uma:
   - com CNPJ próprio de homologação, certificado e CSC de homologação;
   - com `fiscal_nfce_config.ambiente = 2`;
   - sem reaproveitar a numeração de produção.
4. Conferir, para cada empresa:
   - `empresas_fiscal.codigo_regime_tributario`;
   - `tp_regime_ibscbs`, quando o contador definir;
   - o produto fiscal padrão do item avulso, quando a NFC-e automática estiver ligada.

## 1. Cenários por regime (NFC-e 65 e NF-e 55)

Para cada linha:

1. Simule em **Configurações → Fiscal → Matriz tributária → Simulador**.
2. Confira os valores com o contador.
3. Só então emita em homologação.
4. Confira no XML autorizado: CST/CSOSN, vBC, pICMS, vICMS, pPIS/vPIS, pCOFINS/vCOFINS, IPI, grupo IBS/CBS e `CRT`.

| # | Empresa (regime/UF) | Operação | O que validar |
|---|---|---|---|
| H1 | Simples (CRT 1), MT | NFC-e consumidor, CSOSN 102 | sem ICMS destacado; IBS/CBS conforme vigência (CRT 1 hoje **sem** norma de início, então não enviar) |
| H2 | Simples (CRT 1), MT | NF-e para contribuinte, CSOSN 101 com pCredSN | `pCredSN`/`vCredICMSSN` iguais ao simulador |
| H3 | Simples com excesso de sublimite (CRT 2), qualquer UF | NF-e com CST normal | CST aceito com CRT 2 |
| H4 | MEI (CRT 4), qualquer UF | NFC-e CSOSN 102 | CRT 4 aceito pela Geranet/SEFAZ; sem IBS/CBS (vigência pendente) |
| H5 | Lucro Real (CRT 3), SP | NFC-e CST 00, 18% | ICMS, PIS 1,65% e COFINS 7,6% enviados e aceitos; IBS/CBS 2026 (alíquotas de teste CBS 0,9% / IBS 0,1%, que o contador precisa confirmar) |
| H6 | Lucro Real (CRT 3), SP → RJ | NF-e interestadual, contribuinte, 12%, com desconto e frete | base com frete e desconto; CFOP 6xxx |
| H7 | Lucro Real (CRT 3), SP → outra UF | NF-e para **não contribuinte** consumidor final | DIFAL calculado **pela Geranet** (o UltraPDV não envia campos de DIFAL); comparar com a estimativa do simulador |
| H8 | Lucro Presumido (CRT 3), PR | CST 20 com redução de 33,33% | vBC reduzida = simulador; PIS 0,65%/COFINS 3% |
| H9 | CRT 3, qualquer UF | CST 10/70 com ST (MVA) | vBCST/vICMSST e FCP-ST = simulador |
| H10 | CRT 3 industrial | NF-e com IPI 50 | ipiCst/ipiAliquota/ipiValor enviados, **sem** `ipiManual` (ver relatório da Fase 2) |
| H11 | Mesmo produto em duas empresas (regimes diferentes) | NFC-e em cada uma | cada empresa usa só a sua matriz |
| H12 | Regra da matriz com vigência futura | emitir antes e depois da data (homologação permite data atual apenas: validar no simulador) | vigência escolhida corretamente |

## 2. Fluxos de consistência

| # | Fluxo | Passos | Resultado esperado |
|---|---|---|---|
| F1 | Pré-validação → TEF | Carrinho com produto sem tributação válida, NFC-e automática ligada, pagar no cartão | TEF **não** inicia; mensagem de bloqueio fiscal; dinheiro continua permitido |
| F2 | Pré-validação → PIX integrado | Mesmo carrinho, PIX Geranet | 422 `PRE_VALIDACAO_FISCAL`; nenhuma cobrança criada |
| F3 | Item avulso sem produto padrão | NFC-e automática ligada | bloqueio impeditivo antes de TEF/PIX |
| F4 | NFC-e automática desligada | Mesmo carrinho | venda segue sem bloqueio fiscal |
| F5 | Revalidação | Emitir (falha de rejeição), alterar a alíquota na matriz, reemitir em Vendas | 409; a tela lista as diferenças; só com "OK" do operador reenvia com `revalidar_tributacao` |
| F6 | Revalidação no PDV | Mesmo caso pela emissão automática | o PDV **não** confirma; mensagem orienta a emitir em Vendas |
| F7 | Contingência | Venda com tributação da matriz em contingência | mesmos valores da emissão normal (mesmo núcleo) |
| F8 | Pré-visualização | `nfce-preview`/`item-preview`/`nfe-preview-*` | mesmos grupos e valores da emissão |
| F9 | Concorrência | Dois caixas emitindo a mesma venda | uma decisão vigente; o segundo compara com a gravada |
| F10 | Documento autorizado | Alterar a matriz depois da autorização | o documento e a decisão não mudam (imutável) |

## 3. Tabelas oficiais (antes de usar em produção)

1. Baixar cada tabela da fonte oficial (NCM: Receita/Siscomex; CEST: Convênio ICMS; cClassTrib/CST IBS-CBS: Portal NF-e).
2. `POST /api/master/fiscal/tabelas-oficiais` **sem** `confirmar` (dry-run): conferir contagem, hash e vigência.
3. Repetir com `confirmar=true` apenas no ambiente de teste (`ambiente_carga = teste`).
4. Só depois, com autorização, carregar em produção.

Tabela oficial é referência: não substitui a decisão tributária da empresa.

## 3a. Devolução de venda, NF-e complementar e Reforma 2027 (23/12/2026)

Pré-requisitos adicionais, cada um autorizado separadamente:

1. Aplicar, primeiro em projeto de teste, `20261230100000_devolucao_venda_mercadoria.sql` e `20261230110000_conferencia_xml_ibscbs.sql`. A primeira reescreve a trava `fiscal_operacoes_assert_mesma_empresa` e aborta inteira se a função no banco for diferente da esperada; em 23/12/2026 a de produção conferia (cada trecho aparece uma vez).
2. Na empresa de teste, cadastrar em **Configurações → Fiscal → Naturezas**: "Devolução de venda" (entrada, finalidade 4) e "NF-e complementar" (saída, finalidade 2), com as regras de CFOP do contador.
3. Publicar o código só depois das migrations: a tela da venda tolera a falta da tabela, mas a devolução responde erro sem ela.

| # | Cenário | O que validar |
|---|---|---|
| D1 | Venda sem nota, devolução parcial em dinheiro com caixa aberto | estoque volta só da quantidade devolvida; saída no caixa do terminal; `situacao_fiscal = nao_exigida` |
| D2 | Mesma venda, segunda devolução do restante | saldo devolvível correto; última parte leva o resto exato (sem centavo perdido) |
| D3 | Repetir o POST com a mesma `idempotency_key` (duas abas) | resposta `reutilizada: true`; nenhuma movimentação nova |
| D4 | Venda no fiado em aberto | abate o título antes de qualquer restituição; título cancelado (sem recebimento) ou quitado (com recebimento parcial) |
| D5 | Destino crédito | `carteira_cliente_creditos` com o valor líquido; exige cliente |
| D6 | Cartão ou PIX | restituição fica pendente na fila do Caixa; nada sai do dinheiro físico |
| D7 | Caixas por terminal | devolução com entrega de dinheiro só no caixa aberto do terminal e do operador da sessão |
| D8 | Venda com NF-e autorizada (CRT 3) → NF-e de devolução | finNFe 4, tpNF 0, `refNFe` da nota original, IBS/CBS espelhado da nota (NT 2026.005 item 2.4), PIS/COFINS conforme a data da nota original |
| D9 | Venda com NFC-e autorizada → NF-e de devolução | GeraNet aceita a chave modelo 65 em `notaFiscalReferencia` (pendência confirmada só em homologação) |
| D10 | Tentar cancelar ou editar a venda após devolução | bloqueado na tela e no banco |
| D11 | Cancelar a NF-e de devolução | devolução volta a `pendente`; estoque e caixa não mudam |
| C1 | NF-e complementar de preço | mesma quantidade e CFOP; vProd = complemento; finNFe 2; `refNFe`; nenhum estoque ou caixa |
| C2 | NF-e complementar de quantidade | qCom = quantidade que faltou; vUnCom × qCom = complemento |
| C3 | Duas complementares da mesma nota ao mesmo tempo | a segunda é recusada enquanto a primeira não for autorizada ou cancelada |
| C4 | Complementar de uma complementar | recusado antes de transmitir (rejeição 268 da NT 2025.002) |
| R1 | Nota autorizada após emissão e após reconciliação | `fiscal_emissoes.conferencia_xml_ibscbs` gravada; status inalterado; aviso na tela da venda se houver divergência |
| R2 | CRT 1 a partir de 01/03/2027, CRT 2 e CRT 3 em 2027, MEI | grupos conforme `07-reforma-2027.md`; CBS 2027 só com a alíquota oficial cadastrada pela empresa |

## 4. Critério de saída

- Todos os cenários H e F aprovados em homologação, com XML arquivado.
- Valores conferidos e assinados pelo contador responsável de cada regime.
- Nenhuma rejeição de schema por campo enviado.
- Só então pedir autorização para produção.
