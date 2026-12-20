import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const fonte = (caminho: string) => readFileSync(join(process.cwd(), caminho), "utf8");

test("a configuração PIX só é gravada no banco pelo administrador", () => {
  const sql = fonte(
    "supabase/migrations/20261219111000_integracoes_pix_somente_administrador.sql"
  );
  assert.match(sql, /ALTER POLICY integracoes_pix_insert_empresa[\s\S]*eh_admin_empresa/);
  assert.match(sql, /ALTER POLICY integracoes_pix_update_empresa[\s\S]*eh_admin_empresa/);
  assert.doesNotMatch(sql, /tem_acesso_empresa/);
});

test("a tela grava a chave PIX pelo servidor, com permissão e filtro da empresa", () => {
  const actions = fonte("app/configuracoes/financeiro/pix/actions.ts");
  assert.doesNotMatch(
    actions,
    /supabase\s*\.from\("integracoes_pix"\)\s*\.(insert|update|upsert|delete)/
  );
  assert.match(actions, /\.eq\("id", id\)\.eq\("empresa_id", empresaId\)/);
  for (const acao of ["salvarConfiguracaoPixLocal", "salvarConfiguracaoPix"]) {
    const corpo = actions.slice(actions.indexOf(`export async function ${acao}(`));
    const guarda = corpo.indexOf("await exigirAdministradorPix()");
    assert.ok(guarda > 0 && guarda < corpo.indexOf("gravarIntegracaoPix("), acao);
  }
});
