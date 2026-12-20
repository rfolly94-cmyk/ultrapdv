import assert from "node:assert/strict";
import { test } from "node:test";

import { criarAssinadorOperacoes } from "../../print-agent/src/operacao-assinada.mjs";

import { comAssinatura, conferirComputadorAntesDeCobrar, identificarComputador } from "./navegador";
import { CODIGO_COMPUTADOR } from "./operacao";
import { conferirOperacaoAssinada } from "./operacao-conferencia";

const ID = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const origem = "https://ultrapdv.app";
const alvo = ID(3);
const dados = { idempotencyKey: alvo, itens: [{ quantidade: 1 }] };

/** Site e Connector de mentira: só o que a tela enxerga. */
const mundo = {
  exige: false,
  conector: true,
  reconhecida: "" as string,
  desvioMs: 0,
  assinador: criarAssinadorOperacoes(),
  chamadas: [] as string[],
};
const json = (corpo: unknown) => new Response(JSON.stringify(corpo), { headers: { "Content-Type": "application/json" } });
Object.assign(globalThis, {
  window: globalThis,
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
});
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  const endereco = String(url);
  const corpo = init?.body ? JSON.parse(String(init.body)) : null;
  if (endereco.startsWith("http://127.0.0.1")) {
    if (!mundo.conector || !endereco.includes(":18181")) throw new TypeError("sem conexão");
    if (endereco.endsWith("/health")) {
      mundo.chamadas.push("health");
      return json({ ok: true, app: "UltraPDV-Conector", port: 18181, dispositivoId: ID(5), recursos: ["terminal-prova-v1", "operacao-assinada-v1"], chaveOperacao: mundo.assinador.impressao });
    }
    mundo.chamadas.push(corpo.comando);
    return corpo.comando === "operacao_assinar"
      ? json(mundo.assinador.assinar(corpo, origem))
      : json({ ok: true, envelope: { chave: corpo.operacao.split(":")[1] } });
  }
  mundo.chamadas.push(init?.method ?? "GET");
  if (init?.method === "PUT") {
    mundo.reconhecida = corpo.prova.envelope.chave;
    return json({ ok: true, primeira: false });
  }
  const confirmado = corpo.conector && corpo.chaveOperacao === mundo.reconhecida;
  return json({
    ok: true, estado: "ativo", pareado: true, bloqueado: false, porTerminal: false, exigeAssinatura: mundo.exige, confirmado,
    ...(mundo.exige ? { empresaId: ID(1), sessaoId: ID(2), agoraMs: Date.now() + mundo.desvioMs } : {}),
    ...(mundo.exige && corpo.conector && !confirmado ? { pedido: { comando: "terminal_provar", codigo: "c", operacao: `identificar:${corpo.chaveOperacao}` } } : {}),
  });
}) as typeof fetch;

/** Servidor: confere a assinatura e se a chave é a reconhecida. */
const enviar = (recebidas: unknown[] = []) => async (assinatura?: unknown) => {
  recebidas.push(assinatura);
  if (!mundo.exige) return { ok: true, assinada: Boolean(assinatura) };
  const conferida = await conferirOperacaoAssinada(assinatura, { tipo: "venda", alvo, dados, origem, empresaId: ID(1), sessaoId: ID(2), agoraMs: Date.now() + mundo.desvioMs });
  return conferida && conferida.impressao === mundo.reconhecida
    ? { ok: true, assinada: true }
    : { ok: false, erro: "recusada", codigo: CODIGO_COMPUTADOR };
};

test("sem a opção ligada nada é assinado e o Connector não é procurado", async () => {
  await identificarComputador("/pdv");
  mundo.chamadas.length = 0;
  assert.deepEqual(await comAssinatura("venda", alvo, dados, enviar()), { ok: true, assinada: false });
  assert.deepEqual(await conferirComputadorAntesDeCobrar(), { ok: true });
  assert.deepEqual(mundo.chamadas, []);
});

test("opção ligada com a tela já aberta: identifica, assina e repete uma vez", async () => {
  mundo.exige = true;
  mundo.desvioMs = 3_600_000; // relógio do computador uma hora atrasado
  const recebidas: unknown[] = [];
  assert.deepEqual(await comAssinatura("venda", alvo, dados, enviar(recebidas)), { ok: true, assinada: true });
  assert.equal(recebidas.length, 2);
});

test("nas vendas seguintes há só uma chamada ao Connector, com assinatura nova", async () => {
  mundo.chamadas.length = 0;
  const recebidas: Array<{ nonce: string }> = [];
  for (let i = 0; i < 3; i += 1) {
    assert.equal((await comAssinatura("venda", alvo, dados, enviar(recebidas))).ok, true);
  }
  assert.deepEqual(mundo.chamadas, ["operacao_assinar", "operacao_assinar", "operacao_assinar"]);
  assert.equal(new Set(recebidas.map((item) => item.nonce)).size, 3);
});

test("Connector reiniciado é reconhecido de novo sem perder a venda", async () => {
  mundo.assinador = criarAssinadorOperacoes();
  const recebidas: unknown[] = [];
  assert.equal((await comAssinatura("venda", alvo, dados, enviar(recebidas))).ok, true);
  assert.equal(recebidas.length, 2);
});

test("Connector fechado: nada é enviado, e a cobrança nem começa quando a confirmação venceu", async () => {
  mundo.conector = false;
  const recebidas: unknown[] = [];
  const saida = await comAssinatura("venda", alvo, dados, enviar(recebidas));
  assert.equal(saida.ok, false);
  assert.match((saida as { erro: string }).erro, /Abra o UltraPDV Connector/);
  assert.equal(recebidas.length, 0);
  const cobranca = await conferirComputadorAntesDeCobrar();
  assert.equal(cobranca.ok, false);
  assert.match((cobranca as { erro: string }).erro, /Nenhuma cobrança foi iniciada/);
  mundo.conector = true;
  assert.deepEqual(await conferirComputadorAntesDeCobrar(), { ok: true });
});

test("outra recusa não é repetida", async () => {
  let envios = 0;
  const saida = await comAssinatura("venda", alvo, dados, async () => {
    envios += 1;
    return { ok: false, erro: "Estoque insuficiente." };
  });
  assert.equal(saida.ok, false);
  assert.equal(envios, 1);
});
