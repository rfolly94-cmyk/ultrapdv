import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { parseDocumentoFiscalProprio, type ItemNfeEntradaXml } from "@/lib/fiscal/entrada/parse-xml-nfe";

import {
  associarItensVendaAoXml,
  lerOrigemItemNotaPropria,
  montarItemComplementar,
  montarItemDevolucaoVenda,
  precoUnitarioComplemento,
  quantidadeComplementarDoSnapshot,
  origemDoItemXml,
  textoReferenciaNotaOriginal,
  type OrigemItemNotaPropria,
} from "./devolucao-venda";

const raiz = process.cwd();
const ler = (arquivo: string) => readFileSync(path.join(raiz, arquivo), "utf8");

const CHAVE_2612 = "51261211222333000155550010000090031123456780";
const CHAVE_2702 = "51270211222333000155550010000090041123456781";

const icms00 = `<ICMS><ICMS00><orig>0</orig><CST>00</CST><vBC>200.00</vBC><pICMS>18</pICMS><vICMS>36.00</vICMS></ICMS00></ICMS>`;
const icmsSn = `<ICMS><ICMSSN102><orig>0</orig><CSOSN>102</CSOSN></ICMSSN102></ICMS>`;
const pis = `<PIS><PISAliq><CST>01</CST><pPIS>1.65</pPIS><vPIS>3.30</vPIS></PISAliq></PIS><COFINS><COFINSAliq><CST>01</CST><pCOFINS>7.60</pCOFINS><vCOFINS>15.20</vCOFINS></COFINSAliq></COFINS>`;
const ibscbs = (base: string) =>
  `<IBSCBS><CST>000</CST><cClassTrib>000001</cClassTrib><gIBSCBS><vBC>${base}</vBC><gIBSUF><pIBSUF>0.1000</pIBSUF></gIBSUF><gIBSMun><pIBSMun>0.0000</pIBSMun></gIBSMun><gCBS><pCBS>0.9000</pCBS></gCBS></gIBSCBS></IBSCBS>`;

function origem(p: { chave?: string; imposto: string; quantidade?: number; desconto?: number }): OrigemItemNotaPropria {
  return {
    chaveAcesso: p.chave ?? CHAVE_2612,
    numeroItem: 2,
    codigo: "P1",
    descricao: "Produto 1",
    ean: "",
    ncm: "85171231",
    cest: "",
    cfop: "5102",
    unidade: "UN",
    quantidade: p.quantidade ?? 4,
    valorUnitario: 50,
    valorTotal: 200,
    desconto: p.desconto ?? 0,
    frete: 0,
    dadosFiscais: { imposto: { xml: p.imposto } },
  };
}

test("devolução parcial espelha CST, alíquotas e referencia o item da nota original", () => {
  const r = montarItemDevolucaoVenda({
    origem: origem({ imposto: icms00 + pis + ibscbs("200.00"), desconto: 10 }),
    cfop: "1202",
    quantidadeDevolvida: 1,
    produtoCodigo: "P1",
    codigoRegimeTributario: 3,
    ambiente: "2",
    dataEmissao: "2027-01-10",
  });
  assert.deepEqual(r.pendencias, []);
  const item = r.item as unknown as Record<string, unknown>;
  assert.equal(item.cfop, "1202");
  assert.equal(item.icmsCst, "00");
  assert.equal(item.pisCst, "01");
  assert.equal(item.quantidade, "1.00000000");
  assert.equal(item.desconto, "2.50000000"); // 10 × 1/4
  assert.equal(item.baseCalculoIbscbs, "50.00"); // 200 × 1/4
  assert.deepEqual(item.documentoFiscalReferenciado, { chaveAcesso: CHAVE_2612, numeroItem: 2 });
});

test("devolução não aceita quantidade acima da nota original", () => {
  const r = montarItemDevolucaoVenda({
    origem: origem({ imposto: icms00 + pis }),
    cfop: "1202",
    quantidadeDevolvida: 5,
    produtoCodigo: "P1",
    codigoRegimeTributario: 3,
    ambiente: "2",
    dataEmissao: "2026-12-20",
  });
  assert.equal(r.item, undefined);
  assert.match(r.pendencias.join(" "), /não cabe/);
});

test("nota de 2027 sem PIS/COFINS segue a data da nota original", () => {
  const r = montarItemDevolucaoVenda({
    origem: origem({ chave: CHAVE_2702, imposto: icms00 + ibscbs("200.00") }),
    cfop: "1202",
    quantidadeDevolvida: 2,
    produtoCodigo: "P1",
    codigoRegimeTributario: 3,
    ambiente: "2",
    dataEmissao: "2027-02-15",
  });
  assert.deepEqual(r.pendencias, []);
  assert.equal((r.item as unknown as Record<string, unknown>).pisCst, "");
  // Nota de 2026 sem PIS continua pendência: não inventa CST.
  const r2026 = montarItemDevolucaoVenda({
    origem: origem({ imposto: icms00 }),
    cfop: "1202",
    quantidadeDevolvida: 1,
    produtoCodigo: "P1",
    codigoRegimeTributario: 3,
    ambiente: "2",
    dataEmissao: "2026-12-20",
  });
  assert.match(r2026.pendencias.join(" "), /PIS/);
});

test("Simples com nota CST e regime alterado vira pendência, sem trocar o código", () => {
  const r = montarItemDevolucaoVenda({
    origem: origem({ imposto: icms00 + pis }),
    cfop: "1202",
    quantidadeDevolvida: 1,
    produtoCodigo: "P1",
    codigoRegimeTributario: 1,
    ambiente: "2",
    dataEmissao: "2026-12-20",
  });
  assert.equal(r.item, undefined);
  assert.match(r.pendencias.join(" "), /regime tributário/);
  const sn = montarItemDevolucaoVenda({
    origem: origem({ imposto: icmsSn + pis }),
    cfop: "1202",
    quantidadeDevolvida: 1,
    produtoCodigo: "P1",
    codigoRegimeTributario: 1,
    ambiente: "2",
    dataEmissao: "2026-12-20",
  });
  assert.deepEqual(sn.pendencias, []);
  assert.equal((sn.item as unknown as Record<string, unknown>).icmsCsosn, "102");
});

test("CRT 3 com nota sem IBS/CBS usa o grupo fiscal na data da nota; sem grupo, bloqueia", () => {
  const base = {
    origem: origem({ imposto: icms00 + pis }),
    cfop: "1202",
    quantidadeDevolvida: 2,
    produtoCodigo: "P1",
    codigoRegimeTributario: 3 as const,
    ambiente: "1" as const,
    dataEmissao: "2027-01-10",
  };
  const comGrupo = montarItemDevolucaoVenda({
    ...base,
    ibs: { cstIbscbs: "000", classificacaoIbscbs: "000001", aliquotaIbsUf: 0.1, aliquotaIbsMunicipio: 0, aliquotaCbs: 0.9 },
  });
  assert.deepEqual(comGrupo.pendencias, []);
  assert.equal((comGrupo.item as unknown as Record<string, unknown>).aliquotaCbs, "0.9000");
  assert.match(montarItemDevolucaoVenda(base).pendencias.join(" "), /CST\/classificação/);
});

test("complementar mantém quantidade e CFOP originais e divide o valor", () => {
  const r = montarItemComplementar({
    origem: origem({ imposto: icms00 + pis + ibscbs("200.00") }),
    valorComplementar: 20,
    produtoCodigo: "P1",
    codigoRegimeTributario: 3,
    ambiente: "2",
    dataEmissao: "2027-01-10",
  });
  assert.deepEqual(r.pendencias, []);
  const item = r.item as unknown as Record<string, unknown>;
  assert.equal(item.cfop, "5102");
  assert.equal(item.quantidade, "4.00000000");
  assert.equal(item.valorUnitario, "5.00000000");
  assert.equal(item.valorTotal, "20.00");
  assert.equal(item.baseCalculoIbscbs, "20.00"); // 200 × 20/200
  // Complemento zero não gera item.
  const zero = montarItemComplementar({
    origem: origem({ imposto: icms00 + pis }),
    valorComplementar: 0,
    produtoCodigo: "P1",
    codigoRegimeTributario: 3,
    ambiente: "2",
    dataEmissao: "2026-12-20",
  });
  assert.match(zero.pendencias.join(" "), /maior que zero/);
});

test("complementar de quantidade: quantidade que faltou, mesmo CFOP e tributação, base proporcional", () => {
  const r = montarItemComplementar({
    origem: origem({ imposto: icms00 + pis + ibscbs("200.00") }),
    valorComplementar: 50,
    quantidadeComplementar: 1,
    produtoCodigo: "P1",
    codigoRegimeTributario: 3,
    ambiente: "2",
    dataEmissao: "2027-01-10",
  });
  assert.deepEqual(r.pendencias, []);
  const item = r.item as unknown as Record<string, unknown>;
  assert.equal(item.cfop, "5102");
  assert.equal(item.quantidade, "1.00000000");
  assert.equal(item.valorUnitario, "50.00000000");
  assert.equal(item.valorTotal, "50.00");
  assert.equal(item.icmsCst, "00");
  assert.equal(item.baseCalculoIbscbs, "50.00"); // 200 × 50/200
  assert.deepEqual(item.documentoFiscalReferenciado, { chaveAcesso: CHAVE_2612, numeroItem: 2 });

  for (const quantidadeComplementar of [0, -1]) {
    const invalida = montarItemComplementar({
      origem: origem({ imposto: icms00 + pis }),
      valorComplementar: 10,
      quantidadeComplementar,
      produtoCodigo: "P1",
      codigoRegimeTributario: 3,
      ambiente: "2",
      dataEmissao: "2026-12-20",
    });
    assert.match(invalida.pendencias.join(" "), /maior que zero/);
  }
});

test("complemento só sai quando vUnCom × qCom volta ao valor exato", () => {
  assert.equal(precoUnitarioComplemento(20, 4), 5);
  assert.equal(precoUnitarioComplemento(10, 3), 3.33333333); // 3 × 3,33333333 = 10,00 arredondado
  assert.equal(precoUnitarioComplemento(0, 3), null);
  assert.equal(precoUnitarioComplemento(10, 0), null);
  assert.equal(quantidadeComplementarDoSnapshot({ quantidade_complementar: 2 }), 2);
  assert.equal(quantidadeComplementarDoSnapshot({ quantidade_complementar: null }), null);
  assert.equal(quantidadeComplementarDoSnapshot({}), null);
  assert.equal(quantidadeComplementarDoSnapshot(null), null);
});

test("complementar: uma em aberto por nota, só NF-e normal autorizada, sem estoque nem financeiro", () => {
  const migracao = ler("supabase/migrations/20261230100000_devolucao_venda_mercadoria.sql");
  assert.match(
    migracao,
    /CREATE UNIQUE INDEX IF NOT EXISTS ux_fiscal_operacoes_complementar_em_aberto\s+ON public\.fiscal_operacoes \(empresa_id, emissao_origem_id\)\s+WHERE tipo_operacao_interno = 'complementar'\s+AND status IN \('rascunho', 'pronta_para_verificacao', 'pronta_para_emissao', 'enviando', 'aguardando_reconciliacao'\)/
  );
  // A operação complementar nunca registra saída de estoque nem recebimento.
  assert.match(migracao, /saida_estoque_processada_at IS NULL\s+AND recebimento_processado_at IS NULL/);
  const geracao = ler("app/fiscal/nfe/devolucao-venda-actions.ts");
  assert.match(geracao, /emissao\.status !== "autorizada"/);
  assert.match(geracao, /nota\.documento\.finalidade !== "1"/); // rejeição 268: complementar de complementar
  assert.match(geracao, /nota\.documento\.modelo !== "55"/);
  assert.match(geracao, /params\.tipo === "complementar"/);
  assert.match(geracao, /precoUnitarioComplemento\(pedido\.valor, quantidade\)/);
  const preparar = ler("lib/fiscal/nfe55/preparar-nfe-operacao.ts");
  assert.match(preparar, /quantidadeComplementar: quantidadeComplementarDoSnapshot\(item\.snapshot_fiscal\)/);
});

test("associação venda ↔ XML casa por código, quantidade e preço", () => {
  const xml = [
    { numeroItem: 1, codigoFornecedor: "A", quantidade: 1, valorUnitario: 10 },
    { numeroItem: 2, codigoFornecedor: "A", quantidade: 2, valorUnitario: 10 },
    { numeroItem: 3, codigoFornecedor: "B", quantidade: 1, valorUnitario: 5 },
  ] as ItemNfeEntradaXml[];
  const r = associarItensVendaAoXml(
    [
      { vendaItemId: "v2", produtoCodigo: "A", quantidade: 2, valorUnitario: 10 },
      { vendaItemId: "v1", produtoCodigo: "A", quantidade: 1, valorUnitario: 10 },
      { vendaItemId: "v3", produtoCodigo: "B", quantidade: 1, valorUnitario: 5 },
    ],
    xml
  );
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.associacao.get("v1")?.numeroItem, 1);
    assert.equal(r.associacao.get("v2")?.numeroItem, 2);
    assert.equal(r.associacao.get("v3")?.numeroItem, 3);
  }
  const falta = associarItensVendaAoXml([{ vendaItemId: "x", produtoCodigo: "Z", quantidade: 1, valorUnitario: 1 }], xml);
  assert.equal(falta.ok, false);
});

test("XML próprio aceita NFC-e e NF-e e o snapshot do item é relido igual", () => {
  const xml = `<nfeProc><NFe><infNFe Id="NFe${CHAVE_2612}"><ide><mod>65</mod><finNFe>1</finNFe><dhEmi>2026-12-10T10:00:00-04:00</dhEmi></ide><emit><CNPJ>11222333000155</CNPJ></emit><det nItem="1"><prod><cProd>P1</cProd><xProd>Produto 1</xProd><NCM>85171231</NCM><CFOP>5102</CFOP><uCom>UN</uCom><qCom>4.0000</qCom><vUnCom>50.00</vUnCom><vProd>200.00</vProd></prod><imposto>${icms00}${pis}</imposto></det></infNFe></NFe><protNFe><infProt><chNFe>${CHAVE_2612}</chNFe></infProt></protNFe></nfeProc>`;
  const documento = parseDocumentoFiscalProprio(xml);
  assert.equal(documento.modelo, "65");
  assert.equal(documento.itens.length, 1);
  const snapshot = { origem_nota: JSON.parse(JSON.stringify(origemDoItemXml(CHAVE_2612, documento.itens[0]))) };
  const relido = lerOrigemItemNotaPropria(snapshot);
  assert.equal(relido?.numeroItem, 1);
  assert.equal(relido?.quantidade, 4);
  assert.equal(lerOrigemItemNotaPropria({}), null);
  assert.throws(() => parseDocumentoFiscalProprio("<nada/>"));
});

test("texto de referência identifica NFC-e e NF-e", () => {
  assert.match(textoReferenciaNotaOriginal({ finalidade: "4", chaveAcesso: CHAVE_2612, modelo: "65" }), /Devolução referente à NFC-e 5126/);
  assert.match(textoReferenciaNotaOriginal({ finalidade: "2", chaveAcesso: CHAVE_2612, modelo: "55" }), /Complemento referente à NF-e/);
});

test("fluxos: NF-e própria não movimenta estoque nem financeiro e protege a nota original", () => {
  const rota = ler("app/api/fiscal/geranet/nfe-emitir-operacao/route.ts");
  assert.match(rota, /statusOperacaoAposAutorizacao/);
  assert.doesNotMatch(rota, /update\(\{ status: "aguardando_saida" \}\)/);
  const acoes = ler("app/fiscal/nfe/operacoes-actions.ts");
  assert.match(acoes, /NF-e de devolução de venda ou complementar não movimenta estoque/);
  const cancelar = ler("app/api/fiscal/emissoes/[id]/cancelar/route.ts");
  assert.match(cancelar, /bloqueioCancelamentoPorReferencia/);
  const migracao = ler("supabase/migrations/20261230100000_devolucao_venda_mercadoria.sql");
  assert.match(migracao, /não movimenta estoque/);
  assert.match(migracao, /trg_fiscal_operacoes_sincronizar_devolucao/);
  const geracao = ler("app/fiscal/nfe/devolucao-venda-actions.ts");
  assert.match(geracao, /exigirEmissaoNfe/);
  assert.doesNotMatch(geracao, /estoque_movimentacoes|carteira_|caixa_/);
});
