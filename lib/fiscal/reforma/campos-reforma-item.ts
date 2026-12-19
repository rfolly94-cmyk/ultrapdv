/**
 * Campos da Reforma Tributária no item (Fase 4): IBS estadual e municipal,
 * CBS, reduções, CST IBS/CBS, cClassTrib, cAtivSN, gTribSN e Imposto Seletivo.
 *
 * Quem calcula: a Geranet calcula base e valores de IBS/CBS a partir das
 * alíquotas (ibscbsManual = "0") e os valores de gTribSN a partir das
 * alíquotas efetivas. O UltraPDV não duplica esse cálculo; só envia códigos
 * e alíquotas configurados pela empresa (nada inventado).
 *
 * Contrato Geranet (OpenAPI): nfe.itens[].cstIbscbs, cClassTribIbscbs,
 * aliquotaIbsUf, aliquotaIbsMun, aliquotaCbs, percentualReducaoIbsUf,
 * percentualReducaoIbsMun, percentualReducaoCbs, ibscbsManual, cAtivSN,
 * gTribSN.gIBSSN.pIBSSN, gTribSN.gCBSSN.pCBSSN; nfe.empresa.tpRegimeIBSCBS.
 * Imposto Seletivo: a Geranet não documenta o grupo IS (bloqueio explícito).
 */

export type TpRegimeIbscbs = "1" | "2" | "3" | "4";

export const C_ATIV_SN_VALIDOS = ["01", "02", "03", "04", "90"] as const;

export type ConfiguracaoReformaItem = {
  cst_ibscbs?: string | null;
  classificacao_ibscbs?: string | null;
  aliquota_ibs_uf?: number | string | null;
  aliquota_ibs_municipio?: number | string | null;
  aliquota_cbs?: number | string | null;
  percentual_reducao_ibs_uf?: number | string | null;
  percentual_reducao_ibs_municipio?: number | string | null;
  percentual_reducao_cbs?: number | string | null;
  ibscbs_manual?: boolean | null;
  /** Código de atividade do Simples (prod/cAtivSN). */
  c_ativ_sn?: string | null;
  /** Alíquotas efetivas do IBS/CBS do Simples (gTribSN). */
  ibs_sn_aliquota?: number | string | null;
  cbs_sn_aliquota?: number | string | null;
  /** Estruturas previstas, ainda sem envio homologado. */
  imposto_seletivo_aplicavel?: boolean | null;
  ibscbs_percentual_diferimento?: number | string | null;
  ibscbs_credito_presumido_codigo?: string | null;
};

export type CamposReformaItem = {
  cstIbscbs?: string;
  cClassTribIbscbs?: string;
  aliquotaIbsUf?: string;
  percentualReducaoIbsUf?: string;
  aliquotaIbsMun?: string;
  percentualReducaoIbsMun?: string;
  aliquotaCbs?: string;
  percentualReducaoCbs?: string;
  ibscbsManual?: "0";
  cAtivSN?: string;
  gTribSN?: {
    gIBSSN?: { pIBSSN: string };
    gCBSSN: { pCBSSN: string };
  };
};

export type ResultadoReformaItem = {
  campos: CamposReformaItem;
  erros: string[];
  avisos: string[];
  /** "regular" (alíquotas IBS/CBS) ou "simples" (gTribSN). */
  modalidade: "regular" | "simples" | "omitido";
};

function texto(v: unknown) {
  return String(v ?? "").trim();
}

function percentual(valor: unknown, nome: string, erros: string[], obrigatorio = false): string | null {
  const t = texto(valor).replace(",", ".");
  if (!t) {
    if (obrigatorio) erros.push(`${nome} não configurada.`);
    return null;
  }
  if (!/^\d+(\.\d+)?$/.test(t)) {
    erros.push(`${nome} possui valor inválido.`);
    return null;
  }
  const n = Number(t);
  if (n < 0 || n > 100) {
    erros.push(`${nome} deve estar entre 0 e 100.`);
    return null;
  }
  // Mantém a precisão do texto (até 4 casas), sem passar por float no formato final.
  const [inteiro, frac = ""] = t.split(".");
  if (frac.length > 4) {
    erros.push(`${nome} aceita no máximo 4 casas decimais.`);
    return null;
  }
  return `${Number(inteiro)}.${frac.padEnd(4, "0")}`;
}

/**
 * Valida o tpRegimeIBSCBS da empresa conforme o CRT (NT 2026.005, conforme o
 * OpenAPI da Geranet): 1 só para CRT 1 ou 2 com opção pelo regime regular;
 * 2, 3 e 4 só para CRT 3 com opção pendente pelo Simples.
 */
export function validarTpRegimeIbscbs(crt: number, tp: string | null | undefined): string | null {
  const v = texto(tp);
  if (!v) return null;
  if (!["1", "2", "3", "4"].includes(v)) return "Tipo de regime do IBS/CBS (tpRegimeIBSCBS) inválido.";
  if (v === "1" && crt !== 1 && crt !== 2) return "tpRegimeIBSCBS 1 só se aplica a CRT 1 ou 2 com opção pelo regime regular.";
  if (v !== "1" && crt !== 3) return `tpRegimeIBSCBS ${v} só se aplica a CRT 3 com opção pendente pelo Simples.`;
  return null;
}

export function montarCamposReformaItem(p: {
  crt: 1 | 2 | 3 | 4;
  incluirIbscbs: boolean;
  tpRegimeIbscbs?: string | null;
  config: ConfiguracaoReformaItem;
}): ResultadoReformaItem {
  const erros: string[] = [];
  const avisos: string[] = [];
  const c = p.config;

  // Estruturas preparadas, sem envio homologado: bloqueiam com motivo claro.
  if (c.imposto_seletivo_aplicavel) {
    erros.push("Imposto Seletivo configurado, mas a API da Geranet não documenta o grupo IS. A emissão fica bloqueada até haver suporte homologado.");
  }
  if (texto(c.ibscbs_percentual_diferimento)) {
    erros.push("Diferimento do IBS/CBS (gDif) configurado: o envio exige vDif coerente com o cálculo da Geranet e ainda não foi homologado.");
  }
  if (texto(c.ibscbs_credito_presumido_codigo)) {
    erros.push("Crédito presumido do IBS/CBS (gCredPresOper) configurado: envio ainda não homologado.");
  }

  if (!p.incluirIbscbs) {
    return { campos: {}, erros, avisos, modalidade: "omitido" };
  }

  const erroTp = validarTpRegimeIbscbs(p.crt, p.tpRegimeIbscbs);
  if (erroTp) erros.push(erroTp);
  const tp = texto(p.tpRegimeIbscbs);

  const cst = texto(c.cst_ibscbs);
  const cClass = texto(c.classificacao_ibscbs);
  if (!/^\d{3}$/.test(cst)) erros.push("CST IBS/CBS deve possuir 3 dígitos.");
  if (!/^\d{6}$/.test(cClass)) erros.push("cClassTrib deve possuir 6 dígitos.");
  if (c.ibscbs_manual) erros.push("O fluxo padrão usa ibscbs_manual = false (a Geranet calcula os valores).");

  // Simples sem opção pelo regime regular → gTribSN; demais → alíquotas regulares.
  const simplesSemRegular =
    ((p.crt === 1 || p.crt === 2) && tp !== "1") || (p.crt === 3 && (tp === "2" || tp === "3"));

  if (p.crt === 4) {
    erros.push("IBS/CBS do MEI (CRT 4): a forma de preenchimento depende da NT específica, ainda não homologada no UltraPDV.");
    return { campos: {}, erros, avisos, modalidade: "omitido" };
  }

  if (simplesSemRegular) {
    const cAtiv = texto(c.c_ativ_sn);
    if (!C_ATIV_SN_VALIDOS.includes(cAtiv as (typeof C_ATIV_SN_VALIDOS)[number])) {
      erros.push("Código de atividade do Simples (cAtivSN) não configurado ou inválido (01, 02, 03, 04 ou 90).");
    }
    const somenteCbs = p.crt === 2 || tp === "3";
    const pIbs = somenteCbs ? null : percentual(c.ibs_sn_aliquota, "Alíquota efetiva do IBS do Simples", erros, true);
    const pCbs = percentual(c.cbs_sn_aliquota, "Alíquota efetiva da CBS do Simples", erros, true);
    if (erros.length > 0) return { campos: {}, erros, avisos, modalidade: "simples" };
    return {
      campos: {
        cstIbscbs: cst,
        cClassTribIbscbs: cClass,
        cAtivSN: cAtiv,
        gTribSN: {
          ...(pIbs ? { gIBSSN: { pIBSSN: pIbs } } : {}),
          gCBSSN: { pCBSSN: pCbs as string },
        },
      },
      erros,
      avisos,
      modalidade: "simples",
    };
  }

  const aliqUf = percentual(c.aliquota_ibs_uf, "Alíquota IBS UF", erros, true);
  const aliqMun = percentual(c.aliquota_ibs_municipio, "Alíquota IBS Município", erros, true);
  const aliqCbs = percentual(c.aliquota_cbs, "Alíquota CBS", erros, true);
  const redUf = percentual(c.percentual_reducao_ibs_uf ?? "0", "Redução IBS UF", erros);
  const redMun = percentual(c.percentual_reducao_ibs_municipio ?? "0", "Redução IBS Município", erros);
  const redCbs = percentual(c.percentual_reducao_cbs ?? "0", "Redução CBS", erros);
  if (erros.length > 0) return { campos: {}, erros, avisos, modalidade: "regular" };

  const duas = (v: string | null) => (v ? Number(v).toFixed(2) : "0.00");
  const campos: CamposReformaItem = {
    cstIbscbs: cst,
    cClassTribIbscbs: cClass,
    aliquotaIbsUf: aliqUf as string,
    percentualReducaoIbsUf: duas(redUf),
    percentualReducaoIbsMun: duas(redMun),
    aliquotaIbsMun: aliqMun as string,
    percentualReducaoCbs: duas(redCbs),
    aliquotaCbs: aliqCbs as string,
    ibscbsManual: "0",
  };
  if (tp === "4" || (p.crt !== 3 && tp === "1")) {
    const cAtiv = texto(c.c_ativ_sn);
    if (cAtiv) {
      if (!C_ATIV_SN_VALIDOS.includes(cAtiv as (typeof C_ATIV_SN_VALIDOS)[number])) {
        erros.push("Código de atividade do Simples (cAtivSN) inválido.");
      } else {
        campos.cAtivSN = cAtiv;
      }
    }
  }
  return { campos, erros, avisos, modalidade: "regular" };
}
