"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { exigirEmpresaOperacionalOuRedirecionar } from "@/lib/assinatura/exigir-empresa-operacional";
import { conferirSenha } from "@/lib/auth/conferir-senha";
import {
  MENSAGEM_CAIXA_TERMINAL_INDISPONIVEL,
  MENSAGEM_CONTROLE_CAIXA_ATIVADO,
  MENSAGEM_CONTROLE_CAIXA_BLOQUEIA_DESATIVAR,
} from "@/lib/caixa/mensagens";
import { buscarCaixaAbertoEmpresa } from "@/lib/caixa/sessao-aberta";
import { mensagemErroCaixa } from "@/lib/caixa/valor";
import { ErroPermissao } from "@/lib/permissoes/erro";
import {
  exigirPermissao,
  exigirPermissaoNaAction,
} from "@/lib/permissoes/exigir-permissao";
import { rpcServidor } from "@/lib/supabase/rpc-servidor";
import { createClient } from "@/lib/supabase/server";

type Resultado =
  | { ok: true; mensagem?: string }
  | { ok: false; erro: string };

function revalidarControleCaixa() {
  revalidatePath("/configuracoes/caixa");
  revalidatePath("/caixa");
  revalidatePath("/pdv");
  revalidatePath("/fiscal");
  revalidatePath("/fiscal/nfe/nova");
  revalidatePath("/fiscal/nfe", "layout");
}

export async function definirAbrirGavetaAposVendaDinheiro(input: {
  ativo: boolean;
}): Promise<Resultado> {
  const supabase = await createClient();
  const { data: claimsData, error: authError } = await supabase.auth.getClaims();
  const usuarioId = claimsData?.claims?.sub;

  if (authError || !usuarioId) {
    redirect("/login");
  }

  const { data: vinculo } = await supabase
    .from("usuarios_empresas")
    .select("empresa_id")
    .eq("usuario_id", String(usuarioId))
    .eq("principal", true)
    .eq("ativo", true)
    .maybeSingle();

  if (!vinculo) {
    redirect("/onboarding");
  }

  const empresaId = String(vinculo.empresa_id);
  await exigirEmpresaOperacionalOuRedirecionar(empresaId);

  try {
    await exigirPermissao({
      modulo: "configuracoes",
      acao: "editar_empresa",
    });
  } catch (error) {
    if (error instanceof ErroPermissao && error.status === 401) {
      redirect("/login");
    }
    if (error instanceof ErroPermissao) {
      return { ok: false, erro: error.message };
    }
    throw error;
  }

  const { error } = await rpcServidor(
    String(usuarioId),
    "rpc_definir_abrir_gaveta_apos_venda_dinheiro",
    { p_ativo: input.ativo === true }
  );

  if (error) {
    return {
      ok: false,
      erro: mensagemErroCaixa(
        error,
        "Não foi possível atualizar a abertura automática da gaveta."
      ),
    };
  }

  revalidarControleCaixa();
  return { ok: true };
}

/** As duas opções exigem a venda assinada pelo computador: desligar pede a senha. */
async function definirProtecao(
  nome: "rpc_definir_caixa_por_terminal" | "rpc_definir_venda_somente_pareado",
  input: { ativo: boolean; senha?: string },
  mensagens: { indisponivel: string; falha: string }
): Promise<Resultado> {
  const sessao = await exigirPermissaoNaAction({
    modulo: "configuracoes",
    acao: "editar_empresa",
  });
  if ("ok" in sessao) {
    return sessao;
  }
  await exigirEmpresaOperacionalOuRedirecionar(sessao.empresaId);

  const ativo = input.ativo === true;
  if (!ativo) {
    const senha = await conferirSenha(sessao.usuarioId, input.senha);
    if (!senha.ok) {
      return senha;
    }
  }
  const { error } = await rpcServidor(sessao.usuarioId, nome, { p_ativo: ativo });
  if (error) {
    return {
      ok: false,
      erro:
        error.code === "PGRST202"
          ? mensagens.indisponivel
          : mensagemErroCaixa(error, mensagens.falha),
    };
  }

  revalidarControleCaixa();
  return { ok: true };
}

export async function definirCaixaPorTerminal(input: {
  ativo: boolean;
  senha?: string;
}): Promise<Resultado> {
  return definirProtecao("rpc_definir_caixa_por_terminal", input, {
    indisponivel: MENSAGEM_CAIXA_TERMINAL_INDISPONIVEL,
    falha: "Não foi possível mudar a forma de usar o caixa.",
  });
}

export async function definirVendaSomentePareado(input: {
  ativo: boolean;
  senha?: string;
}): Promise<Resultado> {
  return definirProtecao("rpc_definir_venda_somente_pareado", input, {
    indisponivel: "Esta opção ainda não está disponível neste sistema.",
    falha: "Não foi possível mudar a proteção das vendas.",
  });
}

export async function definirControleCaixa(input: {
  ativo: boolean;
}): Promise<Resultado> {
  const supabase = await createClient();
  const { data: claimsData, error: authError } = await supabase.auth.getClaims();
  const usuarioId = claimsData?.claims?.sub;

  if (authError || !usuarioId) {
    redirect("/login");
  }

  const { data: vinculo } = await supabase
    .from("usuarios_empresas")
    .select("empresa_id")
    .eq("usuario_id", String(usuarioId))
    .eq("principal", true)
    .eq("ativo", true)
    .maybeSingle();

  if (!vinculo) {
    redirect("/onboarding");
  }

  const empresaId = String(vinculo.empresa_id);
  await exigirEmpresaOperacionalOuRedirecionar(empresaId);

  try {
    await exigirPermissao({
      modulo: "configuracoes",
      acao: "editar_empresa",
    });
  } catch (error) {
    if (error instanceof ErroPermissao && error.status === 401) {
      redirect("/login");
    }
    if (error instanceof ErroPermissao) {
      return { ok: false, erro: error.message };
    }
    throw error;
  }

  const ativo = input.ativo === true;

  if (!ativo) {
    const aberto = await buscarCaixaAbertoEmpresa(supabase, empresaId, {
      qualquer: true,
      semAviso: true,
    });
    if (aberto) {
      return { ok: false, erro: MENSAGEM_CONTROLE_CAIXA_BLOQUEIA_DESATIVAR };
    }
  }

  const { error } = await rpcServidor(String(usuarioId), "rpc_definir_controle_caixa", {
    p_ativo: ativo,
  });

  if (error) {
    const texto = String(error.message ?? "");
    if (/enquanto houver um Caixa aberto/i.test(texto)) {
      return { ok: false, erro: MENSAGEM_CONTROLE_CAIXA_BLOQUEIA_DESATIVAR };
    }
    return {
      ok: false,
      erro: mensagemErroCaixa(
        error,
        "Não foi possível atualizar o controle de Caixa."
      ),
    };
  }

  revalidarControleCaixa();

  if (ativo) {
    return { ok: true, mensagem: MENSAGEM_CONTROLE_CAIXA_ATIVADO };
  }

  return { ok: true };
}
