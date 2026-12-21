import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import type { SupabaseClient } from "@supabase/supabase-js";

import { presetDoPerfil } from "@/lib/permissoes/presets";

import {
  inicioOcultoPeloFechamentoCego,
  ocultaPeloFechamentoCego,
} from "./cego-pagamentos";

const ABERTURA = "2026-12-19T12:00:00.000Z";
const fonte = (caminho: string) => readFileSync(join(process.cwd(), caminho), "utf8");

function banco(input: { cego?: boolean; aberto?: boolean; erro?: boolean }) {
  const error = input.erro ? { message: "falha" } : null;
  return {
    from(tabela: string) {
      const resposta =
        tabela === "caixa_configuracoes"
          ? { data: { fechamento_caixa_cego: input.cego === true }, error }
          : { data: input.aberto ? [{ aberto_em: ABERTURA }] : [], error };
      const consulta = {
        select: () => consulta,
        eq: () => consulta,
        order: () => consulta,
        limit: async () => resposta,
        maybeSingle: async () => resposta,
      };
      return consulta;
    },
  } as unknown as SupabaseClient;
}

const inicio = (perfil: string, estado: Parameters<typeof banco>[0]) =>
  inicioOcultoPeloFechamentoCego({
    supabase: banco(estado),
    leitorCaixas: banco(estado),
    empresaId: "empresa",
    permissoes: presetDoPerfil(perfil),
  });

test("fechamento cego oculta totais por forma só do caixa aberto e só de quem não pode ver", async () => {
  for (const perfil of ["caixa", "operador", "vendedor"]) {
    assert.equal(
      (await inicio(perfil, { cego: true, aberto: true }))?.toISOString(),
      ABERTURA,
      perfil
    );
    assert.equal(await inicio(perfil, { cego: false, aberto: true }), null);
    assert.equal(await inicio(perfil, { cego: true, aberto: false }), null);
  }
  for (const perfil of ["administrador", "gerente"]) {
    assert.equal(await inicio(perfil, { cego: true, aberto: true }), null, perfil);
  }
});

test("sem conseguir consultar a regra, os totais ficam ocultos", async () => {
  const oculto = await inicio("caixa", { erro: true });
  assert.equal(ocultaPeloFechamentoCego("2020-01-01T00:00:00Z", oculto), true);
});

test("vendas anteriores à abertura continuam nos totais", () => {
  const desde = new Date(ABERTURA);
  assert.equal(ocultaPeloFechamentoCego("2026-12-19T11:59:59Z", desde), false);
  assert.equal(ocultaPeloFechamentoCego(ABERTURA, desde), true);
  assert.equal(ocultaPeloFechamentoCego(null, desde), true);
  assert.equal(ocultaPeloFechamentoCego("2026-12-19T15:00:00Z", null), false);
});

test("painel, relatórios e IA aplicam a regra aos totais por forma", () => {
  for (const arquivo of [
    "lib/dashboard/carregar-dashboard.ts",
    "lib/relatorios/vendas.ts",
    "lib/ia/ferramentas/vendas.ts",
    "lib/ia/analitico/fontes.ts",
    "lib/ia/consulta/consultar.ts",
  ]) {
    assert.match(fonte(arquivo), /inicioOcultoPeloFechamentoCego\(/, arquivo);
  }
  assert.match(fonte("lib/relatorios/pagamentos.ts"), /vendasOcultasPorForma\(/);
  // O total recebido do Início não pode diferir das formas pelo caixa aberto.
  const painel = fonte("lib/dashboard/carregar-dashboard.ts").replace(/\r\n/g, "\n");
  assert.match(painel, /const recebidoVendas = pagamentos[\s\S]{0,160}!idsOcultos\.has/);
  assert.match(painel, /recebidoCarteira = recebimentosVisiveis\.reduce/);
  // A consulta de cada venda não muda.
  assert.doesNotMatch(fonte("app/vendas/page.tsx"), /cego-pagamentos/);
  assert.doesNotMatch(fonte("app/vendas/[id]/page.tsx"), /cego-pagamentos/);
});

test("formas de pagamento só são gravadas pelo administrador", () => {
  const sql = fonte(
    "supabase/migrations/20261219110000_formas_pagamento_somente_administrador.sql"
  );
  assert.match(sql, /ALTER POLICY usuario_cadastra_formas_pagamento[\s\S]*eh_admin_empresa/);
  assert.match(sql, /ALTER POLICY usuario_edita_formas_pagamento[\s\S]*eh_admin_empresa/);
  assert.doesNotMatch(sql, /tem_acesso_empresa/);
});
