import assert from "node:assert/strict";
import { test } from "node:test";

import { interpretarRetConsSitNFe } from "@/lib/fiscal/sefaz/consulta-protocolo";

import { classificarRespostaEmitir, ehRejeicaoFiscalReal, evidenciaSemTransmissaoRemota } from "./classificar-emissao";
import { cstatNormalizado, ehCstatValido } from "./cstat";

const NOVAS = ["1004", "1011", "1013", "1026", "1036", "1037", "1041", "1052", "1069", "1105", "1115", "1137", "1275"];

test("rejeições de quatro dígitos: código direto e dentro da mensagem, sem truncar", () => {
  for (const c of NOVAS) {
    assert.equal(cstatNormalizado(c), c);
    assert.equal(cstatNormalizado("", `Rejeição ${c}: texto da SEFAZ`), c);
    assert.equal(cstatNormalizado(null, `Rejeicao ${c} - texto`), c);
    assert.equal(cstatNormalizado(undefined, `cStat: ${c}`), c);
    assert.equal(ehRejeicaoFiscalReal({ cstat: c }), true, c);
    assert.equal(classificarRespostaEmitir({ httpStatus: 200, cstat: c, mensagem: "x" }), "rejeitada", c);
    assert.equal(classificarRespostaEmitir({ httpStatus: 422, mensagem: `Rejeição ${c}: x` }), "rejeitada", c);
  }
});

test("códigos de três dígitos mantêm a classificação anterior", () => {
  assert.equal(cstatNormalizado("539"), "539");
  assert.equal(cstatNormalizado("", "Rejeição 745: NF-e sem grupo do PIS"), "745");
  assert.equal(ehRejeicaoFiscalReal({ cstat: "100" }), false);
  assert.equal(ehRejeicaoFiscalReal({ cstat: "105" }), false);
});

test("número desconhecido de quatro dígitos continua ambíguo e nunca libera reenvio", () => {
  for (const c of ["9999", "2026", "0100", "10370"]) {
    assert.equal(ehCstatValido(c), false, c);
    assert.equal(cstatNormalizado("", `Rejeição ${c}`), "", c);
  }
  for (const c of ["9999", "2026"]) {
    const e = { httpStatus: 200, cstat: c, mensagem: "retorno não identificado", transmissaoIniciada: true };
    assert.equal(ehRejeicaoFiscalReal(e), false);
    assert.equal(classificarRespostaEmitir(e), "aguardando_reconciliacao");
    assert.equal(evidenciaSemTransmissaoRemota(e), false);
  }
  assert.equal(classificarRespostaEmitir({ httpStatus: 504, mensagem: "gateway timeout" }), "aguardando_reconciliacao");
});

test("consulta direta à SEFAZ preserva o cStat de quatro dígitos", () => {
  const r = interpretarRetConsSitNFe(
    `<retConsSitNFe><tpAmb>1</tpAmb><cStat>1037</cStat><xMotivo>Rejeicao</xMotivo></retConsSitNFe>`
  );
  assert.equal(r?.cStat, "1037");
});
