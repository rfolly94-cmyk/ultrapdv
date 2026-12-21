/**
 * Dia fiscal (AAAA-MM-DD) usado nas vigências.
 *
 * Texto com data local ("2026-12-31" ou "2026-12-31T23:10:00-04:00") vale
 * como está. Instante em UTC (Date ou texto terminado em Z) é convertido para
 * o horário de Brasília: às 21h de 31/12 o relógio UTC já marca 01/01, e a
 * nota ainda é de 2026. Quem conhece o fuso da empresa deve passar o texto
 * local (formatarDataHoraGeranet).
 */
const FORMATO = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function diaFiscal(valor: Date | string | null | undefined): string | null {
  if (valor instanceof Date) {
    return Number.isNaN(valor.getTime()) ? null : FORMATO.format(valor);
  }
  const texto = String(valor ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}T.*Z$/i.test(texto)) {
    const instante = new Date(texto);
    return Number.isNaN(instante.getTime()) ? null : FORMATO.format(instante);
  }
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(texto);
  return m ? m[1]! : null;
}
