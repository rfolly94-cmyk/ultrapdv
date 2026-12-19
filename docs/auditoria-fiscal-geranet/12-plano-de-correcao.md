# 12. Plano de correção

Nada deste plano foi executado. Cada fase depende de autorização. As migrations serão preparadas, mas só aplicadas com autorização explícita. Nenhuma correção altera o motor TEF.

## Fase 0: antes de 04/01/2027 (urgente)

| # | Ação | Achado | Tipo |
|---|---|---|---|
| 0.1 | Confirmar no texto oficial (Ato Conjunto RFB/CGIBS 7/2026 e NT 2026.005) a data de obrigatoriedade do IBS/CBS para o Simples na NF-e/NFC-e. Até lá, **adiar `INICIO_IBSCBS_SIMPLES_NFE`** para a data oficial ou desligar a ativação automática | F06 | Código (1 constante) |
| 0.2 | Implementar `tpRegimeIBSCBS` (empresa), `cAtivSN` e `gTribSN` (item) conforme a NT 2026.005 e homologar | F06 | Código e cadastro |
| 0.3 | Bloquear emissão de CRT 2 e 3 com CST tributado (00, 10, 20, 51, 70, 90) e de CSOSN 101, 201, 202, 203 e 900 enquanto F01 e F02 não forem resolvidos, com mensagem clara ao usuário | F01, F02 | Código |
| 0.4 | Reconciliar as 18 pendências de produção: recompor a chave, consultar (Geranet `nfe/consultar` ou SEFAZ-MT), importar o XML ou inutilizar os números não usados | F03 | Operação assistida, com autorização (chamadas externas) |
| 0.5 | Investigar as NFC-e 12, 14, 25 e 26 (539): localizar a chave autorizada e o XML | F04 | Operação assistida |

## Fase 1: obrigações legais (P1)

1. Mudar a 539 para o estado `aguardando_reconciliacao`, com a chave existente extraída do `xMotivo` (F04).
2. Consulta por chave com `POST /api/v1/nfe/consultar` como caminho principal da reconciliação, válido em qualquer UF (F03, F12).
3. PIX: separar as formas estática (20) e dinâmica (17). No PIX integrado (Geranet, C6), enviar `tipoIntegracao = 1`, o CNPJ do PSP, o e2eid em `autorizacao` e `cnpjReceb`. No PIX PayGo, obter o e2eid e o CNPJ da instituição; sem eles, bloquear (F05). Requer migration nas formas de pagamento.
4. CNPJ e chave alfanuméricos: um normalizador único (`[0-9A-Z]{12}[0-9]{2}`) em montadores, classificação, extração de chave e cadastros (F13).
5. Responsável técnico configurado em nível de plataforma, se a UF exigir (F08).
6. ICMS próprio: cálculo no UltraPDV (base = vProd − desconto + frete + seguro + outras, redução, alíquota interna/interestadual) e envio de `icmsModBc`, `icmsBc`, `icmsAliquota` e `icmsValor` (F01).
7. Matriz tributária por UF de destino, destinatário e vigência, com ST/MVA, FCP, cBenef, diferimento e desoneração (F02, F25). Requer migration e validação contábil.
8. Revisão contábil da empresa em produção: CSOSN 500 em todos os produtos; PIS 49 com COFINS 07 (F24).

## Fase 2: robustez (P2)

- Prazos de cancelamento por UF e cancelamento por substituição (110112) (F11).
- Regras de identificação do consumidor na NFC-e por valor e UF (F14).
- Deixar de enviar o CSC, depois de confirmar com a Geranet que o QR v3 é usado em todas as UFs (F15).
- Ajustar o timeout com base em medição (F16).
- Desativar as rotas legadas com 410 (F18).
- Numeração só por RPC monotônica e auditada (F19).
- Trigger de imutabilidade, hash SHA-256 e cópia do XML em Storage privado por empresa (F20).
- Alerta de vencimento do certificado (F22).
- Validar o cClassTrib contra o catálogo vigente (F26).
- Finalidades 2, 3, 5 e 6, devolução de venda, remessa e retorno; SVC na NF-e (F27, F28).
- Validação XSD dos XML gravados (F29).

## Fase 3: melhorias (P3)

- Revogar grants de `anon` e `authenticated` nas tabelas fiscais (F21).
- Preferir o PDF gravado ao `gerar-pdf`, que ativa a mensalidade (F23).
- Gravar à parte o cStat original e o cStat deduzido da mensagem.
- Ajustar os 2 testes estruturais que falham só por texto.

## Dependências externas

- Geranet: perguntas do relatório 01, seção "esclarecer com a Geranet".
- Contador: classificação dos produtos, CST de PIS/COFINS, alíquotas de IBS/CBS por cClassTrib.
- Homologação SEFAZ: CRT 3, ST, DIFAL, Simples 2027 e PIX 17 com e2eid.
