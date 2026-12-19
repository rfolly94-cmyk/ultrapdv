import { validarTpRegimeIbscbs } from "./campos-reforma-item";

/**
 * nfe.empresa.tpRegimeIBSCBS da OpenAPI Geranet (enum "1"–"4").
 * Valor fora do enum ou ausente: o campo é omitido (a Geranet decide pelo
 * CRT, como hoje), nunca enviado com valor inventado.
 */
export function campoTpRegimeIbscbs(
  valor: unknown,
  crt?: unknown
): { tpRegimeIBSCBS?: string } {
  const texto = String(valor ?? "").trim();
  if (!["1", "2", "3", "4"].includes(texto)) return {};
  // NT 2026.005 (emit/tpRegimeIBSCBS): combinação incompatível com o CRT é
  // omitida aqui; a emissão já bloqueia antes (validarTpRegimeIbscbs no item).
  if (crt !== undefined && validarTpRegimeIbscbs(Number(crt), texto)) return {};
  return { tpRegimeIBSCBS: texto };
}
