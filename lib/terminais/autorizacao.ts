import "server-only";

import { headers } from "next/headers";

import { extrairBearerAuthorization } from "@/lib/supabase/bearer";

import { cabecalhoTerminal, origemDaRequisicao } from "./cabecalho";
import { CODIGO_COMPUTADOR, type TipoOperacaoAssinada } from "./operacao";
import { conferirOperacaoAssinada } from "./operacao-conferencia";
import { dadosDaSessao } from "./tipos";

export const MENSAGEM_COMPUTADOR_NAO_CONFIRMADO =
  "Este computador não foi confirmado e nada foi registrado. Confira se ele está pareado e se o UltraPDV Connector está aberto.";

export type AutorizacaoOperacao =
  | { ok: true; cabecalhos: Record<string, string> }
  | { ok: false; erro: string; codigo: typeof CODIGO_COMPUTADOR };

/** As rotas que também atendem o aplicativo. */
const OPERACOES_DO_APLICATIVO = new Set<TipoOperacaoAssinada>([
  "venda",
  "receber",
  "estornar",
  "cancelar_itens",
]);

/** Recusa do banco que a tela resolve identificando o computador de novo. */
export function recusaDoComputador(erro: { code?: string } | null | undefined) {
  return erro?.code === "UP001" || erro?.code === "UP003"
    ? (CODIGO_COMPUTADOR as typeof CODIGO_COMPUTADOR)
    : undefined;
}

/**
 * Confere a assinatura do computador sobre estes dados e monta o que o banco
 * precisa para decidir. Sem assinatura a operação segue igual a antes: é o
 * banco que a recusa quando a empresa só vende em computador pareado.
 *
 * `claims` e `empresaId` vêm da sessão. `dados` é o que veio da tela.
 */
export async function autorizarOperacao(input: {
  claims: object;
  empresaId: string;
  tipo: TipoOperacaoAssinada;
  alvo: string;
  dados: unknown;
  assinatura: unknown;
}): Promise<AutorizacaoOperacao> {
  const sessao = dadosDaSessao(input.claims as Record<string, unknown>);
  // Só o aplicativo envia o login no cabeçalho. O banco recusa se for um login do site.
  if (
    OPERACOES_DO_APLICATIVO.has(input.tipo) &&
    extrairBearerAuthorization((await headers()).get("authorization"))
  ) {
    return {
      ok: true,
      cabecalhos: sessao
        ? { "x-ultrapdv-operacao": `mobile:${sessao.sessaoId.toLowerCase()}` }
        : {},
    };
  }
  const cabecalhos = await cabecalhoTerminal();
  if (!input.assinatura) {
    return { ok: true, cabecalhos };
  }
  const origem = await origemDaRequisicao();
  const conferida =
    sessao && origem
      ? await conferirOperacaoAssinada(input.assinatura, {
          tipo: input.tipo,
          alvo: input.alvo,
          dados: input.dados,
          origem,
          empresaId: input.empresaId,
          sessaoId: sessao.sessaoId,
          agoraMs: Date.now(),
        })
      : null;
  if (!conferida) {
    return {
      ok: false,
      erro: MENSAGEM_COMPUTADOR_NAO_CONFIRMADO,
      codigo: CODIGO_COMPUTADOR,
    };
  }
  return {
    ok: true,
    cabecalhos: {
      ...cabecalhos,
      "x-ultrapdv-operacao": `${conferida.impressao}:${conferida.nonce}`,
    },
  };
}
