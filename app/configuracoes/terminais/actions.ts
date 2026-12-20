"use server";

import { revalidatePath } from "next/cache";

import { exigirEmpresaOperacionalOuRedirecionar } from "@/lib/assinatura/exigir-empresa-operacional";
import { mensagemErroCaixa, uuidCaixaValido } from "@/lib/caixa/valor";
import { exigirPermissaoNaAction } from "@/lib/permissoes/exigir-permissao";
import { rpcServidor, type RpcServidor } from "@/lib/supabase/rpc-servidor";
import { createClient } from "@/lib/supabase/server";
import { identificarTerminal } from "@/lib/terminais/servidor";
import { estruturaTerminaisAusente } from "@/lib/terminais/tipos";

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

/** Cadastra e já autoriza o computador de quem administra. */
export async function usarEsteComputador(input: {
  dispositivoId: string;
  conector: boolean;
}): Promise<ResultadoTerminal> {
  const sessao = await contexto();
  if ("ok" in sessao) {
    return sessao;
  }
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (String(data?.claims?.sub ?? "") !== sessao.usuarioId) {
    return { ok: false, erro: "Não autenticado." };
  }
  const saida = await identificarTerminal({
    usuarioId: sessao.usuarioId,
    empresaId: sessao.empresaId,
    claims: data?.claims as Record<string, unknown>,
    gestor: true,
    dispositivoId: input.dispositivoId,
    conector: input.conector === true,
    cadastrar: true,
  });
  if (!saida.terminalId) {
    return {
      ok: false,
      erro:
        saida.estado === "indisponivel"
          ? INDISPONIVEL
          : "Há muitos computadores aguardando autorização. Autorize ou desative os pendentes.",
    };
  }
  if (saida.estado === "ativo") {
    revalidatePath("/configuracoes/terminais");
    return { ok: true };
  }
  return executar("rpc_ativar_terminal", saida.terminalId);
}
