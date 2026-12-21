import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { descreverCaixasAbertos, recusaAcessoUsuario } from "@/lib/usuarios/protecao-caixa";

const fonte = (caminho: string) => readFileSync(caminho, "utf8").replace(/\r\n/g, "\n");
const SENHA = fonte("app/api/configuracoes/usuarios/[id]/senha/route.ts");
const ACESSO = fonte("app/api/configuracoes/usuarios/[id]/route.ts");
const MIGRATION = fonte("supabase/migrations/20261227100000_usuarios_protecao_caixa_aberto.sql");
const LIVRO = fonte("supabase/migrations/20261228100000_concorrencia_repeticao_e_ordem_de_travas.sql");

test("a recusa do banco chega com o caixa e o terminal, sem expor erro interno", () => {
  const caixa = "Este usuário está com o caixa nº 9 (Terminal 2) aberto. Feche o caixa antes de redefinir a senha.";
  assert.deepEqual(recusaAcessoUsuario({ code: "UP003", message: caixa }, "x"), { status: 409, erro: caixa });
  assert.equal(recusaAcessoUsuario({ code: "P0001", message: "Você não tem permissão." }, "x").status, 403);
  assert.equal(recusaAcessoUsuario({ code: "P0001", message: "Recurso não encontrado." }, "x").status, 404);
  assert.equal(recusaAcessoUsuario({ code: "PGRST202", message: "function" }, "x").status, 503);
  assert.deepEqual(recusaAcessoUsuario({ code: "42501", message: "tabela interna" }, "x"), { status: 500, erro: "x" });
});

test("a tela nomeia cada caixa que impede a mudança", () => {
  assert.equal(
    descreverCaixasAbertos([
      { numero: 12, terminal: "Terminal 3", independente: true },
      { numero: 13, terminal: null, independente: false },
    ]),
    "caixa nº 12 (Terminal 3), caixa nº 13"
  );
});

test("a senha de quem pede é conferida antes de o banco e o login mudarem", () => {
  const confere = SENHA.indexOf("await conferirSenha(");
  const inicia = SENHA.indexOf('"rpc_iniciar_redefinicao_senha"');
  const troca = SENHA.indexOf("updateUserById(");
  const conclui = SENHA.indexOf('"rpc_concluir_redefinicao_senha"');
  assert.ok(confere > 0 && confere < inicia && inicia < troca && troca < conclui);
  assert.match(SENHA, /finally \{[\s\S]*rpc_concluir_redefinicao_senha/);
});

test("nenhuma senha vai para log ou para o banco", () => {
  for (const [registro] of SENHA.matchAll(/console\.\w+\([\s\S]*?\);/g)) {
    assert.doesNotMatch(registro, /\bsenha\b(?! final)[^"]*[,}]\s*$|body|senha_administrador/);
  }
  assert.match(SENHA, /"rpc_iniciar_redefinicao_senha",\s*\{ p_alvo_id: usuarioId \}/);
  assert.match(SENHA, /"rpc_concluir_redefinicao_senha",\s*\{ p_evento_id: eventoId, p_ok: trocou \}/);
  assert.doesNotMatch(MIGRATION, /p_senha|encrypted_password/i);
});

test("editar acesso passa pela função que confere o caixa aberto", () => {
  assert.match(ACESSO, /"rpc_definir_acesso_usuario"/);
  assert.doesNotMatch(ACESSO, /from\(\s*"usuarios_empresas"\s*\)\s*\.update/);
});

test("repetir uma venda já lançada não grava de novo no livro do caixa", () => {
  const funcao = LIVRO.slice(LIVRO.indexOf("rpc_finalizar_venda_com_caixa("));
  const guarda = funcao.indexOf("m.tipo IN ('venda', 'ajuste_venda')");
  const gravacao = funcao.indexOf("INSERT INTO public.caixa_movimentacoes");
  assert.ok(guarda > 0 && guarda < gravacao);
  assert.equal(LIVRO.match(/hashtext\('caixa-carteira:' \|\| p_empresa_id::text\)/g)?.length, 4);
});
