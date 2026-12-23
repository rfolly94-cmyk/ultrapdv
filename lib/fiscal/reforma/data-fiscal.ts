/**
 * Dia fiscal (AAAA-MM-DD) usado nas vigências.
 *
 * Texto com data local ("2026-12-31" ou "2026-12-31T23:10:00-04:00") vale
 * como está. Instante em UTC (Date ou texto terminado em Z) é convertido para
 * o fuso da empresa (`empresas_fiscal.fuso_horario`): às 23h de 31/12 em
 * Cuiabá o relógio de Brasília já marca 01/01, e a nota ainda é de 2026.
 * Sem fuso informado (ou inválido), usa o horário de Brasília.
 */
export const FUSO_FISCAL_PADRAO = "America/Sao_Paulo";

const formatadores = new Map<string, Intl.DateTimeFormat>();

function formatador(fuso: string | null | undefined) {
  const chave = String(fuso ?? "").trim() || FUSO_FISCAL_PADRAO;
  let f = formatadores.get(chave);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat("en-CA", { timeZone: chave, year: "numeric", month: "2-digit", day: "2-digit" });
    } catch {
      return formatador(FUSO_FISCAL_PADRAO);
    }
    formatadores.set(chave, f);
  }
  return f;
}

export function diaFiscal(
  valor: Date | string | null | undefined,
  fusoHorario?: string | null
): string | null {
  if (valor instanceof Date) {
    return Number.isNaN(valor.getTime()) ? null : formatador(fusoHorario).format(valor);
  }
  const texto = String(valor ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}T.*Z$/i.test(texto)) {
    const instante = new Date(texto);
    return Number.isNaN(instante.getTime()) ? null : formatador(fusoHorario).format(instante);
  }
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(texto);
  return m ? m[1]! : null;
}

/** Hoje (AAAA-MM-DD) no fuso da empresa. */
export function hojeFiscal(fusoHorario?: string | null, agora: Date = new Date()): string {
  return diaFiscal(agora, fusoHorario)!;
}
