import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { buscarCaixaAbertoEmpresa } from "./sessao-aberta";

/** Liga a cobrança ao caixa do terminal. Vazio no caixa compartilhado. */
export async function caixaDaCobrancaPix(
  admin: SupabaseClient,
  empresaId: string
): Promise<{ caixa_id?: string }> {
  const caixa = await buscarCaixaAbertoEmpresa(admin, empresaId, {
    semAviso: true,
  });
  return caixa?.porTerminal ? { caixa_id: caixa.id } : {};
}
