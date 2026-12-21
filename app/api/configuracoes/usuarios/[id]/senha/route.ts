import {
  NextRequest,
  NextResponse,
} from "next/server";

import { conferirSenha } from "@/lib/auth/conferir-senha";
import { createAdminClient } from "@/lib/supabase/admin";
import { rpcServidor } from "@/lib/supabase/rpc-servidor";
import { ErroPermissao } from "@/lib/permissoes/erro";
import { exigirPermissao } from "@/lib/permissoes/exigir-permissao";
import {
  ErroAdministracaoUsuarios,
} from "@/lib/usuarios/contexto-administracao";
import { recusaAcessoUsuario } from "@/lib/usuarios/protecao-caixa";

function resposta(
  body: unknown,
  status = 200
) {
  return NextResponse.json(
    body,
    {
      status,
    }
  );
}

function texto(
  valor: unknown
) {
  return String(
    valor ?? ""
  ).trim();
}

export async function PATCH(
  request: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      id: string;
    }>;
  }
) {
  try {
    const sessao = await exigirPermissao({
      modulo: "usuarios",
      acao: "editar",
    });
    const admin = createAdminClient();
    const empresaId = sessao.empresaId;

    const {
      id: usuarioId,
    } =
      await params;

    let body: {
      senha?: unknown;
      senha_administrador?: unknown;
    };

    try {
      body =
        await request.json();
    } catch {
      return resposta(
        {
          ok: false,
          erro:
            "JSON inválido.",
        },
        400
      );
    }

    const senha =
      texto(body.senha);

    if (
      senha.length < 8
    ) {
      return resposta(
        {
          ok: false,
          erro:
            "A nova senha deve ter pelo menos 8 caracteres.",
        },
        422
      );
    }

    const {
      data: vinculo,
      error:
        vinculoError,
    } =
      await admin
        .from(
          "usuarios_empresas"
        )
        .select(
          "usuario_id"
        )
        .eq(
          "empresa_id",
          empresaId
        )
        .eq(
          "usuario_id",
          usuarioId
        )
        .maybeSingle();

    if (
      vinculoError
    ) {
      return resposta(
        {
          ok: false,
          erro:
            vinculoError.message,
        },
        500
      );
    }

    if (
      !vinculo
    ) {
      console.error(
        "[usuarios] vinculo ausente na empresa ativa ao redefinir senha",
        {
          usuarioId,
          empresaId,
        }
      );
      return resposta(
        {
          ok: false,
          erro:
            "Recurso não encontrado.",
        },
        404
      );
    }

    // A senha de quem pede é conferida antes de qualquer mudança.
    const confirmada = await conferirSenha(
      sessao.usuarioId,
      body.senha_administrador
    );
    if (!confirmada.ok) {
      return resposta({ ok: false, erro: confirmada.erro }, 403);
    }

    // O banco recusa quem está com caixa independente aberto, registra o pedido
    // e encerra os acessos atuais. Nenhuma senha vai para lá.
    const { data: eventoId, error: recusaBanco } = await rpcServidor(
      sessao.usuarioId,
      "rpc_iniciar_redefinicao_senha",
      { p_alvo_id: usuarioId }
    );
    if (recusaBanco) {
      const recusa = recusaAcessoUsuario(
        recusaBanco,
        "Não foi possível redefinir a senha deste usuário."
      );
      return resposta({ ok: false, erro: recusa.erro }, recusa.status);
    }

    let trocou = false;
    try {
      const { error } = await admin.auth.admin.updateUserById(usuarioId, {
        password: senha,
      });
      trocou = !error;
    } finally {
      const { error } = await rpcServidor(
        sessao.usuarioId,
        "rpc_concluir_redefinicao_senha",
        { p_evento_id: eventoId, p_ok: trocou }
      );
      if (error) {
        console.error("[usuarios] redefinição sem registro final", {
          eventoId,
          codigo: error.code,
        });
      }
    }

    if (!trocou) {
      return resposta(
        {
          ok: false,
          erro:
            "Não foi possível redefinir a senha deste usuário. Os acessos dele foram encerrados; a senha anterior continua valendo.",
        },
        500
      );
    }

    return resposta({
      ok: true,
      mensagem:
        "Senha redefinida. Os acessos anteriores deste usuário foram encerrados.",
    });
  } catch (error) {
    if (error instanceof ErroPermissao) {
      return resposta({ ok: false, erro: error.message }, error.status);
    }

    if (
      error instanceof
      ErroAdministracaoUsuarios
    ) {
      return resposta(
        {
          ok: false,
          erro:
            error.message,
        },
        error.status
      );
    }

    return resposta(
      {
        ok: false,
        erro:
          error instanceof Error
            ? error.message
            : "Erro inesperado ao redefinir senha.",
      },
      500
    );
  }
}
