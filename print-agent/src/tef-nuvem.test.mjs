import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { prepararPedidoNuvem, respostaNuvem } from "./tef-nuvem.mjs";

const empresaId = "11111111-1111-4111-8111-111111111111";
const dispositivoId = "33333333-3333-4333-8333-333333333333";
const codigo = "a".repeat(43);

function comRaiz(fn) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "ultrapdv-nuvem-"));
  try {
    fn(raiz);
  } finally {
    fs.rmSync(raiz, { recursive: true, force: true });
  }
}

test("a consulta não cria terminal; o pareamento cria e mantém o mesmo", () => comRaiz((raiz) => {
  const preparar = (comando) => prepararPedidoNuvem({ comando, empresaId, codigo }, { raiz, dispositivoId });
  assert.equal(preparar("nuvem_situacao").resposta.codigo, "terminal_nao_pareado");
  assert.deepEqual(fs.readdirSync(raiz), []);
  const { terminalId } = preparar("nuvem_parear").pedido;
  assert.equal(preparar("nuvem_parear").pedido.terminalId, terminalId);
  assert.equal(preparar("nuvem_situacao").pedido.terminalId, terminalId);
}));

test("o navegador não escolhe terminal, dispositivo, pasta nem dados de cobrança", () => comRaiz((raiz) => {
  const { pedido } = prepararPedidoNuvem(
    { comando: "nuvem_parear", empresaId, codigo, terminalId: dispositivoId, dispositivoId: empresaId, raizJournals: "C:\\outra", valorCentavos: 100, chave: "x" },
    { raiz, dispositivoId },
  );
  assert.deepEqual(Object.keys(pedido).sort(), ["codigo", "comando", "dispositivoId", "empresaId", "raizJournals", "terminalId"]);
  assert.equal(pedido.raizJournals, raiz);
  assert.equal(pedido.dispositivoId, dispositivoId);
  assert.notEqual(pedido.terminalId, dispositivoId);
}));

test("pedido malformado é recusado sem tocar no disco", () => comRaiz((raiz) => {
  for (const corpo of [null, { empresaId: "..", codigo }, { empresaId, codigo: "curto" }, { empresaId, codigo: [codigo] }]) {
    assert.equal(prepararPedidoNuvem({ comando: "nuvem_parear", ...corpo }, { raiz, dispositivoId }).ok, false);
  }
  assert.equal(prepararPedidoNuvem({ comando: "nuvem_parear", empresaId, codigo }, { raiz, dispositivoId: "" }).ok, false);
  assert.deepEqual(fs.readdirSync(raiz), []);
}));

test("sem envelope completo a resposta é falha e nunca indica pagamento", () => {
  for (const bruto of [null, {}, { codigo: "situacao_assinada", pagamentoRecebido: true, envelope: { versao: 1 } }]) {
    const resposta = respostaNuvem(bruto);
    assert.equal(resposta.ok, false);
    assert.equal(resposta.pagamentoRecebido, false);
  }
});
