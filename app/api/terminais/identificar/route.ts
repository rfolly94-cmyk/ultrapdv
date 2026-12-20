import { NextResponse, type NextRequest } from "next/server";

import { obterPermissoesSessao } from "@/lib/permissoes/sessao";
import { temPermissao } from "@/lib/permissoes/tem-permissao";
import { createClient } from "@/lib/supabase/server";
import { identificarTerminal } from "@/lib/terminais/servidor";

export const dynamic = "force-dynamic";

/** Chamada por qualquer pessoa autenticada com vínculo ativo, ao abrir o sistema. */
export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const [{ data }, sessao] = await Promise.all([
    supabase.auth.getClaims(),
    obterPermissoesSessao(),
  ]);
  const claims = data?.claims;
  if (!claims?.sub || !sessao || sessao.usuarioId !== String(claims.sub)) {
    return NextResponse.json(
      { ok: false, erro: "Não autenticado." },
      { status: 401 }
    );
  }

  const corpo = (await request.json().catch(() => null)) as {
    dispositivoId?: unknown;
    conector?: unknown;
    cadastrar?: unknown;
  } | null;

  const { estado, nome } = await identificarTerminal({
    usuarioId: sessao.usuarioId,
    empresaId: sessao.empresaId,
    claims: claims as Record<string, unknown>,
    gestor: temPermissao(sessao.permissoes, "configuracoes", "editar_empresa"),
    dispositivoId: corpo?.dispositivoId,
    conector: corpo?.conector === true,
    cadastrar: corpo?.cadastrar === true,
  });
  return NextResponse.json({ ok: true, estado, nome });
}
