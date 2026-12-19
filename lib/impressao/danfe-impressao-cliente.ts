import { consultarGeometriaImpressoraAgente } from "./agente";
import { urlDanfeImpressao } from "./regras";

/**
 * URL do DANFE para impressão automática e reimpressão. Para NFC-e em
 * bobina, pergunta ao Connector a área imprimível real da impressora, para
 * o servidor dimensionar e centralizar o documento na faixa da cabeça.
 */
export async function urlDanfeParaImprimir(input: {
  emissaoId: string;
  modelo: "55" | "65" | string;
  papel?: string | null;
  impressora?: string | null;
}) {
  const termica = input.papel === "58mm" || input.papel === "80mm";
  if (input.modelo === "55" || !termica) {
    return urlDanfeImpressao(input.emissaoId, null);
  }
  const geometria = await consultarGeometriaImpressoraAgente(input.impressora);
  return urlDanfeImpressao(input.emissaoId, input.papel, geometria);
}
