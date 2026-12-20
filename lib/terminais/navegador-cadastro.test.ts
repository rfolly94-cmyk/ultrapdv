import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";

import { resetarDescobertaConectorParaTestes } from "@/lib/impressao/descobrir";
import {
  DISPOSITIVO_STORAGE_KEY,
  PRINT_AGENT_APP,
  PRINT_AGENT_SERVICO,
} from "@/lib/impressao/tipos";

import { cadastrarSemConector, identificarComputador } from "./navegador";

const DO_CONECTOR = "10000000-0000-4000-8000-000000000001";
const guardado = new Map<string, string>();
let conectorAberto = false;
const enviados: { dispositivoId: string; conector: boolean; cadastrar: boolean }[] = [];

Object.assign(globalThis, {
  window: {
    localStorage: {
      getItem: (chave: string) => guardado.get(chave) ?? null,
      setItem: (chave: string, valor: string) => void guardado.set(chave, valor),
      removeItem: (chave: string) => void guardado.delete(chave),
    },
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  },
  fetch: async (url: string, init?: RequestInit) => {
    if (url.startsWith("http://127.0.0.1")) {
      if (!conectorAberto) {
        throw new TypeError("Failed to fetch");
      }
      return Response.json({
        ok: true,
        app: PRINT_AGENT_APP,
        servico: PRINT_AGENT_SERVICO,
        port: Number(new URL(url).port),
        dispositivoId: DO_CONECTOR,
      });
    }
    enviados.push(JSON.parse(String(init?.body)));
    return Response.json({ ok: true, estado: "nao_identificado" });
  },
});

beforeEach(() => {
  guardado.clear();
  enviados.length = 0;
  conectorAberto = false;
  resetarDescobertaConectorParaTestes();
});

test("Connector fora do ar no PDV e no Caixa não cadastra o identificador do navegador", async () => {
  for (const tela of ["/pdv", "/caixa"]) {
    const saida = await identificarComputador(tela);
    assert.equal(saida?.conector, false);
  }
  assert.deepEqual(
    enviados.map(({ conector, cadastrar }) => ({ conector, cadastrar })),
    [
      { conector: false, cadastrar: false },
      { conector: false, cadastrar: false },
    ]
  );
});

test("a nova tentativa só envia quando o Connector volta, já com o identificador dele", async () => {
  await identificarComputador("/pdv");
  enviados.length = 0;
  assert.equal(await identificarComputador("/pdv", { soComConector: true }), null);
  assert.equal(enviados.length, 0);

  conectorAberto = true;
  const saida = await identificarComputador("/pdv", { soComConector: true });
  assert.equal(saida?.conector, true);
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].dispositivoId, DO_CONECTOR);
  assert.equal(enviados[0].cadastrar, true);
});

test("com o Connector fora do ar, o computador já conhecido mantém o identificador", async () => {
  conectorAberto = true;
  await identificarComputador("/pdv");
  conectorAberto = false;
  await identificarComputador("/pdv");
  assert.equal(enviados[1].dispositivoId, DO_CONECTOR);
  assert.equal(enviados[1].cadastrar, false);
});

test("o botão do administrador não cadastra o navegador se o Connector responder", async () => {
  const pedidos: string[] = [];
  const cadastrar = async (dispositivoId: string) => {
    pedidos.push(dispositivoId);
    return { ok: true as const };
  };
  conectorAberto = true;
  await cadastrarSemConector(cadastrar);
  assert.deepEqual(pedidos, []);

  conectorAberto = false;
  guardado.clear();
  await cadastrarSemConector(cadastrar);
  assert.deepEqual(pedidos, [guardado.get(DISPOSITIVO_STORAGE_KEY)]);
});
