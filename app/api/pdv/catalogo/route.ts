import { NextResponse } from "next/server";

import { buscarVinculoEmpresaAtiva } from "@/lib/empresa/empresa-ativa";
import { carregarCatalogoPdv } from "@/lib/pdv/catalogo-servidor";
import { negarAcessoOperacional } from "@/lib/permissoes/exigir-acesso-operacional";
import { planoPermiteRecursoEmpresa } from "@/lib/plataforma/entitlements/exigir-recurso";
import { obterClaimsSessao } from "@/lib/supabase/claims";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function erro(mensagem: string, status: number) {
  return NextResponse.json({ ok: false, erro: mensagem }, { status });
}

/** Atualização em segundo plano do PDV. Só leitura. */
export async function GET() {
  const supabase = await createClient();
  const { data: claimsData, error } = await obterClaimsSessao(supabase);
  const usuarioId = claimsData?.claims?.sub;
  if (error || !usuarioId) {
    return erro("Não autenticado.", 401);
  }

  const { data: vinculo } = await buscarVinculoEmpresaAtiva<{
    empresa_id: string;
  }>(supabase, usuarioId, "empresa_id");
  if (!vinculo) {
    return erro("Empresa ativa não encontrada.", 403);
  }

  const empresaId = String(vinculo.empresa_id);
  const [negado, plano] = await Promise.all([
    negarAcessoOperacional({
      empresaId,
      alternativas: [{ modulo: "pdv", acao: "acessar" }],
    }),
    planoPermiteRecursoEmpresa(empresaId, "pdv"),
  ]);
  if (negado) {
    return negado;
  }
  if (!plano.permitido) {
    return erro("O PDV não está disponível no plano atual.", 403);
  }

  try {
    return NextResponse.json(
      { ok: true, ...(await carregarCatalogoPdv(supabase, empresaId)) },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return erro("Não foi possível atualizar o catálogo do PDV.", 500);
  }
}
