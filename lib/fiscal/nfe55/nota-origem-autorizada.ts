import type { SupabaseClient } from "@supabase/supabase-js";

import { registroPertenceAEmpresaAtiva } from "@/lib/empresa/assert-registro-empresa-ativa";

function somenteDigitos(valor: unknown) {
  return String(valor ?? "").replace(/\D/g, "");
}

/**
 * Confere, só lendo, que a nota referenciada por uma NF-e de devolução ou
 * complementar continua autorizada nesta empresa e com a mesma chave.
 */
export async function lerNotaOrigemAutorizada(
  supabase: SupabaseClient,
  params: { empresaId: string; emissaoId: string; chaveAcesso: string }
): Promise<{ ok: true; modelo: string } | { ok: false }> {
  const { data } = await supabase
    .from("fiscal_emissoes")
    .select("id, empresa_id, modelo, status, chave_acesso")
    .eq("id", params.emissaoId)
    .eq("empresa_id", params.empresaId)
    .maybeSingle();
  if (
    !data ||
    !registroPertenceAEmpresaAtiva(data, params.empresaId) ||
    data.status !== "autorizada" ||
    somenteDigitos(data.chave_acesso) !== somenteDigitos(params.chaveAcesso)
  ) {
    return { ok: false };
  }
  return { ok: true, modelo: String(data.modelo ?? "55") };
}
