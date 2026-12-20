import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import { test } from "node:test";

import { criarAssinadorOperacoes, impressaoDaChave, textoDaOperacao } from "./operacao-assinada.mjs";
import { criarServidor } from "./server.mjs";

const origem = "https://ultrapdv.app";
const pedido = {
  comando: "operacao_assinar",
  empresaId: "11111111-1111-4111-8111-111111111111",
  sessaoId: "22222222-2222-4222-8222-222222222222",
  operacao: "venda:33333333-3333-4333-8333-333333333333",
  resumo: "r".repeat(43),
  nonce: "n".repeat(43),
  momento: 1766200000,
};
const confere = (texto, { chave, assinatura }) =>
  verify("sha256", Buffer.from(texto), { key: createPublicKey({ key: Buffer.from(chave, "base64url"), format: "der", type: "spki" }), dsaEncoding: "ieee-p1363" }, Buffer.from(assinatura, "base64url"));

test("a assinatura cobre todos os dados e a origem real do pedido", () => {
  const assinador = criarAssinadorOperacoes();
  const saida = assinador.assinar({ ...pedido, origem: "https://outro" }, origem);
  assert.equal(saida.ok, true);
  assert.equal(impressaoDaChave(saida.chave), assinador.impressao);
  assert.match(assinador.impressao, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(confere(textoDaOperacao({ ...pedido, origem }), saida), true);
  for (const troca of [{ origem: "https://outro" }, { empresaId: pedido.sessaoId }, { sessaoId: pedido.empresaId }, { operacao: "editar:33333333-3333-4333-8333-333333333333" }, { resumo: "x".repeat(43) }, { nonce: "x".repeat(43) }, { momento: 1 }]) {
    assert.equal(confere(textoDaOperacao({ ...pedido, origem, ...troca }), saida), false, JSON.stringify(troca));
  }
});

test("cada processo do Connector tem outra chave", () => {
  assert.notEqual(criarAssinadorOperacoes().impressao, criarAssinadorOperacoes().impressao);
});

test("pedido fora do formato não é assinado", () => {
  const assinador = criarAssinadorOperacoes();
  for (const troca of [{ empresaId: "x" }, { sessaoId: undefined }, { operacao: "venda:" }, { operacao: `${pedido.operacao}\nx` }, { resumo: "r" }, { nonce: `${"n".repeat(43)}\n` }, { momento: "1" }, { momento: 1.5 }, { momento: -1 }]) {
    assert.equal(assinador.assinar({ ...pedido, ...troca }, origem).codigo, "pedido_invalido", JSON.stringify(troca));
  }
  assert.equal(assinador.assinar(null, origem).codigo, "pedido_invalido");
});

test("o servidor local assina sem o motor e anuncia a chave no /health", async () => {
  const servidor = criarServidor({ obterDispositivoId: async () => null });
  await new Promise((pronto) => servidor.listen(0, "127.0.0.1", pronto));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  try {
    const saude = await (await fetch(`${base}/health`)).json();
    const resposta = await fetch(`${base}/tef/csharp`, { method: "POST", headers: { "Content-Type": "application/json", Origin: origem }, body: JSON.stringify(pedido) });
    const saida = await resposta.json();
    assert.equal(resposta.headers.get("access-control-allow-origin"), origem);
    assert.equal(impressaoDaChave(saida.chave), saude.chaveOperacao);
    assert.equal(confere(textoDaOperacao({ ...pedido, origem }), saida), true);
  } finally {
    servidor.close();
  }
});
