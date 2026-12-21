import type { SupabaseClient } from "@supabase/supabase-js";

import { createAdminClient } from "@/lib/supabase/admin";
import type { PermissoesEfetivas } from "@/lib/permissoes/tipos";

import { podeRevelarEsperadoCaixaCego } from "./conferencia";

export const MENSAGEM_PAGAMENTOS_OCULTOS_CEGO =
  "Fechamento cego ativo: os valores por forma de pagamento não incluem o caixa aberto.";

/**
 * Início do caixa aberto, quando o fechamento cego proíbe este usuário de ver
 * totais por forma de pagamento. Somar o dinheiro vendido na sessão revela o
 * saldo esperado. Nulo: nada a ocultar.
 *
 * O caixa aberto é procurado com o cliente do servidor: quem não é administrador
 * não lê o caixa dos outros, e o total deles também precisa ficar oculto. Quem
 * chama resolve a empresa pela sessão.
 *
 * Vale só para totais. A consulta de cada venda, com seus pagamentos, continua.
 */
export async function inicioOcultoPeloFechamentoCego(input: {
  supabase: SupabaseClient;
  empresaId: string;
  permissoes: PermissoesEfetivas | null | undefined;
  leitorCaixas?: SupabaseClient;
}): Promise<Date | null> {
  if (podeRevelarEsperadoCaixaCego(input.permissoes)) {
    return null;
  }

  const leitorCaixas = input.leitorCaixas ?? createAdminClient();
  const [config, caixa] = await Promise.all([
    input.supabase
      .from("caixa_configuracoes")
      .select("fechamento_caixa_cego")
      .eq("empresa_id", input.empresaId)
      .maybeSingle(),
    leitorCaixas
      .from("caixas")
      .select("aberto_em")
      .eq("empresa_id", input.empresaId)
      .eq("status", "aberto")
      .order("aberto_em", { ascending: true })
      .limit(1),
  ]);

  // Sem conseguir confirmar a regra, não mostra os totais.
  if (config.error || caixa.error) {
    return new Date(0);
  }
  if (config.data?.fechamento_caixa_cego !== true) {
    return null;
  }
  const abertoEm = caixa.data?.[0]?.aberto_em;
  return abertoEm ? new Date(String(abertoEm)) : null;
}

/** A venda pertence ao período que o fechamento cego oculta? */
export function ocultaPeloFechamentoCego(
  instante: string | null | undefined,
  inicioOculto: Date | null
) {
  if (!inicioOculto) {
    return false;
  }
  const data = instante ? new Date(instante) : null;
  return !data || Number.isNaN(data.getTime()) || data >= inicioOculto;
}
