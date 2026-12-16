import { NextResponse } from "next/server";

import { linhasRelatorioPdf } from "@/lib/impressao/linhas-relatorio";
import { gerarPdfSimples } from "@/lib/impressao/pdf-simples";
import { ehPapelImpressao } from "@/lib/impressao/regras";
import { respostaPdf } from "@/lib/impressao/resposta-pdf";
import {
  exigirOperacaoRelatorio,
  respostaNegacaoRelatorio,
} from "@/lib/relatorios/acesso";
import { carregarRelatorio } from "@/lib/relatorios/carregar";
import { parseFiltrosRelatorio, obterContextoRelatorio } from "@/lib/relatorios/contexto";
import { resolverPeriodoRelatorio } from "@/lib/relatorios/periodo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const params = Object.fromEntries(url.searchParams.entries());
  params.exportar = "1";
  const filtros = parseFiltrosRelatorio(params);
  const ctx = await obterContextoRelatorio();

  try {
    await exigirOperacaoRelatorio({
      empresaId: ctx.empresaId,
      acao: "acessar",
      origem: "GET /api/impressao/relatorio",
    });
  } catch (error) {
    const negacao = respostaNegacaoRelatorio(error);
    if (negacao) {
      return negacao;
    }
    throw error;
  }

  const janela = resolverPeriodoRelatorio(filtros.periodo, filtros.de, filtros.ate);
  const relatorio = await carregarRelatorio(filtros);
  const papelParam = url.searchParams.get("papel");
  const papel = ehPapelImpressao(papelParam) ? papelParam : "a4";
  const pdf = gerarPdfSimples({
    papel,
    linhas: linhasRelatorioPdf({
      empresaNome: ctx.empresaNome,
      periodo: janela.rotulo,
      relatorio,
    }),
  });

  return respostaPdf(pdf, `relatorio-${filtros.aba}.pdf`);
}
