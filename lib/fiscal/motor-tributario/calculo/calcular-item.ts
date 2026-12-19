/**
 * Cálculo tributário por item (Fase 2): ICMS próprio, redução de base,
 * diferimento, desoneração, FCP, ICMS-ST, FCP-ST, crédito do Simples,
 * ICMS monofásico retido (CST 61), PIS, COFINS e IPI.
 *
 * - Função pura, sem banco e sem empresa padrão. Todos os parâmetros vêm da
 *   tributação resolvida da empresa (grupo fiscal + matriz). Parâmetro
 *   obrigatório ausente vira erro: nada de alíquota inventada ou zero genérico.
 * - Aritmética decimal exata (./decimal). Valores fixados em 2 casas por item;
 *   o total da nota é a soma dos itens (como a SEFAZ e a Geranet somam).
 * - Não calcula o que a Geranet calcula: DIFAL (automático na Geranet),
 *   IBS/CBS e gTribSN (a Geranet calcula a partir das alíquotas enviadas) e o
 *   IBPT (vTotTrib automático). Para o simulador há `estimarDifal`.
 */

import { cstIpiTributado } from "@/lib/fiscal/ipi";

import {
  arredondar,
  CEM,
  dec,
  div,
  ehZero,
  fixo,
  max,
  mul,
  negativo,
  percentual,
  positivo,
  soma,
  sub,
  UM,
  ZERO,
  type Decimal,
} from "./decimal";

export type EntradaValor = number | string | null | undefined;

export type TributacaoCalculo = {
  icms_cst_csosn?: string | null;
  icms_modalidade_bc?: string | null;
  icms_aliquota?: EntradaValor;
  icms_percentual_reducao_bc?: EntradaValor;
  icms_percentual_diferimento?: EntradaValor;
  icms_motivo_desoneracao?: string | null;
  /** "por_fora" (vICMS que seria devido) ou "por_dentro" (NT 2023.004 / convênios). */
  icms_desoneracao_metodo?: string | null;
  icms_deduz_desoneracao?: boolean | null;
  fcp_aliquota?: EntradaValor;
  icms_st_modalidade_bc?: string | null;
  icms_st_mva?: EntradaValor;
  icms_st_ajustar_mva?: boolean | null;
  icms_st_aliquota?: EntradaValor;
  icms_st_percentual_reducao_bc?: EntradaValor;
  icms_st_valor_pauta?: EntradaValor;
  fcp_st_aliquota?: EntradaValor;
  credito_sn_aliquota?: EntradaValor;
  icms_monofasico_ad_rem?: EntradaValor;
  pis_cst?: string | null;
  pis_aliquota?: EntradaValor;
  cofins_cst?: string | null;
  cofins_aliquota?: EntradaValor;
  pis_cofins_excluir_icms_base?: boolean | null;
  ipi_cst?: string | null;
  ipi_aliquota?: EntradaValor;
};

export type ParametrosCalculoItem = {
  crt: 1 | 2 | 3 | 4;
  modelo: "55" | "65";
  operacao: "interna" | "interestadual" | "exterior";
  consumidorFinal: boolean;
  /** indIEDest = 1. */
  destinatarioContribuinte: boolean;
  quantidade: EntradaValor;
  valorUnitario: EntradaValor;
  /** Unidade tributável (qTrib); padrão: quantidade comercial. */
  quantidadeTributavel?: EntradaValor;
  desconto?: EntradaValor;
  frete?: EntradaValor;
  seguro?: EntradaValor;
  outro?: EntradaValor;
  tributacao: TributacaoCalculo;
  /** O IPI do item é destacado (perfil industrial + grupo com IPI). */
  ipiDestacado: boolean;
  /** A partir de 2027 o CST de PIS/COFINS pode ficar vazio (grupo omitido; ver reforma/pis-cofins-2027). */
  pisCofinsOmissivel?: boolean;
};

export type GrupoValor = { bc: Decimal; aliquota: Decimal; valor: Decimal };

export type CalculoItem = {
  ok: boolean;
  erros: string[];
  /** Memória de cálculo legível, exibida no simulador. */
  memoria: string[];
  codigoIcms: string;
  vProd: Decimal;
  desconto: Decimal;
  frete: Decimal;
  seguro: Decimal;
  outro: Decimal;
  /** vProd − desconto + frete + seguro + outras. */
  valorOperacao: Decimal;
  ipi: GrupoValor | null;
  icms: (GrupoValor & {
    modalidade: string;
    reducaoBc: Decimal | null;
    /** CST 51 */
    valorOperacaoDiferimento: Decimal | null;
    percentualDiferimento: Decimal | null;
    valorDiferido: Decimal | null;
  }) | null;
  desoneracao: { valor: Decimal; motivo: string; deduz: boolean } | null;
  fcp: GrupoValor | null;
  st: (GrupoValor & { modalidade: string; mva: Decimal | null; reducaoBc: Decimal | null }) | null;
  fcpSt: GrupoValor | null;
  creditoSn: { aliquota: Decimal; valor: Decimal } | null;
  monofasicoRetido: { quantidade: Decimal; adRem: Decimal; valor: Decimal } | null;
  pis: (GrupoValor & { cst: string }) | null;
  cofins: (GrupoValor & { cst: string }) | null;
};

// ------------------------------------------------------------------ tabelas

/** CST (regime normal) e CSOSN tratados pelo cálculo. */
const CST_TRIBUTA_PROPRIO = new Set(["00", "10", "20", "51", "70"]);
const CST_COM_ST = new Set(["10", "30", "70"]);
const CST_COM_REDUCAO = new Set(["20", "70"]);
const CST_DESONERAVEL = new Set(["20", "30", "40", "41", "50", "70", "90"]);
const CST_SEM_CALCULO = new Set(["40", "41", "50", "60"]);
const CSOSN_COM_ST = new Set(["201", "202", "203"]);
const CSOSN_SEM_CALCULO = new Set(["102", "103", "300", "400", "500"]);

export const CST_ICMS_CALCULADOS = [
  "00", "10", "20", "30", "40", "41", "50", "51", "60", "61", "70", "90",
] as const;
export const CSOSN_CALCULADOS = [
  "101", "102", "103", "201", "202", "203", "300", "400", "500", "900",
] as const;

/** Códigos com ICMS-ST por retenção, recusados em NFC-e (regra a confirmar em homologação). */
export const CODIGOS_ST_RETENCAO = new Set(["10", "30", "70", "201", "202", "203"]);

/** PIS/COFINS sem destaque de valor (alíquota zero, monofásico, isenção etc.). */
const CST_PIS_SEM_VALOR = new Set(["04", "05", "06", "07", "08", "09"]);
/** CST 03: alíquota por unidade de medida; a Geranet não documenta qBCProd/vAliqProd no PIS/COFINS. */
const CST_PIS_POR_QUANTIDADE = new Set(["03"]);

const MODALIDADES_BC = new Set(["0", "1", "2", "3"]);
const MODALIDADES_BC_ST = new Set(["0", "1", "2", "3", "4", "5", "6"]);
const MODALIDADES_ST_CALCULADAS = new Set(["4", "5", "6"]);

// ------------------------------------------------------------------ helpers

function texto(v: unknown) {
  return String(v ?? "").trim();
}

function informado(v: EntradaValor) {
  return !(v === null || v === undefined || texto(v) === "");
}

function lerPercentual(v: EntradaValor, nome: string, erros: string[], max100 = true): Decimal | null {
  if (!informado(v)) return null;
  try {
    const d = dec(v, nome);
    if (negativo(d) || (max100 && d.v > CEM.v)) {
      erros.push(`${nome} deve estar entre 0 e 100.`);
      return null;
    }
    return d;
  } catch {
    erros.push(`${nome} possui valor inválido.`);
    return null;
  }
}

function lerValor(v: EntradaValor, nome: string, erros: string[]): Decimal {
  try {
    const d = dec(v, nome);
    if (negativo(d)) {
      erros.push(`${nome} não pode ser negativo.`);
      return ZERO;
    }
    return d;
  } catch {
    erros.push(`${nome} possui valor inválido.`);
    return ZERO;
  }
}

const r2 = (d: Decimal) => arredondar(d, 2);
const pct = (d: Decimal) => `${fixo(d, 4).replace(/\.?0+$/, "")}%`;
const brl = (d: Decimal) => `R$ ${fixo(d, 2)}`;

/** MVA ajustada (Convênio ICMS 142/2018, cl. 9ª): [(1+MVA)×(1−ALQinter)/(1−ALQintra)] − 1. */
export function mvaAjustada(mva: Decimal, aliquotaInterestadual: Decimal, aliquotaInternaDestino: Decimal): Decimal {
  if (aliquotaInternaDestino.v >= CEM.v) throw new Error("Alíquota interna do destino inválida para ajuste da MVA.");
  const fator = div(
    mul(soma(UM, div(mva, CEM)), sub(UM, div(aliquotaInterestadual, CEM))),
    sub(UM, div(aliquotaInternaDestino, CEM))
  );
  return arredondar(mul(sub(fator, UM), CEM), 4);
}

/**
 * Desoneração do ICMS.
 * - por_fora: ICMS que seria devido sem o benefício (base × alíquota), menos o ICMS destacado.
 * - por_dentro: valor da operação “por dentro” (NT 2023.004 e convênios que a adotam):
 *   isenção: vDeson = vOp / (1 − pICMS) × pICMS;
 *   redução: vDeson = vOp × (1 − pICMS × (1 − pRedBC)) / (1 − pICMS) − vOp.
 * O método é da legislação da UF/benefício e precisa ser escolhido na regra.
 */
export function calcularDesoneracao(p: {
  metodo: "por_fora" | "por_dentro";
  valorOperacao: Decimal;
  aliquota: Decimal;
  reducaoBc: Decimal | null;
  icmsDestacado: Decimal;
}): Decimal {
  const aliq = div(p.aliquota, CEM);
  const red = p.reducaoBc ? div(p.reducaoBc, CEM) : ZERO;
  if (p.metodo === "por_fora") {
    return r2(max(ZERO, sub(r2(mul(p.valorOperacao, aliq)), p.icmsDestacado)));
  }
  if (aliq.v >= UM.v) throw new Error("Alíquota inválida para desoneração por dentro.");
  const umMenosAliq = sub(UM, aliq);
  if (ehZero(red)) {
    return r2(mul(div(p.valorOperacao, umMenosAliq), aliq));
  }
  const fator = div(sub(UM, mul(aliq, sub(UM, red))), umMenosAliq);
  return r2(max(ZERO, sub(mul(p.valorOperacao, fator), p.valorOperacao)));
}

/**
 * Estimativa do DIFAL (EC 87/2015, LC 190/2022) para o simulador.
 * NÃO é enviado: a Geranet calcula o DIFAL na emissão (cálculo automático).
 * base_dupla: vBC = (vOp − vOp×pInter) / (1 − pIntra); DIFAL = vBC×pIntra − vOp×pInter.
 * base_unica: DIFAL = vOp × (pIntra − pInter).
 */
export function estimarDifal(p: {
  valorOperacao: EntradaValor;
  aliquotaInterestadual: EntradaValor;
  aliquotaInternaDestino: EntradaValor;
  aliquotaFcpDestino?: EntradaValor;
  metodo: "base_unica" | "base_dupla";
}) {
  const vOp = dec(p.valorOperacao);
  const inter = dec(p.aliquotaInterestadual);
  const intra = dec(p.aliquotaInternaDestino);
  const fcp = dec(p.aliquotaFcpDestino);
  const icmsOrigem = r2(percentual(vOp, inter));
  const aliqDestinoTotal = soma(intra, fcp);
  const base =
    p.metodo === "base_dupla"
      ? r2(div(sub(vOp, icmsOrigem), sub(UM, div(aliqDestinoTotal, CEM))))
      : r2(vOp);
  const difal = r2(max(ZERO, sub(percentual(base, intra), icmsOrigem)));
  const fcpDestino = r2(percentual(base, fcp));
  return { base, difal, fcpDestino, icmsOrigem };
}

// ------------------------------------------------------------------ cálculo

export function calcularItem(p: ParametrosCalculoItem): CalculoItem {
  const erros: string[] = [];
  const memoria: string[] = [];
  const t = p.tributacao;
  const codigo = texto(t.icms_cst_csosn);
  const simples = p.crt === 1 || p.crt === 4 || (p.crt === 2 && codigo.length === 3);

  const quantidade = lerValor(p.quantidade, "Quantidade", erros);
  if (!positivo(quantidade)) erros.push("Quantidade deve ser maior que zero.");
  const valorUnitario = lerValor(p.valorUnitario, "Valor unitário", erros);
  const desconto = r2(lerValor(p.desconto, "Desconto", erros));
  const frete = r2(lerValor(p.frete, "Frete", erros));
  const seguro = r2(lerValor(p.seguro, "Seguro", erros));
  const outro = r2(lerValor(p.outro, "Outras despesas", erros));
  const quantidadeTrib = informado(p.quantidadeTributavel)
    ? lerValor(p.quantidadeTributavel, "Quantidade tributável", erros)
    : quantidade;

  const vProd = r2(mul(quantidade, valorUnitario));
  if (desconto.v > vProd.v) erros.push("O desconto do item é maior que o valor do produto.");
  const valorOperacao = sub(soma(vProd, frete, seguro, outro), desconto);
  memoria.push(
    `Valor da operação: ${brl(vProd)} − desconto ${brl(desconto)} + frete ${brl(frete)} + seguro ${brl(seguro)} + outras ${brl(outro)} = ${brl(valorOperacao)}.`
  );

  const resultado: CalculoItem = {
    ok: false,
    erros,
    memoria,
    codigoIcms: codigo,
    vProd,
    desconto,
    frete,
    seguro,
    outro,
    valorOperacao,
    ipi: null,
    icms: null,
    desoneracao: null,
    fcp: null,
    st: null,
    fcpSt: null,
    creditoSn: null,
    monofasicoRetido: null,
    pis: null,
    cofins: null,
  };

  // ---------------------------------------------------------------- IPI
  if (p.ipiDestacado && p.modelo === "55") {
    const cstIpi = texto(t.ipi_cst);
    if (cstIpiTributado(cstIpi)) {
      const aliq = lerPercentual(t.ipi_aliquota, "Alíquota do IPI", erros);
      if (aliq === null) {
        erros.push(`CST IPI ${cstIpi} exige alíquota configurada.`);
      } else {
        // Base do IPI: valor da operação (RIPI art. 190); desconto incondicional não integra (STF, RE 567.935).
        const bc = r2(valorOperacao);
        const valor = r2(percentual(bc, aliq));
        resultado.ipi = { bc, aliquota: aliq, valor };
        memoria.push(`IPI: base ${brl(bc)} × ${pct(aliq)} = ${brl(valor)}.`);
      }
    }
  }
  const ipiValor = resultado.ipi?.valor ?? ZERO;
  // IPI integra a base do ICMS próprio quando o destinatário não é contribuinte
  // ou é consumidor final (CF art. 155, § 2º, XI).
  const ipiNaBaseIcms = !p.destinatarioContribuinte || p.consumidorFinal;
  const baseIcmsBruta = soma(valorOperacao, ipiNaBaseIcms ? ipiValor : ZERO);

  // ---------------------------------------------------------------- ICMS
  if (!codigo) {
    erros.push("CST/CSOSN do ICMS não configurado.");
  }
  const aliqIcms = lerPercentual(t.icms_aliquota, "Alíquota do ICMS", erros);
  const reducao = lerPercentual(t.icms_percentual_reducao_bc, "Redução da base do ICMS", erros);
  const modalidade = texto(t.icms_modalidade_bc) || "3";
  if (!MODALIDADES_BC.has(modalidade)) erros.push(`Modalidade da base do ICMS inválida: ${modalidade}.`);

  const calcularProprio = (comReducao: boolean, rotulo: string) => {
    if (aliqIcms === null || !positivo(aliqIcms)) {
      erros.push(`${rotulo} exige alíquota de ICMS maior que zero na regra tributária.`);
      return null;
    }
    if (modalidade !== "3") {
      erros.push(`Modalidade ${modalidade} da base do ICMS próprio ainda não é calculada (use 3 = valor da operação ou informe pela Geranet).`);
      return null;
    }
    const red = comReducao ? reducao : null;
    if (comReducao && (red === null || !positivo(red))) {
      erros.push(`${rotulo} exige percentual de redução da base maior que zero.`);
      return null;
    }
    const bc = r2(red ? sub(baseIcmsBruta, percentual(baseIcmsBruta, red)) : baseIcmsBruta);
    const valor = r2(percentual(bc, aliqIcms));
    memoria.push(
      `ICMS próprio (${codigo}): base ${brl(baseIcmsBruta)}${red ? ` com redução de ${pct(red)} = ${brl(bc)}` : ""} × ${pct(aliqIcms)} = ${brl(valor)}${ipiNaBaseIcms && positivo(ipiValor) ? " (IPI incluído na base)" : ""}.`
    );
    return { bc, aliquota: aliqIcms, valor, modalidade, reducaoBc: red };
  };

  // ICMS próprio "virtual" usado para deduzir do ST (CST 30, CSOSN 201/202/203/900).
  let icmsParaDeduzirSt = ZERO;

  if (!simples) {
    if (CST_TRIBUTA_PROPRIO.has(codigo)) {
      const proprio = calcularProprio(CST_COM_REDUCAO.has(codigo), `CST ${codigo}`);
      if (proprio) {
        resultado.icms = { ...proprio, valorOperacaoDiferimento: null, percentualDiferimento: null, valorDiferido: null };
        icmsParaDeduzirSt = proprio.valor;
        if (codigo === "51") {
          const pDif = lerPercentual(t.icms_percentual_diferimento, "Percentual de diferimento", erros);
          if (pDif === null) {
            erros.push("CST 51 exige percentual de diferimento (pDif) na regra tributária.");
          } else {
            const vOp = proprio.valor;
            const vDif = r2(percentual(vOp, pDif));
            const vIcms = sub(vOp, vDif);
            resultado.icms = {
              ...proprio,
              valor: vIcms,
              valorOperacaoDiferimento: vOp,
              percentualDiferimento: pDif,
              valorDiferido: vDif,
            };
            memoria.push(`Diferimento: ICMS da operação ${brl(vOp)} × ${pct(pDif)} = ${brl(vDif)} diferido; ICMS devido ${brl(vIcms)}.`);
          }
        }
      }
    } else if (codigo === "90") {
      if (aliqIcms !== null && positivo(aliqIcms)) {
        const proprio = calcularProprio(reducao !== null && positivo(reducao), "CST 90");
        if (proprio) {
          resultado.icms = { ...proprio, valorOperacaoDiferimento: null, percentualDiferimento: null, valorDiferido: null };
          icmsParaDeduzirSt = proprio.valor;
        }
      } else {
        memoria.push("CST 90 sem alíquota de ICMS na regra: sem ICMS próprio destacado.");
      }
    } else if (codigo === "30") {
      // Sem ICMS próprio destacado; o ICMS que seria da operação própria é deduzido do ST.
      if (aliqIcms !== null && positivo(aliqIcms)) {
        icmsParaDeduzirSt = r2(percentual(r2(baseIcmsBruta), aliqIcms));
      } else {
        erros.push("CST 30 exige a alíquota do ICMS da operação própria para deduzir do ICMS-ST.");
      }
    } else if (codigo === "61") {
      const adRem = lerValor(t.icms_monofasico_ad_rem, "Alíquota ad rem do ICMS monofásico", erros);
      if (!positivo(adRem)) {
        erros.push("CST 61 exige a alíquota ad rem do ICMS monofásico retido (adRemICMSRet) na regra.");
      } else {
        const valor = r2(mul(quantidadeTrib, adRem));
        resultado.monofasicoRetido = { quantidade: quantidadeTrib, adRem, valor };
        memoria.push(`ICMS monofásico retido anteriormente: ${fixo(quantidadeTrib, 4)} × R$ ${fixo(adRem, 4)} = ${brl(valor)} (informativo).`);
      }
    } else if (!CST_SEM_CALCULO.has(codigo) && codigo) {
      erros.push(`CST ${codigo} do ICMS não é válido para o regime normal ou ainda não é calculado.`);
    }
  } else {
    if (codigo === "101" || codigo === "201" || codigo === "900") {
      const pCred = lerPercentual(t.credito_sn_aliquota, "Alíquota do crédito do Simples", erros);
      if (pCred !== null && positivo(pCred)) {
        // LC 123/2006, art. 23: crédito pela alíquota aplicável sobre o valor da operação.
        const valor = r2(percentual(valorOperacao, pCred));
        resultado.creditoSn = { aliquota: pCred, valor };
        memoria.push(`Crédito do Simples: ${brl(valorOperacao)} × ${pct(pCred)} = ${brl(valor)}.`);
      } else if (codigo !== "900") {
        erros.push(`CSOSN ${codigo} exige a alíquota do crédito do Simples (pCredSN) na regra tributária.`);
      }
    }
    if (codigo === "900" && aliqIcms !== null && positivo(aliqIcms)) {
      const proprio = calcularProprio(reducao !== null && positivo(reducao), "CSOSN 900");
      if (proprio) {
        resultado.icms = { ...proprio, valorOperacaoDiferimento: null, percentualDiferimento: null, valorDiferido: null };
        icmsParaDeduzirSt = proprio.valor;
      }
    }
    if (CSOSN_COM_ST.has(codigo)) {
      // ICMS da operação própria (não destacado no Simples) é deduzido do ST.
      if (aliqIcms !== null && positivo(aliqIcms)) {
        icmsParaDeduzirSt = r2(percentual(r2(valorOperacao), aliqIcms));
      } else {
        erros.push(`CSOSN ${codigo} exige a alíquota do ICMS da operação própria para deduzir do ICMS-ST.`);
      }
    }
    if (!CSOSN_SEM_CALCULO.has(codigo) && !["101", "201", "202", "203", "900"].includes(codigo) && codigo) {
      erros.push(`CSOSN ${codigo} inválido para o Simples Nacional.`);
    }
  }

  // ---------------------------------------------------------------- desoneração
  const motivo = texto(t.icms_motivo_desoneracao);
  if (motivo) {
    if (simples || !CST_DESONERAVEL.has(codigo)) {
      erros.push(`Desoneração do ICMS não se aplica ao ${simples ? "CSOSN" : "CST"} ${codigo}.`);
    } else if (!/^\d{1,2}$/.test(motivo)) {
      erros.push("Motivo da desoneração do ICMS inválido.");
    } else if (aliqIcms === null || !positivo(aliqIcms)) {
      erros.push("A desoneração exige a alíquota do ICMS que seria devida.");
    } else {
      const metodo = texto(t.icms_desoneracao_metodo);
      if (metodo !== "por_fora" && metodo !== "por_dentro") {
        erros.push("Informe na regra o método de cálculo da desoneração (por fora ou por dentro), conforme a legislação da UF.");
      } else {
        const valor = calcularDesoneracao({
          metodo,
          valorOperacao: r2(baseIcmsBruta),
          aliquota: aliqIcms,
          reducaoBc: CST_COM_REDUCAO.has(codigo) || codigo === "90" ? reducao : null,
          icmsDestacado: metodo === "por_fora" ? (resultado.icms?.valor ?? ZERO) : ZERO,
        });
        resultado.desoneracao = { valor, motivo, deduz: Boolean(t.icms_deduz_desoneracao) };
        memoria.push(`ICMS desonerado (${metodo.replace("_", " ")}, motivo ${motivo}): ${brl(valor)}${t.icms_deduz_desoneracao ? ", deduzido do total da nota" : ""}.`);
      }
    }
  }

  // ---------------------------------------------------------------- FCP próprio
  const pFcp = lerPercentual(t.fcp_aliquota, "Alíquota do FCP", erros);
  if (pFcp !== null && positivo(pFcp)) {
    if (!resultado.icms) {
      erros.push(`FCP configurado, mas o ${simples ? "CSOSN" : "CST"} ${codigo} não tem ICMS próprio calculado.`);
    } else {
      const bc = resultado.icms.bc;
      const valor = r2(percentual(bc, pFcp));
      resultado.fcp = { bc, aliquota: pFcp, valor };
      memoria.push(`FCP: base ${brl(bc)} × ${pct(pFcp)} = ${brl(valor)}.`);
    }
  }

  // ---------------------------------------------------------------- ICMS-ST
  const exigeSt = (!simples && CST_COM_ST.has(codigo)) || (simples && CSOSN_COM_ST.has(codigo));
  const stConfigurado = informado(t.icms_st_modalidade_bc) || informado(t.icms_st_aliquota);
  const stOpcional = codigo === "90" || codigo === "900";
  if (exigeSt || (stOpcional && stConfigurado)) {
    const modSt = texto(t.icms_st_modalidade_bc);
    const aliqSt = lerPercentual(t.icms_st_aliquota, "Alíquota do ICMS-ST", erros);
    const redSt = lerPercentual(t.icms_st_percentual_reducao_bc, "Redução da base do ICMS-ST", erros);
    if (!MODALIDADES_BC_ST.has(modSt)) {
      erros.push(`${simples ? "CSOSN" : "CST"} ${codigo} exige a modalidade da base do ICMS-ST na regra.`);
    } else if (!MODALIDADES_ST_CALCULADAS.has(modSt)) {
      erros.push(`Modalidade ${modSt} da base do ICMS-ST (preço tabelado ou listas) exige preço de referência e ainda não é calculada.`);
    } else if (aliqSt === null || !positivo(aliqSt)) {
      erros.push("ICMS-ST exige a alíquota interna do destino (icms_st_aliquota) na regra.");
    } else {
      // A base do ST inclui o IPI (LC 87/1996, art. 8º, II).
      const baseOperacao = soma(valorOperacao, ipiValor);
      let bcSt: Decimal | null = null;
      let mvaUsada: Decimal | null = null;
      if (modSt === "4") {
        const mva = lerPercentual(t.icms_st_mva, "MVA", erros, false);
        if (mva === null) {
          erros.push("Modalidade 4 do ICMS-ST exige a MVA na regra.");
        } else {
          mvaUsada = mva;
          if (t.icms_st_ajustar_mva && p.operacao === "interestadual") {
            if (aliqIcms === null || !positivo(aliqIcms)) {
              erros.push("Ajuste da MVA exige a alíquota interestadual (icms_aliquota) na regra.");
            } else {
              mvaUsada = mvaAjustada(mva, aliqIcms, aliqSt);
              memoria.push(`MVA ajustada: ${pct(mva)} → ${pct(mvaUsada)} (inter ${pct(aliqIcms)}, interna destino ${pct(aliqSt)}).`);
            }
          }
          bcSt = mul(baseOperacao, soma(UM, div(mvaUsada, CEM)));
        }
      } else if (modSt === "5") {
        const pauta = lerValor(t.icms_st_valor_pauta, "Valor de pauta do ICMS-ST", erros);
        if (!positivo(pauta)) {
          erros.push("Modalidade 5 (pauta) exige o valor unitário de pauta na regra.");
        } else {
          // Geranet: maior base entre o valor da operação e pauta × quantidade.
          bcSt = max(baseOperacao, mul(pauta, quantidadeTrib));
        }
      } else {
        bcSt = baseOperacao;
      }
      if (bcSt) {
        if (redSt && positivo(redSt)) bcSt = sub(bcSt, percentual(bcSt, redSt));
        bcSt = r2(bcSt);
        const icmsStBruto = r2(percentual(bcSt, aliqSt));
        const valorSt = r2(max(ZERO, sub(icmsStBruto, icmsParaDeduzirSt)));
        resultado.st = { bc: bcSt, aliquota: aliqSt, valor: valorSt, modalidade: modSt, mva: mvaUsada, reducaoBc: redSt };
        memoria.push(
          `ICMS-ST (modalidade ${modSt}): base ${brl(bcSt)} × ${pct(aliqSt)} = ${brl(icmsStBruto)} − ICMS próprio ${brl(icmsParaDeduzirSt)} = ${brl(valorSt)}.`
        );

        const pFcpSt = lerPercentual(t.fcp_st_aliquota, "Alíquota do FCP-ST", erros);
        if (pFcpSt !== null && positivo(pFcpSt)) {
          const fcpProprio = resultado.fcp?.valor ?? ZERO;
          const valor = r2(max(ZERO, sub(percentual(bcSt, pFcpSt), fcpProprio)));
          resultado.fcpSt = { bc: bcSt, aliquota: pFcpSt, valor };
          memoria.push(`FCP-ST: base ${brl(bcSt)} × ${pct(pFcpSt)} − FCP próprio ${brl(fcpProprio)} = ${brl(valor)}.`);
        }
      }
    }
  } else if (stConfigurado && codigo) {
    erros.push(`A regra define ICMS-ST, mas o ${simples ? "CSOSN" : "CST"} ${codigo} não tem substituição tributária.`);
  }

  if (p.modelo === "65" && CODIGOS_ST_RETENCAO.has(codigo)) {
    erros.push(`${simples ? "CSOSN" : "CST"} ${codigo} (ICMS-ST com retenção) não é aceito em NFC-e. Use NF-e.`);
  }

  // ---------------------------------------------------------------- PIS/COFINS
  const icmsDaBase = t.pis_cofins_excluir_icms_base ? (resultado.icms?.valor ?? ZERO) : ZERO;
  // Base: valor da operação (receita), sem IPI e ICMS-ST; ICMS excluído quando a regra assim define (STF, Tema 69).
  const basePisCofins = r2(max(ZERO, sub(valorOperacao, icmsDaBase)));
  for (const [campo, nome] of [["pis", "PIS"], ["cofins", "COFINS"]] as const) {
    const cst = texto(campo === "pis" ? t.pis_cst : t.cofins_cst);
    const aliqTexto = campo === "pis" ? t.pis_aliquota : t.cofins_aliquota;
    if (!cst) {
      if (p.pisCofinsOmissivel) {
        memoria.push(`${nome}: sem CST a partir de 2027; grupo não enviado.`);
        continue;
      }
      erros.push(`CST de ${nome} não configurado.`);
      continue;
    }
    if (CST_PIS_POR_QUANTIDADE.has(cst)) {
      erros.push(`CST ${cst} de ${nome} (alíquota por unidade) não é suportado pela Geranet (sem qBCProd/vAliqProd documentados).`);
      continue;
    }
    const aliq = lerPercentual(aliqTexto, `Alíquota de ${nome}`, erros);
    if (CST_PIS_SEM_VALOR.has(cst)) {
      if (aliq && positivo(aliq)) erros.push(`CST ${cst} de ${nome} não tem destaque de valor; remova a alíquota da regra.`);
      continue;
    }
    if (["01", "02"].includes(cst) && (aliq === null || !positivo(aliq))) {
      erros.push(`CST ${cst} de ${nome} exige alíquota maior que zero.`);
      continue;
    }
    if (aliq && positivo(aliq)) {
      const valor = r2(percentual(basePisCofins, aliq));
      resultado[campo] = { cst, bc: basePisCofins, aliquota: aliq, valor };
      memoria.push(
        `${nome} (CST ${cst}): base ${brl(basePisCofins)}${positivo(icmsDaBase) ? " (sem o ICMS)" : ""} × ${pct(aliq)} = ${brl(valor)}.`
      );
    }
  }

  resultado.ok = erros.length === 0;
  return resultado;
}

// ------------------------------------------------------------------ totais

export type TotaisCalculados = {
  vProd: Decimal;
  vDesc: Decimal;
  vFrete: Decimal;
  vSeg: Decimal;
  vOutro: Decimal;
  vBC: Decimal;
  vICMS: Decimal;
  vICMSDeson: Decimal;
  vFCP: Decimal;
  vBCST: Decimal;
  vST: Decimal;
  vFCPST: Decimal;
  vIPI: Decimal;
  vPIS: Decimal;
  vCOFINS: Decimal;
  vNF: Decimal;
};

/**
 * Totalizador (grupo ICMSTot) a partir dos itens já arredondados.
 * vNF = vProd − vDesc − vICMSDeson(quando deduz) + vST + vFCPST + vFrete + vSeg + vOutro + vIPI.
 */
export function totalizar(itens: readonly CalculoItem[]): TotaisCalculados {
  const s = (f: (i: CalculoItem) => Decimal | undefined | null) => soma(...itens.map((i) => f(i) ?? ZERO));
  const vProd = s((i) => i.vProd);
  const vDesc = s((i) => i.desconto);
  const vFrete = s((i) => i.frete);
  const vSeg = s((i) => i.seguro);
  const vOutro = s((i) => i.outro);
  const vICMSDeson = s((i) => i.desoneracao?.valor);
  const deduzir = s((i) => (i.desoneracao?.deduz ? i.desoneracao.valor : ZERO));
  const vST = s((i) => i.st?.valor);
  const vFCPST = s((i) => i.fcpSt?.valor);
  const vIPI = s((i) => i.ipi?.valor);
  return {
    vProd,
    vDesc,
    vFrete,
    vSeg,
    vOutro,
    vBC: s((i) => i.icms?.bc),
    vICMS: s((i) => i.icms?.valor),
    vICMSDeson,
    vFCP: s((i) => i.fcp?.valor),
    vBCST: s((i) => i.st?.bc),
    vST,
    vFCPST,
    vIPI,
    vPIS: s((i) => i.pis?.valor),
    vCOFINS: s((i) => i.cofins?.valor),
    vNF: sub(soma(vProd, vST, vFCPST, vFrete, vSeg, vOutro, vIPI), soma(vDesc, deduzir)),
  };
}
