# Reforma Tributária: adequação para 2027

Data: 21/12/2026. Implementação local. Nenhum documento foi transmitido e o banco de produção não foi alterado.

As fontes foram conferidas no Portal Nacional da NF-e, no DOU e na Receita Federal. Os links estão na seção 6. Proposta e fonte secundária não viram regra.

## 1. O que muda e quando

| Data | Quem | O que acontece | Fonte |
|---|---|---|---|
| 01/01/2027 | CRT 3 | IBS passa a 0,05% (UF) e 0,05% (município). CBS conforme a tabela oficial | LC 214/2025, art. 344; NT 2025.002 v1.61 |
| 01/01/2027 | CRT 1, 2 e 3 | PIS e COFINS saem das notas. Devolução e complementar de nota de 2026 mantêm os dois | LC 214/2025; NT 2025.002 (Q01-20, S01-20) |
| 01/03/2027 | CRT 1 e 2 | Grupo IBS/CBS obrigatório na NF-e e na NFC-e | Ato Conjunto RFB/CGIBS 7/2026; NT 2026.005 v1.01 |
| Nunca | CRT 4 (MEI) | Não informa o grupo IBS/CBS | NT 2026.005 v1.01, item 2.3 |
| 02/02/2027 | Contribuintes do IS | Campos do Imposto Seletivo em produção | NT 2026.013 v1.00 |
| 15/03/2027 | Contribuintes do IS | Regras de validação do IS | NT 2026.013 v1.00 |
| Desde 11/11/2026 | AC, BA e SP | Fim do serviço de inutilização | NT 2023.002 v1.02 |

## 2. O que o sistema faz

- **Alíquotas por data:** ficam na tabela `lib/fiscal/reforma/aliquotas-ibscbs.ts`, com fonte em cada linha. Período sem valor oficial fica vazio. O motor usa a regra da empresa na matriz tributária e, sem ela, recusa a nota com a orientação do que cadastrar.
- **PIS/COFINS:** a nota de 2027 sai sem os grupos, mesmo com cadastro ou snapshot antigo. O snapshot gravado não é alterado.
- **Base do IBS/CBS:** sai o ICMS, o FCP, o PIS e a COFINS (LC 214/2025, art. 12), e a base é sempre enviada à GeraNet.
- **Regimes:**
  - CRT 3: alíquotas regulares.
  - CRT 1: grupo do Simples (`gTribSN`).
  - CRT 2: IBS regular, CBS zerada e `gTribSN` só com a CBS.
  - MEI: sem o grupo.
- **Rejeições de quatro dígitos:** cStat 1xxx é reconhecido. Número desconhecido segue ambíguo e não libera reenvio.
- **Imposto Seletivo:** tabela oficial (IT 2026.004) e cálculo prontos, sem transmissão. Item marcado como sujeito ao IS bloqueia a emissão.
- **Data fiscal:** a vigência usa a data local da emissão, não a UTC. Quando a data vem como instante (tela de grupos fiscais, status do produto, snapshot, inutilização), usa o fuso da empresa (`empresas_fiscal.fuso_horario`).
- **Devolução e complementar:** seguem a data e a tributação da nota original. Sem a chave da nota original, a montagem do item é recusada. A NF-e de operação só sai como NF-e normal; devolução de venda e NF-e complementar ainda não são emitidas pelo sistema.

## 3. Avisos ao administrador

Os avisos aparecem na **configuração fiscal** e no **painel inicial**. No painel, só para quem tem a permissão "Configurar fiscal".

- **Como detecta:** roda a mesma pré-validação da NFC-e na data de vigência do regime da empresa. Mostra o que passaria a falhar ali e não falhava na véspera. Usa a matriz e o grupo fiscal reais da empresa.
- **Um cartão por regime:** todos os problemas da vigência ficam listados no mesmo cartão.
- **Produtos sem configuração fiscal:** um cartão separado conta os produtos ativos sem grupo fiscal, sem NCM válido ou com grupo inativo/incompleto. Usa o mesmo critério do selo "Fiscal pendente" e leva à lista de produtos já filtrada (`/produtos?filtro=fiscal_pendente`). Nada é preenchido automaticamente.
- **Gravidade:**
  - "Configuração pendente": cadastro que já impede a nota hoje.
  - "Prazo": antes da vigência.
  - "Recusando notas": a vigência já começou.
  - "Informativo": mudança automática ou ponto a conferir.
- **Para onde leva:** à matriz tributária, aos grupos fiscais ou aos dados da empresa.
- **Não bloqueia nada.** É só leitura, filtrada pela empresa da sessão. A venda e a emissão não consultam esses avisos.
- **Limite:** avalia a NFC-e interna, a consumidor final. Regras só de NF-e ou interestaduais não entram. Com mais de 5.000 produtos ativos, a conferência é parcial e a tela informa isso.

Arquivos: `lib/fiscal/reforma/pendencias-reforma.ts`, `pendencias-reforma-servidor.ts` e `components/fiscal/pendencias-reforma-aviso.tsx`.

## 4. Pendências de norma

| Pendência | Efeito enquanto não sair |
|---|---|
| Alíquota da CBS de 2027 na tabela oficial (em 21/12/2026: "aguarda legislação") | O regime normal precisa cadastrar a CBS na matriz. O valor de 10,4% só apareceu em fonte secundária e não foi usado |
| Data em que a falta do grupo IBS/CBS passa a ser rejeitada em produção (rejeição 1115) | O sistema já envia o grupo conforme a vigência |
| NT 2026.008: contradição sobre o que compõe o `vProd` (seção 5) | Mantido o cálculo atual |
| Redação do art. 12 da LC 214/2025 após a LC 227/2026 | Base calculada pela redação conferida |
| IBS a partir de 2029 | Fica vazio na tabela, sem valor presumido |

## 5. Dependências da GeraNet

| Item | O que confirmar | Situação no UltraPDV |
|---|---|---|
| DANFE (NT 2026.010 v1.10) e DANFCe (Manual 6.1) | Se o PDF já segue os leiautes novos, com IBS/CBS/IS, e o QR Code de no mínimo 25 mm em bobina de 58 mm | O PDF é da GeraNet; nada foi alterado |
| Imposto Seletivo | Campos do grupo IS na API | Bloqueado na emissão; só aviso |
| CRT 2 com IBS regular e `gTribSN` | Se aceita os dois grupos no mesmo item, com os valores do Simples calculados pelo UltraPDV | Enviado conforme a NT 2026.005 |
| `baseCalculoIbscbs` e `valorTotalItemFiscal` | Se respeita a base enviada em vez do valor bruto | Sempre enviados |
| Totais da nota (IBS/CBS/IS) | Se fecham com os valores por item | Validador local de XML pronto, ainda não ligado à emissão |
| Rejeições de quatro dígitos | Formato do cStat na resposta | Lido com 3 ou 4 dígitos |
| Supressão de PIS/COFINS | Contrato: CST vazio em 2027 suprime o grupo | Já usado |

## 6. Fontes oficiais

- NT 2025.002-RTC v1.61: https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=YtdheW9Fohk=
- NT 2026.005 v1.01 (Simples): https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=zSgnErINMF8=
- Ato Conjunto RFB/CGIBS 7/2026: https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=fbGtSAqS8Qo=
- NT 2026.010 v1.10 (DANFE): https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=bKlqICSxX2g=
- Manual DANFE NFC-e 6.1: https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=Dw3K4SSf2zg=
- NT 2026.013 v1.00 (Imposto Seletivo): https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=BEIigWk+JUg=
- NT 2026.008 v1.02: https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=rOcNQUi7Alw=
- Tabela de alíquotas da CBS: https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=LRksVAMl7nQ=
- LC 214/2025: https://www2.camara.leg.br/legin/fed/leicom/2025/leicomplementar-214-16-janeiro-2025-796905-publicacaooriginal-174141-pl.html

## 7. Testes

- `lib/fiscal/reforma/ufs-regimes-2027.test.ts`: 27 UFs × 4 regimes × NF-e/NFC-e × operações internas e interestaduais × datas da transição.
- `lib/fiscal/reforma/transicao-2027.test.ts`: alíquotas por data, PIS/COFINS, base, Imposto Seletivo, inutilização e data fiscal.
- `lib/fiscal/geranet/cstat.test.ts`: rejeições de quatro dígitos.
- `lib/fiscal/reforma/pendencias-reforma.test.ts`: avisos por regime nas 27 UFs, prazo e garantia de que os avisos não bloqueiam vendas.

ICMS, CBS de 2027 e alíquotas do Simples são parâmetros de teste. Os testes não validam a legislação de ICMS de cada estado.

**Não verificado:** emissão em homologação, XML real devolvido pela GeraNet e PDF do DANFE.
