# 04. Auditoria da NFC-e (modelo 65)

Rota principal: [nfce-emitir-venda/route.ts](../../app/api/fiscal/geranet/nfce-emitir-venda/route.ts). Montador: [montar-payload-nfce.ts](../../lib/fiscal/geranet/montar-payload-nfce.ts). Chamada automática pelo PDV: [chamar-emissao-nfce-venda.ts](../../lib/fiscal/nfce/chamar-emissao-nfce-venda.ts).

Evidência de produção (somente leitura): 28 NFC-e autorizadas e 1 cancelada. Há também 4 em `aguardando_reconciliacao`, 1 em `erro_comunicacao` e 3 rejeitadas (539 duas vezes e 391 uma vez). A emissão automática no PDV está ligada na empresa em produção. O XML autorizado traz QR Code `...?p=<chave>|3|1` (versão 3), `tpImp 4`, `indPres 1`, `indFinal 1`, `indIEDest 9`, CSOSN 500, PIS CST 49 e COFINS CST 07.

| Requisito | Situação | Evidência e observação |
|---|---|---|
| Emissão automática após a venda | CONFORME | Configurável (`emitir_nfce_automatico_pdv`); a falha não desfaz a venda |
| Emissão manual | CONFORME | `emitir-nfce-venda-button.tsx` |
| Identificação do consumidor e CPF na nota | CONFORME | `camposClienteNfceGeranet`; testes em `cpf-na-nota.test.ts` |
| Identificação por CNPJ | CONFORME | Força `indIEDest = 9` e `consumidorFinal = 1`; contribuinte com IE deve usar NF-e |
| Limites de valor por UF (identificação obrigatória e teto da NFC-e) | NÃO IMPLEMENTADO | Nenhuma regra de valor em `lib/fiscal/destinatario`. Os limites constam do Ajuste SINIEF 19/2016 e de normas estaduais: **NÃO VALIDADO** (portal nacional inacessível nesta auditoria) |
| CSC e ID do CSC | NÃO CONFORME (segurança) | O XML usa QR Code versão 3, que dispensa o CSC (NT 2025.001). Mesmo assim, o UltraPDV envia o CSC em dois campos não documentados ([montar-payload-nfce.ts:205](../../lib/fiscal/geranet/montar-payload-nfce.ts) e 294) e também na NF-e 55 |
| QR Code e versão | CONFORME | A Geranet gera a versão 3; a URL de consulta de MT aparece em `urlChave` |
| Homologação e produção | CONFORME | Ambiente por empresa; numeração por ambiente |
| Série e numeração | CONFORME | Reserva atômica (relatório 08) |
| Produtos, descontos e acréscimos | CONFORME | Rateio por item; `valorTotal` bruto |
| Tributos | NÃO CONFORME para CRT 2 e 3 | Relatório 05. Em produção (CRT 1, CSOSN 500) não há destaque |
| PIS 49 com COFINS 07 no mesmo grupo | DEPENDE DE VALIDAÇÃO CONTÁBIL | Combinação incomum no Simples Nacional; o sistema não verifica a coerência entre os dois CST |
| Formas de pagamento e troco | PARCIAL | Troco enviado. Cartão e PIX: relatório 07 |
| Entrega em domicílio (`indPres = 4`) | PARCIAL | Só pelo padrão da empresa; não há escolha por venda |
| DANFE NFC-e | CONFORME | PDF da Geranet gravado em `pdf_hex` |
| Impressão automática e reimpressão | CONFORME | A reimpressão usa o PDF e o XML gravados, sem recalcular tributos |
| Cancelamento | PARCIAL | Prazo de 30 minutos configurado só para MT ([politica-cancelamento.ts:67](../../lib/fiscal/politica-cancelamento.ts)); sem cancelamento por substituição (110112) |
| Contingência offline e transmissão posterior | IMPLEMENTADO | `nfce-contingencia-venda` e `transmitir-contingencia.ts`, com `acao = transmitirContingencia`. NÃO VALIDADO em produção (`tipo_emissao = normal` em todas as 73 emissões) |
| Consulta de situação | PARCIAL | Ver relatório 08 |
| Recuperação de pendentes | NÃO CONFORME | 5 NFC-e de 19/08/2026 continuam sem desfecho, e há duas 539 com nota de mesmo número autorizada fora do registro local (relatório 08) |
| Diferenciação entre NF-e 55 e NFC-e 65 | CONFORME | NFC-e só para consumidor final presencial; contribuinte e interestadual vão para a NF-e. Não há bloqueio automático por valor |

## Conclusão

A NFC-e está tecnicamente correta no perfil atual (Simples Nacional, venda presencial em MT, dinheiro, fiado e cartão TEF completo). Há quatro problemas fora desse perfil:

- PIX (relatório 07);
- regime normal (relatório 05);
- CSC transmitido sem necessidade;
- pendências antigas de reconciliação, com indício de NFC-e autorizada que não está registrada localmente.
