# 01. Resumo executivo: auditoria da integração fiscal Geranet

**Data:** 18/12/2026 · **Branch:** `tef-2-pgweb` (commit `8c97023`) · **Natureza:** auditoria somente leitura. Nenhuma linha de código funcional foi alterada. Também não houve migration, emissão, chamada à Geranet ou à SEFAZ, commit, push ou deploy.

**Bases da auditoria:**

- documentação oficial da Geranet (OpenAPI v1.0.0 e páginas de NF-e/NFC-e, uso e outros);
- NT 2025.002-RTC v1.61;
- Portaria SEFAZ-MT 262/2023;
- página da Receita Federal sobre o CNPJ alfanumérico;
- leitura do código;
- banco de produção, só por consultas `READ ONLY`, com dados pessoais omitidos;
- 885 testes existentes e 13 testes de evidência criados para esta auditoria.

O Portal Nacional da NF-e recusou o acesso automatizado. Por isso, itens que dependem de MOC, schemas XSD ou NTs não publicadas no SVRS estão marcados como **NÃO VALIDADO** ou "a confirmar".

## Situação geral

A integração é **robusta contra duplicidade**: reserva atômica de número, chave estável, claim antes do envio, nenhuma retransmissão automática e HTTP 200 não basta para autorizar. Ela também **guarda bem o XML** das notas autorizadas. Funciona hoje para o único perfil em produção: Simples Nacional em MT, CSOSN 500, venda presencial.

**Não está pronta para comercialização nacional nem para regime normal**, e há quatro riscos P0:

| # | Risco P0 | Relatório |
|---|---|---|
| F01/F02 | **O ICMS próprio, a ST, o FCP e o crédito do Simples nunca são enviados**, e a Geranet não calcula ICMS. CRT 2 e 3 com CST tributado, ou CSOSN 101/201/900, geram nota com imposto a menor ou rejeição | 05 |
| F03/F04 | **18 documentos de produção sem desfecho desde ago/set de 2026** (NF-e 102–113 e 121; NFC-e 10–16) e **quatro rejeições 539**, que indicam NFC-e autorizada na SEFAZ sem registro no UltraPDV. Os logs da Geranet (60 dias) já não alcançam esses casos, e `POST /nfe/consultar` não é usado | 08 |
| F06 | **Ativação automática do IBS/CBS para o Simples em 04/01/2027** (data fixa no código), sem os campos da NT 2026.005 (`gTribSN`, `cAtivSN`, `tpRegimeIBSCBS`) e com alíquotas zeradas no grupo de produção. A obrigatoriedade pode ter sido adiada para 01/03/2027 | 06 |
| F05 | **PIX fora da Portaria SEFAZ-MT 262/2023:** o PIX integrado sai como tPag 20 sem vinculação, e o PIX via PayGo sai como 17 sem CNPJ, sem e2eid e sem `tpIntegra`. Já houve uma rejeição 391 em produção (classificado como P1 na matriz por ser obrigação legal; operacionalmente urgente) | 07 |

## Respostas às 14 perguntas

**1. Estamos usando corretamente a API da Geranet?**
Em grande parte, sim: endpoints, autenticação Bearer, campos em hex e tratamento de 200/202/422. Há três ressalvas:

- o CSC é enviado em campos não documentados;
- `POST /nfe/consultar` não é usado (um comentário no código afirma, erradamente, que ele não existe);
- a reconciliação depende dos logs, que expiram em 60 dias.

Há ainda três rotas legadas que fazem `fetch` direto e continuam publicadas.

**2. Há campos obrigatórios faltando?**
Sim, em quatro frentes:

- ICMS próprio, ST e FCP sempre que o CST ou CSOSN exige;
- `pCredSN` no CSOSN 101/201/900;
- vinculação do PIX (17, `tpIntegra`, CNPJ do PSP, e2eid);
- `idTermPag` (MT), que a Geranet não expõe.

Há também os campos do Simples para 2027 (NT 2026.005) e `infRespTec`, que não está configurado (confirmar a exigência em MT).

**3. Há campos enviados incorretamente?**

- O CSC vai em `csc`, `idCsc` e `empresa.codigoSegurancaContribuinte`, inclusive na NF-e 55, embora o QR v3 o dispense.
- O PIX vai como 20 mesmo quando é dinâmico.
- O CNPJ alfanumérico perde as letras.
- O GTIN não é validado.
- `fusoHorario` é ignorado pela Geranet, mas é inofensivo.

**4. Há recursos novos da Geranet ainda não usados?**
Sim:

- `nfe/consultar`, `cnpj/consultar`, manifestação e distribuição;
- SVC-AN e SVC-RS;
- cancelamento por substituição;
- grupos completos de ICMS, ST, FCP, DIFAL, cBenef e diferimento;
- IBS/CBS avançado e Imposto Seletivo;
- `gTribSN`, `cAtivSN`, `tpRegimeIBSCBS`;
- `pgtoVinc`, `cMunFGIBS`, `compraGoverno`;
- A3 por plugin;
- unidade tributável, rastro e medicamentos.

**5. A NF-e está correta?**
Para o Simples com CSOSN sem destaque, sim: há três autorizadas em produção. Para regime normal, não (F01). Complementar, ajuste, crédito, débito, devolução de venda, remessa e retorno não estão disponíveis.

**6. A NFC-e está correta?**
No perfil atual, sim: 28 autorizadas. Os problemas são:

- PIX;
- CSC transmitido sem necessidade;
- prazo de cancelamento definido só para MT;
- falta de regras de limite e identificação do consumidor;
- pendências antigas.

**7. Há erros de cálculo de tributos?**
O UltraPDV **não calcula ICMS, ST nem FCP**, e nenhum outro componente os calcula. Os totais desses impostos saem zerados (F01/F02). IBS/CBS e IBPT ficam com a Geranet. A classificação usada em produção precisa de validação contábil (pergunta 13).

**8. Existe risco de duplicidade?**
Baixo para novas emissões: há lock, idempotência e claim, sem retransmissão automática. O risco real está em **ações manuais**: o administrador pode alterar `proximo_numero` direto (F19). Além disso, as **539 existentes** mostram que já houve números usados duas vezes com chaves diferentes.

**9. Existe risco de perda de documentos autorizados?**
**Sim.** As 18 pendências de 3 a 4 meses e as 539 podem esconder notas autorizadas sem XML local. Também faltam trigger de imutabilidade, hash de integridade e cópia fora do banco.

**10. O sistema está preparado para 2027?**
**Parcialmente.**

- O CRT 3 já envia IBS/CBS.
- O Simples será ativado em 04/01/2027 sem os campos da NT 2026.005, possivelmente antes da data oficial.
- Não há suporte a CNPJ alfanumérico nem a Imposto Seletivo.
- As alíquotas são fixas no grupo, sem vigência.

**11. O sistema pode ser comercializado nacionalmente?**
**Ainda não.** Só há evidência em MT. Faltam:

- ICMS, ST, FCP e cBenef;
- consulta em qualquer UF;
- prazos de cancelamento por UF;
- regras de consumidor e pagamento por UF;
- homologação por autorizador.

**12. Quais correções devem ser feitas imediatamente?**
Ver a Fase 0 do relatório 12:

- adiar ou corrigir a ativação de 04/01/2027;
- bloquear CST e CSOSN que o sistema não preenche;
- reconciliar as 18 pendências e as 539 (com autorização, porque exige consultas externas);
- depois, corrigir o PIX 17/20.

**13. Quais pontos exigem validação contábil?**

- CSOSN 500 e CFOP 5405 aplicados a **todos** os produtos (só vale se todos estiverem na ST);
- PIS CST 49 com COFINS CST 07 no mesmo grupo;
- IBS/CBS com CST 000, cClassTrib 000001 e alíquotas zero;
- regime e enquadramento para 2027 (`tpRegimeIBSCBS`);
- necessidade de cBenef e de ST em operações interestaduais.

**14. Quais questões devem ser levadas à Geranet?** Ver a lista abaixo.

## Esclarecer com a Geranet

1. Os campos `csc`, `idCsc` e `empresa.codigoSegurancaContribuinte` são lidos? O QR Code v3 está ativo em todas as UFs? Podemos deixar de enviar o CSC?
2. Como informar o `idTermPag` (identificador do terminal de pagamento), exigido em MT? Existe campo fora do OpenAPI?
3. O DIFAL (EC 87/2015) é calculado automaticamente quando `tipoItem` não é 09? Em quais condições? O FCP da UF de destino entra?
4. PIS e COFINS: quando o CST e a alíquota são informados sem `pisBc` e `pisValor`, o motor calcula o valor?
5. `POST /api/v1/nfe/consultar`: devolve o XML autorizado (procNFe) e os eventos? Funciona para documento emitido por outro sistema ou fora do período dos logs? Há limite de uso ou custo?
6. Existe forma de recuperar tentativas com mais de 60 dias ou consultar por série e número, sem a chave?
7. HTTP 202: em quais casos, além de `contingencia_pendente`? Quais são os valores possíveis de `situacao`?
8. Há HTTP 429 ou limite de requisições? Qual o timeout recomendado para servidor serverless? A Geranet tem idempotência interna, por exemplo bloquear o mesmo número e série reenviados em poucos segundos?
9. Quais valores de `acao` existem além de `transmitirContingencia`?
10. Os campos `gTribSN`, `cAtivSN` e `tpRegimeIBSCBS` já são validados em produção? Qual o comportamento antes e depois de 01/03/2027?
11. Rejeição 539 sem cStat estruturado: a resposta sempre traz o `cstat` e a chave existente?
12. `gerar-pdf` em documento já autorizado gera cobrança adicional além da ativação da mensalidade?

## Arquivos

| Relatório | Conteúdo |
|---|---|
| [02](02-integracao-geranet.md) | Endpoints, chamadas e campos não documentados |
| [03](03-auditoria-nfe.md) | NF-e campo a campo |
| [04](04-auditoria-nfce.md) | NFC-e |
| [05](05-motor-tributario.md) | Motor tributário |
| [06](06-reforma-tributaria.md) | Reforma Tributária e cronograma |
| [07](07-pagamentos-tef-pix.md) | Pagamentos, TEF e PIX |
| [08](08-seguranca-e-reconciliacao.md) | Duplicidade, perda, segurança e guarda |
| [09](09-compatibilidade-nacional.md) | 27 UFs |
| [10](10-matriz-de-conformidade.md) | Matriz de conformidade |
| [11](11-resultados-dos-testes.md) | Testes |
| [12](12-plano-de-correcao.md) | Plano de correção |
| [13](13-referencias-oficiais.md) | Referências |
