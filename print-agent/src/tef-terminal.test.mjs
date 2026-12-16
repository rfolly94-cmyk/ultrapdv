import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { lerTerminalEmpresa, obterTerminalEmpresa } from "./tef-terminal.mjs";

const EMPRESA = "11111111-1111-4111-8111-111111111111";
const TERMINAL = "22222222-2222-4222-8222-222222222222";
const OUTRO = "33333333-3333-4333-8333-333333333333";
const semHifen = (valor) => valor.replace(/-/g, "");

function preparar(t, conteudo) {
  const raiz = fs.mkdtempSync(path.join(tmpdir(), "ultrapdv-terminal-"));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const pasta = path.join(raiz, semHifen(EMPRESA));
  const arquivo = path.join(pasta, "terminal.json");
  if (conteudo !== undefined) {
    fs.mkdirSync(pasta, { recursive: true });
    fs.writeFileSync(arquivo, conteudo);
  }
  return { raiz, arquivo };
}

function criarDados(raiz, terminal, ...prefixo) {
  fs.mkdirSync(path.join(raiz, ...prefixo, semHifen(EMPRESA), semHifen(terminal), "journals"), { recursive: true });
}

const novo = () => OUTRO;

test("o primeiro uso cria o terminal e os seguintes o preservam", (t) => {
  const { raiz, arquivo } = preparar(t);
  assert.equal(obterTerminalEmpresa(raiz, EMPRESA, { criarId: () => TERMINAL }), TERMINAL);
  assert.equal(JSON.parse(fs.readFileSync(arquivo, "utf8")).terminalId, TERMINAL);
  assert.equal(obterTerminalEmpresa(raiz, EMPRESA, { criarId: novo }), TERMINAL);
});

test("arquivo corrompido reconhece o único terminal que tem journals e não altera o arquivo", (t) => {
  for (const prefixo of [[], ["producao"], ["producao", "configuracao"]]) {
    const { raiz, arquivo } = preparar(t, "{");
    criarDados(raiz, TERMINAL, ...prefixo);
    assert.equal(obterTerminalEmpresa(raiz, EMPRESA, { criarId: novo }), TERMINAL);
    assert.equal(fs.readFileSync(arquivo, "utf8"), "{");
  }
});

test("arquivo ausente com journals não cria outro terminal", (t) => {
  const { raiz } = preparar(t);
  criarDados(raiz, TERMINAL);
  assert.equal(obterTerminalEmpresa(raiz, EMPRESA, { criarId: novo }), TERMINAL);
});

test("mais de um terminal possível bloqueia em vez de escolher", (t) => {
  const { raiz } = preparar(t, "{");
  criarDados(raiz, TERMINAL);
  criarDados(raiz, OUTRO, "producao");
  assert.throws(() => obterTerminalEmpresa(raiz, EMPRESA, { criarId: novo }), /TERMINAL_ILEGIVEL/);
  assert.equal(lerTerminalEmpresa(raiz, EMPRESA).estado, "ilegivel");
});

test("arquivo existente sem permissão de leitura bloqueia e não é sobrescrito", (t) => {
  const { raiz, arquivo } = preparar(t, JSON.stringify({ terminalId: TERMINAL }));
  const fsApi = {
    ...fs,
    readFileSync: () => {
      throw Object.assign(new Error("negado"), { code: "EPERM" });
    },
  };
  assert.throws(() => obterTerminalEmpresa(raiz, EMPRESA, { criarId: novo, fsApi }), /TERMINAL_ILEGIVEL/);
  assert.equal(JSON.parse(fs.readFileSync(arquivo, "utf8")).terminalId, TERMINAL);
});

test("arquivo vazio sem nenhum dado do terminal pode ser recriado", (t) => {
  const { raiz, arquivo } = preparar(t, "");
  assert.equal(obterTerminalEmpresa(raiz, EMPRESA, { criarId: () => TERMINAL }), TERMINAL);
  assert.equal(JSON.parse(fs.readFileSync(arquivo, "utf8")).terminalId, TERMINAL);
});
