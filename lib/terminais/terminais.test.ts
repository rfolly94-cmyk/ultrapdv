import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { resolverExigenciaRota } from "@/lib/permissoes/rotas";

import { criarCredencialTerminal, lerCredencialTerminal } from "./credencial";
import {
  dadosDaSessao,
  estruturaTerminaisAusente,
  telaCadastraTerminal,
  telaProcuraConector,
} from "./tipos";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const T = "10000000-0000-4000-8000-000000000001";
const S = "20000000-0000-4000-8000-000000000001";
const ler = (caminho: string) => readFileSync(caminho, "utf8");
const PROVA = ler(
  "supabase/migrations/20261222100000_terminais_prova_assinada.sql"
);
const MIGRATION = ler(
  "supabase/migrations/20261220100000_terminais_identificacao.sql"
);

test("credencial só vale íntegra, no próprio login e na própria empresa", () => {
  const credencial = {
    empresaId: A,
    terminalId: T,
    sessaoId: S,
    expiraEm: 1_800_000_000,
  };
  const valor = criarCredencialTerminal("segredo", credencial);
  const ler = (segredo: string, texto: unknown, empresaId = A, sessaoId = S) =>
    lerCredencialTerminal(segredo, texto, { empresaId, sessaoId });
  assert.deepEqual(ler("segredo", valor), credencial);
  assert.deepEqual(
    lerCredencialTerminal("segredo", valor, { sessaoId: S }),
    credencial
  );
  // Cookie copiado para outro login do mesmo usuário.
  assert.equal(ler("segredo", valor, A, B), null);
  assert.equal(ler("segredo", valor, B), null);
  assert.equal(ler("outro", valor), null);
  assert.equal(ler("", valor), null);
  assert.equal(ler("segredo", valor.replace("1800000000", "1900000000")), null);
  assert.equal(ler("segredo", valor.replace(A, B), B), null);
  assert.equal(ler("segredo", valor.replace(S, B), A, B), null);
  // Formato anterior: terminal e versão, sem prova.
  for (const invalido of [undefined, "", "x", `${valor}x`, `${A}.${T}.3.${"a".repeat(43)}`]) {
    assert.equal(ler("segredo", invalido), null);
  }
});

test("a sessão e o horário do login vêm do token e não da renovação", () => {
  const sessao = dadosDaSessao({
    session_id: T,
    iat: 2_000_000_000,
    amr: [{ method: "password", timestamp: 1_800_000_000 }],
  });
  assert.equal(sessao?.sessaoId, T);
  assert.equal(
    sessao?.loginEm,
    new Date(1_800_000_000 * 1000).toISOString()
  );
  assert.equal(dadosDaSessao({ session_id: T })?.loginEm, null);
  assert.equal(dadosDaSessao({ session_id: "x" }), null);
  assert.equal(dadosDaSessao(null), null);
});

test("o Connector só é procurado onde o terminal importa", () => {
  assert.equal(telaProcuraConector("/pdv"), true);
  assert.equal(telaProcuraConector("/caixa/123"), true);
  assert.equal(telaProcuraConector("/caixas"), false);
  assert.equal(telaProcuraConector("/painel"), false);
  assert.equal(telaCadastraTerminal("/painel", true), false);
  assert.equal(telaCadastraTerminal("/pdv", false), false);
  assert.equal(telaCadastraTerminal("/caixa", false), false);
  assert.equal(telaCadastraTerminal("/pdv", true), true);
  assert.equal(telaCadastraTerminal("/configuracoes/terminais", false), false);
  assert.equal(telaCadastraTerminal("/configuracoes/terminais", true), true);
});

test("sem a migration, a identificação fica indisponível e nada mais muda", () => {
  assert.equal(estruturaTerminaisAusente({ code: "PGRST202" }), true);
  assert.equal(estruturaTerminaisAusente({ code: "P0001" }), false);
  assert.equal(estruturaTerminaisAusente(null), false);
  // Sem a migration não há UP001: a operação é a mesma chamada única de antes.
  assert.match(
    ler("lib/terminais/servidor.ts"),
    /await input\.executar\(desafio\);\s+if \(error\?\.code !== "UP001" \|\| desafio\)/
  );
});

test("a gestão exige permissão na rota e em cada ação", () => {
  assert.deepEqual(resolverExigenciaRota("/configuracoes/terminais", "GET"), {
    tipo: "permissao",
    modulo: "configuracoes",
    acao: "acessar",
  });
  const actions = ler("app/configuracoes/terminais/actions.ts");
  assert.match(actions, /modulo: "configuracoes",\s+acao: "editar_empresa"/);
  for (const bloco of actions.split("export async function ").slice(1)) {
    assert.match(bloco, /executar\(|await contexto\(\)/);
  }
});

test("sem Connector, só o administrador cadastra o computador", () => {
  assert.match(
    ler("app/api/terminais/identificar/route.ts"),
    /cadastrar: conector && corpo\?\.cadastrar === true/
  );
  const acao = ler("app/configuracoes/terminais/actions.ts")
    .split("export async function ")
    .find((bloco) => bloco.startsWith("cadastrarComputadorSemConector"))!;
  assert.ok(
    acao.indexOf('!== "administrador"') < acao.indexOf("identificarTerminal({")
  );
});

test("a empresa nunca vem do navegador", () => {
  const rota = ler("app/api/terminais/identificar/route.ts");
  assert.doesNotMatch(rota, /corpo\??\.(empresa|usuario|gestor|terminal|sessao)/);
  const servidor = ler("lib/terminais/servidor.ts");
  const consultas = servidor.match(/\.from\("(terminais\w*|caixas)"\)/g) ?? [];
  const filtros = servidor.match(/\.eq\("empresa_id", (?:input\.)?empresaId\)/g) ?? [];
  assert.equal(consultas.length, 6);
  assert.equal(filtros.length, consultas.length);
});

test("sair registra o logout antes de encerrar e preserva o terminal", () => {
  const logout = ler("app/logout/route.ts");
  assert.ok(
    logout.indexOf("await registrarLogoutTerminal") <
      logout.indexOf("auth.signOut()")
  );
  assert.match(logout, /cookie\.name !== COOKIE_TERMINAL/);
  assert.match(ler("lib/terminais/servidor.ts"), /httpOnly: true/);
});

test("a migration fecha as tabelas e as funções ao navegador", () => {
  assert.equal((MIGRATION.match(/ENABLE ROW LEVEL SECURITY/g) ?? []).length, 3);
  assert.match(MIGRATION, /REVOKE ALL ON public\.terminais, /);
  assert.doesNotMatch(MIGRATION, /TO (authenticated|anon)\b/);
  const criadas = [...MIGRATION.matchAll(/CREATE FUNCTION public\.(\w+)/g)];
  const listadas = MIGRATION.slice(MIGRATION.indexOf("DO $$"));
  assert.equal(criadas.length, 10);
  for (const [, nome] of criadas) {
    assert.ok(listadas.includes(`'${nome}'`), nome);
  }
  assert.equal(
    (MIGRATION.match(/SET search_path TO/g) ?? []).length,
    criadas.length
  );
});

test("identificar o computador não emite credencial", () => {
  const servidor = ler("lib/terminais/servidor.ts");
  const identificar = servidor.slice(
    servidor.indexOf("export async function identificarTerminal"),
    servidor.indexOf("export async function registrarLogoutTerminal")
  );
  assert.doesNotMatch(identificar, /gravarCredencial/);
  assert.equal((servidor.match(/await gravarCredencial\(/g) ?? []).length, 2);
  for (const nome of ["aceitarProvaTerminal", "parearTerminal"]) {
    const corpo = servidor.slice(servidor.indexOf(`function ${nome}(`));
    const conferida = corpo.indexOf("conferirProva(");
    assert.ok(conferida > 0);
    assert.ok(conferida < corpo.indexOf("await rpcServidor("));
    assert.ok(conferida < corpo.indexOf("await gravarCredencial("));
  }
});

test("só o administrador pareia, e o banco confere de novo", () => {
  assert.equal(
    (PROVA.match(/IF NOT public\.eh_admin_empresa\(v_empresa\) THEN/g) ?? [])
      .length,
    2
  );
  const actions = ler("app/configuracoes/terminais/actions.ts");
  const parear = actions.slice(actions.indexOf("function parearEsteComputador"));
  assert.ok(
    parear.indexOf("await contexto()") < parear.indexOf("criarDesafioTerminal(")
  );
});

test("a prova não abre tabela nem função ao navegador", () => {
  assert.equal((PROVA.match(/ENABLE ROW LEVEL SECURITY/g) ?? []).length, 2);
  assert.doesNotMatch(PROVA, /TO (authenticated|anon)\b/);
  const criadas = [...PROVA.matchAll(/CREATE FUNCTION public\.(\w+)/g)];
  const listadas = PROVA.slice(PROVA.lastIndexOf("DO $$"));
  assert.equal(criadas.length, 7);
  for (const [, nome] of criadas) {
    assert.ok(listadas.includes(`'${nome}'`), nome);
  }
  const todas = PROVA.match(/CREATE (OR REPLACE )?FUNCTION/g) ?? [];
  assert.equal((PROVA.match(/SET search_path TO/g) ?? []).length, todas.length);
});
