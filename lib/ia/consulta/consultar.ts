import { idsCaixasVisiveis } from "@/lib/caixa/visibilidade-servidor";
import { temPermissao } from "@/lib/permissoes/tem-permissao";
import {
  MENSAGEM_PAGAMENTOS_OCULTOS_CEGO,
  inicioOcultoPeloFechamentoCego,
  ocultaPeloFechamentoCego,
} from "@/lib/caixa/cego-pagamentos";
import { autorizarFerramentaIa, recusaFerramentaIa } from "../permissoes";
import { argumentosTentaramEmpresaId } from "../ferramentas/args";
import type { ContextoFerramentaIa } from "../ferramentas/contexto";
import {
  MENSAGEM_IA_FALHA_CONSULTA,
  type ResultadoFerramentaIa,
} from "../tipos";
import { fonteConsultaIa } from "./catalogo";
import { criarCarregadorConsulta } from "./carregar";
import { executarConsultaDados, type CarregarFonteConsulta } from "./executar";
import { registrarObservabilidadeConsulta } from "./observabilidade";
import { validarConsultaDados } from "./validar";

/** Caixas e movimentos: só os que este usuário vê na tela do Caixa. */
async function carregadorDosCaixasVisiveis(
  ctx: ContextoFerramentaIa,
  fontes: Set<string>,
  carregar: CarregarFonteConsulta
): Promise<CarregarFonteConsulta> {
  if (
    (!fontes.has("caixas") && !fontes.has("caixa_movimentacoes")) ||
    temPermissao(ctx.permissoes, "configuracoes", "editar_empresa")
  ) {
    return carregar;
  }
  const visiveis = await idsCaixasVisiveis(ctx.empresaId, ctx.usuarioId);
  return async (params) => {
    const linhas = await carregar(params);
    const coluna =
      params.fonte.nome === "caixas"
        ? "id"
        : params.fonte.nome === "caixa_movimentacoes"
          ? "caixa_id"
          : null;
    return coluna ? linhas.filter((linha) => visiveis.has(String(linha[coluna]))) : linhas;
  };
}

/** Pagamentos e recebimentos por forma não incluem o caixa aberto no fechamento cego. */
async function carregadorSemCaixaCego(
  ctx: ContextoFerramentaIa,
  fontes: Set<string>,
  aoOcultar: () => void
): Promise<CarregarFonteConsulta> {
  const carregar = criarCarregadorConsulta(ctx.supabase);
  if (!fontes.has("pagamentos") && !fontes.has("recebimentos")) {
    return carregar;
  }
  const inicioOculto = await inicioOcultoPeloFechamentoCego({
    supabase: ctx.supabase,
    empresaId: ctx.empresaId,
    permissoes: ctx.permissoes,
  });
  if (!inicioOculto) {
    return carregar;
  }

  const { data, error } = await ctx.supabase
    .from("vendas")
    .select("id")
    .eq("empresa_id", ctx.empresaId)
    .or(
      `finalizada_at.gte.${inicioOculto.toISOString()},created_at.gte.${inicioOculto.toISOString()}`
    )
    .limit(5000);
  if (error) {
    throw new Error(error.message);
  }
  const vendasOcultas = new Set((data ?? []).map((venda) => String(venda.id)));

  return async (params) => {
    const linhas = await carregar(params);
    const visiveis = linhas.filter((linha) => {
      if (params.fonte.nome === "pagamentos") {
        return !vendasOcultas.has(String(linha.venda_id));
      }
      if (params.fonte.nome === "recebimentos") {
        return !ocultaPeloFechamentoCego(String(linha.created_at ?? ""), inicioOculto);
      }
      return true;
    });
    if (visiveis.length < linhas.length) {
      aoOcultar();
    }
    return visiveis;
  };
}

export async function consultarDadosIa(
  ctx: ContextoFerramentaIa,
  args: Record<string, unknown>
): Promise<ResultadoFerramentaIa> {
  if (argumentosTentaramEmpresaId(args)) {
    registrarObservabilidadeConsulta({
      empresaId: ctx.empresaId,
      usuarioId: ctx.usuarioId,
      ok: false,
      error: "empresa_id_nao_permitido",
      fontes: [],
      duracaoMs: 0,
      rowCount: 0,
    });
    return {
      ok: false,
      ferramenta: "consultar_dados",
      erro: "A empresa ativa vem da sessão. Não envie empresa_id.",
      codigo: "argumentos_invalidos",
      dados: {
        ok: false,
        error: "empresa_id_nao_permitido",
        details: "A empresa ativa vem da sessão autenticada. Não envie empresa_id.",
      },
    };
  }

  const validada = validarConsultaDados(args);
  if (!validada.ok) {
    registrarObservabilidadeConsulta({
      empresaId: ctx.empresaId,
      usuarioId: ctx.usuarioId,
      ok: false,
      error: validada.error,
      fontes: [],
      duracaoMs: 0,
      rowCount: 0,
    });
    return {
      ok: false,
      ferramenta: "consultar_dados",
      erro: validada.details,
      codigo: "argumentos_invalidos",
      dados: validada,
    };
  }

  const fontes = new Set<string>([validada.consulta.source, ...validada.consulta.relations.map((nome) => {
    const fonte = fonteConsultaIa(validada.consulta.source);
    const relacao = fonte?.relacoes.find((item) => item.nome === nome);
    return relacao?.fonteAlvo ?? "";
  }).filter(Boolean)]);

  for (const nome of fontes) {
    const def = fonteConsultaIa(nome);
    if (!def?.recurso) {
      continue;
    }
    const auth = await autorizarFerramentaIa({
      empresaId: ctx.empresaId,
      permissoes: ctx.permissoes,
      recurso: def.recurso,
      acao: def.acao,
    });
    if (!auth.ok) {
      return recusaFerramentaIa("consultar_dados", auth);
    }
  }

  const inicio = Date.now();
  let ocultou = false;
  try {
    const resultado = await executarConsultaDados({
      consulta: validada.consulta,
      empresaId: ctx.empresaId,
      carregar: await carregadorDosCaixasVisiveis(
        ctx,
        fontes,
        await carregadorSemCaixaCego(ctx, fontes, () => {
          ocultou = true;
        })
      ),
    });
    if (ocultou && resultado.ok) {
      resultado.avisos.push(MENSAGEM_PAGAMENTOS_OCULTOS_CEGO);
    }
    registrarObservabilidadeConsulta({
      empresaId: ctx.empresaId,
      usuarioId: ctx.usuarioId,
      ok: resultado.ok,
      error: resultado.ok ? null : resultado.error,
      fontes: resultado.ok ? resultado.fontes : [...fontes],
      duracaoMs: resultado.ok ? resultado.duracaoMs : Date.now() - inicio,
      rowCount: resultado.ok ? resultado.rowCount : 0,
      querySummary: resultado.ok ? resultado.querySummary : undefined,
    });
    if (!resultado.ok) {
      return {
        ok: false,
        ferramenta: "consultar_dados",
        erro: resultado.details,
        codigo: resultado.error === "timeout" ? "falha" : "argumentos_invalidos",
        dados: resultado,
      };
    }
    return {
      ok: true,
      ferramenta: "consultar_dados",
      dados: resultado,
    };
  } catch {
    registrarObservabilidadeConsulta({
      empresaId: ctx.empresaId,
      usuarioId: ctx.usuarioId,
      ok: false,
      error: "falha",
      fontes: [...fontes],
      duracaoMs: Date.now() - inicio,
      rowCount: 0,
    });
    return {
      ok: false,
      ferramenta: "consultar_dados",
      erro: MENSAGEM_IA_FALHA_CONSULTA,
      codigo: "falha",
    };
  }
}
