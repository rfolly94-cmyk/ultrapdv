# 09. Compatibilidade nacional (27 UFs)

A Geranet declara emissão de NF-e e NFC-e com `ufEmitente` de duas letras, SVC-AN e SVC-RS, NFC-e offline e QR Code gerado pelo motor (ACBr). Isso **não** torna o UltraPDV compatível com todas as UFs. Só há evidência de emissão real em **Mato Grosso** (73 emissões, uma empresa).

| Aspecto | Geranet | UltraPDV | Situação nacional |
|---|---|---|---|
| Autorizadores e ambientes | Geranet resolve pela UF | Envia `ufEmitente` | Depende da Geranet. NÃO VALIDADO fora de MT |
| Credenciamento NFC-e por UF | Fora da API | Sem checklist por UF | NÃO IMPLEMENTADO |
| CSC e QR Code | QR v3 (dispensa CSC) gerado pela Geranet | Envia CSC mesmo assim | Depende da aceitação do QR v3 por cada UF. NÃO VALIDADO |
| Contingência NFC-e offline | Sim | Sim | NÃO VALIDADO em produção. Há UFs com regras próprias de prazo de transmissão |
| Contingência NF-e (SVC) | Sim | Não | NÃO IMPLEMENTADO |
| Prazos de cancelamento | Validados pela SEFAZ | Só MT configurado ([politica-cancelamento.ts:67](../../lib/fiscal/politica-cancelamento.ts)); as outras UFs ficam sem prazo | PARCIAL |
| Consulta direta à SEFAZ | `nfe/consultar` em qualquer UF | SOAP só para MT | NÃO CONFORME fora de MT |
| Regras estaduais e benefícios (cBenef obrigatório em várias UFs, como PR, RJ, RS, GO e DF) | Campo `codigoBeneficio` | Não envia | NÃO CONFORME onde exigido |
| Identificação do consumidor e limites | — | Sem regras | NÃO VALIDADO |
| Vinculação de pagamento | Campos do grupo card | Só o modelo de MT (e incompleto no PIX) | PARCIAL. Outras UFs (ex.: AM, GO, PE) têm regras próprias, não pesquisadas a fundo |
| ICMS-ST e FCP por UF | Campos disponíveis | Não suporta | NÃO CONFORME |
| DIFAL | Possivelmente automático na Geranet | Não envia | Esclarecer |
| Fuso horário | XML no fuso da UF | Fuso por empresa | CONFORME |
| Responsável técnico (infRespTec) | Suportado | Não configurado em produção | Obrigatório em várias UFs: NÃO VALIDADO |
| CNPJ alfanumérico | Suportado | Não suportado | NÃO CONFORME |

**Conclusão:** o UltraPDV **não pode ser declarado compatível em âmbito nacional**. Para comercializar fora de MT com segurança, é preciso:

- resolver F01 e F02 (ICMS, ST, FCP e cBenef);
- implementar consulta por chave em qualquer UF;
- definir prazos de cancelamento por UF;
- dar suporte a CNPJ alfanumérico;
- homologar em pelo menos uma UF de cada autorizador: SVRS, SVAN, SP, MG, PR, RS, BA, GO, PE, AM, MS e MT.
