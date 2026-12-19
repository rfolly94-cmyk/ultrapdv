/**
 * Fase 2: cálculos tributários. Os valores esperados foram calculados à mão
 * (fórmula e arredondamento meio para cima em 2 casas por item), não
 * extraídos da implementação.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { montarItemGeranet } from "@/lib/fiscal/geranet/montar-item";

import {
  calcularItem,
  estimarDifal,
  mvaAjustada,
  totalizar,
  type ParametrosCalculoItem,
  type TributacaoCalculo,
} from "./calcular-item";
import { CAMPOS_GERANET_CALCULADOS, camposGeranetDoCalculo } from "./campos-geranet";
import { dec, fixo, soma } from "./decimal";

function calc(trib: TributacaoCalculo, over: Partial<ParametrosCalculoItem> = {}) {
  return calcularItem({
    crt: 3,
    modelo: "55",
    operacao: "interna",
    consumidorFinal: true,
    destinatarioContribuinte: false,
    quantidade: 1,
    valorUnitario: 100,
    ipiDestacado: false,
    ...over,
    tributacao: { pis_cst: "49", cofins_cst: "49", ...trib },
  });
}

const v = (d: Parameters<typeof fixo>[0] | null | undefined) => (d ? fixo(d, 2) : null);

// ------------------------------------------------------------------ decimal

test("decimal: sem erro de ponto flutuante e arredondamento meio para cima", () => {
  assert.equal(fixo(soma(dec("0.1"), dec("0.2")), 2), "0.30");
  assert.equal(fixo(dec("1.005"), 2), "1.01"); // em float, 1.005.toFixed(2) = "1.00"
  assert.equal(fixo(dec("2.675"), 2), "2.68");
  assert.equal(fixo(dec("-1.005"), 2), "-1.01");
  assert.equal(fixo(dec("1.234,56"), 2), "1234.56");
  assert.equal(fixo(dec(0.1), 4), "0.1000");
  assert.throws(() => dec("abc"), /inválido/);
});

// ------------------------------------------------------------------ ICMS próprio

test("CST 00: quantidade fracionada, valores pequenos e grandes", () => {
  // 3 × 33,33 = 99,99; 99,99 × 18% = 17,9982 → 18,00
  assert.equal(v(calc({ icms_cst_csosn: "00", icms_aliquota: 18 }, { quantidade: 3, valorUnitario: "33.33" }).icms?.valor), "18.00");
  // 1,235 kg × 10,99 = 13,57265 → vProd 13,57; × 12% = 1,6284 → 1,63
  const kg = calc({ icms_cst_csosn: "00", icms_aliquota: 12 }, { quantidade: "1.235", valorUnitario: "10.99" });
  assert.equal(v(kg.vProd), "13.57");
  assert.equal(v(kg.icms?.valor), "1.63");
  // R$ 0,01 × 18% = 0,0018 → 0,00
  assert.equal(v(calc({ icms_cst_csosn: "00", icms_aliquota: 18 }, { valorUnitario: "0.01" }).icms?.valor), "0.00");
  // 1.000 × 98.765,4321 = 98.765.432,10; × 17% = 16.790.123,457 → 16.790.123,46
  const grande = calc({ icms_cst_csosn: "00", icms_aliquota: 17 }, { quantidade: 1000, valorUnitario: "98765.4321" });
  assert.equal(v(grande.vProd), "98765432.10");
  assert.equal(v(grande.icms?.valor), "16790123.46");
});

test("desconto, frete, seguro e outras despesas compõem a base do ICMS", () => {
  // 1000 − 100 + 50 + 10 + 5 = 965; × 18% = 173,70
  const r = calc({ icms_cst_csosn: "00", icms_aliquota: 18 }, { valorUnitario: 1000, desconto: 100, frete: 50, seguro: 10, outro: 5 });
  assert.equal(v(r.valorOperacao), "965.00");
  assert.equal(v(r.icms?.bc), "965.00");
  assert.equal(v(r.icms?.valor), "173.70");
});

test("CST 20: redução de base e FCP sobre a base reduzida", () => {
  // 1000 − 33,33% = 666,70; × 18% = 120,006 → 120,01; FCP 2% = 13,334 → 13,33
  const r = calc({ icms_cst_csosn: "20", icms_aliquota: 18, icms_percentual_reducao_bc: "33.33", fcp_aliquota: 2 }, { valorUnitario: 1000 });
  assert.equal(v(r.icms?.bc), "666.70");
  assert.equal(v(r.icms?.valor), "120.01");
  assert.equal(v(r.fcp?.valor), "13.33");
  assert.equal(calc({ icms_cst_csosn: "20", icms_aliquota: 18 }).ok, false); // sem redução
});

test("CST 51: diferimento parcial", () => {
  // 200 × 18% = 36,00; diferido 33,33% = 11,9988 → 12,00; devido 24,00
  const r = calc({ icms_cst_csosn: "51", icms_aliquota: 18, icms_percentual_diferimento: "33.33" }, { valorUnitario: 200 });
  assert.equal(v(r.icms?.valorOperacaoDiferimento), "36.00");
  assert.equal(v(r.icms?.valorDiferido), "12.00");
  assert.equal(v(r.icms?.valor), "24.00");
});

test("desoneração: métodos por fora e por dentro, com motivo obrigatório", () => {
  // CST 40, por dentro: 100 / 0,82 × 0,18 = 21,9512 → 21,95; por fora: 18,00
  const dentro = calc({ icms_cst_csosn: "40", icms_aliquota: 18, icms_motivo_desoneracao: "9", icms_desoneracao_metodo: "por_dentro" });
  assert.equal(v(dentro.desoneracao?.valor), "21.95");
  const fora = calc({ icms_cst_csosn: "40", icms_aliquota: 18, icms_motivo_desoneracao: "9", icms_desoneracao_metodo: "por_fora" });
  assert.equal(v(fora.desoneracao?.valor), "18.00");
  // CST 20 (red 20%), por dentro: 100 × (1 − 0,18×0,8)/0,82 − 100 = 4,3902 → 4,39
  const red = calc({ icms_cst_csosn: "20", icms_aliquota: 18, icms_percentual_reducao_bc: 20, icms_motivo_desoneracao: "9", icms_desoneracao_metodo: "por_dentro" });
  assert.equal(v(red.desoneracao?.valor), "4.39");
  // CST 20 por fora: 18,00 − 14,40 = 3,60
  const redFora = calc({ icms_cst_csosn: "20", icms_aliquota: 18, icms_percentual_reducao_bc: 20, icms_motivo_desoneracao: "9", icms_desoneracao_metodo: "por_fora" });
  assert.equal(v(redFora.desoneracao?.valor), "3.60");
  // Sem método: erro (depende da legislação da UF)
  assert.match(calc({ icms_cst_csosn: "40", icms_aliquota: 18, icms_motivo_desoneracao: "9" }).erros.join(" "), /método de cálculo da desoneração/);
});

// ------------------------------------------------------------------ ST

test("CST 10: ICMS-ST com MVA, dedução do ICMS próprio e FCP-ST", () => {
  // próprio 18,00; BCST 140,00; 25,20 − 18,00 = 7,20; FCP-ST 2% = 2,80
  const r = calc({ icms_cst_csosn: "10", icms_aliquota: 18, icms_st_modalidade_bc: "4", icms_st_mva: 40, icms_st_aliquota: 18, fcp_st_aliquota: 2 });
  assert.equal(v(r.icms?.valor), "18.00");
  assert.equal(v(r.st?.bc), "140.00");
  assert.equal(v(r.st?.valor), "7.20");
  assert.equal(v(r.fcpSt?.valor), "2.80");
});

test("MVA ajustada em operação interestadual (Convênio ICMS 142/2018)", () => {
  // (1,40 × 0,88 / 0,82) − 1 = 0,502439 → 50,2439%
  assert.equal(fixo(mvaAjustada(dec(40), dec(12), dec(18)), 4), "50.2439");
  // próprio 12,00; BCST 150,24; 27,0432 → 27,04 − 12,00 = 15,04
  const r = calc(
    { icms_cst_csosn: "10", icms_aliquota: 12, icms_st_modalidade_bc: "4", icms_st_mva: 40, icms_st_ajustar_mva: true, icms_st_aliquota: 18 },
    { operacao: "interestadual", destinatarioContribuinte: true, consumidorFinal: false }
  );
  assert.equal(v(r.st?.bc), "150.24");
  assert.equal(v(r.st?.valor), "15.04");
});

test("ST por pauta usa a maior base e preço tabelado sem referência é recusado", () => {
  // 10 × 12,50 = 125,00 > 100,00; 125 × 18% = 22,50 − próprio 18,00 = 4,50
  const r = calc(
    { icms_cst_csosn: "10", icms_aliquota: 18, icms_st_modalidade_bc: "5", icms_st_valor_pauta: "12.50", icms_st_aliquota: 18 },
    { quantidade: 10, valorUnitario: 10 }
  );
  assert.equal(v(r.st?.bc), "125.00");
  assert.equal(v(r.st?.valor), "4.50");
  assert.match(calc({ icms_cst_csosn: "10", icms_aliquota: 18, icms_st_modalidade_bc: "0", icms_st_aliquota: 18 }).erros.join(" "), /preço de referência/);
});

test("NFC-e recusa CST/CSOSN com retenção de ST", () => {
  const r = calc({ icms_cst_csosn: "10", icms_aliquota: 18, icms_st_modalidade_bc: "4", icms_st_mva: 40, icms_st_aliquota: 18 }, { modelo: "65" });
  assert.match(r.erros.join(" "), /não é aceito em NFC-e/);
});

// ------------------------------------------------------------------ Simples

test("Simples: crédito (CSOSN 101) e ST com dedução do ICMS próprio (CSOSN 201)", () => {
  // 1.234,56 × 2,56% = 31,604736 → 31,60
  const r101 = calc({ icms_cst_csosn: "101", credito_sn_aliquota: "2.56" }, { crt: 1, valorUnitario: "1234.56" });
  assert.equal(v(r101.creditoSn?.valor), "31.60");
  assert.equal(r101.icms, null);
  // BCST 150,00 × 18% = 27,00 − 18,00 = 9,00; crédito 1,25% = 1,25
  const r201 = calc(
    { icms_cst_csosn: "201", credito_sn_aliquota: "1.25", icms_aliquota: 18, icms_st_modalidade_bc: "4", icms_st_mva: 50, icms_st_aliquota: 18 },
    { crt: 1 }
  );
  assert.equal(v(r201.st?.valor), "9.00");
  assert.equal(v(r201.creditoSn?.valor), "1.25");
  assert.equal(calc({ icms_cst_csosn: "101" }, { crt: 1 }).ok, false);
  assert.equal(calc({ icms_cst_csosn: "102" }, { crt: 1 }).ok, true);
});

test("CST 61: ICMS monofásico retido anteriormente (ad rem × quantidade tributável)", () => {
  // 13 kg × R$ 1,4139 = 18,3807 → 18,38
  const r = calc({ icms_cst_csosn: "61", icms_monofasico_ad_rem: "1.4139" }, { quantidade: 1, quantidadeTributavel: 13 });
  assert.equal(v(r.monofasicoRetido?.valor), "18.38");
  assert.equal(calc({ icms_cst_csosn: "61" }).ok, false);
});

// ------------------------------------------------------------------ PIS/COFINS/IPI

test("PIS/COFINS não cumulativo (CST 01), com e sem exclusão do ICMS da base", () => {
  // 1000 − 100 + 50 = 950; PIS 1,65% = 15,675 → 15,68; COFINS 7,6% = 72,20
  const r = calc({ icms_cst_csosn: "41", pis_cst: "01", pis_aliquota: "1.65", cofins_cst: "01", cofins_aliquota: "7.6" }, { valorUnitario: 1000, desconto: 100, frete: 50 });
  assert.equal(v(r.pis?.valor), "15.68");
  assert.equal(v(r.cofins?.valor), "72.20");
  // ICMS 18% de 950 = 171,00 → base 779,00; PIS 12,8535 → 12,85; COFINS 59,204 → 59,20
  const sem = calc(
    { icms_cst_csosn: "00", icms_aliquota: 18, pis_cst: "01", pis_aliquota: "1.65", cofins_cst: "01", cofins_aliquota: "7.6", pis_cofins_excluir_icms_base: true },
    { valorUnitario: 1000, desconto: 100, frete: 50 }
  );
  assert.equal(v(sem.pis?.bc), "779.00");
  assert.equal(v(sem.pis?.valor), "12.85");
  assert.equal(v(sem.cofins?.valor), "59.20");
});

test("PIS/COFINS: CST por quantidade recusado, monofásico sem valor, tributado sem alíquota é erro", () => {
  assert.match(calc({ icms_cst_csosn: "41", pis_cst: "03" }).erros.join(" "), /alíquota por unidade/);
  assert.equal(calc({ icms_cst_csosn: "41", pis_cst: "04", cofins_cst: "04" }).pis, null);
  assert.match(calc({ icms_cst_csosn: "41", pis_cst: "06", pis_aliquota: 1 }).erros.join(" "), /não tem destaque/);
  assert.match(calc({ icms_cst_csosn: "41", pis_cst: "01" }).erros.join(" "), /exige alíquota maior que zero/);
});

test("IPI: entra na base do ICMS para consumidor final e sempre na base do ST", () => {
  const trib = { icms_cst_csosn: "00", icms_aliquota: 18, ipi_cst: "50", ipi_aliquota: 10 };
  const cf = calc(trib, { ipiDestacado: true });
  assert.equal(v(cf.ipi?.valor), "10.00");
  assert.equal(v(cf.icms?.valor), "19.80"); // 110 × 18%
  const contrib = calc(trib, { ipiDestacado: true, destinatarioContribuinte: true, consumidorFinal: false });
  assert.equal(v(contrib.icms?.valor), "18.00");
  // ST: (100 + 10) × 1,4 = 154,00 × 18% = 27,72 − 18,00 = 9,72
  const st = calc(
    { ...trib, icms_cst_csosn: "10", icms_st_modalidade_bc: "4", icms_st_mva: 40, icms_st_aliquota: 18 },
    { ipiDestacado: true, destinatarioContribuinte: true, consumidorFinal: false }
  );
  assert.equal(v(st.st?.valor), "9.72");
  assert.equal(calc(trib, { ipiDestacado: true, modelo: "65" }).ipi, null);
});

// ------------------------------------------------------------------ totais e DIFAL

test("totalizador: vNF soma ST, FCP-ST e IPI, abate desconto e a desoneração dedutível", () => {
  const a = calc({ icms_cst_csosn: "10", icms_aliquota: 18, icms_st_modalidade_bc: "4", icms_st_mva: 40, icms_st_aliquota: 18, fcp_st_aliquota: 2 }, { desconto: 10 });
  const b = calc({ icms_cst_csosn: "40", icms_aliquota: 18, icms_motivo_desoneracao: "9", icms_desoneracao_metodo: "por_fora", icms_deduz_desoneracao: true }, { frete: 5 });
  // a: vOp 90; próprio 16,20; BCST 126,00; 22,68 − 16,20 = 6,48; FCP-ST 2,52
  assert.equal(v(a.st?.valor), "6.48");
  assert.equal(v(a.fcpSt?.valor), "2.52");
  // b: vOp 105; desoneração 18,90 (deduz)
  assert.equal(v(b.desoneracao?.valor), "18.90");
  const t = totalizar([a, b]);
  // vNF = 200 − 10 − 18,90 + 6,48 + 2,52 + 5 = 185,10
  assert.equal(v(t.vNF), "185.10");
  assert.equal(v(t.vICMS), "16.20");
  assert.equal(v(t.vICMSDeson), "18.90");
});

test("estimativa de DIFAL (não enviada: a Geranet calcula) em base única e dupla", () => {
  // única: 1000 × (18% − 12%) = 60,00
  assert.equal(v(estimarDifal({ valorOperacao: 1000, aliquotaInterestadual: 12, aliquotaInternaDestino: 18, metodo: "base_unica" }).difal), "60.00");
  // dupla: (1000 − 120) / 0,82 = 1073,17; × 18% = 193,1706 → 193,17 − 120 = 73,17
  const dupla = estimarDifal({ valorOperacao: 1000, aliquotaInterestadual: 12, aliquotaInternaDestino: 18, metodo: "base_dupla" });
  assert.equal(v(dupla.base), "1073.17");
  assert.equal(v(dupla.difal), "73.17");
});

// ------------------------------------------------------------------ contrato Geranet

const contrato = JSON.parse(
  readFileSync(path.join(process.cwd(), "lib/fiscal/geranet/contrato/openapi-nfe-emitir-campos.json"), "utf8")
) as { item: string[]; empresa: string[]; sha256_openapi: string };

test("contrato: todo campo calculado existe no OpenAPI oficial da Geranet", () => {
  assert.match(contrato.sha256_openapi, /^[0-9a-f]{64}$/);
  const itens = new Set(contrato.item);
  for (const campo of CAMPOS_GERANET_CALCULADOS) assert.ok(itens.has(campo), campo);
  for (const campo of ["cAtivSN", "gTribSN.gIBSSN.pIBSSN", "gTribSN.gCBSSN.pCBSSN", "codigoBeneficio", "cstIbscbs", "cClassTribIbscbs"]) {
    assert.ok(itens.has(campo), campo);
  }
  assert.ok(contrato.empresa.includes("tpRegimeIBSCBS"));
});

test("contrato: o item montado para a Geranet só usa campos do OpenAPI", () => {
  const { item } = montarItemGeranet({
    produto: { codigo: "1", nome: "Produto", unidadeMedida: "UN", precoVenda: 100 },
    fiscal: { ncm: "85171231", cest: "", origemProduto: "0" },
    grupo: {
      cfopInterno: "5102",
      cfopInterestadual: "6102",
      icmsCstCsosn: "10",
      pisCst: "01",
      pisAliquota: "1.65",
      cofinsCst: "01",
      cofinsAliquota: "7.6",
      cstIbscbs: "000",
      classificacaoIbscbs: "000001",
      aliquotaIbsUf: "0.1",
      aliquotaIbsMunicipio: "0",
      aliquotaCbs: "0.9",
      percentualReducaoIbsUf: 0,
      percentualReducaoIbsMunicipio: 0,
      percentualReducaoCbs: 0,
      ipiAplicavel: true,
      ipiCst: "50",
      ipiAliquota: 10,
      ipiEnquadramento: "999",
      tributacaoMotor: {
        icms_aliquota: 18,
        icms_st_modalidade_bc: "4",
        icms_st_mva: 40,
        icms_st_aliquota: 18,
        fcp_st_aliquota: 2,
        icms_codigo_beneficio: "SP000001",
      },
    },
    operacao: "interna",
    quantidade: 1,
    codigoRegimeTributario: 3,
    ambiente: "2",
    dataEmissao: "2026-12-18",
    modelo: "55",
    perfilIpi: "INDUSTRIAL",
    consumidorFinal: false,
    destinatarioContribuinte: true,
  });
  const itens = new Set(contrato.item);
  const fora = Object.keys(item).filter((k) => !itens.has(k));
  assert.deepEqual(fora, []);
  // valores calculados: IPI 10,00; próprio 18,00 (contribuinte); ST (110×1,4=154)×18%=27,72−18=9,72
  assert.equal(item.ipiValor, "10.00");
  assert.equal(item.icmsValor, "18.00");
  assert.equal(item.icmsStValor, "9.72");
  assert.equal(item.pisValor, "1.65");
  assert.equal(item.cofinsValor, "7.60");
  assert.equal(item.codigoBeneficio, "SP000001");
});

test("contrato: cálculo inválido nunca vira payload", () => {
  const r = calc({ icms_cst_csosn: "00" });
  assert.equal(r.ok, false);
  assert.throws(() => camposGeranetDoCalculo(r), /inválido/);
});

test("contrato: DIFAL fica com a Geranet (nenhum campo de DIFAL enviado) e campos da Reforma existem na OpenAPI", () => {
  const difal = ["vBCUFDest", "vBCFCPUFDest", "pFCPUFDest", "pICMSUFDest", "pICMSInter", "pICMSInterPart", "vFCPUFDest", "vICMSUFDest", "vICMSUFRemet"];
  for (const campo of difal) assert.equal(CAMPOS_GERANET_CALCULADOS.includes(campo as never), false, campo);
  const itens = new Set(contrato.item);
  for (const campo of ["cstIbscbs", "cClassTribIbscbs", "aliquotaIbsUf", "aliquotaIbsMun", "aliquotaCbs", "percentualReducaoIbsUf", "percentualReducaoIbsMun", "percentualReducaoCbs", "ibscbsManual", "cAtivSN", "gTribSN.gIBSSN.pIBSSN", "gTribSN.gCBSSN.pCBSSN", "pCredSN", "vCredICMSSN"]) {
    assert.ok(itens.has(campo), campo);
  }
  assert.equal(itens.has("ipiManual"), false);
  assert.ok(contrato.empresa.includes("tpRegimeIBSCBS"));
});

test("PIS/COFINS: CST vazio omite o grupo só a partir de 2027 (contrato Geranet); até 2026 continua obrigatório", () => {
  const base = {
    produto: { codigo: "1", nome: "Produto", unidadeMedida: "UN", precoVenda: 100 },
    fiscal: { ncm: "85171231", cest: "", origemProduto: "0" },
    grupo: {
      cfopInterno: "5102",
      cfopInterestadual: "6102",
      icmsCstCsosn: "102",
      pisCst: "",
      pisAliquota: "",
      cofinsCst: "",
      cofinsAliquota: "",
    },
    operacao: "interna" as const,
    quantidade: 1,
    codigoRegimeTributario: 1 as const,
    ambiente: "2" as const,
    modelo: "65" as const,
    perfilIpi: null,
  };
  assert.throws(() => montarItemGeranet({ ...base, dataEmissao: "2026-12-31" } as never), /PIS/);
  const { item } = montarItemGeranet({ ...base, dataEmissao: "2027-01-02" } as never);
  for (const campo of ["pisCst", "pisAliquota", "pisValor", "cofinsCst", "cofinsAliquota", "cofinsValor"]) {
    assert.equal(campo in item, false, campo);
  }
});
