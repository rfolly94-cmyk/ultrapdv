/** Regras de 2027: alíquotas por data, PIS/COFINS, base, Imposto Seletivo, inutilização e data fiscal. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { ufDispensaInutilizacao } from "@/lib/fiscal/geranet/classificar-inutilizacao";
import { fixo } from "@/lib/fiscal/motor-tributario/calculo/decimal";
import { ORIGEM_SNAPSHOT_FALLBACK_LEGADO, snapshotTributarioItemCompleto } from "@/lib/fiscal/snapshot-tributario-venda";
import { avaliarStatusFiscalProduto, type GrupoFiscalResumo } from "@/lib/fiscal/status-fiscal-produto";

import {
  ALIQUOTAS_LEGAIS_IBSCBS,
  aliquotaLegalNaData,
  dataDaChaveAcesso,
  resolverAliquotasRegulares,
  validarTabelaAliquotas,
} from "./aliquotas-ibscbs";
import { calcularValoresIbscbs } from "./base-ibscbs";
import { diaFiscal } from "./data-fiscal";
import { avisoImpostoSeletivo, calcularImpostoSeletivo, linhasNcmIs, TABELA_NCMIS } from "./imposto-seletivo";
import { pisCofinsExtintoNoDocumento } from "./pis-cofins-2027";

const DE_2026 = { ibs_uf: 0.1, ibs_municipio: 0, cbs: 0.9 };

test("tabela de alíquotas: contínua, com fonte, e CBS de 2027 sem valor presumido", () => {
  assert.deepEqual(validarTabelaAliquotas(), []);
  assert.equal(aliquotaLegalNaData("cbs", "2026-12-31")?.aliquota, "0.9");
  assert.equal(aliquotaLegalNaData("cbs", "2027-01-01")?.aliquota, null);
  assert.equal(aliquotaLegalNaData("ibs_uf", "2027-01-01")?.aliquota, "0.05");
  assert.equal(aliquotaLegalNaData("ibs_municipio", "2028-12-31")?.aliquota, "0.05");
  assert.equal(aliquotaLegalNaData("ibs_uf", "2029-01-01")?.aliquota, null);
  assert.equal(aliquotaLegalNaData("cbs", "2025-12-31"), null);
});

test("virada: IBS passa sozinho para 0,05/0,05; CBS com 0,9 de 2026 bloqueia com orientação", () => {
  const dez = resolverAliquotasRegulares({ cst: "000", data: "2026-12-31", config: DE_2026 });
  assert.deepEqual(dez.erros, []);
  assert.deepEqual(dez.avisos, []);
  const jan = resolverAliquotasRegulares({ cst: "000", data: "2027-01-01", config: DE_2026 });
  assert.equal(jan.aliquotas.ibs_uf, "0.05");
  assert.equal(jan.aliquotas.ibs_municipio, "0.05");
  assert.equal(jan.erros.length, 1);
  assert.match(jan.erros[0]!, /CBS válida em 01\/01\/2027 não está configurada.*0,9%.*matriz tributária/);
});

test("CBS informada pela empresa é respeitada; com linha oficial no lugar, o cadastro de 2026 migra sozinho", () => {
  const propria = resolverAliquotasRegulares({ cst: "000", data: "2027-01-01", config: { ...DE_2026, cbs: "7.77" } });
  assert.deepEqual(propria.erros, []);
  assert.equal(propria.aliquotas.cbs, "7.77");
  assert.match(propria.avisos.join(" "), /ainda não tem o valor oficial/);
  // 7,77 é parâmetro de teste, não é alíquota legal.
  const tabela = ALIQUOTAS_LEGAIS_IBSCBS.map((l) =>
    l.id === "cbs-2027" ? { ...l, aliquota: "7.77", grau: "oficial" as const } : l
  );
  assert.deepEqual(validarTabelaAliquotas(tabela), []);
  const oficial = resolverAliquotasRegulares({ cst: "000", data: "2027-01-01", config: DE_2026, tabela });
  assert.deepEqual(oficial.erros, []);
  assert.equal(oficial.aliquotas.cbs, "7.77");
});

test("exceções: valor próprio avisa, zero só é aceito na classificação que o prevê, CST sem alíquota-padrão não muda", () => {
  const diferente = resolverAliquotasRegulares({ cst: "200", data: "2026-12-31", config: { ...DE_2026, cbs: 0.5 } });
  assert.equal(diferente.aliquotas.cbs, "0.5");
  assert.match(diferente.avisos.join(" "), /1037/);
  const zero = { ibs_uf: 0, ibs_municipio: 0, cbs: 0 };
  const suspensa = resolverAliquotasRegulares({ cst: "200", cClassTrib: "200022", data: "2027-01-01", config: zero });
  assert.deepEqual([suspensa.erros, suspensa.aliquotas.ibs_uf], [[], "0"]);
  // Grupo salvo com os campos em branco grava zero: não é alíquota informada.
  const vazio26 = resolverAliquotasRegulares({ cst: "000", cClassTrib: "000001", data: "2026-12-31", config: zero });
  assert.deepEqual([vazio26.erros, vazio26.aliquotas], [[], { ibs_uf: "0.1", ibs_municipio: "0", cbs: "0.9" }]);
  const vazio27 = resolverAliquotasRegulares({ cst: "000", cClassTrib: "000001", data: "2027-01-01", config: zero });
  assert.match(vazio27.erros.join(" "), /CBS válida em 01\/01\/2027 não está configurada/);
  for (const cst of ["010", "220", "221", "410", "550", "620"]) {
    const r = resolverAliquotasRegulares({ cst, data: "2027-01-01", config: DE_2026 });
    assert.deepEqual([r.erros, r.aliquotas.cbs], [[], "0.9"], cst);
  }
});

test("PIS/COFINS: extinto em 2027; devolução e complementar de nota de 2026 mantêm", () => {
  const f = pisCofinsExtintoNoDocumento;
  assert.equal(f({ dataEmissao: "2026-12-31", finalidade: "1" }), false);
  assert.equal(f({ dataEmissao: "2027-01-01", finalidade: "1" }), true);
  assert.equal(f({ dataEmissao: "2027-01-10", finalidade: "4", dataReferencia: "2026-12-01" }), false);
  assert.equal(f({ dataEmissao: "2027-01-10", finalidade: "2", dataReferencia: null }), false);
  assert.equal(f({ dataEmissao: "2027-02-10", finalidade: "4", dataReferencia: "2027-01-01" }), true);
});

test("data fiscal: a noite de 31/12 em Brasília ainda é 2026, mesmo com UTC em 2027", () => {
  assert.equal(diaFiscal("2027-01-01T01:30:00.000Z"), "2026-12-31");
  assert.equal(diaFiscal(new Date("2027-01-01T03:00:00.000Z")), "2027-01-01");
  assert.equal(diaFiscal("2026-12-31T23:50:00-04:00"), "2026-12-31");
  assert.equal(diaFiscal("sem data"), null);
});

test("valores: fórmula e arredondamento conferidos à mão", () => {
  // 74,70 × 0,05% = 0,03735 → 0,04; 74,70 × 0,9% = 0,6723 → 0,67
  const v = calcularValoresIbscbs({ base: "74.70", ibsUf: "0.05", ibsMunicipio: "0.05", cbs: "0.9" });
  assert.deepEqual([v.vIBSUF, v.vIBSMun, v.vIBS, v.vCBS].map((x) => fixo(x, 2)), ["0.04", "0.04", "0.08", "0.67"]);
  // redução de 60%: 0,9 × 0,4 = 0,36%; 1.000 × 0,36% = 3,60
  const r = calcularValoresIbscbs({ base: 1000, ibsUf: "0.1", ibsMunicipio: "0", cbs: "0.9", reducaoCbs: 60, reducaoIbsUf: 60 });
  assert.equal(fixo(r.aliqEfetCbs, 4), "0.3600");
  assert.equal(fixo(r.vCBS, 2), "3.60");
  assert.equal(fixo(r.vIBSUF, 2), "0.40");
});

test("chave de acesso: extrai o mês da nota referenciada", () => {
  assert.equal(dataDaChaveAcesso("51261212345678000155550010000000111234567890"), "2026-12-01");
  assert.equal(dataDaChaveAcesso("51271312345678000155550010000000111234567890"), null);
  assert.equal(dataDaChaveAcesso("123"), null);
});

test("Imposto Seletivo: tabela oficial, vigência em 02/02/2027, MEI dispensado", () => {
  assert.equal(TABELA_NCMIS.length, 149);
  assert.ok(TABELA_NCMIS.every((l) => /^\d{8}$/.test(l.ncm) && l.inicio === "2027-02-02"));
  assert.equal(linhasNcmIs("2203.00.00", "2027-02-01").length, 0);
  assert.ok(linhasNcmIs("2203.00.00", "2027-02-02").length > 0);
  assert.equal(avisoImpostoSeletivo({ ncm: "22030000", data: "2027-02-01", crt: 3 }), null);
  assert.match(String(avisoImpostoSeletivo({ ncm: "22030000", data: "2027-02-02", crt: 3 })), /Imposto Seletivo/);
  assert.equal(avisoImpostoSeletivo({ ncm: "22030000", data: "2027-02-02", crt: 4 }), null);
  assert.equal(avisoImpostoSeletivo({ ncm: "85171231", data: "2027-02-02", crt: 3 }), null);
});

test("Imposto Seletivo: cálculo ad valorem, específico e redução; nada é presumido", () => {
  const cerveja = linhasNcmIs("22030000", "2027-02-02")[0]!;
  const a = calcularImpostoSeletivo({ linha: cerveja, base: "100.00" });
  assert.ok(a.ok);
  assert.equal(fixo(a.vIS, 2), "4.20"); // 4,2% de 100
  const cigarro = linhasNcmIs("24022000", "2027-02-02")[0]!;
  // 66,7% × 10,00 = 6,67; 3,5 × 2 maços = 7,00
  const b = calcularImpostoSeletivo({ linha: cigarro, base: "10.00", quantidadeTributavel: 2 });
  assert.ok(b.ok);
  assert.equal(fixo(b.vIS, 2), "13.67");
  const isento = calcularImpostoSeletivo({ linha: cigarro, base: "10.00", quantidadeTributavel: 2, reducao: 100 });
  assert.ok(isento.ok);
  assert.equal(fixo(isento.vIS, 2), "0.00");
  assert.equal(calcularImpostoSeletivo({ linha: cigarro, base: "10.00" }).ok, false);
  const porRegra = TABELA_NCMIS.find((l) => l.pIS === null);
  assert.ok(porRegra);
  const c = calcularImpostoSeletivo({ linha: porRegra, base: "1000" });
  assert.equal(c.ok, false);
});

test("cadastro e snapshot: PIS/COFINS exigido até 2026 e opcional em 2027", () => {
  const grupo = {
    id: "g", nome: "G", ativo: true, cfop_interno: "5102", cfop_interestadual: "6102", icms_cst_csosn: "102",
    icms_aliquota: 0, pis_cst: null, pis_aliquota: null, cofins_cst: null, cofins_aliquota: null, ipi_cst: null,
    ipi_aliquota: null, cst_ibscbs: "000", classificacao_ibscbs: "000001", aliquota_ibs_uf: 0, aliquota_ibs_municipio: 0,
    aliquota_cbs: 0,
  } as GrupoFiscalResumo;
  assert.equal(avaliarStatusFiscalProduto({ ncm: "85171231", grupo, hoje: "2026-12-31" }).ok, false);
  assert.equal(avaliarStatusFiscalProduto({ ncm: "85171231", grupo, hoje: "2027-01-01" }).ok, true);
  const snap = (congelado_em: string, extra = {}) => ({
    versao: 1, origem: ORIGEM_SNAPSHOT_FALLBACK_LEGADO, congelado_em, ncm: "85171231", cfop: "5102", cfop_interno: "5102", origem_produto: "0", icms_cst_csosn: "102", ...extra,
  });
  assert.equal(snapshotTributarioItemCompleto(snap("2026-12-31T12:00:00Z")), false);
  assert.equal(snapshotTributarioItemCompleto(snap("2027-01-02T12:00:00Z")), true);
  assert.equal(snapshotTributarioItemCompleto(snap("2027-01-02T12:00:00Z", { pis_cst: "01" })), false);
});

test("inutilização eliminada só em AC, BA e SP desde 11/11/2026", () => {
  for (const uf of ["AC", "BA", "SP"]) {
    assert.equal(ufDispensaInutilizacao(uf, "2026-11-10"), false);
    assert.equal(ufDispensaInutilizacao(uf, "2026-11-11"), true);
  }
  assert.equal(ufDispensaInutilizacao("MT", "2027-01-01"), false);
});
