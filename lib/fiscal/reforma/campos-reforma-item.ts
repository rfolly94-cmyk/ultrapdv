/**
 * Campos da Reforma Tributária no item (Fase 4): IBS estadual e municipal,
 * CBS, reduções, CST IBS/CBS, cClassTrib, cAtivSN, gTribSN e Imposto Seletivo.
 *
 * Quem calcula: o UltraPDV define códigos, alíquotas (com a vigência da data
 * do documento), base de cálculo e vItem; a Geranet calcula os valores a
 * partir deles (ibscbsManual = "0"). Nenhuma alíquota sem fonte oficial é
 * preenchida pelo sistema (ver aliquotas-ibscbs.ts).
 *
 * Preenchimento por regime (NT 2026.005 v1.01, item 2.3):
 * - CRT 3 e CRT 1/2 com regime regular (tp 1), CRT 3 com tp 4: IBS UF, IBS
 *   município e CBS; sem gTribSN;
 * - CRT 1 sem regime regular: só gTribSN (IBS e CBS do Simples);
 * - CRT 2 sem regime regular: IBS UF e município pela alíquota legal, CBS
 *   zerada (está no DAS) e gTribSN só com a CBS;
 * - CRT 3 com tp 2 ou 3 (opção pendente): regime regular completo mais o
 *   gTribSN do futuro CRT 1 ou 2;
 * - MEI: não informa o grupo.
 *
 * Contrato Geranet (OpenAPI): nfe.itens[].cstIbscbs, cClassTribIbscbs,
 * aliquotaIbsUf, aliquotaIbsMun, aliquotaCbs, percentualReducaoIbsUf,
 * percentualReducaoIbsMun, percentualReducaoCbs, ibscbsManual, cAtivSN,
 * baseCalculoIbscbs, valorTotalItemFiscal,
 * gTribSN.gIBSSN.pIBSSN, gTribSN.gCBSSN.pCBSSN; nfe.empresa.tpRegimeIBSCBS.
 * Imposto Seletivo: a Geranet não documenta o grupo IS (bloqueio explícito).
 */

import {
  arredondar,
  dec,
  fixo,
  percentual as aplicarPercentual,
  type Decimal,
} from "@/lib/fiscal/motor-tributario/calculo/decimal";
import type { CalculoItem } from "@/lib/fiscal/motor-tributario/calculo/calcular-item";

import { resolverAliquotasRegulares, type AliquotaLegal } from "./aliquotas-ibscbs";
import {
  baseRegularIbscbs,
  baseSimplesIbscbs,
  CST_COM_GRUPO_IBSCBS,
  valorTotalItemFiscal,
} from "./base-ibscbs";
import { diaFiscal } from "./data-fiscal";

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
  /** vBC do IBS/CBS (sem ela a Geranet usaria o valor bruto do produto). */
  baseCalculoIbscbs?: string;
  /** vItem (regra VB01-10). Só pode ir junto com CST e cClassTrib. */
  valorTotalItemFiscal?: string;
  gTribSN?: {
    gIBSSN?: { pIBSSN: string; vIBSSN?: string };
    gCBSSN: { pCBSSN: string; vCBSSN?: string };
  };
};

export type ResultadoReformaItem = {
  campos: CamposReformaItem;
  erros: string[];
  avisos: string[];
  /** "regular" (alíquotas IBS/CBS), "simples" (só gTribSN) ou "misto" (os dois). */
  modalidade: "regular" | "simples" | "misto" | "omitido";
  /** Alíquotas regulares efetivamente usadas (vigência da data aplicada). */
  aliquotas?: { ibs_uf: string | null; ibs_municipio: string | null; cbs: string | null };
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
  /** Data do documento. Sem ela, as alíquotas configuradas não passam pela vigência legal. */
  dataEmissao?: Date | string | null;
  /** finNFe. Devolução (4) e complementar (2) seguem a data da nota referenciada. */
  finalidade?: string | null;
  dataReferencia?: string | null;
  tabelaAliquotas?: readonly AliquotaLegal[];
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

  // NT 2026.005, item 2.3: o MEI não informa o grupo IBSCBS.
  if (!p.incluirIbscbs || p.crt === 4) {
    return { campos: {}, erros, avisos, modalidade: "omitido" };
  }

  const erroTp = validarTpRegimeIbscbs(p.crt, p.tpRegimeIbscbs);
  if (erroTp) erros.push(erroTp);
  const tp = texto(p.tpRegimeIbscbs);
  const simples = p.crt === 1 || p.crt === 2;

  const cst = texto(c.cst_ibscbs);
  const cClass = texto(c.classificacao_ibscbs);
  if (!/^\d{3}$/.test(cst)) erros.push("CST IBS/CBS deve possuir 3 dígitos.");
  if (!/^\d{6}$/.test(cClass)) erros.push("cClassTrib deve possuir 6 dígitos.");
  else if (/^\d{3}$/.test(cst) && cClass.slice(0, 3) !== cst) {
    erros.push(`cClassTrib ${cClass} não pertence ao CST IBS/CBS ${cst}.`);
  }
  if (c.ibscbs_manual) erros.push("O fluxo padrão usa ibscbs_manual = false (a Geranet calcula os valores).");

  const informaTribSn = (simples && tp !== "1") || (p.crt === 3 && (tp === "2" || tp === "3"));
  const informaRegular = !(p.crt === 1 && tp !== "1");
  const somenteCbsSn = p.crt === 2 || tp === "3";
  const modalidade = informaTribSn ? (informaRegular ? "misto" : "simples") : "regular";

  // cAtivSN: todo CRT 1/2 e CRT 3 com opção pendente (NT 2026.005, item 2.2).
  let cAtiv = "";
  if (simples || (p.crt === 3 && ["2", "3", "4"].includes(tp))) {
    cAtiv = texto(c.c_ativ_sn);
    if (!C_ATIV_SN_VALIDOS.includes(cAtiv as (typeof C_ATIV_SN_VALIDOS)[number])) {
      erros.push("Código de atividade do Simples (cAtivSN) não configurado ou inválido (01, 02, 03, 04 ou 90).");
    }
  }

  let campos: CamposReformaItem = {
    cstIbscbs: cst,
    cClassTribIbscbs: cClass,
    ...(cAtiv ? { cAtivSN: cAtiv } : {}),
  };

  if (informaTribSn) {
    const pIbs = somenteCbsSn ? null : percentual(c.ibs_sn_aliquota, "Alíquota efetiva do IBS do Simples", erros, true);
    const pCbs = percentual(c.cbs_sn_aliquota, "Alíquota efetiva da CBS do Simples", erros, true);
    campos = {
      ...campos,
      gTribSN: {
        ...(pIbs ? { gIBSSN: { pIBSSN: pIbs } } : {}),
        gCBSSN: { pCBSSN: pCbs ?? "" },
      },
    };
  }

  let aliquotas: ResultadoReformaItem["aliquotas"];
  if (informaRegular) {
    const cbsZerada = p.crt === 2 && tp !== "1";
    aliquotas = {
      ibs_uf: texto(c.aliquota_ibs_uf) || null,
      ibs_municipio: texto(c.aliquota_ibs_municipio) || null,
      cbs: cbsZerada ? "0" : texto(c.aliquota_cbs) || null,
    };
    const espelhaOutraNota = p.finalidade === "2" || p.finalidade === "4";
    const data = espelhaOutraNota ? diaFiscal(p.dataReferencia) : diaFiscal(p.dataEmissao);
    if (data) {
      const r = resolverAliquotasRegulares({ cst, cClassTrib: cClass, data, config: aliquotas, cbsZerada, tabela: p.tabelaAliquotas });
      aliquotas = r.aliquotas;
      erros.push(...r.erros);
      avisos.push(...r.avisos);
    } else if (espelhaOutraNota) {
      avisos.push("Devolução ou nota complementar sem a data da nota original: IBS/CBS usa as alíquotas configuradas. Confira se são as da nota referenciada.");
    }
    const faltaCbs = erros.some((e) => e.startsWith("A alíquota de CBS"));
    const aliqUf = percentual(aliquotas.ibs_uf, "Alíquota IBS UF", erros, !erros.some((e) => e.startsWith("A alíquota de IBS da UF")));
    const aliqMun = percentual(aliquotas.ibs_municipio, "Alíquota IBS Município", erros, !erros.some((e) => e.startsWith("A alíquota de IBS do município")));
    const aliqCbs = percentual(aliquotas.cbs, "Alíquota CBS", erros, !faltaCbs);
    const redUf = percentual(c.percentual_reducao_ibs_uf ?? "0", "Redução IBS UF", erros);
    const redMun = percentual(c.percentual_reducao_ibs_municipio ?? "0", "Redução IBS Município", erros);
    const redCbs = percentual(c.percentual_reducao_cbs ?? "0", "Redução CBS", erros);
    const duas = (v: string | null) => fixo(dec(v), 2);
    campos = {
      ...campos,
      aliquotaIbsUf: aliqUf ?? undefined,
      percentualReducaoIbsUf: duas(redUf),
      percentualReducaoIbsMun: duas(redMun),
      aliquotaIbsMun: aliqMun ?? undefined,
      percentualReducaoCbs: duas(redCbs),
      aliquotaCbs: aliqCbs ?? undefined,
      ibscbsManual: "0",
    };
  }

  if (erros.length > 0) return { campos: {}, erros, avisos, modalidade, aliquotas };
  return { campos, erros, avisos, modalidade, aliquotas };
}

/**
 * Acrescenta base (vBC), vItem e, quando o item tem os dois grupos, os valores
 * do Simples. No regime misto a base regular tira o ICMS e a do Simples não:
 * por isso os valores do gTribSN vão calculados, em vez de deixar a Geranet
 * aplicar a mesma base nos dois.
 */
export function completarValoresReforma(
  r: Pick<ResultadoReformaItem, "campos" | "modalidade">,
  calculo: CalculoItem
): CamposReformaItem {
  const { campos, modalidade } = r;
  if (modalidade === "omitido" || !campos.cstIbscbs || !campos.cClassTribIbscbs) return campos;
  const completo: CamposReformaItem = {
    ...campos,
    valorTotalItemFiscal: fixo(valorTotalItemFiscal(calculo), 2),
  };
  if (CST_COM_GRUPO_IBSCBS.has(campos.cstIbscbs)) {
    const base = modalidade === "simples" ? baseSimplesIbscbs(calculo) : baseRegularIbscbs(calculo);
    completo.baseCalculoIbscbs = fixo(base, 2);
  }
  if (modalidade === "misto" && campos.gTribSN) {
    const receita = baseSimplesIbscbs(calculo);
    const valor = (aliquota: string): string => fixo(arredondar(aplicarPercentual(receita, dec(aliquota)) as Decimal, 2), 2);
    completo.gTribSN = {
      ...(campos.gTribSN.gIBSSN
        ? { gIBSSN: { pIBSSN: campos.gTribSN.gIBSSN.pIBSSN, vIBSSN: valor(campos.gTribSN.gIBSSN.pIBSSN) } }
        : {}),
      gCBSSN: { pCBSSN: campos.gTribSN.gCBSSN.pCBSSN, vCBSSN: valor(campos.gTribSN.gCBSSN.pCBSSN) },
    };
  }
  return completo;
}
