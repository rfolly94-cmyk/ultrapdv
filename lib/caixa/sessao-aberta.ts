import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { registroPertenceAEmpresaAtiva } from "@/lib/empresa/assert-registro-empresa-ativa";
import { createClient } from "@/lib/supabase/server";
import { credencialDoComputador } from "@/lib/terminais/cabecalho";

import { caixaDaOperacao } from "./por-terminal";
import type { CaixaAvisoReaberto } from "./tipos";

export {
  MENSAGEM_CAIXA_FECHADO_FINALIZAR,
  MENSAGEM_CAIXA_FECHADO_PDV,
  MENSAGEM_CAIXA_FECHADO_SEM_PERMISSAO,
} from "./mensagens";

export type CaixaAbertoEmpresa = {
  id: string;
  /** Número do caixa e terminal onde foi aberto, para identificar no PDV. */
  numero?: number;
  terminalId?: string | null;
  porTerminal: boolean;
  reaberto: boolean;
  aviso: CaixaAvisoReaberto | null;
};

/**
 * Caixa aberto que recebe as operações desta requisição: o da empresa ou, no
 * caixa por terminal, o deste computador e do usuário da sessão.
 * Com `qualquer`, o primeiro caixa aberto da empresa, seja de quem for.
 */
export async function buscarCaixaAbertoEmpresa(
  supabase: SupabaseClient,
  empresaId: string,
  opcoes?: { semAviso?: boolean; qualquer?: boolean }
): Promise<CaixaAbertoEmpresa | null> {
  const id = String(empresaId ?? "").trim();
  if (!id) {
    return null;
  }

  // "*" também funciona enquanto o banco não tiver a coluna por_terminal.
  const { data: abertos, error } = await supabase
    .from("caixas")
    .select("*")
    .eq("empresa_id", id)
    .eq("status", "aberto")
    .is("filial_id", null);

  if (error || !abertos?.length) {
    return null;
  }

  let data = opcoes?.qualquer ? abertos[0] : caixaDaOperacao(abertos);
  if (!data) {
    const [credencial, sessao] = await Promise.all([
      credencialDoComputador(id),
      createClient().then((cliente) => cliente.auth.getClaims()),
    ]);
    data = caixaDaOperacao(abertos, {
      terminalId: credencial?.terminalId ?? null,
      usuarioId: String(sessao.data?.claims?.sub ?? ""),
    });
  }
  if (!data) {
    return null;
  }

  if (!registroPertenceAEmpresaAtiva(data, id)) {
    return null;
  }

  if (String(data.status) !== "aberto") {
    return null;
  }

  const caixaId = String(data.id);
  const porTerminal = data.por_terminal === true;
  const reaberto = data.reaberto === true;
  const identificacao = {
    numero: Number(data.numero) || 0,
    terminalId: data.terminal_id ? String(data.terminal_id) : null,
  };
  if (!reaberto) {
    return { id: caixaId, ...identificacao, porTerminal, reaberto: false, aviso: null };
  }
  if (opcoes?.semAviso) {
    return { id: caixaId, ...identificacao, porTerminal, reaberto: true, aviso: null };
  }

  const { data: reabertura } = await supabase
    .from("caixa_reaberturas")
    .select("reaberto_em, reaberto_por, motivo")
    .eq("empresa_id", id)
    .eq("caixa_id", caixaId)
    .order("reaberto_em", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!reabertura) {
    return { id: caixaId, ...identificacao, porTerminal, reaberto: true, aviso: null };
  }

  const porId = String(
    (reabertura as { reaberto_por?: unknown }).reaberto_por ?? ""
  );
  let nome: string | null = null;
  if (porId) {
    const { data: usuario } = await supabase
      .from("usuarios")
      .select("id, nome")
      .eq("id", porId)
      .maybeSingle();
    const bruto = String((usuario as { nome?: unknown } | null)?.nome ?? "").trim();
    nome = bruto || null;
  }

  return {
    id: caixaId,
    ...identificacao,
    porTerminal,
    reaberto: true,
    aviso: {
      reaberto_em: String(
        (reabertura as { reaberto_em?: unknown }).reaberto_em ?? ""
      ),
      reaberto_por_nome: nome,
      motivo: String((reabertura as { motivo?: unknown }).motivo ?? "").trim(),
    },
  };
}
