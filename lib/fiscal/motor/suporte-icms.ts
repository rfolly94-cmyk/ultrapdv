/**
 * Suporte do UltraPDV aos códigos de tributação do ICMS.
 *
 * Fase 2 do motor fiscal: o motor calcula ICMS próprio, redução, diferimento,
 * desoneração, FCP, ICMS-ST, FCP-ST, crédito do Simples e o monofásico retido
 * (CST 61) e envia os valores à Geranet, que não calcula o ICMS (OpenAPI,
 * campo `icmsManual`). Os códigos abaixo são aceitos; cada um continua
 * exigindo os parâmetros da regra tributária da empresa (alíquota, MVA etc.),
 * validados no cálculo: sem parâmetro, a emissão é bloqueada.
 *
 * Continuam bloqueados os monofásicos próprios de combustíveis (CST 02, 15 e
 * 53): o OpenAPI da Geranet não documenta qBCMono/adRemICMS/vICMSMono.
 *
 * Esta lista não é regra tributária: não diz qual código a empresa deve usar.
 */

export const FASE_SUPORTE_ICMS_COMPLETO = "uma fase futura do motor fiscal";

export const CSOSN_SUPORTADOS_ATUALMENTE = [
  "101", "102", "103", "201", "202", "203", "300", "400", "500", "900",
] as const;

export const CST_ICMS_SUPORTADOS_ATUALMENTE = [
  "00", "10", "20", "30", "40", "41", "50", "51", "60", "61", "70", "90",
] as const;

const MOTIVO_POR_CODIGO: Record<string, string> = {
  "02": "exige a tributação monofásica própria de combustíveis (campos não documentados pela Geranet)",
  "15": "exige a tributação monofásica própria e com retenção (campos não documentados pela Geranet)",
  "53": "exige a tributação monofásica com diferimento (campos não documentados pela Geranet)",
};

export type SuporteIcms =
  | { suportado: true }
  | {
      suportado: false;
      temporario: true;
      codigo: string;
      tipo: "CSOSN" | "CST";
      mensagem: string;
    };

function normalizar(codigo: unknown) {
  return String(codigo ?? "").replace(/\D/g, "");
}

export function avaliarSuporteIcms(codigoBruto: unknown): SuporteIcms {
  const codigo = normalizar(codigoBruto);
  if (!codigo) {
    // Ausência de código é tratada pelas validações de cadastro existentes.
    return { suportado: true };
  }

  const tipo = codigo.length === 3 ? "CSOSN" : "CST";
  const suportados: readonly string[] =
    tipo === "CSOSN"
      ? CSOSN_SUPORTADOS_ATUALMENTE
      : CST_ICMS_SUPORTADOS_ATUALMENTE;

  if (suportados.includes(codigo)) {
    return { suportado: true };
  }

  const motivo =
    MOTIVO_POR_CODIGO[codigo] ?? "exige valores de ICMS que o UltraPDV ainda não calcula";

  return {
    suportado: false,
    temporario: true,
    codigo,
    tipo,
    mensagem:
      `Emissão temporariamente indisponível para o ${tipo} ${codigo}: ` +
      `esse código ${motivo} e ainda não é emitido pelo UltraPDV ` +
      `(previsto para a ${FASE_SUPORTE_ICMS_COMPLETO}). ` +
      "Não troque o código só para emitir: confirme a tributação com o contador.",
  };
}

export function exigirSuporteIcms(codigo: unknown) {
  const suporte = avaliarSuporteIcms(codigo);
  if (!suporte.suportado) {
    throw new Error(suporte.mensagem);
  }
}
