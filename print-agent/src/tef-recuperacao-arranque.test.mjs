import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { diretorioProducaoEmpresaTef } from "./tef-csharp-ponte.mjs";
import { listarPedidosRecuperacao } from "./tef-recuperacao-arranque.mjs";

test("o arranque sonda a homologação e só abre produção quando o journal de produção está abandonado", () => {
  const arquivos = new Map([
    ["C:\\dados", ["aaaabbbbccccddddeeeeffff00000001"]],
    ["C:\\dados\\aaaabbbbccccddddeeeeffff00000001", ["11112222333344445555666677778888"]],
    ["C:\\dados\\aaaabbbbccccddddeeeeffff00000001\\11112222333344445555666677778888\\journals", ["venda.json"]],
  ]);
  const textos = new Map([
    ["C:\\dados\\aaaabbbbccccddddeeeeffff00000001\\11112222333344445555666677778888\\journals\\venda.json", JSON.stringify({ Status: "executando", Operacao: "venda" })],
  ]);
  const pedidos = listarPedidosRecuperacao("C:\\dados", {
    lerDiretorio: (pasta) => (arquivos.get(pasta) ?? []).map((nome) => ({ name: nome, isDirectory: () => !nome.endsWith(".json") })),
    lerArquivo: (arquivo) => textos.get(arquivo),
    existe: (pasta) => pasta.endsWith("\\Data") || pasta.endsWith("\\journals") || arquivos.has(pasta) || textos.has(pasta),
  });
  assert.equal(pedidos.length, 1);
  assert.equal(pedidos[0].ambiente, 1);
  assert.equal(pedidos[0].comando, "recuperar_interrupcao");
});

test("journal de produção abandonado gera sonda isolada, sem cobrança", () => {
  const base = "C:\\dados\\aaaabbbbccccddddeeeeffff00000001\\11112222333344445555666677778888";
  const arquivos = new Map([
    ["C:\\dados", ["aaaabbbbccccddddeeeeffff00000001"]],
    ["C:\\dados\\aaaabbbbccccddddeeeeffff00000001", ["11112222333344445555666677778888"]],
    [`${base}\\journals`, ["venda.json"]],
  ]);
  const texto = JSON.stringify({ Status: "aguardando_confirmacao", Operacao: "venda", AmbienteOperacao: "producao" });
  const pedidos = listarPedidosRecuperacao("C:\\dados", {
    lerDiretorio: (pasta) => (arquivos.get(pasta) ?? []).map((nome) => ({ name: nome, isDirectory: () => !nome.endsWith(".json") })),
    lerArquivo: () => texto,
    existe: (pasta) => pasta.endsWith("\\Data") || pasta.endsWith("\\journals") || arquivos.has(pasta),
  });
  assert.equal(pedidos.length, 2);
  assert.equal(pedidos[1].ambiente, 0);
  assert.equal(pedidos[1].finalidade, "consulta_producao");
  assert.equal(pedidos[1].comando, "recuperar_interrupcao");
});

function raizTemporaria(t) {
  const raiz = mkdtempSync(path.join(tmpdir(), "ultrapdv-arranque-"));
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  return raiz;
}

const EMPRESA = "11111111-1111-4111-8111-111111111111";
const TERMINAL = "22222222-2222-4222-8222-222222222222";
const semHifen = (valor) => valor.replace(/-/g, "");

function gravarProducao(raiz, journal) {
  const producao = diretorioProducaoEmpresaTef(raiz, EMPRESA, TERMINAL);
  const pasta = path.join(producao.raizJournals, semHifen(EMPRESA), semHifen(TERMINAL), "journals");
  mkdirSync(producao.diretorio, { recursive: true });
  mkdirSync(pasta, { recursive: true });
  writeFileSync(path.join(pasta, "venda.json"), typeof journal === "string" ? journal : JSON.stringify(journal));
  return pasta;
}

test("o arranque encontra a pendência na pasta em que a produção grava os journals", (t) => {
  const raiz = raizTemporaria(t);
  gravarProducao(raiz, { Status: "resultado_desconhecido", Operacao: "venda", AmbienteOperacao: "producao" });
  assert.deepEqual(listarPedidosRecuperacao(raiz), [{
    comando: "recuperar_interrupcao",
    empresaId: EMPRESA,
    terminalId: TERMINAL,
    ambiente: 0,
    finalidade: "consulta_producao",
  }]);
});

test("produção concluída ou ilegível não abre a sonda de produção e nada é apagado", (t) => {
  for (const journal of [{ Status: "confirmada", Operacao: "venda", AmbienteOperacao: "producao" }, "{"]) {
    const raiz = raizTemporaria(t);
    const pasta = gravarProducao(raiz, journal);
    assert.deepEqual(listarPedidosRecuperacao(raiz), []);
    assert.deepEqual(readdirSync(pasta), ["venda.json"]);
  }
});

test("pasta sem leitura não interrompe o arranque nem esconde as demais empresas", (t) => {
  const raiz = raizTemporaria(t);
  gravarProducao(raiz, { Status: "executando", Operacao: "venda", AmbienteOperacao: "producao" });
  const negada = path.join(raiz, "a".repeat(32));
  mkdirSync(negada);
  const pedidos = listarPedidosRecuperacao(raiz, {
    lerDiretorio: (pasta, opcoes) => {
      if (pasta === negada) throw Object.assign(new Error("negado"), { code: "EPERM" });
      return readdirSync(pasta, opcoes);
    },
  });
  assert.equal(pedidos.length, 1);
  assert.equal(pedidos[0].empresaId, EMPRESA);
});
