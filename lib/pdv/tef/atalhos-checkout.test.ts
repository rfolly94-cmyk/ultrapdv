import assert from "node:assert/strict";
import test from "node:test";

import {
  escolherFormaTef,
  escolherPixMaquininha,
  ehPixMaquininha,
  modalidadePinpadDaForma,
  opcoesCreditoTef,
} from "./atalhos-checkout";

const creditoC6 = {
  id: "credito-c6",
  codigo: "CC",
  nome: "Crédito C6 PAY",
  tipo: "cartao",
  codigo_fiscal: "03",
  permite_parcelamento: true,
  ordem: 2,
};
const creditoOutro = {
  id: "credito-loja",
  codigo: "CC2",
  nome: "Crédito loja",
  tipo: "cartao",
  codigo_fiscal: "03",
  permite_parcelamento: false,
  ordem: 1,
};
const debitoC6 = {
  id: "debito-c6",
  codigo: "CD",
  nome: "Débito C6 PAY",
  tipo: "cartao",
  codigo_fiscal: "04",
  ordem: 3,
};
const pixMaquina = {
  id: "pix-c6",
  codigo: "PIX_C6",
  nome: "PIX C6 PAY",
  tipo: "pix",
  ordem: 4,
};
const pixQr = {
  id: "pix-qr",
  codigo: "PIX",
  nome: "PIX C6 Bank",
  tipo: "pix",
  ordem: 5,
};
const dinheiro = {
  id: "dinheiro",
  codigo: "DH",
  nome: "Dinheiro",
  tipo: "dinheiro",
  permite_troco: true,
  ordem: 0,
};

test("crédito e débito escolhem a forma C6 PAY da empresa", () => {
  const formas = [creditoOutro, creditoC6, debitoC6, dinheiro];
  assert.equal(escolherFormaTef(formas, "credito")?.id, "credito-c6");
  assert.equal(escolherFormaTef(formas, "debito")?.id, "debito-c6");
  assert.deepEqual(
    opcoesCreditoTef(creditoC6).map((item) => item.codigo),
    ["avista", "parcelado"]
  );
  assert.deepEqual(
    opcoesCreditoTef({ ...creditoC6, permite_parcelamento: false }).map((item) => item.codigo),
    ["avista"]
  );
});

test("PIX na maquininha não usa o QR do C6 Bank", () => {
  assert.equal(ehPixMaquininha(pixMaquina), true);
  assert.equal(ehPixMaquininha(pixQr), false);
  assert.equal(escolherPixMaquininha([pixQr, pixMaquina, dinheiro])?.id, "pix-c6");
  assert.equal(modalidadePinpadDaForma(pixMaquina), "pix");
  assert.equal(modalidadePinpadDaForma(pixQr), null);
  assert.equal(modalidadePinpadDaForma(debitoC6), "debito");
});

test("PIX da maquininha só é aceito com a chave do motor deste valor", async () => {
  const { chaveMotorComprovaPixMaquininha } = await import("./atalhos-checkout");
  const chave = "0b0e6c1a-1d2f-4a3b-8c4d-5e6f7a8b9c0d";
  assert.equal(chaveMotorComprovaPixMaquininha(`${chave}:pix:1000`, 1000), true);
  assert.equal(chaveMotorComprovaPixMaquininha(`${chave}:pix:1000`, 999), false);
  assert.equal(chaveMotorComprovaPixMaquininha(`${chave}:debito:1000`, 1000), false);
  assert.equal(chaveMotorComprovaPixMaquininha(`${chave}:pix:0`, 0), false);
  assert.equal(chaveMotorComprovaPixMaquininha("", 1000), false);
  assert.equal(chaveMotorComprovaPixMaquininha(null, 1000), false);
  assert.equal(chaveMotorComprovaPixMaquininha(`x:${chave}:pix:1000`, 1000), false);
});

test("PIX da maquininha: servidor e migration usam a mesma regra e o bloqueio só sai com a migration", async () => {
  const { readFileSync } = await import("node:fs");
  const servidor = readFileSync("lib/pagamentos/pix/modo-ativo-servidor.ts", "utf8");
  const acoes = readFileSync("app/pdv/actions.ts", "utf8");
  const migration = readFileSync("supabase/migrations/20261218120000_pix_maquininha_tef.sql", "utf8");
  assert.match(servidor, /chaveMotorComprovaPixMaquininha\(pagamento\.motorChave, pagamento\.valorCentavos\)/);
  assert.match(servidor, /ehFormaPix\(forma\) && !ehPixMaquininha\(forma\)/);
  assert.match(acoes, /!\(await bancoRegistraPixMaquininha\(supabase\)\)/);
  assert.match(acoes, /return !error && data === true;/);
  for (const termo of ["geranet", "bank", "qr", "dinamico", "estatico", "local"]) {
    assert.match(migration, new RegExp(`chave NOT LIKE '%${termo}%'`));
  }
  assert.equal(migration.match(/AND NOT public\.forma_pagamento_eh_pix_maquininha\(/g)?.length, 2);
});
