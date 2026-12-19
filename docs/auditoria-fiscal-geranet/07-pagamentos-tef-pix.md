# 07. Pagamentos, TEF PayGo e PIX no documento fiscal

A integração TEF em homologação não foi alterada nem exercitada. Só a leitura do que vai para o grupo de pagamento (YA) da NF-e/NFC-e foi auditada.

## 1. Norma aplicável (MT)

Portaria SEFAZ-MT 262/2023, texto consolidado até a Port. 43/2025 (lido no site da SEFAZ-MT):

- **Cartão** (art. 1º, II): exige tPag 03/04, vPag, `tpIntegra = 1`, CNPJ da instituição adquirente ou subadquirente, cAut (o mesmo do comprovante), CNPJReceb e identificador do terminal (`idTermPag`).
- **PIX por QR Code dinâmico** (art. 1º, III, redação da Port. 66/2024, efeitos desde 07/05/2024): exige `tPag = 17`, `tpIntegra = 1`, CNPJ da instituição, **cAut = endToEndId (e2eid)**, CNPJReceb e terminal, quando for o caso.
- **Quem está obrigado:** CNAEs dos Anexos I (desde 01/04/2024), II (desde 01/07/2024) e III (desde 01/05/2025). Ficam excluídos MEI, NFF, venda em plataforma de terceiros e entrega com pagamento no domicílio.
- **POS não integrado:** não há previsão para quem está obrigado.

Regra nacional: NT 2023.004 (YA04-10, rejeição 391 para tPag 03, 04 ou 17 sem o grupo `card`, de aplicação facultativa por UF). Em produção houve **uma rejeição 391** (NFC-e de 13/10/2026), o que mostra que MT aplica a regra.

## 2. Mapeamento atual

| Meio | Forma no banco | tPag enviado | Grupo `card` | Situação |
|---|---|---|---|---|
| Dinheiro | 01 | 01 | — | CONFORME |
| Fiado / crédito loja | 05 | 05 | — | CONFORME |
| Duplicata mercantil | 14 | 14 + fatura e duplicatas (NF-e) | — | CONFORME |
| Cartão de crédito ou débito via TEF PayGo | 03/04 | 03/04 | `tipoIntegracao = 1`, `cnpjCredenciadora`, `tipoBandeira`, `autorizacao`, `cnpjReceb` ([dados-fiscais-cartao.ts:147](../../lib/fiscal/tef/dados-fiscais-cartao.ts)) | PARCIAL: falta `idTermPag`, e **a Geranet não expõe esse campo no OpenAPI** |
| Cartão sem dados TEF (POS não integrado) | 03/04 | — | — | A emissão é bloqueada ([validar-pagamentos-eletronicos.ts:104](../../lib/fiscal/validar-pagamentos-eletronicos.ts); teste E10). Correto para os contribuintes obrigados em MT, restritivo para MEI e outras UFs (não há opção `tpIntegra = 2`) |
| PIX (forma única "PIX") | **20** (migration [20260816270000](../../supabase/migrations/20260816270000_formas_pix_unica_checkout.sql), linha 51) | **20** | Nenhum (teste E11) | **NÃO CONFORME.** A mesma forma atende PIX Local, PIX Geranet e PIX C6. Cobrança com txid ou QR dinâmico é PIX dinâmico (17), e MT exige `tpIntegra = 1`, CNPJ da instituição e e2eid. A validação pula o tPag 20 de propósito ([validar-pagamentos-eletronicos.ts:141](../../lib/fiscal/validar-pagamentos-eletronicos.ts)) |
| PIX pela maquininha (PayGo) | Convertido para 17 ([dados-fiscais-cartao.ts:267](../../lib/fiscal/tef/dados-fiscais-cartao.ts)) | 17 | **Nenhum**: sem CNPJ da instituição, sem cAut e sem `tpIntegra` (teste E12) | **NÃO CONFORME** com o art. 1º, III, e sujeito à 391 |
| Pagamento misto | Uma linha por forma | — | — | CONFORME na estrutura |
| Troco | `pagamento.troco` | vTroco | — | CONFORME |

## 3. Identificadores: o que cada um é

| Identificador | Origem | Uso fiscal correto |
|---|---|---|
| NSU | PayGo / adquirente | Não tem campo próprio no YA. Não deve substituir o cAut |
| Código de autorização | Adquirente | `cAut` no cartão |
| REQNUM e referência PayGo | Automação | Não é dado fiscal |
| endToEndId (e2eid) | PSP do PIX | `cAut` no PIX (MT, §1º do art. 1º) |
| txid | Cobrança PIX | Não substitui o e2eid |
| CNPJ da credenciadora | Tabela ACBr por rede ([credenciadoras-paygo.ts](../../lib/fiscal/tef/credenciadoras-paygo.ts)) | Campo `CNPJ` do grupo card |

O código não confunde NSU com autorização no cartão. No PIX via PayGo, o NSU é exigido como prova, mas **nem o NSU nem o e2eid são enviados**.

## 4. Correções recomendadas (sem tocar no motor TEF)

1. Separar as formas PIX estático (20) e PIX dinâmico (17) pelo provedor que confirmou o pagamento (Local manual → 20; Geranet ou C6 → 17).
2. Para o PIX dinâmico integrado, enviar `tipoIntegracao = 1`, `cnpjCredenciadora` com o CNPJ do PSP, `autorizacao` com o e2eid já validado e `cnpjReceb`.
3. Para o PIX via PayGo, obter da resposta da PGWebLib o e2eid e o CNPJ da instituição, se disponíveis. Se não houver e2eid, a emissão deve continuar bloqueada, em vez de seguir sem os dados.
4. Pedir à Geranet um campo para `idTermPag`, ou confirmar que ela o preenche.
5. Avaliar `tpIntegra = 2` só onde a UF permitir e para quem não está obrigado (MEI, CNAE fora dos anexos).
