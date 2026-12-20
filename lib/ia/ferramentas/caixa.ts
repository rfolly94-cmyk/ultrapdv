import { carregarPainelCaixa } from "@/lib/caixa/carregar";
import { podeRevelarEsperadoCaixaCego } from "@/lib/caixa/conferencia";

import { autorizarFerramentaIa, recusaFerramentaIa } from "../permissoes";
import { hrefCaixaAssistente } from "../rotas";
import { arredondarMoeda } from "../periodo";
import {
  MENSAGEM_IA_FALHA_CONSULTA,
  type NomeFerramentaIa,
  type ResultadoFerramentaIa,
} from "../tipos";
import type { ContextoFerramentaIa } from "./contexto";

/** Nulo = oculto pelo fechamento cego. Nunca vira zero, que seria um valor falso. */
function moedaOuOculto(valor: number | null) {
  return valor == null ? null : arredondarMoeda(valor);
}

export async function consultarCaixaIa(
  ctx: ContextoFerramentaIa
): Promise<ResultadoFerramentaIa> {
  const auth = await autorizarFerramentaIa({
    empresaId: ctx.empresaId,
    permissoes: ctx.permissoes,
    recurso: "caixa",
    acao: "acessar",
  });
  if (!auth.ok) {
    return recusaFerramentaIa("consultar_caixa", auth);
  }
  try {
    const painel = await carregarPainelCaixa(ctx.empresaId, {
      podeRevelarEsperadoCego: podeRevelarEsperadoCaixaCego(ctx.permissoes),
      usuarioId: ctx.usuarioId,
    });
    const atual = painel.atual;
    if (!atual) {
      return {
        ok: true,
        ferramenta: "consultar_caixa",
        dados: {
          aberto: false,
          mensagem: painel.totalAbertos
            ? `Você não tem caixa aberto neste computador. Caixas abertos em outros terminais da empresa: ${painel.totalAbertos}.`
            : "Não há caixa aberto.",
        },
        acoes: [{ type: "navigate", label: "Abrir caixa", href: hrefCaixaAssistente() }],
      };
    }
    const movimentos = atual.movimentos.slice(-8).map((item) => ({
      tipo: item.tipo,
      entrada: item.valores_ocultos ? null : arredondarMoeda(item.entrada),
      saida: item.valores_ocultos ? null : arredondarMoeda(item.saida),
      descricao: item.descricao,
    }));
    return {
      ok: true,
      ferramenta: "consultar_caixa",
      dados: {
        aberto: atual.status === "aberto",
        numero: atual.numero,
        abertoEm: atual.aberto_em,
        saldoInicial: arredondarMoeda(atual.saldoInicial),
        saldoAtual: moedaOuOculto(atual.saldoAtual),
        entradas: moedaOuOculto(atual.entradas),
        saidas: moedaOuOculto(atual.saidas),
        sangrias: arredondarMoeda(atual.sangrias),
        suprimentos: arredondarMoeda(atual.suprimentos),
        vendasTotal: moedaOuOculto(atual.vendasTotal),
        fechamentoCego: painel.fechamentoCego,
        movimentos,
      },
      acoes: [{ type: "navigate", label: "Abrir caixa", href: hrefCaixaAssistente() }],
    };
  } catch {
    return {
      ok: false,
      ferramenta: "consultar_caixa",
      erro: MENSAGEM_IA_FALHA_CONSULTA,
      codigo: "falha",
    };
  }
}

function comNomeCaixa(
  ferramenta: NomeFerramentaIa,
  resultado: ResultadoFerramentaIa
): ResultadoFerramentaIa {
  return { ...resultado, ferramenta };
}

export async function consultarStatusCaixaIa(ctx: ContextoFerramentaIa) {
  const resultado = await consultarCaixaIa(ctx);
  if (!resultado.ok) {
    return comNomeCaixa("consultar_status_caixa", resultado);
  }
  return {
    ...resultado,
    ferramenta: "consultar_status_caixa" as const,
    dados: {
      aberto: resultado.dados?.aberto ?? false,
      mensagem: resultado.dados?.mensagem,
      numero: resultado.dados?.numero,
    },
  };
}

export async function consultarCaixaAtualIa(ctx: ContextoFerramentaIa) {
  return comNomeCaixa("consultar_caixa_atual", await consultarCaixaIa(ctx));
}

export async function consultarMovimentosCaixaIa(ctx: ContextoFerramentaIa) {
  const resultado = await consultarCaixaIa(ctx);
  if (!resultado.ok) {
    return comNomeCaixa("consultar_movimentos_caixa", resultado);
  }
  return {
    ...resultado,
    ferramenta: "consultar_movimentos_caixa" as const,
    dados: {
      aberto: resultado.dados?.aberto,
      movimentos: resultado.dados?.movimentos ?? [],
    },
  };
}

export async function consultarResumoCaixaIa(ctx: ContextoFerramentaIa) {
  return comNomeCaixa("consultar_resumo_caixa", await consultarCaixaIa(ctx));
}
