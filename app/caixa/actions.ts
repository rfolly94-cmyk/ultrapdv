"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { exigirEmpresaOperacionalOuRedirecionar } from "@/lib/assinatura/exigir-empresa-operacional";
import { exigirOperacaoCaixa } from "@/lib/caixa/acesso-operacao";
import {
  conferenciaAbertaParaCliente,
  conferenciaBloqueadaParaUsuario,
  mapearConferenciaCaixa,
  mapearMeioConferenciaRpc,
  podeRevelarEsperadoCaixaCego,
} from "@/lib/caixa/conferencia";
import { carregarDetalheCaixa, carregarFechamentoCego } from "@/lib/caixa/carregar";
import { caixaVisivelParaUsuario } from "@/lib/caixa/historico";
import { recusarSessaoCaixaSeControleDesativado } from "@/lib/caixa/controle-servidor";
import {
  validarMotivoIntervencao,
  validarMotivoReabertura,
} from "@/lib/caixa/reabertura";
import type { ConferenciaCaixa, MeioConferenciaCaixa } from "@/lib/caixa/tipos";
import { mensagemErroCaixa, parseValorCaixa, uuidCaixaValido } from "@/lib/caixa/valor";
import { exigirPermissao } from "@/lib/permissoes/exigir-permissao";
import { ErroPermissao } from "@/lib/permissoes/erro";
import { temPermissao } from "@/lib/permissoes/tem-permissao";
import { ErroEntitlement } from "@/lib/plataforma/entitlements/erro";
import { rpcServidor } from "@/lib/supabase/rpc-servidor";
import {
  autorizarOperacao,
  recusaDoComputador,
} from "@/lib/terminais/autorizacao";
import type {
  AssinaturaOperacao,
  CODIGO_COMPUTADOR,
} from "@/lib/terminais/operacao";
import { createClient } from "@/lib/supabase/server";
import { executarComProva } from "@/lib/terminais/servidor";
import type { PedidoConector, ProvaDoConector } from "@/lib/terminais/tipos";

type ResultadoErro = { ok: false; erro: string };
type Resultado = { ok: true } | ResultadoErro;
type ResultadoComProva =
  | { ok: true }
  | (ResultadoErro & { pedido?: PedidoConector });

async function getContexto() {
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

  await exigirEmpresaOperacionalOuRedirecionar(String(vinculo.empresa_id));

  return {
    supabase,
    usuarioId: String(usuarioId),
    empresaId: String(vinculo.empresa_id),
    claims: claimsData.claims,
  };
}

function resultadoNegacao(error: unknown): ResultadoErro {
  if (error instanceof ErroPermissao && error.status === 401) {
    redirect("/login");
  }
  if (error instanceof ErroEntitlement || error instanceof ErroPermissao) {
    return { ok: false, erro: error.message };
  }
  throw error;
}

/** `prova`: assinatura do Connector, enviada só quando a chamada anterior devolveu `pedido`. */
export async function abrirCaixa(input: {
  saldoInicial: string;
  observacao?: string;
  prova?: ProvaDoConector;
}): Promise<ResultadoComProva> {
  try {
    const { supabase, usuarioId, empresaId } = await getContexto();

    try {
      await exigirOperacaoCaixa({
        empresaId,
        acao: "abrir",
        origem: "abrirCaixa",
      });
    } catch (error) {
      return resultadoNegacao(error);
    }

    const recusaControle = await recusarSessaoCaixaSeControleDesativado(
      supabase,
      empresaId
    );
    if (recusaControle) {
      return recusaControle;
    }

    const saldo = parseValorCaixa(input.saldoInicial);
    if (saldo === null) {
      return { ok: false, erro: "Informe o saldo inicial em dinheiro." };
    }
    if (saldo < 0) {
      return { ok: false, erro: "O saldo inicial não pode ser negativo." };
    }

    const abertura = {
      p_saldo_inicial: saldo,
      p_observacao: String(input.observacao ?? "").trim() || null,
    };
    const { error, pedido } = await executarComProva({
      usuarioId,
      empresaId,
      finalidade: "abrir",
      prova: input.prova,
      executar: (desafio) =>
        rpcServidor(usuarioId, "rpc_abrir_caixa", abertura, desafio),
    });

    if (error) {
      return {
        ok: false,
        erro: mensagemErroCaixa(error, "Não foi possível abrir o caixa."),
        pedido,
      };
    }

    revalidatePath("/caixa");
    revalidatePath("/pdv");
    revalidatePath("/fiscal");
    revalidatePath("/fiscal/nfe/nova");
    revalidatePath("/fiscal/nfe", "layout");
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      erro: mensagemErroCaixa(error, "Não foi possível abrir o caixa."),
    };
  }
}

export async function movimentarCaixa(input: {
  caixaId: string;
  tipo: "suprimento" | "sangria";
  valor: string;
  motivo: string;
  observacao?: string;
  /** Uma por confirmação: repetir o envio não lança de novo. */
  chave: string;
  prova?: ProvaDoConector;
}): Promise<ResultadoComProva> {
  try {
    const { supabase, usuarioId, empresaId } = await getContexto();

    let podeRevelarEsperadoCego = false;
    try {
      const sessao = await exigirOperacaoCaixa({
        empresaId,
        acao: "movimentar",
        origem: "movimentarCaixa",
      });
      podeRevelarEsperadoCego = podeRevelarEsperadoCaixaCego(sessao.permissoes);
    } catch (error) {
      return resultadoNegacao(error);
    }

    const recusaControle = await recusarSessaoCaixaSeControleDesativado(
      supabase,
      empresaId
    );
    if (recusaControle) {
      return recusaControle;
    }

    if (!uuidCaixaValido(input.caixaId)) {
      return { ok: false, erro: "Caixa inválido." };
    }
    if (!uuidCaixaValido(input.chave)) {
      return { ok: false, erro: "Atualize a página e tente novamente." };
    }

    const valor = parseValorCaixa(input.valor);
    if (valor === null || valor <= 0) {
      return { ok: false, erro: "Informe um valor maior que zero." };
    }

    const motivo = String(input.motivo ?? "").trim();
    if (motivo.length < 3) {
      return { ok: false, erro: "Informe o motivo com pelo menos 3 caracteres." };
    }

    const movimento = {
      p_caixa_id: input.caixaId,
      p_tipo: input.tipo,
      p_valor: valor,
      p_motivo: motivo,
      p_observacao: String(input.observacao ?? "").trim() || null,
      p_chave_idempotencia: input.chave,
    };
    const { error, pedido } = await executarComProva({
      usuarioId,
      empresaId,
      finalidade: "movimentar",
      alvo: input.caixaId,
      prova: input.prova,
      executar: (desafio) =>
        rpcServidor(usuarioId, "rpc_movimentar_caixa", movimento, desafio),
    });

    if (error) {
      // No fechamento cego, a recusa não pode revelar o saldo esperado.
      if (
        /Sangria maior que o saldo/i.test(String(error.message ?? "")) &&
        !podeRevelarEsperadoCego &&
        (await carregarFechamentoCego(supabase, empresaId))
      ) {
        return { ok: false, erro: "Sangria maior que o dinheiro disponível no caixa." };
      }
      return {
        ok: false,
        erro: mensagemErroCaixa(
          error.message,
          input.tipo === "sangria"
            ? "Não foi possível registrar a sangria."
            : "Não foi possível registrar o suprimento."
        ),
        pedido,
      };
    }

    revalidatePath("/caixa");
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      erro: mensagemErroCaixa(error, "Não foi possível registrar a movimentação."),
    };
  }
}

function numeroJson(valor: unknown) {
  const n = Number(valor ?? 0);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

export async function iniciarFechamentoCaixa(input: {
  caixaId: string;
}): Promise<
  { ok: true; conferencia: ConferenciaCaixa } | { ok: false; erro: string }
> {
  try {
    const { supabase, usuarioId, empresaId } = await getContexto();
    let podeRevelarEsperadoCego = false;

    try {
      const sessao =       await exigirOperacaoCaixa({
        empresaId,
        acao: "fechar",
        origem: "iniciarFechamentoCaixa",
      });
      podeRevelarEsperadoCego = podeRevelarEsperadoCaixaCego(sessao.permissoes);
    } catch (error) {
      return resultadoNegacao(error);
    }

    if (!uuidCaixaValido(input.caixaId)) {
      return { ok: false, erro: "Caixa inválido." };
    }

    const [cegoEmpresa, rpc] = await Promise.all([
      carregarFechamentoCego(supabase, empresaId),
      rpcServidor(usuarioId, "rpc_iniciar_fechamento_caixa", {
        p_caixa_id: input.caixaId,
      }),
    ]);

    if (rpc.error) {
      return {
        ok: false,
        erro: mensagemErroCaixa(rpc.error, "Não foi possível iniciar a conferência."),
      };
    }

    const conferencia = mapearConferenciaCaixa(rpc.data);
    if (!conferencia || conferencia.caixa_id !== input.caixaId) {
      return { ok: false, erro: "Não foi possível iniciar a conferência." };
    }

    const conferenciaCliente = conferenciaAbertaParaCliente({
      conferencia,
      fechamentoCegoEmpresa: cegoEmpresa,
    });
    if (
      conferenciaBloqueadaParaUsuario({
        conferencia: conferenciaCliente,
        podeRevelarEsperado: podeRevelarEsperadoCego,
      })
    ) {
      return { ok: false, erro: "Não foi possível iniciar a conferência." };
    }

    return {
      ok: true,
      conferencia: conferenciaCliente,
    };
  } catch (error) {
    return {
      ok: false,
      erro: mensagemErroCaixa(error, "Não foi possível iniciar a conferência."),
    };
  }
}

export async function confirmarFechamentoCaixa(input: {
  caixaId: string;
  versaoLivro: string;
  meios: Array<{ chave: string; valorInformado: string }>;
  observacao?: string;
  prova?: ProvaDoConector;
  /** Só o administrador: fecha com transação pendente ou sem a consulta assinada. */
  justificativa?: string;
}): Promise<
  | {
      ok: true;
      dinheiroContado: number;
      dinheiroEsperado: number;
      diferenca: number;
      meios: MeioConferenciaCaixa[];
    }
  | {
      ok: false;
      erro: string;
      exigeJustificativa?: boolean;
      pedido?: PedidoConector;
    }
> {
  try {
    const { usuarioId, empresaId } = await getContexto();
    let gestor = false;

    try {
      const sessao = await exigirOperacaoCaixa({
        empresaId,
        acao: "fechar",
        origem: "confirmarFechamentoCaixa",
      });
      gestor = temPermissao(sessao.permissoes, "configuracoes", "editar_empresa");
    } catch (error) {
      return resultadoNegacao(error);
    }

    if (!uuidCaixaValido(input.caixaId)) {
      return { ok: false, erro: "Caixa inválido." };
    }

    const versao = String(input.versaoLivro ?? "").trim();
    if (!versao) {
      return { ok: false, erro: "Atualize a conferência antes de fechar." };
    }

    const meios: Array<{ chave: string; valor_informado: number }> = [];
    for (const item of input.meios ?? []) {
      const chave = String(item.chave ?? "").trim();
      const informado = parseValorCaixa(item.valorInformado);
      if (!chave) {
        return { ok: false, erro: "Informe o valor conferido de todas as formas." };
      }
      if (informado === null) {
        return { ok: false, erro: "Informe o valor conferido de todas as formas." };
      }
      if (informado < 0) {
        return { ok: false, erro: "O valor informado não pode ser negativo." };
      }
      meios.push({ chave, valor_informado: informado });
    }

    if (gestor && input.justificativa !== undefined) {
      const motivo = validarMotivoIntervencao(input.justificativa);
      if (!motivo.ok) {
        return { ok: false, erro: motivo.erro, exigeJustificativa: true };
      }
      const registro = await rpcServidor(usuarioId, "rpc_intervir_caixa", {
        p_caixa_id: input.caixaId,
        p_tipo: "fechamento_excepcional",
        p_motivo: motivo.motivo,
      });
      if (registro.error) {
        return {
          ok: false,
          erro: mensagemErroCaixa(registro.error, "Não foi possível fechar o caixa."),
        };
      }
    }

    const fechamento = {
      p_caixa_id: input.caixaId,
      p_versao_livro: versao,
      p_meios: meios,
      p_observacao: String(input.observacao ?? "").trim() || null,
    };
    const { data, error, pedido } = await executarComProva({
      usuarioId,
      empresaId,
      finalidade: "fechar",
      alvo: input.caixaId,
      prova: input.prova,
      executar: (desafio) =>
        rpcServidor(
          usuarioId,
          "rpc_confirmar_fechamento_caixa",
          fechamento,
          desafio
        ),
    });

    if (error) {
      return {
        ok: false,
        erro: mensagemErroCaixa(error, "Não foi possível fechar o caixa."),
        // UP001: sem prova do computador. UP002: transação pendente.
        exigeJustificativa: gestor && /^UP00[12]$/.test(error.code ?? ""),
        pedido,
      };
    }

    const bruto = (data ?? {}) as Record<string, unknown>;
    const meiosBrutos = Array.isArray(bruto.meios) ? bruto.meios : [];

    revalidatePath("/caixa");
    revalidatePath("/pdv");
    revalidatePath("/fiscal");
    revalidatePath("/fiscal/nfe", "layout");
    return {
      ok: true,
      dinheiroContado: numeroJson(bruto.dinheiro_contado),
      dinheiroEsperado: numeroJson(bruto.dinheiro_fisico_esperado),
      diferenca: numeroJson(bruto.diferenca),
      meios: meiosBrutos
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
        .map(mapearMeioConferenciaRpc),
    };
  } catch (error) {
    return {
      ok: false,
      erro: mensagemErroCaixa(error, "Não foi possível fechar o caixa."),
    };
  }
}

export async function definirFechamentoCaixaCego(input: {
  habilitado: boolean;
}): Promise<Resultado> {
  try {
    const { usuarioId, empresaId } = await getContexto();

    try {
      await exigirOperacaoCaixa({
        empresaId,
        acao: "acessar",
        origem: "definirFechamentoCaixaCego",
      });
      await exigirPermissao({
        modulo: "configuracoes",
        acao: "editar_empresa",
      });
    } catch (error) {
      return resultadoNegacao(error);
    }

    const { error } = await rpcServidor(usuarioId, "rpc_definir_fechamento_caixa_cego", {
      p_habilitado: Boolean(input.habilitado),
    });

    if (error) {
      return {
        ok: false,
        erro: mensagemErroCaixa(
          error,
          "Não foi possível atualizar o fechamento cego."
        ),
      };
    }

    revalidatePath("/caixa");
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      erro: mensagemErroCaixa(
        error,
        "Não foi possível atualizar o fechamento cego."
      ),
    };
  }
}

export async function carregarResumoCaixa(caixaId: string) {
  try {
    const { empresaId, usuarioId } = await getContexto();
    let podeRevelarEsperadoCego = false;
    let gestor = false;

    try {
      const sessao = await exigirOperacaoCaixa({
        empresaId,
        acao: "acessar",
        origem: "carregarResumoCaixa",
      });
      podeRevelarEsperadoCego = podeRevelarEsperadoCaixaCego(sessao.permissoes);
      gestor = temPermissao(sessao.permissoes, "configuracoes", "editar_empresa");
    } catch (error) {
      if (error instanceof ErroPermissao && error.status === 401) {
        redirect("/login");
      }
      return {
        ok: false as const,
        erro:
          error instanceof Error
            ? error.message
            : "Sem permissão para ver o caixa.",
      };
    }

    if (!uuidCaixaValido(caixaId)) {
      return { ok: false as const, erro: "Caixa inválido." };
    }

    const detalhe = await carregarDetalheCaixa({
      empresaId,
      caixaId,
      podeRevelarEsperadoCego,
    });
    if (
      !detalhe ||
      !caixaVisivelParaUsuario({
        caixa: {
          por_terminal: detalhe.por_terminal,
          usuario_abertura_id: detalhe.usuario_abertura_id,
        },
        usuarioId,
        gestor,
      })
    ) {
      return { ok: false as const, erro: "Caixa não encontrado." };
    }

    return { ok: true as const, caixa: detalhe };
  } catch (error) {
    return {
      ok: false as const,
      erro: mensagemErroCaixa(error, "Não foi possível carregar o resumo."),
    };
  }
}

export async function reabrirCaixa(input: {
  caixaId: string;
  motivo: string;
  prova?: ProvaDoConector;
}): Promise<ResultadoComProva> {
  try {
    const { supabase, usuarioId, empresaId } = await getContexto();
    let gestor = false;

    try {
      const sessao = await exigirOperacaoCaixa({
        empresaId,
        acao: "reabrir",
        origem: "reabrirCaixa",
      });
      gestor = temPermissao(sessao.permissoes, "configuracoes", "editar_empresa");
    } catch (error) {
      return resultadoNegacao(error);
    }

    const recusaControle = await recusarSessaoCaixaSeControleDesativado(
      supabase,
      empresaId
    );
    if (recusaControle) {
      return recusaControle;
    }

    if (!uuidCaixaValido(input.caixaId)) {
      return { ok: false, erro: "Caixa inválido." };
    }

    const motivo = validarMotivoReabertura(input.motivo);
    if (!motivo.ok) {
      return { ok: false, erro: motivo.erro };
    }

    const reabrir = (desafio?: string) =>
      rpcServidor(
        usuarioId,
        "rpc_reabrir_caixa",
        { p_caixa_id: input.caixaId, p_motivo: motivo.motivo },
        desafio
      );
    const tentativa = await executarComProva({
      usuarioId,
      empresaId,
      finalidade: "reabrir",
      alvo: input.caixaId,
      prova: input.prova,
      executar: reabrir,
    });
    let error = tentativa.error;

    // Reabrir o caixa de outra pessoa, ou em computador sem pareamento, é uma
    // intervenção do administrador, com o mesmo motivo.
    if (
      gestor &&
      error &&
      (tentativa.semTerminal || /^Este caixa é de outro/.test(error.message))
    ) {
      const registro = await rpcServidor(usuarioId, "rpc_intervir_caixa", {
        p_caixa_id: input.caixaId,
        p_tipo: "intervencao",
        p_motivo: motivo.motivo,
      });
      error = registro.error ?? (await reabrir()).error;
    }

    if (error) {
      return {
        ok: false,
        erro: mensagemErroCaixa(error, "Não foi possível reabrir o caixa."),
        pedido: tentativa.pedido,
      };
    }

    revalidatePath("/caixa");
    revalidatePath("/pdv");
    revalidatePath("/fiscal");
    revalidatePath("/fiscal/nfe/nova");
    revalidatePath("/fiscal/nfe", "layout");
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      erro: mensagemErroCaixa(error, "Não foi possível reabrir o caixa."),
    };
  }
}

/** Permite ao administrador, por 30 minutos, operar o caixa de outra pessoa. */
export async function intervirCaixa(input: {
  caixaId: string;
  motivo: string;
}): Promise<Resultado> {
  try {
    const { usuarioId, empresaId } = await getContexto();

    try {
      await exigirOperacaoCaixa({
        empresaId,
        acao: "acessar",
        origem: "intervirCaixa",
      });
      await exigirPermissao({
        modulo: "configuracoes",
        acao: "editar_empresa",
      });
    } catch (error) {
      return resultadoNegacao(error);
    }

    if (!uuidCaixaValido(input.caixaId)) {
      return { ok: false, erro: "Caixa inválido." };
    }
    const motivo = validarMotivoIntervencao(input.motivo);
    if (!motivo.ok) {
      return motivo;
    }

    const { error } = await rpcServidor(usuarioId, "rpc_intervir_caixa", {
      p_caixa_id: input.caixaId,
      p_tipo: "intervencao",
      p_motivo: motivo.motivo,
    });
    if (error) {
      return {
        ok: false,
        erro: mensagemErroCaixa(error, "Não foi possível registrar a intervenção."),
      };
    }

    revalidatePath("/caixa");
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      erro: mensagemErroCaixa(error, "Não foi possível registrar a intervenção."),
    };
  }
}

/** Confirma que o valor de uma venda cancelada foi devolvido ao cliente. */
export async function registrarDevolucaoVenda(input: {
  devolucaoId: string;
  /** Do computador, sobre os demais campos. */
  assinatura?: AssinaturaOperacao;
}): Promise<
  { ok: true } | (ResultadoErro & { codigo?: typeof CODIGO_COMPUTADOR })
> {
  try {
    const { usuarioId, empresaId, claims } = await getContexto();

    try {
      await exigirOperacaoCaixa({
        empresaId,
        acao: "movimentar",
        origem: "registrarDevolucaoVenda",
      });
    } catch (error) {
      return resultadoNegacao(error);
    }

    if (!uuidCaixaValido(input.devolucaoId)) {
      return { ok: false, erro: "Devolução inválida." };
    }

    const { assinatura, ...dadosAssinados } = input;
    const autorizacao = await autorizarOperacao({
      claims,
      empresaId,
      tipo: "devolver",
      alvo: input.devolucaoId,
      dados: dadosAssinados,
      assinatura,
    });
    if (!autorizacao.ok) {
      return autorizacao;
    }

    const { error } = await rpcServidor(
      usuarioId,
      "rpc_registrar_devolucao_venda",
      { p_devolucao_id: input.devolucaoId },
      autorizacao.cabecalhos
    );

    if (error) {
      return {
        ok: false,
        erro: mensagemErroCaixa(error.message, "Não foi possível registrar a devolução."),
        codigo: recusaDoComputador(error),
      };
    }

    revalidatePath("/caixa");
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      erro: mensagemErroCaixa(error, "Não foi possível registrar a devolução."),
    };
  }
}
