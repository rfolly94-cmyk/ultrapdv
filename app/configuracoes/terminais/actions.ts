"use server";

import { revalidatePath } from "next/cache";

import { exigirEmpresaOperacionalOuRedirecionar } from "@/lib/assinatura/exigir-empresa-operacional";
import { conferirSenha } from "@/lib/auth/conferir-senha";
import { mensagemErroCaixa, uuidCaixaValido } from "@/lib/caixa/valor";
import { exigirPermissaoNaAction } from "@/lib/permissoes/exigir-permissao";
import { ehUuid } from "@/lib/impressao/regras";
import { rpcServidor, type RpcServidor } from "@/lib/supabase/rpc-servidor";
import { createClient } from "@/lib/supabase/server";
import {
  criarDesafioTerminal,
  identificarTerminal,
  parearTerminal,
} from "@/lib/terminais/servidor";
import {
  estruturaTerminaisAusente,
  type PedidoConector,
  type ProvaDoConector,
} from "@/lib/terminais/tipos";

export type ResultadoTerminal = { ok: true } | { ok: false; erro: string };

const INDISPONIVEL =
  "A identificação dos terminais ainda não está disponível neste sistema.";

async function contexto() {
  const sessao = await exigirPermissaoNaAction({
    modulo: "configuracoes",
    acao: "editar_empresa",
  });
  if ("ok" in sessao) {
    return sessao;
  }
  await exigirEmpresaOperacionalOuRedirecionar(sessao.empresaId);
  return sessao;
}

async function executar(
  nome: RpcServidor,
  terminalId: string,
  args: Record<string, unknown> = {}
): Promise<ResultadoTerminal> {
  const sessao = await contexto();
  if ("ok" in sessao) {
    return sessao;
  }
  if (!uuidCaixaValido(terminalId)) {
    return { ok: false, erro: "Terminal não encontrado." };
  }
  const { error } = await rpcServidor(sessao.usuarioId, nome, {
    ...args,
    p_terminal_id: terminalId,
  });
  if (error) {
    return {
      ok: false,
      erro: estruturaTerminaisAusente(error)
        ? INDISPONIVEL
        : mensagemErroCaixa(error, "Não foi possível alterar o terminal."),
    };
  }
  revalidatePath("/configuracoes/terminais");
  return { ok: true };
}

export async function renomearTerminal(input: {
  terminalId: string;
  nome: string;
}) {
  return executar("rpc_renomear_terminal", input.terminalId, {
    p_nome: String(input.nome ?? ""),
  });
}

export async function ativarTerminal(input: { terminalId: string }) {
  return executar("rpc_ativar_terminal", input.terminalId);
}

export async function desativarTerminal(input: { terminalId: string }) {
  return executar("rpc_desativar_terminal", input.terminalId);
}

export async function substituirComputador(input: {
  terminalId: string;
  novoTerminalId: string;
}): Promise<ResultadoTerminal> {
  if (!uuidCaixaValido(input.novoTerminalId)) {
    return { ok: false, erro: "Escolha o novo computador." };
  }
  return executar("rpc_substituir_computador_terminal", input.terminalId, {
    p_novo_id: input.novoTerminalId,
  });
}

/** Único caminho que cadastra um computador sem o Connector. */
export async function cadastrarComputadorSemConector(input: {
  dispositivoId: string;
}): Promise<ResultadoTerminal> {
  const sessao = await contexto();
  if ("ok" in sessao) {
    return sessao;
  }
  if (sessao.perfil.trim().toLowerCase() !== "administrador") {
    return {
      ok: false,
      erro: "Somente o administrador da empresa pode cadastrar este computador.",
    };
  }
  const { data } = await (await createClient()).auth.getClaims();
  if (!ehUuid(input.dispositivoId) || data?.claims?.sub !== sessao.usuarioId) {
    return { ok: false, erro: "Não foi possível identificar este computador." };
  }
  const terminal = await identificarTerminal({
    usuarioId: sessao.usuarioId,
    empresaId: sessao.empresaId,
    claims: data.claims,
    gestor: true,
    dispositivoId: input.dispositivoId,
    conector: false,
    cadastrar: true,
  });
  if (!terminal.terminalId) {
    return { ok: false, erro: "Não foi possível cadastrar este computador agora." };
  }
  revalidatePath("/configuracoes/terminais");
  return { ok: true };
}

/**
 * Pareia o computador de quem administra. A primeira chamada devolve o pedido
 * para o Connector; a segunda traz a assinatura. O banco confere o administrador.
 * O pedido só sai com a senha, e sem ele não há pareamento.
 */
export async function parearEsteComputador(input: {
  senha?: string;
  prova?: ProvaDoConector;
}): Promise<
  { ok: true } | { ok: false; erro: string; pedido?: PedidoConector }
> {
  const sessao = await contexto();
  if ("ok" in sessao) {
    return sessao;
  }
  const quem = { usuarioId: sessao.usuarioId, empresaId: sessao.empresaId };
  if (!input.prova) {
    const senha = await conferirSenha(sessao.usuarioId, input.senha);
    if (!senha.ok) {
      return senha;
    }
    const desafio = await criarDesafioTerminal({ ...quem, finalidade: "parear" });
    return desafio.ok
      ? {
          ok: false,
          erro: "Confirme no UltraPDV Connector.",
          pedido: desafio.pedido,
        }
      : {
          ok: false,
          erro: estruturaTerminaisAusente({ code: desafio.codigo })
            ? INDISPONIVEL
            : desafio.erro,
        };
  }
  const saida = await parearTerminal({ ...quem, prova: input.prova });
  if (saida.ok) {
    revalidatePath("/configuracoes/terminais");
  }
  return saida;
}
