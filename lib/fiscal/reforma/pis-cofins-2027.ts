/**
 * PIS/COFINS a partir de 2027 (LC 214/2025: a CBS substitui o PIS e a COFINS).
 * Contrato Geranet (OpenAPI, descrição de pisCst/cofinsCst, revisada em
 * 19/12/2026): "A partir de 2027, omitido ou string vazia suprime o grupo
 * PIS/COFINS do XML; até 2026, omitido usa 49".
 *
 * Por isso, só a partir de 2027 o CST de PIS/COFINS deixa de ser obrigatório:
 * vazio significa "sem grupo PIS/COFINS". Não ativa nada sozinho: a decisão
 * de deixar vazio continua sendo da regra tributária da empresa (grupo ou
 * matriz, com vigência). Até 2026 o CST continua exigido (evita o 49 implícito).
 */
export const PIS_COFINS_OMISSIVEL_DESDE = "2027-01-01";

export function pisCofinsOmissivelNaData(dataEmissao: Date | string | null | undefined) {
  const texto =
    dataEmissao instanceof Date ? dataEmissao.toISOString() : String(dataEmissao ?? "").trim();
  const dia = texto.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(dia) && dia >= PIS_COFINS_OMISSIVEL_DESDE;
}
