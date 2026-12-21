import "server-only";

import { negarAcessoOperacional } from "@/lib/permissoes/exigir-acesso-operacional";
import { obterPermissoesSessao } from "@/lib/permissoes/sessao";
import { planoPermiteRecursoEmpresa } from "@/lib/plataforma/entitlements/exigir-recurso";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { dadosDaSessao } from "@/lib/terminais/tipos";
import type { ContextoNuvem, FalhaNuvem } from "@/lib/pdv/tef/nuvem/servidor";

type Acesso = { ok: true; contexto: ContextoNuvem } | { ok: false; resposta: Response };

const recusa = (status: number, codigo: string, erro: string): Acesso => ({
  ok: false,
  resposta: Response.json({ ok: false, codigo, erro }, { status }),
});

/**
 * `operar`: levar ordens e resultados. Vender confere o plano na hora de emitir a ordem; concluir o que
 * já saiu dispensa o plano, para não prender um pagamento feito.
 * `configurar`: pontos, forma de cobrar e pagamento resolvido fora do sistema. Só o administrador.
 */
export async function acessoNuvem(nivel: "operar" | "configurar"): Promise<Acesso> {
  const sessao = await obterPermissoesSessao();
  if (!sessao) return recusa(401, "SEM_SESSAO", "A empresa ativa não foi resolvida.");
  const negado = await negarAcessoOperacional({
    empresaId: sessao.empresaId,
    alternativas: [nivel === "operar" ? { modulo: "pdv", acao: "finalizar_venda" } : { modulo: "financeiro", acao: "editar" }],
  });
  if (negado) return { ok: false, resposta: negado };
  const administrador = sessao.perfil.trim().toLowerCase() === "administrador";
  if (nivel === "configurar" && !administrador) {
    return recusa(403, "SOMENTE_ADMINISTRADOR", "Somente o administrador da empresa pode configurar a maquininha.");
  }
  const { data } = await (await createClient()).auth.getClaims();
  const login = dadosDaSessao(data?.claims);
  if (!login) return recusa(401, "SEM_SESSAO", "Entre de novo no sistema para usar a maquininha.");
  return {
    ok: true,
    contexto: {
      admin: createAdminClient(),
      empresaId: sessao.empresaId.toLowerCase(),
      usuarioId: sessao.usuarioId.toLowerCase(),
      sessaoId: login.sessaoId.toLowerCase(),
      administrador,
      planoPermiteVender: async () => (await planoPermiteRecursoEmpresa(sessao.empresaId, "pdv")).permitido,
    },
  };
}

export function responderNuvem(resultado: { ok: true } | FalhaNuvem) {
  const status = resultado.ok ? 200 : resultado.status;
  return Response.json(resultado, { status, headers: { "Cache-Control": "no-store" } });
}

export async function corpoNuvem(request: Request): Promise<Record<string, unknown>> {
  const corpo: unknown = await request.json().catch(() => null);
  return corpo && typeof corpo === "object" && !Array.isArray(corpo) ? (corpo as Record<string, unknown>) : {};
}
