import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { executarImportacao, lerCsv, planejarImportacao, sha256Hex } from "./importar";

// Arquivos SINTÉTICOS de teste (carga "teste"): não são dados oficiais.
const meta = {
  tabela: "cfop",
  versao: "teste-1",
  fonte: "Arquivo sintético de teste",
  vigenciaInicio: "2027-01-01",
  arquivoNome: "cfop-teste.csv",
  ambienteCarga: "teste" as const,
};

test("tabelas oficiais: SHA-256 conhecido (vetor do NIST para 'abc')", () => {
  assert.equal(sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

test("tabelas oficiais: CSV com ';', aspas, BOM e CRLF", () => {
  const { cabecalho, linhas } = lerCsv('﻿codigo;descricao\r\n5102;"Venda; de ""mercadoria"""\r\n\r\n6102;Venda\r\n');
  assert.deepEqual(cabecalho, ["codigo", "descricao"]);
  assert.deepEqual(linhas, [["5102", 'Venda; de "mercadoria"'], ["6102", "Venda"]]);
});

test("tabelas oficiais: plano válido normaliza código, guarda hash, tamanho e colunas extras", () => {
  const conteudo = "codigo;descricao;aplicacao\n5.102;Venda de mercadoria;saida\n6102;Venda interestadual;saida\n";
  const plano = planejarImportacao({ metadados: meta, conteudo });
  assert.equal(plano.ok, true);
  if (!plano.ok) return;
  assert.equal(plano.versao.hash_sha256, sha256Hex(conteudo));
  assert.equal(plano.versao.arquivo_tamanho_bytes, Buffer.byteLength(conteudo));
  assert.equal(plano.itens[0].codigo, "5102");
  assert.deepEqual(plano.itens[0].dados, { aplicacao: "saida" });
  assert.equal(plano.itens[0].vigencia_inicio, "2027-01-01");
});

test("tabelas oficiais: recusa formato, duplicado, vigência e hash divergente", () => {
  const ruim = planejarImportacao({
    metadados: meta,
    conteudo: "codigo;descricao;vigencia_inicio\n51020;x;\n5102;a;\n5102;b;\n6102;c;2026-01-01\n",
  });
  assert.equal(ruim.ok, false);
  if (ruim.ok) return;
  const texto = ruim.erros.join(" | ");
  assert.match(texto, /Linha 2: código "51020" fora do formato de CFOP/);
  assert.match(texto, /Linha 4: código 5102 repetido/);
  assert.match(texto, /Linha 5: vigência do item começa antes/);

  const hash = planejarImportacao({ metadados: { ...meta, hashInformado: "0".repeat(64) }, conteudo: "codigo\n5102\n" });
  assert.equal(hash.ok, false);
  if (!hash.ok) assert.match(hash.erros.join(" "), /não confere/);
});

test("tabelas oficiais: metadados obrigatórios e tabela fora da lista", () => {
  const r = planejarImportacao({
    metadados: { ...meta, tabela: "aliquotas_inventadas", fonte: "", vigenciaInicio: "2027-02-30", arquivoNome: "" },
    conteudo: "codigo\n1\n",
  });
  assert.equal(r.ok, false);
  if (r.ok) return;
  const t = r.erros.join(" ");
  assert.match(t, /não é uma tabela oficial/);
  assert.match(t, /fonte oficial/);
  assert.match(t, /Início de vigência inválido/);
  assert.match(t, /nome do arquivo/);
});

test("tabelas oficiais: produção sem hash da fonte registra o hash calculado (aviso)", () => {
  const r = planejarImportacao({
    metadados: { ...meta, ambienteCarga: "producao" },
    conteudo: "codigo\n5102\n",
  });
  assert.equal(r.ok, true);
  if (r.ok) assert.match(r.avisos.join(" "), /SHA-256 calculado/);
});

test("tabelas oficiais: gravação é uma RPC única; versão repetida é recusada", async () => {
  const chamadas: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const plano = planejarImportacao({ metadados: meta, conteudo: "codigo\n5102\n" });
  assert.equal(plano.ok, true);
  if (!plano.ok) return;
  const ok = await executarImportacao(
    { rpc: async (fn, args) => (chamadas.push({ fn, args }), { data: "v1", error: null }) },
    plano,
    "usuario-1"
  );
  assert.deepEqual(ok, { ok: true, versaoId: "v1" });
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].fn, "rpc_importar_tabela_oficial");
  assert.equal((chamadas[0].args.p_versao as { carregado_por: string }).carregado_por, "usuario-1");

  const repetida = await executarImportacao(
    { rpc: async () => ({ data: null, error: { message: "dup", code: "23505" } }) },
    plano,
    "usuario-1"
  );
  assert.equal(repetida.ok, false);
  if (!repetida.ok) assert.match(repetida.erro, /já foi importada/);
});

test("tabelas oficiais: rota é só do Master e confere antes de gravar", () => {
  const fonte = readFileSync(path.join(process.cwd(), "app/api/master/fiscal/tabelas-oficiais/route.ts"), "utf8");
  assert.ok(fonte.indexOf("exigirMaster()") < fonte.indexOf("request.formData()"));
  assert.match(fonte, /texto\("confirmar"\) !== "true"/);
  assert.ok(fonte.indexOf("conferencia: true") < fonte.indexOf("executarImportacao("));
});
