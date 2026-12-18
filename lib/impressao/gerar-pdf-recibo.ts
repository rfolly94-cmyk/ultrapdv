import { gerarPdfSimples } from "./pdf-simples";
import { gerarPdfRecibo } from "./pdf-recibo";
import { registrarFalhaLogoRecibo } from "./bytes-logo-recibo";
import { logoResolvidaParaPdf } from "./incorporar-logo-pdf";
import { resolverLogoRecibo } from "./resolver-logo-recibo";
import type { BlocoRecibo, ReciboLayoutConfig } from "./recibo-layout";
import type { PapelImpressao } from "./tipos";
import type { createClient } from "@/lib/supabase/server";

type SupabaseServidor = Awaited<ReturnType<typeof createClient>>;

export async function gerarPdfReciboEmpresa(args: {
  supabase: SupabaseServidor;
  empresaId: string;
  linhas: string[];
  /**
   * Blocos de montarReciboVenda. Com eles o PDF usa a mesma geometria da
   * pré-visualização (colunas, negrito, tamanho); sem eles, o texto corrido.
   */
  blocos?: BlocoRecibo[];
  papel: PapelImpressao;
  layout: ReciboLayoutConfig;
  /** Logo já em busca por quem chama, para não esperar depois da venda. */
  logoEmBusca?: ReturnType<typeof resolverLogoRecibo>;
}): Promise<Uint8Array> {
  const resolvida = await (args.logoEmBusca ??
    resolverLogoRecibo({
      supabase: args.supabase,
      empresaId: args.empresaId,
      layout: args.layout,
      incorporar: true,
    }));
  const logo = await logoResolvidaParaPdf(resolvida, {
    alinhamento: args.layout.cabecalho.logoAlinhamento,
    tamanho: args.layout.cabecalho.logoTamanho,
  });

  if (args.layout.cabecalho.logo && resolvida.path && !logo) {
    registrarFalhaLogoRecibo(
      "arquivo ausente, tipo invalido ou decode falhou"
    );
  }

  if (args.blocos) {
    return gerarPdfRecibo({ papel: args.papel, blocos: args.blocos, logo });
  }

  return gerarPdfSimples({
    papel: args.papel,
    linhas: args.linhas,
    logo,
  });
}
