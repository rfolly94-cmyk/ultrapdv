import assert from "node:assert/strict";
import http from "node:http";
import { test } from "node:test";

import {
  interpretarGeometria,
  limparCacheGeometria,
  obterGeometriaImpressora,
  SCRIPT_GEOMETRIA_PARA_TESTES,
} from "./geometria-impressora.mjs";
import { criarServidor } from "./server.mjs";

const BEMATECH = "\\\\SERVIDOR\\Bematech MP-4200 HS";

test("converte 1/100 pol. do driver em mm (Bematech MP-4200 HS medida)", () => {
  const g = interpretarGeometria('{"papel":315,"x":0,"largura":314.7783,"dpi":203}', BEMATECH);
  assert.deepEqual(g, {
    impressora: BEMATECH,
    papelLarguraMm: 80.01,
    imprimivelXmm: 0,
    imprimivelLarguraMm: 79.95,
    dpi: 203,
  });
});

test("geometria inválida ou fora da faixa térmica é descartada", () => {
  assert.equal(interpretarGeometria("", "x"), null);
  assert.equal(interpretarGeometria("nao json", "x"), null);
  assert.equal(interpretarGeometria('{"papel":827,"x":16,"largura":793,"dpi":600}', "A4"), null);
  const semDpi = interpretarGeometria('{"papel":315,"x":15.7,"largura":283.5,"dpi":0}', "Epson");
  assert.equal(semDpi.dpi, null);
  assert.equal(semDpi.imprimivelXmm, 3.99);
});

test("nome da impressora não é interpolado no script PowerShell", () => {
  assert.match(SCRIPT_GEOMETRIA_PARA_TESTES, /\$env:ULTRAPDV_IMPRESSORA/);
  assert.doesNotMatch(SCRIPT_GEOMETRIA_PARA_TESTES, /Bematech|\$\{/);
});

test("geometria fica em cache por impressora", async () => {
  limparCacheGeometria();
  let chamadas = 0;
  const executar = async () => {
    chamadas += 1;
    return '{"papel":315,"x":0,"largura":314.78,"dpi":203}';
  };
  await obterGeometriaImpressora("A", { executar, agora: () => 1000 });
  await obterGeometriaImpressora("A", { executar, agora: () => 2000 });
  assert.equal(chamadas, 1);
  await obterGeometriaImpressora("A", { executar, agora: () => 1000 + 6 * 60 * 1000 });
  assert.equal(chamadas, 2);
  limparCacheGeometria();
});

function getJson(url) {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        const partes = [];
        res.on("data", (c) => partes.push(c));
        res.on("end", () =>
          resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(partes).toString("utf8") || "{}") })
        );
      })
      .on("error", reject);
  });
}

async function comServidor(deps, fn) {
  const servidor = criarServidor({
    obterDispositivoId: async () => "11111111-1111-4111-8111-111111111111",
    versao: "1.2.0",
    nome: "UltraPDV Connector",
    listarImpressoras: async () => [{ nome: BEMATECH, padrao: true }, { nome: "Samsung", padrao: false }],
    obterConfigLocal: async () => ({ lastPrinter: BEMATECH }),
    ...deps,
  });
  await new Promise((resolve) => servidor.listen(0, "127.0.0.1", resolve));
  const { port } = servidor.address();
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => servidor.close(resolve));
  }
}

test("GET /printers/geometria usa a impressora pedida ou a última configurada", async () => {
  const pedidas = [];
  await comServidor(
    {
      obterGeometriaImpressora: async (nome) => {
        pedidas.push(nome);
        return { impressora: nome, papelLarguraMm: 80, imprimivelXmm: 0, imprimivelLarguraMm: 79.95, dpi: 203 };
      },
    },
    async (base) => {
      const a = await getJson(`${base}/printers/geometria?nome=${encodeURIComponent(BEMATECH)}`);
      assert.equal(a.status, 200);
      assert.equal(a.body.geometria.imprimivelLarguraMm, 79.95);
      const b = await getJson(`${base}/printers/geometria`);
      assert.equal(b.status, 200);
      assert.deepEqual(pedidas, [BEMATECH, BEMATECH]);
      const c = await getJson(`${base}/printers/geometria?nome=Inexistente`);
      assert.equal(c.status, 404);
    }
  );
});

test("GET /printers/geometria responde 422 quando o driver não informa", async () => {
  await comServidor(
    { obterGeometriaImpressora: async () => null },
    async (base) => {
      const r = await getJson(`${base}/printers/geometria`);
      assert.equal(r.status, 422);
      assert.equal(r.body.ok, false);
    }
  );
});
