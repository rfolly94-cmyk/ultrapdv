import "server-only";

import { NextResponse } from "next/server";

import {
  ErroAssinaturaRestrita,
  exigirEmpresaOperacional,
} from "@/lib/assinatura/exigir-empresa-operacional";
import { CODIGO_EMPRESA_NAO_OPERACIONAL } from "@/lib/auth/mensagens-acesso";

import { ErroPermissao, MENSAGEM_SEM_PERMISSAO } from "./erro";
import { exigirPermissao } from "./exigir-permissao";
import type { SessaoPermissoes } from "./sessao";
import type { AcaoDoModulo, ModuloPermissao } from "./tipos";

type ExigenciaPermissao = {
  [M in ModuloPermissao]: { modulo: M; acao: AcaoDoModulo<M> };
}[ModuloPermissao];

type EntradaAcessoOperacional = {
  /** Empresa do vínculo já resolvido no servidor. Nunca um valor do navegador. */
  empresaId: string;
  /** Basta uma: cobre ações chamadas por telas com permissões diferentes. */
  alternativas: [ExigenciaPermissao, ...ExigenciaPermissao[]];
};

/**
 * Repete no servidor o que o proxy exige por rota. O proxy não basta: uma
 * Server Action pode ser enviada para outra rota do sistema.
 */
export async function exigirAcessoOperacional(
  input: EntradaAcessoOperacional
): Promise<SessaoPermissoes> {
  let sessao: SessaoPermissoes | null = null;

  for (const exigencia of input.alternativas) {
    try {
      sessao = await exigirPermissao(exigencia);
      break;
    } catch (error) {
      const faltaPermissao =
        error instanceof ErroPermissao &&
        error.status === 403 &&
        !error.codigo;
      if (!faltaPermissao) {
        throw error;
      }
    }
  }

  if (!sessao) {
    throw new ErroPermissao(MENSAGEM_SEM_PERMISSAO, 403);
  }

  if (sessao.empresaId !== String(input.empresaId).trim()) {
    throw new ErroPermissao("Empresa da sessão não confere.", 403);
  }

  try {
    await exigirEmpresaOperacional(sessao.empresaId);
  } catch (error) {
    if (error instanceof ErroAssinaturaRestrita) {
      throw new ErroPermissao(
        error.message,
        403,
        CODIGO_EMPRESA_NAO_OPERACIONAL
      );
    }
    throw error;
  }

  return sessao;
}

/** Versão para Route Handlers: devolve a resposta de recusa, ou null. */
export async function negarAcessoOperacional(input: EntradaAcessoOperacional) {
  try {
    await exigirAcessoOperacional(input);
    return null;
  } catch (error) {
    if (error instanceof ErroPermissao) {
      return NextResponse.json(
        {
          ok: false,
          erro: error.message,
          ...(error.codigo ? { codigo: error.codigo } : {}),
        },
        { status: error.status }
      );
    }
    throw error;
  }
}
