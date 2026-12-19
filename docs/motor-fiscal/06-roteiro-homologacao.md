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

## 4. Critério de saída

- Todos os cenários H e F aprovados em homologação, com XML arquivado.
- Valores conferidos e assinados pelo contador responsável de cada regime.
- Nenhuma rejeição de schema por campo enviado.
- Só então pedir autorização para produção.
