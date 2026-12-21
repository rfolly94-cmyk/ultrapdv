import { NextResponse } from "next/server";

import { exigirOperacaoCaixa } from "@/lib/caixa/acesso-operacao";
import { carregarHistoricoCaixas } from "@/lib/caixa/carregar";
import { podeRevelarEsperadoCaixaCego } from "@/lib/caixa/conferencia";
import {
  consolidarCaixas,
  lerFiltrosHistoricoCaixa,
  nomeArquivoConsolidadoCaixas,
} from "@/lib/caixa/historico";
import { linhasRelatorioConsolidadoCaixas } from "@/lib/caixa/relatorio";
import { carregarEmpresaRelatorioCaixa } from "@/lib/caixa/relatorio-servidor";
import { buscarVinculoEmpresaAtiva } from "@/lib/empresa/empresa-ativa";
import { colunasPapel } from "@/lib/impressao/dimensoes-papel";
import { gerarPdfSimples } from "@/lib/impressao/pdf-simples";
import { ehPapelImpressao } from "@/lib/impressao/regras";
import { respostaPdf } from "@/lib/impressao/resposta-pdf";
import { ErroPermissao } from "@/lib/permissoes/erro";
import { temPermissao } from "@/lib/permissoes/tem-permissao";
import { ErroEntitlement } from "@/lib/plataforma/entitlements/erro";
import { obterClaimsSessao } from "@/lib/supabase/claims";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function jsonErro(erro: string, status: number) {
  return NextResponse.json({ erro }, { status });
}

/**
 * PDF do consolidado de caixas. A empresa vem da sessão; os filtros da URL só
 * restringem a consulta, sempre dentro da empresa ativa. Só o administrador.
 */
export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: claimsData, error } = await obterClaimsSessao(supabase);
  const usuarioId = claimsData?.claims?.sub;

  if (error || !usuarioId) {
    return jsonErro("Não autenticado.", 401);
  }

  const { data: vinculo } = await buscarVinculoEmpresaAtiva<{
    empresa_id: string;
  }>(supabase, usuarioId, "empresa_id");

  if (!vinculo) {
    return jsonErro("Empresa ativa não encontrada.", 403);
  }

  const empresaId = String(vinculo.empresa_id);
  let podeRevelarEsperadoCego = false;

  try {
    const sessao = await exigirOperacaoCaixa({
      empresaId,
      acao: "acessar",
      origem: "GET /api/impressao/caixa/consolidado",
    });
    if (!temPermissao(sessao.permissoes, "configuracoes", "editar_empresa")) {
      return jsonErro("Só o administrador da empresa imprime o consolidado.", 403);
    }
    podeRevelarEsperadoCego = podeRevelarEsperadoCaixaCego(sessao.permissoes);
  } catch (negacao) {
    if (negacao instanceof ErroPermissao && negacao.status === 401) {
      return jsonErro("Não autenticado.", 401);
    }
    if (negacao instanceof ErroEntitlement || negacao instanceof ErroPermissao) {
      return jsonErro(negacao.message, 403);
    }
    throw negacao;
  }

  const url = new URL(request.url);
  const filtros = lerFiltrosHistoricoCaixa(Object.fromEntries(url.searchParams));
  const [historico, empresa] = await Promise.all([
    carregarHistoricoCaixas(empresaId, filtros, {
      usuarioId: String(usuarioId),
      gestor: true,
      podeRevelarEsperadoCego,
    }),
    carregarEmpresaRelatorioCaixa({ supabase, empresaId }),
  ]);

  if (!empresa) {
    return jsonErro("Empresa ativa não encontrada.", 403);
  }

  const papelParam = url.searchParams.get("papel");
  const papel = ehPapelImpressao(papelParam) ? papelParam : "a4";
  const baixar = url.searchParams.get("download") === "1";
  const pdf = gerarPdfSimples({
    papel,
    linhas: linhasRelatorioConsolidadoCaixas({
      empresa,
      filtros,
      consolidado: consolidarCaixas(historico.caixas),
      caixas: historico.caixas,
      filtroTerminal: filtros.terminalId
        ? historico.terminais.find((terminal) => terminal.id === filtros.terminalId)?.nome ?? null
        : null,
      filtroOperador: filtros.operadorId
        ? historico.operadores.find((operador) => operador.id === filtros.operadorId)?.nome ?? null
        : null,
      colunas: colunasPapel(papel),
      limiteAtingido: historico.limiteAtingido,
    }),
  });

  return respostaPdf(
    pdf,
    nomeArquivoConsolidadoCaixas(filtros),
    baixar ? "attachment" : "inline"
  );
}
