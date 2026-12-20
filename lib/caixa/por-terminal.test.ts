import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { caixaDaOperacao } from "./por-terminal";
import { validarMotivoIntervencao } from "./reabertura";

const fonte = (caminho: string) => readFileSync(caminho, "utf8");
const SQL = fonte("supabase/migrations/20261221100000_caixa_por_terminal.sql");

const caixa = (terminal_id: string, usuario_abertura_id: string) => ({
  por_terminal: true,
  terminal_id,
  usuario_abertura_id,
});

test("caixa compartilhado atende qualquer computador e operador", () => {
  const aberto = { terminal_id: "t1", usuario_abertura_id: "u1" };
  assert.equal(caixaDaOperacao([aberto]), aberto);
  assert.equal(
    caixaDaOperacao([aberto], { terminalId: null, usuarioId: "u2" }),
    aberto
  );
});

test("caixa por terminal exige o mesmo terminal e o mesmo operador", () => {
  const a = caixa("t1", "u1");
  const b = caixa("t2", "u2");
  const abertos = [a, b];
  assert.equal(caixaDaOperacao(abertos), null);
  assert.equal(caixaDaOperacao(abertos, { terminalId: "t2", usuarioId: "u2" }), b);
  assert.equal(caixaDaOperacao(abertos, { terminalId: "t1", usuarioId: "u2" }), null);
  assert.equal(caixaDaOperacao(abertos, { terminalId: null, usuarioId: "u1" }), null);
});

test("fechar por terminal exige prova assinada com o TEF livre", () => {
  const prova = fonte(
    "supabase/migrations/20261222100000_terminais_prova_assinada.sql"
  );
  const fechar = prova.slice(
    prova.indexOf("FUNCTION public.caixa_exigir_sem_pendencia_interno"),
    prova.indexOf("DO $mig$")
  );
  assert.match(fechar, /'paga', 'confirmado_manual', 'divergencia_valor'/);
  assert.match(
    fechar,
    /caixa_exigir_prova_interno\(v_empresa, 'fechar', p_caixa_id\);\s+IF v_tef IS DISTINCT FROM 'livre'/
  );
  // Nada do navegador informa o estado do TEF.
  const actions = fonte("app/caixa/actions.ts");
  assert.doesNotMatch(actions, /origemConector|lerPendenciasConector/);
  for (const finalidade of ["abrir", "movimentar", "fechar", "reabrir"]) {
    assert.ok(actions.includes(`finalidade: "${finalidade}"`), finalidade);
  }
});

test("intervenção exige motivo", () => {
  assert.equal(validarMotivoIntervencao("curto").ok, false);
  assert.deepEqual(validarMotivoIntervencao("  operador ausente "), {
    ok: true,
    motivo: "operador ausente",
  });
});

test("opção nasce desligada e os índices cobrem os dois modos", () => {
  assert.match(SQL, /caixa_por_terminal boolean NOT NULL DEFAULT false/);
  assert.match(SQL, /ux_caixas_aberto_empresa_compartilhado[\s\S]*?NOT por_terminal/);
  assert.match(SQL, /ux_caixas_aberto_terminal[\s\S]*?\(empresa_id, terminal_id\)/);
});

test("intervenção e configuração exigem administrador antes do banco", () => {
  const caixaActions = fonte("app/caixa/actions.ts");
  const intervir = caixaActions.slice(
    caixaActions.indexOf("export async function intervirCaixa"),
    caixaActions.indexOf("export async function registrarDevolucaoVenda")
  );
  assert.ok(
    intervir.indexOf('acao: "editar_empresa"') > 0 &&
      intervir.indexOf('acao: "editar_empresa"') < intervir.indexOf("rpc_intervir_caixa")
  );
  assert.match(caixaActions, /if \(gestor && input\.justificativa !== undefined\)/);

  const config = fonte("app/configuracoes/caixa/actions.ts");
  const definir = config.slice(
    config.indexOf("export async function definirCaixaPorTerminal"),
    config.indexOf("export async function definirControleCaixa")
  );
  assert.ok(
    definir.indexOf('acao: "editar_empresa"') <
      definir.indexOf("rpc_definir_caixa_por_terminal")
  );
});

test("o terminal vem da credencial assinada, e a cobrança PIX guarda o caixa", () => {
  assert.match(fonte("lib/supabase/rpc-servidor.ts"), /createAdminClient\([\s\S]{0,80}: await cabecalhoTerminal\(autorizacao\)/);
  assert.match(fonte("lib/terminais/cabecalho.ts"), /lerCredencialTerminal/);
  for (const arquivo of ["c6/adapter", "geranet-pdv", "local-pdv"]) {
    assert.match(
      fonte(`lib/pagamentos/pix/${arquivo}.ts`),
      /await caixaDaCobrancaPix\(admin, /
    );
  }
});
