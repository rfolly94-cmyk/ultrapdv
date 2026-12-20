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
const ler = (caminho: string) => readFileSync(caminho, "utf8");
const MIGRATION = ler(
  "supabase/migrations/20261220100000_terminais_identificacao.sql"
);

test("credencial só vale íntegra, na própria empresa e com o mesmo segredo", () => {
  const valor = criarCredencialTerminal("segredo", {
    empresaId: A,
    terminalId: T,
    versao: 3,
  });
  assert.deepEqual(lerCredencialTerminal("segredo", valor, A), {
    empresaId: A,
    terminalId: T,
    versao: 3,
  });
  assert.equal(lerCredencialTerminal("segredo", valor, B), null);
  assert.equal(lerCredencialTerminal("outro", valor, A), null);
  assert.equal(lerCredencialTerminal("", valor, A), null);
  assert.equal(
    lerCredencialTerminal("segredo", valor.replace(".3.", ".4."), A),
    null
  );
  assert.equal(
    lerCredencialTerminal("segredo", valor.replace(A, B), B),
    null
  );
  for (const invalido of [undefined, "", "x", `${valor}x`]) {
    assert.equal(lerCredencialTerminal("segredo", invalido, A), null);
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
  assert.equal(telaCadastraTerminal("/pdv", false), true);
  assert.equal(telaCadastraTerminal("/configuracoes/terminais", false), false);
  assert.equal(telaCadastraTerminal("/configuracoes/terminais", true), true);
});

test("sem a migration, a identificação fica indisponível e nada mais muda", () => {
  assert.equal(estruturaTerminaisAusente({ code: "PGRST202" }), true);
  assert.equal(estruturaTerminaisAusente({ code: "P0001" }), false);
  assert.equal(estruturaTerminaisAusente(null), false);
  assert.match(
    ler("lib/terminais/servidor.ts"),
    /error\?\.code === "PGRST202" \? null : resposta/
  );
  assert.match(
    ler("app/caixa/actions.ts"),
    /abrirCaixaNoTerminal\([^)]*\)\) \?\?\s+\(await rpcServidor\(usuarioId, "rpc_abrir_caixa"/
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

test("a empresa nunca vem do navegador", () => {
  const rota = ler("app/api/terminais/identificar/route.ts");
  assert.doesNotMatch(rota, /corpo\??\.(empresa|usuario|gestor|terminal)/);
  const servidor = ler("lib/terminais/servidor.ts");
  const consultas = servidor.match(/\.from\("(terminais\w*|caixas)"\)/g) ?? [];
  const filtros = servidor.match(/\.eq\("empresa_id", empresaId\)/g) ?? [];
  assert.equal(consultas.length, 4);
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
