# 11. Resultados dos testes

Todos os testes foram locais e não destrutivos. Nenhuma chamada foi feita à Geranet nem à SEFAZ, nenhum documento foi emitido e nada foi gravado no banco.

## 1. Suíte automatizada existente

Comando:

```
node --import ./lib/pdv/tef/register.mjs --test $(find lib/fiscal -name "*.test.ts") lib/pagamentos/pix/*.test.ts
```

| Total | Passaram | Falharam |
|---|---|---|
| 885 | 883 | 2 |

As 2 falhas já constavam da linha de base anterior (19 falhas conhecidas na suíte completa):

1. `mapa: rotas de emissão claimam antes da Geranet e isolam empresa_id` ([estresse-homologacao.test.ts:469](../../lib/fiscal/estresse-homologacao.test.ts)). É só de texto: o teste procura a string "await chamarGeranet", mas `nfce-emitir-venda` chama `chamarGeranet({` dentro de outra expressão. O claim (linha 1841) continua antes da chamada (linha 1875).
2. `PDV reutiliza a rota existente de NFC-e 65 após o sucesso comercial`. É de texto: o regex `if (emitirNfceAutomaticoPdv)` não confere mais com o código do PDV, que foi reorganizado na melhoria anterior.

## 2. Testes de evidência desta auditoria

Arquivo fora do repositório (não versionado): `C:\Users\rfoll\AppData\Local\Temp\claude\s\137254651222\scratchpad\auditoria\evidencias.test.ts`. Usa só dados fictícios e chama as funções reais de montagem.

| ID | O que prova | Resultado |
|---|---|---|
| E1 | CRT 3 com CST 00: o item sai sem `icmsBc`, `icmsAliquota`, `icmsValor`, `icmsModBc` e `icmsManual` | Passou (confirma F01) |
| E2 | CST 10 aceito sem MVA, base, alíquota e valor de ST nem FCP | Passou (F02) |
| E3 | CSOSN 101 aceito sem `pCredSN` | Passou (F02) |
| E4 | Venda interestadual (CFOP 6102) sem nenhum campo de DIFAL | Passou (depende da Geranet) |
| E5 | IBS/CBS liga para o Simples em 04/01/2027; para CRT 3 já está ligado | Passou (F06) |
| E6 | Simples em 2027: `cstIbscbs` presente, `gTribSN` e `cAtivSN` ausentes | Passou (F06) |
| E7 | Grupo sem cClassTrib bloqueia a emissão (sem padrão silencioso) | Passou (C04) |
| E8 | NFC-e envia o CSC em `csc` e em `empresa.codigoSegurancaContribuinte` | Passou (F15) |
| E9 | CNPJ alfanumérico perde as letras no payload | Passou (F13) |
| E10 | Cartão sem dados TEF bloqueia a emissão | Passou |
| E11 | PIX tPag 20 passa sem nenhum dado de vinculação | Passou (F05) |
| E12 | PIX via PayGo (17) sai sem CNPJ, sem cAut e sem `tpIntegra` | Passou (F05) |
| E13 | Cartão TEF completo sai com o grupo card e sem `idTermPag` | Passou (F10) |
| E14 | Chave alfanumérica não é reconhecida no XML | Passou (F13) |

Resultado: **13 testes executados, 13 passaram.** E9 está dentro do mesmo teste que E8. Um teste que passa aqui comprova a existência do problema.

## 3. Conferência de XML real (somente leitura)

Decodificados a NFC-e e a NF-e autorizadas mais recentes de produção. Só as tags fiscais foram extraídas, sem dados pessoais. O resultado está nos relatórios 03 e 04: QR v3, CSOSN 500, CFOP 5405, sem `infRespTec`, sem IBSCBS e PIS 49 com COFINS 07 na NFC-e.

## 4. O que não foi testado, e por quê

| Item | Motivo | Depende de |
|---|---|---|
| Validação XSD | Não há XSD no repositório, e o portal nacional recusou o download automatizado | Pacote de schemas PL vigente |
| Emissão em homologação (CRT 3, ST, DIFAL, IBS/CBS, Simples 2027, PIX 17 com e2eid) | Exige chamada externa, proibida nesta etapa | Geranet e SEFAZ em homologação, com autorização |
| Contingência offline ponta a ponta | Idem | Homologação |
| Consulta `POST /nfe/consultar` | Idem | Homologação |
| Concorrência real entre dois caixas | Coberta por testes de código e pela migration; não houve carga real | Ambiente de teste |
| UFs fora de MT | Sem credenciamento | Empresas de teste em outras UFs |
| Devolução de venda, complementar, crédito e débito | Indisponíveis no sistema | Implementação |
