/** Fase 4: Reforma Tributária (IBS/CBS, gTribSN, cAtivSN, tpRegimeIBSCBS, IS). */
import assert from "node:assert/strict";
import { test } from "node:test";

import { resolverPoliticaIbscbs } from "@/lib/fiscal/geranet/resolver-politica-ibscbs";

import { montarCamposReformaItem, validarTpRegimeIbscbs } from "./campos-reforma-item";
import { VIGENCIAS_IBSCBS, validarTabelaVigenciasIbscbs } from "./vigencias-ibscbs";

const REGULAR = {
  cst_ibscbs: "000",
  classificacao_ibscbs: "000001",
  aliquota_ibs_uf: "0.1",
  aliquota_ibs_municipio: "0",
  aliquota_cbs: "0.9",
};

test("tabela de vigências oficial e sem conflito, por regime e modelo", () => {
  assert.deepEqual(validarTabelaVigenciasIbscbs(), []);
  for (const v of VIGENCIAS_IBSCBS) {
    assert.ok(v.fonte.length > 20);
    if (v.grauConfirmacao !== "oficial") assert.equal(v.inicio, null, v.id);
  }
});

test("regime normal (CRT 3): alíquotas regulares, Geranet calcula (ibscbsManual 0), sem zero genérico", () => {
  const r = montarCamposReformaItem({ crt: 3, incluirIbscbs: true, config: REGULAR });
  assert.deepEqual(r.erros, []);
  assert.equal(r.modalidade, "regular");
  assert.equal(r.campos.aliquotaIbsUf, "0.1000");
  assert.equal(r.campos.aliquotaCbs, "0.9000");
  assert.equal(r.campos.ibscbsManual, "0");
  assert.equal(r.campos.gTribSN, undefined);
  // Sem data do documento, alíquota ausente não vira 0: é erro.
  const sem = montarCamposReformaItem({ crt: 3, incluirIbscbs: true, config: { ...REGULAR, aliquota_cbs: null } });
  assert.match(sem.erros.join(" "), /Alíquota CBS não configurada/);
  // Reduções
  const red = montarCamposReformaItem({ crt: 3, incluirIbscbs: true, config: { ...REGULAR, percentual_reducao_cbs: 60 } });
  assert.equal(red.campos.percentualReducaoCbs, "60.00");
});

test("Simples sem regime regular: gTribSN com alíquotas efetivas e cAtivSN; CRT 2 tem IBS regular, CBS zerada e gTribSN só com CBS", () => {
  const sn = montarCamposReformaItem({
    crt: 1,
    incluirIbscbs: true,
    config: { cst_ibscbs: "000", classificacao_ibscbs: "000001", c_ativ_sn: "01", ibs_sn_aliquota: "0.5", cbs_sn_aliquota: "1.2" },
  });
  assert.deepEqual(sn.erros, []);
  assert.deepEqual(sn.campos.gTribSN, { gIBSSN: { pIBSSN: "0.5000" }, gCBSSN: { pCBSSN: "1.2000" } });
  assert.equal(sn.campos.cAtivSN, "01");
  assert.equal(sn.campos.aliquotaIbsUf, undefined);

  const sub = montarCamposReformaItem({
    crt: 2,
    incluirIbscbs: true,
    config: { cst_ibscbs: "000", classificacao_ibscbs: "000001", c_ativ_sn: "02", cbs_sn_aliquota: "1.2" },
    dataEmissao: "2027-03-01",
  });
  assert.deepEqual(sub.erros, []);
  assert.equal(sub.modalidade, "misto");
  assert.deepEqual(sub.campos.gTribSN, { gCBSSN: { pCBSSN: "1.2000" } });
  assert.equal(sub.campos.aliquotaIbsUf, "0.0500");
  assert.equal(sub.campos.aliquotaIbsMun, "0.0500");
  assert.equal(sub.campos.aliquotaCbs, "0.0000");

  const semAtiv = montarCamposReformaItem({ crt: 1, incluirIbscbs: true, config: { ...REGULAR, ibs_sn_aliquota: 1, cbs_sn_aliquota: 1 } });
  assert.match(semAtiv.erros.join(" "), /cAtivSN/);
});

test("Simples com opção pelo regime regular (tpRegimeIBSCBS 1): alíquotas regulares", () => {
  const r = montarCamposReformaItem({ crt: 1, incluirIbscbs: true, tpRegimeIbscbs: "1", config: { ...REGULAR, c_ativ_sn: "90" } });
  assert.deepEqual(r.erros, []);
  assert.equal(r.modalidade, "regular");
  assert.equal(r.campos.cAtivSN, "90");
});

test("tpRegimeIBSCBS validado contra o CRT", () => {
  assert.equal(validarTpRegimeIbscbs(1, "1"), null);
  assert.match(String(validarTpRegimeIbscbs(3, "1")), /CRT 1 ou 2/);
  assert.match(String(validarTpRegimeIbscbs(1, "2")), /CRT 3/);
  assert.equal(validarTpRegimeIbscbs(3, "4"), null);
  assert.match(String(validarTpRegimeIbscbs(3, "9")), /inválido/);
});

test("MEI não informa o grupo (NT 2026.005); Imposto Seletivo, diferimento e crédito presumido bloqueiam", () => {
  assert.deepEqual(montarCamposReformaItem({ crt: 4, incluirIbscbs: true, config: REGULAR }), {
    campos: {}, erros: [], avisos: [], modalidade: "omitido",
  });
  // IS bloqueia mesmo antes da vigência do IBS/CBS
  const is = montarCamposReformaItem({ crt: 3, incluirIbscbs: false, config: { imposto_seletivo_aplicavel: true } });
  assert.match(is.erros.join(" "), /Imposto Seletivo.*não documenta o grupo IS/);
  assert.match(montarCamposReformaItem({ crt: 3, incluirIbscbs: true, config: { ...REGULAR, ibscbs_percentual_diferimento: 10 } }).erros.join(" "), /gDif/);
  assert.match(montarCamposReformaItem({ crt: 3, incluirIbscbs: true, config: { ...REGULAR, ibscbs_credito_presumido_codigo: "01" } }).erros.join(" "), /gCredPresOper/);
});

test("antes da vigência os campos são omitidos; homologação forçada só em ambiente 2", () => {
  const omitido = montarCamposReformaItem({ crt: 1, incluirIbscbs: false, config: REGULAR });
  assert.deepEqual(omitido.campos, {});
  const forcada = resolverPoliticaIbscbs({ codigoRegimeTributario: 1, dataEmissao: "2026-12-18", ambiente: "2", forcarIbscbsHomologacao: true });
  assert.equal(forcada.incluirIbscbs, true);
  const producao = resolverPoliticaIbscbs({ codigoRegimeTributario: 1, dataEmissao: "2026-12-18", ambiente: "1", forcarIbscbsHomologacao: true });
  assert.equal(producao.incluirIbscbs, false);
});

test("Reforma: tpRegimeIBSCBS existe em nfe.empresa da OpenAPI e só é enviado no enum 1–4", async () => {
  const { campoTpRegimeIbscbs } = await import("./tp-regime-ibscbs");
  const contrato = JSON.parse(
    (await import("node:fs")).readFileSync(
      (await import("node:path")).join(process.cwd(), "lib/fiscal/geranet/contrato/openapi-nfe-emitir-campos.json"),
      "utf8"
    )
  ) as { empresa: string[] };
  assert.ok(contrato.empresa.includes("tpRegimeIBSCBS"));
  assert.deepEqual(campoTpRegimeIbscbs("1"), { tpRegimeIBSCBS: "1" });
  assert.deepEqual(campoTpRegimeIbscbs(" 4 "), { tpRegimeIBSCBS: "4" });
  assert.deepEqual(campoTpRegimeIbscbs(null), {});
  assert.deepEqual(campoTpRegimeIbscbs("5"), {});
  assert.deepEqual(campoTpRegimeIbscbs(0), {});
});

test("NT 2026.005: tpRegimeIBSCBS só com CRT compatível; PIS/COFINS omissível só a partir de 2027", async () => {
  const { campoTpRegimeIbscbs } = await import("./tp-regime-ibscbs");
  const { pisCofinsOmissivelNaData } = await import("./pis-cofins-2027");
  assert.deepEqual(campoTpRegimeIbscbs("1", 1), { tpRegimeIBSCBS: "1" });
  assert.deepEqual(campoTpRegimeIbscbs("1", 3), {});
  assert.deepEqual(campoTpRegimeIbscbs("4", 3), { tpRegimeIBSCBS: "4" });
  assert.deepEqual(campoTpRegimeIbscbs("2", 1), {});
  assert.deepEqual(campoTpRegimeIbscbs("1", 4), {});
  assert.equal(pisCofinsOmissivelNaData("2026-12-31"), false);
  assert.equal(pisCofinsOmissivelNaData("2027-01-01"), true);
  assert.equal(pisCofinsOmissivelNaData(""), false);
});
