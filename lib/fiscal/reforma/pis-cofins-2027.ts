/**
 * PIS/COFINS a partir de 2027 (LC 214/2025: a CBS substitui o PIS e a COFINS).
 *
 * Contrato Geranet (OpenAPI, pisCst/cofinsCst): "A partir de 2027, omitido ou
 * string vazia suprime o grupo PIS/COFINS do XML; até 2026, omitido usa 49".
 * NT 2025.002-RTC v1.61: Q01-20 e S01-20 (rejeições 745 e 748, que exigem os
 * grupos) não se aplicam a documento emitido a partir de 2027.
 *
 * Regra: documento com fato gerador em 2027 ou depois sai sem PIS/COFINS,
 * mesmo que o cadastro (ou o snapshot de uma venda de dezembro) ainda tenha o
 * CST antigo. Devolução e complementar de nota anterior a 2027 mantêm os
 * tributos da nota referenciada. Até 2026 o CST continua exigido.
 */
import { diaFiscal } from "./data-fiscal";

export const PIS_COFINS_OMISSIVEL_DESDE = "2027-01-01";

/** `fusoHorario`: fuso da empresa, usado quando a data vem como instante (Date ou UTC). */
export function pisCofinsOmissivelNaData(
  dataEmissao: Date | string | null | undefined,
  fusoHorario?: string | null
) {
  const d = diaFiscal(dataEmissao, fusoHorario);
  return d !== null && d >= PIS_COFINS_OMISSIVEL_DESDE;
}

/** O grupo PIS/COFINS deve ser suprimido do documento? */
export function pisCofinsExtintoNoDocumento(p: {
  dataEmissao: Date | string | null | undefined;
  finalidade?: string | null;
  /** Emissão da nota referenciada (devolução/complementar); null = não identificada. */
  dataReferencia?: string | null;
}) {
  if (!pisCofinsOmissivelNaData(p.dataEmissao)) return false;
  const espelhaOutraNota = p.finalidade === "2" || p.finalidade === "4";
  if (!espelhaOutraNota) return true;
  // Sem a data da nota original, mantém o que foi configurado.
  return p.dataReferencia ? pisCofinsOmissivelNaData(p.dataReferencia) : false;
}
