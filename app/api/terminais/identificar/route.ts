import { NextResponse, type NextRequest } from "next/server";

import { obterPermissoesSessao } from "@/lib/permissoes/sessao";
import { temPermissao } from "@/lib/permissoes/tem-permissao";
import { createClient } from "@/lib/supabase/server";
import {
  aceitarProvaTerminal,
  identificarTerminal,
} from "@/lib/terminais/servidor";
import { dadosDaSessao } from "@/lib/terminais/tipos";

export const dynamic = "force-dynamic";

async function autenticar() {
  const supabase = await createClient();
  const [{ data }, sessao] = await Promise.all([
    supabase.auth.getClaims(),
    obterPermissoesSessao(),
  ]);
  const claims = data?.claims;
  return claims?.sub && sessao && sessao.usuarioId === String(claims.sub)
    ? { claims: claims as Record<string, unknown>, sessao }
    : null;
}

const naoAutenticado = () =>
  NextResponse.json({ ok: false, erro: "Não autenticado." }, { status: 401 });

/** Chamada por qualquer pessoa autenticada com vínculo ativo, ao abrir o sistema. */
export async function POST(request: NextRequest) {
  const acesso = await autenticar();
  if (!acesso) {
    return naoAutenticado();
  }
  const { claims, sessao } = acesso;
  const corpo = (await request.json().catch(() => null)) as {
    dispositivoId?: unknown;
    conector?: unknown;
    cadastrar?: unknown;
    chaveOperacao?: unknown;
  } | null;

  const conector = corpo?.conector === true;
  const terminal = await identificarTerminal({
    usuarioId: sessao.usuarioId,
    empresaId: sessao.empresaId,
    claims,
    gestor: temPermissao(sessao.permissoes, "configuracoes", "editar_empresa"),
    dispositivoId: corpo?.dispositivoId,
    conector,
    // Sem Connector, só pelo botão do administrador em Configurações > Terminais.
    cadastrar: conector && corpo?.cadastrar === true,
    chaveOperacao: corpo?.chaveOperacao,
  });
  return NextResponse.json({
    ok: true,
    ...terminal,
    // Só quem vai assinar precisa saber em nome de qual login.
    ...(terminal.exigeAssinatura
      ? {
          empresaId: sessao.empresaId,
          sessaoId: dadosDaSessao(claims)?.sessaoId,
          agoraMs: Date.now(),
        }
      : {}),
  });
}

/** Recebe a assinatura do Connector e emite ou renova a credencial deste login. */
export async function PUT(request: NextRequest) {
  const acesso = await autenticar();
  if (!acesso) {
    return naoAutenticado();
  }
  const corpo = (await request.json().catch(() => null)) as {
    prova?: unknown;
  } | null;
  const aceita = await aceitarProvaTerminal({
    usuarioId: acesso.sessao.usuarioId,
    empresaId: acesso.sessao.empresaId,
    prova: corpo?.prova,
  });
  return NextResponse.json(
    aceita.ok
      ? { ok: true, primeira: aceita.primeira }
      : { ok: false, erro: aceita.erro },
    { status: aceita.ok ? 200 : 409 }
  );
}
