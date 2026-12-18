import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Venda que esta mesma chave já gravou, se houver.
 *
 * Serve à repetição após queda de conexão: o banco gravou, a resposta não
 * chegou ao caixa e a nova tentativa esbarraria no estoque que a própria venda
 * baixou. A leitura só evita a recusa indevida; quem devolve a venda é a RPC,
 * que confere a chave e o conteúdo.
 *
 * `empresaId` vem do vínculo já resolvido no servidor. A tabela tem RLS sem
 * política de leitura, por isso o cliente administrativo com filtro explícito.
 */
export async function buscarVendaRegistradaPelaChave(input: {
  empresaId: string;
  idempotencyKey: string;
}): Promise<string | null> {
  const empresaId = String(input.empresaId ?? "").trim();
  const chave = String(input.idempotencyKey ?? "").trim();
  if (!empresaId || !chave) {
    return null;
  }

  try {
    const { data, error } = await createAdminClient()
      .from("comercial_idempotencias")
      .select("empresa_id, venda_id")
      .eq("empresa_id", empresaId)
      .eq("idempotency_key", chave)
      .maybeSingle();

    if (error || !data || String(data.empresa_id) !== empresaId) {
      return null;
    }

    return data.venda_id ? String(data.venda_id) : null;
  } catch {
    return null;
  }
}
