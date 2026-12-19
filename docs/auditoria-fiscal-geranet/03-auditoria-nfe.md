# 03. Auditoria da NF-e (modelo 55)

Montador: [montar-payload-nfe.ts](../../lib/fiscal/geranet/montar-payload-nfe.ts). Itens: [montar-item.ts](../../lib/fiscal/geranet/montar-item.ts). Preparação da venda: [preparar-nfe-venda.ts](../../lib/fiscal/nfe55/preparar-nfe-venda.ts). Operações: [preparar-nfe-operacao.ts](../../lib/fiscal/nfe55/preparar-nfe-operacao.ts).

Evidência de produção (somente leitura): o XML autorizado mais recente é de uma NF-e versão 4.00, tpEmis 1, CRT 1, CSOSN 500, CFOP 5405, `vBC` e `vICMS` = 0,00, sem `infRespTec` e sem grupo IBSCBS. No total há 3 NF-e autorizadas e 6 canceladas em produção, além de 12 pendentes (relatório 08).

## 1. Campo a campo

| Campo | Situação | Evidência e observação |
|---|---|---|
| Ambiente (`ambiente` 1/2) | CONFORME | Por empresa e por ambiente; numeração separada por ambiente |
| Emitente (CNPJ, IE, endereço, município IBGE, CRT) | PARCIAL | Enviado. CNPJ passa por `somenteDigitos`, o que **apaga as letras do CNPJ alfanumérico** (teste E9) |
| IEST, inscrição SUFRAMA do emitente | NÃO IMPLEMENTADO | Campos disponíveis na Geranet |
| Destinatário CPF/CNPJ, IE, `indicadorIEdestinatario`, `consumidorFinal` | CONFORME | [resolver-destinatario-fiscal.ts](../../lib/fiscal/destinatario/resolver-destinatario-fiscal.ts): prioridade snapshot → cadastro → legado |
| Endereço de entrega | CONFORME | `cliente.entrega` (testes em `endereco-entrega.test.ts`) |
| Local de retirada | NÃO IMPLEMENTADO | `nfe.retirada` disponível |
| Série e numeração | CONFORME | `rpc_reservar_emissao_fiscal` com advisory lock e chave de idempotência |
| Natureza da operação | CONFORME | `fiscal_naturezas_operacao`, com coerência natureza × CFOP |
| Finalidade (1 a 6) | PARCIAL | Só 1 (normal) e 4 (devolução a fornecedor) estão disponíveis. Complementar, ajuste, crédito e débito existem na tabela `fiscal_tipos_operacao`, mas com `disponivel = false` |
| `indPres` e `indIntermed` | PARCIAL | Vêm do padrão da empresa; sem grupo `intermediador` (obrigatório em venda por plataforma de terceiros) |
| Operação interna e interestadual | PARCIAL | Só escolhe CFOP interno ou interestadual; sem DIFAL, sem alíquota interestadual e sem ST interestadual (relatório 05) |
| CFOP | PARCIAL | Dois CFOP fixos por grupo fiscal; sem matriz por UF de destino ou destinatário |
| NCM | CONFORME | Exatamente 8 dígitos ([montar-item.ts](../../lib/fiscal/geranet/montar-item.ts)) |
| CEST | PARCIAL | Valida 7 dígitos, mas não verifica se o NCM exige CEST |
| GTIN | PARCIAL | Usa `codigoBarras` ou "SEM GTIN" ([montar-item.ts:758](../../lib/fiscal/geranet/montar-item.ts)). Não há validação do dígito verificador nem do prefixo GS1; um código interno no campo gera rejeição |
| Origem | CONFORME | 0 a 8 |
| Unidade comercial e tributável | PARCIAL | Só a comercial; `unidadeTributavel` não é enviado |
| Quantidade, valor unitário, valor total | CONFORME | 8 casas; `valorTotal` = bruto (vProd), conforme o OpenAPI |
| Desconto, frete, seguro, outras despesas | CONFORME | Rateio por item ([distribuir-desconto-itens.ts](../../lib/fiscal/distribuir-desconto-itens.ts)) |
| Informações complementares e fisco | CONFORME | `informacaoComplementar` → `infCpl` |
| Benefício fiscal (cBenef) | NÃO IMPLEMENTADO | `codigoBeneficio` disponível na Geranet |
| Transporte, transportador e volumes | CONFORME | [dados-transporte-venda.ts](../../lib/fiscal/transporte/dados-transporte-venda.ts) |
| Veículo, reboque, vagão, balsa | NÃO IMPLEMENTADO | Disponível na Geranet |
| Cobrança, fatura e duplicatas | CONFORME | [fatura-nfe.ts](../../lib/fiscal/nfe55/fatura-nfe.ts) |
| Formas de pagamento | PARCIAL | Ver relatório 07 |
| Documentos referenciados | PARCIAL | Uma única chave em `notaFiscalReferencia` ([documentos-referenciados.ts:48](../../lib/fiscal/nfe55/documentos-referenciados.ts)); a devolução usa `documentoFiscalReferenciado` por item. `documentosReferenciados[]` (até 500, NF modelo 1, produtor, ECF) não é usado |
| Responsável técnico | PARCIAL | Suportado no código, mas não configurado em produção: o XML autorizado não traz `infRespTec`. Confirmar a obrigatoriedade na UF (NT 2018.005 e regras estaduais) |
| `vTotTrib` (Lei 12.741/2012) | CONFORME | Cálculo automático da Geranet (`ibptAutomatico = sim`) |
| ICMS, ST, FCP, DIFAL, IPI, PIS, COFINS | NÃO CONFORME | Relatório 05 |
| IBS/CBS | PARCIAL | Relatório 06 |

## 2. Tipos de operação

| Operação | Situação |
|---|---|
| NF-e normal de venda | CONFORME para CRT 1 com CSOSN sem destaque. NÃO CONFORME para CRT 2 ou 3 com ICMS tributado |
| Complementar | NÃO IMPLEMENTADO (`disponivel = false`) |
| Ajuste | NÃO IMPLEMENTADO |
| Crédito e débito (finalidades 5 e 6) | NÃO IMPLEMENTADO |
| Devolução de venda (entrada própria) | NÃO IMPLEMENTADO (`devolucao_venda` indisponível) |
| Devolução a fornecedor | IMPLEMENTADO, com referência por item |
| Nota de entrada própria (tipo 0) | Só a devolução; sem entrada de produtor rural ou importação |
| Remessa e retorno | NÃO IMPLEMENTADO |
| Transferência e bonificação | IMPLEMENTADO |
| Cancelamento | IMPLEMENTADO (110111, prazo de 24 h só configurado para MT) |
| Carta de correção | IMPLEMENTADO |
| Inutilização | IMPLEMENTADO |
| Consulta de situação | PARCIAL: logs da Geranet e SEFAZ direta só em MT; não usa `POST /api/v1/nfe/consultar` |
| Contingência SVC-AN e SVC-RS | NÃO IMPLEMENTADO |
| Download do XML | IMPLEMENTADO: `xml_hex` gravado e rota `emissoes/[id]/arquivo` |
| Download do DANFE | IMPLEMENTADO: `pdf_hex` ou `gerar-pdf` |

## 3. Conclusão

A NF-e é tecnicamente aceita pela SEFAZ-MT no perfil atual (Simples Nacional com CSOSN sem destaque). **Não está correta para regime normal**, porque o ICMS próprio não é enviado e a Geranet não o calcula (achado F01). As finalidades além de venda, devolução a fornecedor, transferência e bonificação não estão disponíveis.
