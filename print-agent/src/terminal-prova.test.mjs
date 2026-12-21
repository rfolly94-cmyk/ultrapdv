import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { criarServidor } from "./server.mjs";
import { obterTerminalEmpresa } from "./tef-terminal.mjs";
import { origemPodeAssinar, prepararPedidoTerminal } from "./terminal-prova.mjs";

const empresaId = "11111111-1111-4111-8111-111111111111";
const dispositivoId = "33333333-3333-4333-8333-333333333333";
const caixaId = "44444444-4444-4444-8444-444444444444";
const aleatorio = "a".repeat(43);
const origem = "https://ultrapdv.app";
const provar = { comando: "terminal_provar", empresaId, codigo: aleatorio, operacao: `fechar:${caixaId}`, chaveId: aleatorio, referencia: aleatorio, janelaSegundos: 60 };
const parear = { comando: "terminal_parear", empresaId, codigo: aleatorio, operacao: "parear:" };

function comRaiz(fn) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "ultrapdv-prova-"));
  const raiz = path.join(base, "tef-empresas");
  try {
    return fn(raiz, (corpo, extra) => prepararPedidoTerminal(corpo, { raiz, dispositivoId, origem, motorOcupado: false, ...extra }));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
}

test("provar e parear nunca criam terminal do TEF", () => comRaiz((raiz, preparar) => {
  assert.equal(preparar(provar).pedido.terminalTef, "ausente");
  assert.equal(preparar(parear).pedido.terminalTef, "ausente");
  assert.equal(fs.existsSync(raiz), false);
  const terminalId = obterTerminalEmpresa(raiz, empresaId);
  const pronto = preparar(provar, { motorOcupado: true }).pedido;
  assert.deepEqual([pronto.terminalTef, pronto.terminalId, pronto.motorOcupado], ["valido", terminalId, true]);
  fs.writeFileSync(path.join(raiz, empresaId.replace(/-/g, ""), "terminal.json"), "{");
  fs.mkdirSync(path.join(raiz, empresaId.replace(/-/g, ""), "a".repeat(32)));
  fs.mkdirSync(path.join(raiz, empresaId.replace(/-/g, ""), "b".repeat(32)));
  const ilegivel = preparar(provar).pedido;
  assert.deepEqual([ilegivel.terminalTef, "terminalId" in ilegivel], ["ilegivel", false]);
}));

test("origem, estado do motor, dispositivo e pastas não vêm do navegador", () => comRaiz((raiz, preparar) => {
  const pedido = preparar({ ...provar, origem: "https://outro", motorOcupado: true, dispositivoId: caixaId, raizJournals: "C:\\x", raizIdentidade: "C:\\x", terminalId: caixaId, valorCentavos: 1 }).pedido;
  assert.deepEqual(
    [pedido.origem, pedido.motorOcupado, pedido.dispositivoId, pedido.raizJournals, pedido.raizIdentidade, pedido.terminalId, pedido.valorCentavos],
    [origem, false, dispositivoId, raiz, path.join(path.dirname(raiz), "terminal-identidade"), undefined, undefined]
  );
}));

test("pedido incompleto ou trocado é recusado", () => comRaiz((_raiz, preparar) => {
  for (const corpo of [
    { ...provar, empresaId: "x" },
    { ...provar, codigo: "x" },
    { ...provar, chaveId: undefined },
    { ...provar, referencia: undefined },
    { ...provar, operacao: "parear:" },
    { ...provar, operacao: "fechar" },
    { ...provar, janelaSegundos: -1 },
    { ...provar, janelaSegundos: "60" },
    { ...parear, operacao: "fechar:" },
    { ...provar, operacao: `identificar:${empresaId}` },
  ]) {
    assert.equal(preparar(corpo).resposta?.codigo, "pedido_invalido", JSON.stringify(corpo));
  }
  assert.equal(preparar({ ...provar, operacao: "identificar:" }).ok, true);
  assert.equal(preparar({ ...provar, operacao: `identificar:${caixaId}` }, { chaveOperacao: caixaId }).pedido.operacao, `identificar:${caixaId}`);
  assert.equal(preparar(provar, { dispositivoId: null }).resposta.codigo, "DISPOSITIVO_INVALIDO");
}));

test("só os endereços da lista pedem assinatura, inclusive nos comandos anteriores", async () => {
  assert.equal(origemPodeAssinar("", [origem]), false);
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), "ultrapdv-prova-"));
  const anteriores = [process.env.ULTRAPDV_TEF_HOST, process.env.ULTRAPDV_TEF_RAIZ];
  process.env.ULTRAPDV_TEF_RAIZ = path.join(pasta, "tef-empresas");
  const servidor = criarServidor({ obterDispositivoId: async () => null });
  await new Promise((pronto) => servidor.listen(0, "127.0.0.1", pronto));
  const url = `http://127.0.0.1:${servidor.address().port}/tef/csharp`;
  const pedir = async (corpo, cabecalhos) => {
    const resposta = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...cabecalhos }, body: JSON.stringify(corpo) });
    return { status: resposta.status, codigo: (await resposta.json()).codigo };
  };
  try {
    for (const comando of ["terminal_provar", "terminal_parear", "nuvem_situacao", "nuvem_executar", "nuvem_resultado", "operacao_assinar"]) {
      for (const cabecalhos of [{}, { Origin: "http://192.168.0.10:3000" }, { Origin: "http://localhost:8080" }, { Origin: `http://127.0.0.1:${servidor.address().port}` }]) {
        assert.deepEqual(await pedir({ ...provar, comando }, cabecalhos), { status: 200, codigo: "ORIGEM_NAO_AUTORIZADA" });
      }
      assert.equal((await pedir({ ...provar, comando }, { Origin: "https://site-estranho.com" })).status, 403);
      assert.notEqual((await pedir({ comando }, { Origin: origem })).codigo, "ORIGEM_NAO_AUTORIZADA");
    }
  } finally {
    servidor.close();
    for (const [indice, nome] of ["ULTRAPDV_TEF_HOST", "ULTRAPDV_TEF_RAIZ"].entries()) {
      if (anteriores[indice] === undefined) delete process.env[nome];
      else process.env[nome] = anteriores[indice];
    }
    fs.rmSync(pasta, { recursive: true, force: true });
  }
});
