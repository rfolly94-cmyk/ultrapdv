import { negarAcessoOperacional } from "@/lib/permissoes/exigir-acesso-operacional";
import { obterPermissoesSessao } from "@/lib/permissoes/sessao";
import { chaveCancelamentoValida } from "@/lib/pdv/tef/comprovante-cancelamento";
import { consultarComprovantesCancelamento } from "@/lib/pdv/tef/comprovante-cancelamento-servidor";
import { origemLocalDoConector } from "@/lib/pdv/tef/troca-ambiente";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function recusa(erro: string, status: number) {
  return Response.json({ ok: false, erro }, { status });
}

/**
 * Comprovantes originais de cancelamento TEF da empresa da sessão. Só consulta o que já foi gravado:
 * não cancela, não confirma, não desfaz e não fala com a PayGo.
 */
export async function POST(request: Request) {
  const sessao = await obterPermissoesSessao();
  if (!sessao) {
    return recusa("A empresa ativa não foi resolvida.", 401);
  }
  const negado = await negarAcessoOperacional({
    empresaId: sessao.empresaId,
    alternativas: [
      { modulo: "pdv", acao: "finalizar_venda" },
      { modulo: "vendas", acao: "acessar" },
    ],
  });
  if (negado) {
    return negado;
  }

  const corpo = (await request.json().catch(() => null)) as { origem?: unknown; chave?: unknown; vendaId?: unknown } | null;
  if (corpo?.chave !== undefined && !chaveCancelamentoValida(corpo.chave)) {
    return recusa("A operação de cancelamento informada não é válida.", 400);
  }
  if (corpo?.vendaId !== undefined && (typeof corpo.vendaId !== "string" || !UUID.test(corpo.vendaId))) {
    return recusa("A venda informada não é válida.", 400);
  }
  const chave = typeof corpo?.chave === "string" ? corpo.chave : undefined;
  const vendaId = typeof corpo?.vendaId === "string" ? corpo.vendaId : undefined;
  const cliente = await createClient();
  if (vendaId) {
    const { data } = await cliente.from("vendas").select("id").eq("empresa_id", sessao.empresaId).eq("id", vendaId).maybeSingle();
    if (!data) {
      return recusa("Venda não encontrada.", 404);
    }
  }

  const consulta = await consultarComprovantesCancelamento({
    cliente,
    empresaId: sessao.empresaId,
    origem: typeof corpo?.origem === "string" ? origemLocalDoConector(corpo.origem) : null,
    chave,
    vendaId,
  });
  return Response.json({ ok: true, empresaId: sessao.empresaId, ...consulta });
}
