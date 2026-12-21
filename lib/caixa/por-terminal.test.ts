import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { caixaDaOperacao } from "./por-terminal";
import { validarMotivoAdministrativo } from "./reabertura";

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

test("ação administrativa exige motivo", () => {
  assert.equal(validarMotivoAdministrativo("curto").ok, false);
  assert.deepEqual(validarMotivoAdministrativo("  operador ausente "), {
    ok: true,
    motivo: "operador ausente",
  });
});

test("opção nasce desligada e os índices cobrem os dois modos", () => {
  assert.match(SQL, /caixa_por_terminal boolean NOT NULL DEFAULT false/);
  assert.match(SQL, /ux_caixas_aberto_empresa_compartilhado[\s\S]*?NOT por_terminal/);
  assert.match(SQL, /ux_caixas_aberto_terminal[\s\S]*?\(empresa_id, terminal_id\)/);
});

test("não há mais intervenção em caixa de outro operador", () => {
  const actions = fonte("app/caixa/actions.ts");
  assert.doesNotMatch(actions, /intervirCaixa|"intervencao"/);
  assert.match(actions, /if \(gestor && input\.justificativa !== undefined\)/);
  const reabrir = actions.slice(actions.indexOf("export async function reabrirCaixa"));
  assert.doesNotMatch(reabrir, /rpc_intervir_caixa/);
  assert.doesNotMatch(fonte("lib/caixa/carregar.ts"), /intervencaoVigente|const podeReabrir =[^;]*gestor/);
});

test("encerramento administrativo: administrador, motivo, senha e prova antes do banco", () => {
  const actions = fonte("app/caixa/encerramento-actions.ts");
  const encerrar = actions.slice(
    actions.indexOf("export async function encerrarCaixaAdministrativo")
  );
  const ordem = [
    "exigirAdministradorDoCaixa(",
    "validarMotivoAdministrativo(",
    "conferirSenha(sessao.usuarioId, input.senha)",
    "executarComProva(",
    '"rpc_encerrar_caixa_administrativo"',
  ].map((trecho) => encerrar.indexOf(trecho));
  assert.ok(ordem.every((posicao, i) => posicao > (ordem[i - 1] ?? 0)), String(ordem));
  assert.match(encerrar, /finalidade: "fechar"/);
  assert.match(actions, /modulo: "configuracoes",\s+acao: "editar_empresa"/);
  assert.match(actions, /exigirOperacaoCaixa\(\{ empresaId: sessao\.empresaId, acao: "fechar"/);
  // A senha não vai ao banco nem ao log.
  assert.doesNotMatch(actions, /p_senha|console\./);
});

test("banco: encerramento sem janela de tempo nem dispensa de pendência", () => {
  const sql = fonte("supabase/migrations/20261226100000_caixa_encerramento_administrativo.sql");
  const funcao = (nome: string) => {
    const inicio = sql.indexOf(`FUNCTION public.${nome}(`);
    assert.ok(inicio > 0, nome);
    return sql.slice(inicio, sql.indexOf("\n$$;", inicio));
  };
  for (const nome of ["caixa_exigir_operador_interno", "caixa_exigir_prova_operacao_interno"]) {
    assert.doesNotMatch(funcao(nome), /caixa_tem_evento_recente_interno/);
  }
  const pendencia = funcao("caixa_exigir_sem_pendencia_interno");
  assert.match(
    pendencia,
    /NOT v_encerrando AND v_caixa\.usuario_abertura_id = auth\.uid\(\)\s+AND public\.caixa_tem_evento_recente_interno/
  );
  assert.match(pendencia, /v_encerrando AND p\.status IN \('pendente', 'aguardando_confirmacao'\)/);
  assert.match(funcao("srv_intervir_caixa"), /AND usuario_abertura_id = p_usuario_id/);
  for (const nome of ["srv_iniciar_encerramento_caixa", "srv_encerrar_caixa_administrativo"]) {
    assert.match(sql, new RegExp(`REVOKE ALL ON FUNCTION public\\.${nome}\\([^)]*\\) FROM PUBLIC, anon, authenticated`));
    assert.match(sql, new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${nome}\\([^)]*\\) TO service_role;`));
  }
  assert.doesNotMatch(sql, /\b(UPDATE|DELETE FROM|TRUNCATE) public\./);
});

test("configuração do caixa exige administrador antes do banco", () => {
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
