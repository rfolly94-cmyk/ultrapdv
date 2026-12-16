import "server-only";

import { negarAcessoOperacional } from "@/lib/permissoes/exigir-acesso-operacional";
import { obterPermissoesSessao } from "@/lib/permissoes/sessao";
import { planoPermiteRecursoEmpresa } from "@/lib/plataforma/entitlements/exigir-recurso";
import { createAdminClient } from "@/lib/supabase/admin";
import type { ContextoNuvem, FalhaNuvem } from "@/lib/pdv/tef/nuvem/pareamento-servidor";

type Acesso = { ok: true; contexto: ContextoNuvem } | { ok: false; resposta: Response };

const recusa = (status: number, codigo: string, erro: string): Acesso => ({
  ok: false,
  resposta: Response.json({ ok: false, codigo, erro }, { status }),
});

/**
 * `administrar`: parear. Só o administrador, com plano ativo.
 * `revogar`: listar e revogar. Só o administrador; dispensa o plano para permitir desligar um caixa.
 * `consultar`: ler a situação. Dispensa o plano para não esconder pendência financeira.
 */
export async function acessoNuvem(nivel: "administrar" | "revogar" | "consultar"): Promise<Acesso> {
  const sessao = await obterPermissoesSessao();
  if (!sessao) return recusa(401, "SEM_SESSAO", "A empresa ativa não foi resolvida.");
  const negado = await negarAcessoOperacional({
    empresaId: sessao.empresaId,
    alternativas: [nivel === "consultar" ? { modulo: "pdv", acao: "finalizar_venda" } : { modulo: "financeiro", acao: "editar" }],
  });
  if (negado) return { ok: false, resposta: negado };
  if (nivel !== "consultar" && sessao.perfil.trim().toLowerCase() !== "administrador") {
    return recusa(403, "SOMENTE_ADMINISTRADOR", "Somente o administrador da empresa pode parear ou revogar caixas.");
  }
  if (nivel === "administrar" && !(await planoPermiteRecursoEmpresa(sessao.empresaId, "pdv")).permitido) {
    return recusa(403, "PLANO_SEM_RECURSO", "O plano atual da empresa não inclui o PDV.");
  }
  return {
    ok: true,
    contexto: {
      admin: createAdminClient(),
      empresaId: sessao.empresaId.toLowerCase(),
      usuarioId: sessao.usuarioId.toLowerCase(),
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
