import { imprimirPdfNoUltraPdvConector } from "./imprimir-pdf";
import type { ConfiguracaoImpressao, DestinoImpressaoAutomatica } from "./tipos";
import { baixarPdfComoBase64 } from "./agente";
import type { AutorizacaoConector } from "./autorizacao-conector";
import { configDoTipo, podeImprimirAutomaticamente } from "./regras";
import { urlDanfeParaImprimir } from "./danfe-impressao-cliente";
import type {
  EtapaFinalizacao,
  MedidorFinalizacao,
} from "@/lib/pdv/desempenho/cronometro-finalizacao";

export { imprimirPdfNoUltraPdvConector } from "./imprimir-pdf";
export { imprimirUrlPdfNoUltraPdvConector } from "./imprimir-pdf";

export async function imprimirPdfNaConfiguracao(
  config: ConfiguracaoImpressao,
  pdfBase64: string,
  autorizar?: () => Promise<AutorizacaoConector>
) {
  return imprimirPdfNoUltraPdvConector({
    tipoDocumento: config.tipoDocumento,
    impressora: config.impressoraNome,
    copias: config.copias,
    papel: config.papel,
    pdfBase64,
    autorizar,
  });
}

export async function executarDestinoImpressao(input: {
  destino: DestinoImpressaoAutomatica;
  configs: ConfiguracaoImpressao[];
  forcar?: boolean;
  conectorPermitido?: boolean;
  medicao?: MedidorFinalizacao | null;
  autorizar?: () => Promise<AutorizacaoConector>;
}) {
  const {
    destino,
    configs,
    forcar = false,
    conectorPermitido,
    medicao,
    autorizar,
  } = input;
  if (conectorPermitido === false || destino.tipo === "nenhum") {
    return { ok: true as const, pulou: true as const };
  }

  async function medir<T>(etapa: EtapaFinalizacao, trabalho: () => Promise<T>) {
    if (!medicao) {
      return trabalho();
    }
    return medicao.medir(etapa, "impressao", trabalho);
  }

  // A conferência do plano corre junto com o preparo do PDF. O envio à
  // impressora continua esperando a resposta.
  function adiantarAutorizacao() {
    autorizar?.().catch(() => undefined);
  }

  try {
    if (destino.tipo === "recibo") {
      const config = configDoTipo(configs, "recibo");
      if (!forcar && !podeImprimirAutomaticamente(config)) {
        return { ok: true as const, pulou: true as const };
      }
      adiantarAutorizacao();
      const pdfBase64 = await medir("impressao_baixar_pdf", () =>
        baixarPdfComoBase64(
          `/api/impressao/recibo/${destino.vendaId}?papel=${config.papel}`
        )
      );
      return await medir("impressao_conector", () =>
        imprimirPdfNaConfiguracao(config, pdfBase64, autorizar)
      );
    }

    const tipo = destino.tipo;
    const config = configDoTipo(configs, tipo);
    if (!forcar && !podeImprimirAutomaticamente(config)) {
      return { ok: true as const, pulou: true as const };
    }
    adiantarAutorizacao();
    const pdfBase64 = await medir("impressao_baixar_pdf", async () =>
      baixarPdfComoBase64(
        await urlDanfeParaImprimir({
          emissaoId: destino.emissaoId,
          modelo: tipo === "danfe_nfe" ? "55" : "65",
          papel: config.papel,
          impressora: config.impressoraNome,
        })
      )
    );
    return await medir("impressao_conector", () =>
      imprimirPdfNaConfiguracao(config, pdfBase64, autorizar)
    );
  } catch (error) {
    return {
      ok: false as const,
      erro:
        error instanceof Error
          ? error.message
          : "Não foi possível imprimir automaticamente.",
    };
  }
}

