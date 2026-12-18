import assert from "node:assert/strict";
import { test } from "node:test";

import { criarAutorizacaoConector } from "./autorizacao-conector";

test("a liberação vale por dez minutos e depois é conferida de novo", async () => {
  let relogio = 0;
  let consultas = 0;
  const autorizar = criarAutorizacaoConector(
    async () => {
      consultas += 1;
      return { ok: true };
    },
    () => relogio
  );
  await Promise.all([autorizar(), autorizar(), autorizar()]);
  assert.equal(consultas, 1);
  relogio = 10 * 60 * 1000;
  await autorizar();
  assert.equal(consultas, 2);
});

test("recusa e falha não ficam guardadas", async () => {
  const respostas = [
    async () => ({ ok: false as const, erro: "Plano sem impressão." }),
    async () => {
      throw new Error("rede");
    },
    async () => ({ ok: true as const }),
  ];
  let indice = 0;
  const autorizar = criarAutorizacaoConector(() => respostas[indice++]());
  assert.equal((await autorizar()).ok, false);
  await assert.rejects(autorizar(), /rede/);
  assert.equal((await autorizar()).ok, true);
  assert.equal(indice, 3);
});
