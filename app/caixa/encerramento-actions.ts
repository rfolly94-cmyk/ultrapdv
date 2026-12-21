"use server";

import { revalidatePath } from "next/cache";

import { exigirEmpresaOperacionalOuRedirecionar } from "@/lib/assinatura/exigir-empresa-operacional";
import { conferirSenha } from "@/lib/auth/conferir-senha";
import { exigirOperacaoCaixa } from "@/lib/caixa/acesso-operacao";
import {
  mapearConferenciaCaixa,
  mapearMeioConferenciaRpc,
} from "@/lib/caixa/conferencia";
import { consultarPixPendenteDoCaixa } from "@/lib/caixa/pix-pendente";
import { validarMotivoAdministrativo } from "@/lib/caixa/reabertura";
import type { ConferenciaCaixa, MeioConferenciaCaixa } from "@/lib/caixa/tipos";
import { mensagemErroCaixa, parseValorCaixa, uuidCaixaValido } from "@/lib/caixa/valor";
import { ErroPermissao } from "@/lib/permissoes/erro";
import { exigirPermissaoNaAction } from "@/lib/permissoes/exigir-permissao";
import { ErroEntitlement } from "@/lib/plataforma/entitlements/erro";
import { rpcServidor } from "@/lib/supabase/rpc-servidor";
import { executarComProva } from "@/lib/terminais/servidor";
import type { PedidoConector, ProvaDoConector } from "@/lib/terminais/tipos";

type Falha = { ok: false; erro: string; pedido?: PedidoConector };

const MENSAGEM_INDISPONIVEL =
  "O encerramento administrativo ainda não está disponível neste sistema.";

/** Administrador da empresa ativa, com permissão de fechar caixa. */
async function exigirAdministradorDoCaixa(origem: string) {
  const sessao = await exigirPermissaoNaAction({
    modulo: "configuracoes",
    acao: "editar_empresa",
  });
  if ("ok" in sessao) {
    return sessao;
  }
  await exigirEmpresaOperacionalOuRedirecionar(sessao.empresaId);
  try {
    await exigirOperacaoCaixa({ empresaId: sessao.empresaId, acao: "fechar", origem });
  } catch (error) {
    if (error instanceof ErroEntitlement || error instanceof ErroPermissao) {
      return { ok: false as const, erro: error.message };
    }
    throw error;
  }
  return sessao;
}

/** Conferência do caixa de outro operador. Não grava nada no caixa. */
export async function iniciarEncerramentoCaixa(input: {
  caixaId: string;
}): Promise<{ ok: true; conferencia: ConferenciaCaixa } | Falha> {
  const sessao = await exigirAdministradorDoCaixa("iniciarEncerramentoCaixa");
  if ("ok" in sessao) {
    return sessao;
  }
  if (!uuidCaixaValido(input.caixaId)) {
    return { ok: false, erro: "Caixa inválido." };
  }
  try {
    const { data, error } = await rpcServidor(
      sessao.usuarioId,
      "rpc_iniciar_encerramento_caixa",
      { p_caixa_id: input.caixaId }
    );
    if (error) {
      return {
        ok: false,
        erro:
          error.code === "PGRST202"
            ? MENSAGEM_INDISPONIVEL
            : mensagemErroCaixa(error, "Não foi possível iniciar a conferência."),
      };
    }
    const conferencia = mapearConferenciaCaixa(data);
    if (!conferencia || conferencia.caixa_id !== input.caixaId) {
      return { ok: false, erro: "Não foi possível iniciar a conferência." };
    }
    // PIX vencido sem resposta impede encerrar: busca o desfecho antes.
    await consultarPixPendenteDoCaixa(sessao.empresaId, input.caixaId);
    return { ok: true, conferencia };
  } catch (error) {
    return {
      ok: false,
      erro: mensagemErroCaixa(error, "Não foi possível iniciar a conferência."),
    };
  }
}

/**
 * Fecha o caixa independente de outro operador, com senha e motivo. Não lança
 * movimentos. O banco exige o computador do caixa, com prova assinada e sem
 * transação TEF ou PIX por resolver.
 */
export async function encerrarCaixaAdministrativo(input: {
  caixaId: string;
  versaoLivro: string;
  meios: Array<{ chave: string; valorInformado: string }>;
  motivo: string;
  senha: string;
  prova?: ProvaDoConector;
}): Promise<
  | {
      ok: true;
      dinheiroContado: number;
      dinheiroEsperado: number;
      diferenca: number;
      meios: MeioConferenciaCaixa[];
    }
  | Falha
> {
  const sessao = await exigirAdministradorDoCaixa("encerrarCaixaAdministrativo");
  if ("ok" in sessao) {
    return sessao;
  }
  if (!uuidCaixaValido(input.caixaId)) {
    return { ok: false, erro: "Caixa inválido." };
  }
  const motivo = validarMotivoAdministrativo(input.motivo);
  if (!motivo.ok) {
    return motivo;
  }
  const versao = String(input.versaoLivro ?? "").trim();
  if (!versao) {
    return { ok: false, erro: "Atualize a conferência antes de fechar." };
  }
  const meios: Array<{ chave: string; valor_informado: number }> = [];
  for (const item of input.meios ?? []) {
    const chave = String(item.chave ?? "").trim();
    const informado = parseValorCaixa(item.valorInformado);
    if (!chave || informado === null || informado < 0) {
      return { ok: false, erro: "Informe o valor conferido de todas as formas." };
    }
    meios.push({ chave, valor_informado: informado });
  }

  try {
    const senha = await conferirSenha(sessao.usuarioId, input.senha);
    if (!senha.ok) {
      return senha;
    }
    const { data, error, pedido } = await executarComProva({
      usuarioId: sessao.usuarioId,
      empresaId: sessao.empresaId,
      finalidade: "fechar",
      alvo: input.caixaId,
      prova: input.prova,
      executar: (desafio) =>
        rpcServidor(
          sessao.usuarioId,
          "rpc_encerrar_caixa_administrativo",
          {
            p_caixa_id: input.caixaId,
            p_versao_livro: versao,
            p_meios: meios,
            p_motivo: motivo.motivo,
          },
          desafio
        ),
    });
    if (error) {
      return {
        ok: false,
        erro:
          error.code === "PGRST202"
            ? MENSAGEM_INDISPONIVEL
            : mensagemErroCaixa(error, "Não foi possível encerrar o caixa."),
        pedido,
      };
    }

    const bruto = (data ?? {}) as Record<string, unknown>;
    const valor = (chave: string) => Math.round(Number(bruto[chave] ?? 0) * 100) / 100;
    revalidatePath("/caixa");
    revalidatePath("/pdv");
    revalidatePath("/fiscal");
    revalidatePath("/fiscal/nfe", "layout");
    return {
      ok: true,
      dinheiroContado: valor("dinheiro_contado"),
      dinheiroEsperado: valor("dinheiro_fisico_esperado"),
      diferenca: valor("diferenca"),
      meios: (Array.isArray(bruto.meios) ? bruto.meios : []).map((item) =>
        mapearMeioConferenciaRpc(item as Record<string, unknown>)
      ),
    };
  } catch (error) {
    return {
      ok: false,
      erro: mensagemErroCaixa(error, "Não foi possível encerrar o caixa."),
    };
  }
}
