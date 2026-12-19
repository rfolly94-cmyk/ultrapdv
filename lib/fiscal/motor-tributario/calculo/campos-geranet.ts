/**
 * Conversão do cálculo do item para os campos do item da API Geranet
 * (POST /api/v1/nfe/emitir, `nfe.itens[]`).
 *
 * Só usa nomes presentes no OpenAPI da Geranet (conferidos em
 * docs/motor-fiscal/03-fase-2.md, seção “Contrato Geranet”). Quem calcula:
 * - UltraPDV: ICMS próprio, diferimento, desoneração, FCP, ICMS-ST, FCP-ST,
 *   crédito do Simples, monofásico retido, PIS, COFINS e IPI (a Geranet usa
 *   os valores informados e não os calcula);
 * - Geranet: DIFAL (automático), IBS/CBS e gTribSN (a partir das alíquotas),
 *   vTotTrib/IBPT e os totais da nota (soma dos itens).
 */

import { fixo, positivo } from "./decimal";
import type { CalculoItem } from "./calcular-item";

/** Nomes de campos do item usados pelo motor (todos documentados no OpenAPI Geranet). */
export const CAMPOS_GERANET_CALCULADOS = [
  "icmsModBc",
  "icmsRedBc",
  "icmsBc",
  "icmsAliquota",
  "icmsValor",
  "vICMSOp",
  "pDif",
  "vICMSDif",
  "icmsValorDesonerado",
  "icmsMotivoDesoneracao",
  "indDeduzDeson",
  "icmsFcpBc",
  "icmsFcpAliquota",
  "icmsFcpValor",
  "icmsModBcSt",
  "icmsMva",
  "icmsRedBcSt",
  "icmsBcSt",
  "icmsStAliquota",
  "icmsStValor",
  "icmsFcpStBc",
  "icmsFcpStAliquota",
  "icmsFcpStValor",
  "pCredSN",
  "vCredICMSSN",
  "qBCMonoRet",
  "adRemICMSRet",
  "vICMSMonoRet",
  "pisBc",
  "pisAliquota",
  "pisValor",
  "cofinsBc",
  "cofinsAliquota",
  "cofinsValor",
  "ipiBc",
  "ipiAliquota",
  "ipiValor",
] as const;

export type CampoGeranetCalculado = (typeof CAMPOS_GERANET_CALCULADOS)[number];

const p4 = (d: Parameters<typeof fixo>[0]) => fixo(d, 4);
const v2 = (d: Parameters<typeof fixo>[0]) => fixo(d, 2);

export function camposGeranetDoCalculo(calc: CalculoItem): Partial<Record<CampoGeranetCalculado, string>> {
  if (!calc.ok) {
    throw new Error(`Cálculo tributário do item inválido: ${calc.erros.join(" ")}`);
  }
  const c: Partial<Record<CampoGeranetCalculado, string>> = {};

  if (calc.icms) {
    c.icmsModBc = calc.icms.modalidade;
    if (calc.icms.reducaoBc && positivo(calc.icms.reducaoBc)) c.icmsRedBc = p4(calc.icms.reducaoBc);
    c.icmsBc = v2(calc.icms.bc);
    c.icmsAliquota = p4(calc.icms.aliquota);
    c.icmsValor = v2(calc.icms.valor);
    if (calc.icms.valorOperacaoDiferimento && calc.icms.percentualDiferimento && calc.icms.valorDiferido) {
      c.vICMSOp = v2(calc.icms.valorOperacaoDiferimento);
      c.pDif = p4(calc.icms.percentualDiferimento);
      c.vICMSDif = v2(calc.icms.valorDiferido);
    }
  }
  if (calc.desoneracao) {
    c.icmsValorDesonerado = v2(calc.desoneracao.valor);
    c.icmsMotivoDesoneracao = calc.desoneracao.motivo;
    c.indDeduzDeson = calc.desoneracao.deduz ? "1" : "0";
  }
  if (calc.fcp) {
    c.icmsFcpBc = v2(calc.fcp.bc);
    c.icmsFcpAliquota = p4(calc.fcp.aliquota);
    c.icmsFcpValor = v2(calc.fcp.valor);
  }
  if (calc.st) {
    c.icmsModBcSt = calc.st.modalidade;
    if (calc.st.mva && calc.st.modalidade === "4") c.icmsMva = p4(calc.st.mva);
    if (calc.st.reducaoBc && positivo(calc.st.reducaoBc)) c.icmsRedBcSt = p4(calc.st.reducaoBc);
    c.icmsBcSt = v2(calc.st.bc);
    c.icmsStAliquota = p4(calc.st.aliquota);
    c.icmsStValor = v2(calc.st.valor);
  }
  if (calc.fcpSt) {
    c.icmsFcpStBc = v2(calc.fcpSt.bc);
    c.icmsFcpStAliquota = p4(calc.fcpSt.aliquota);
    c.icmsFcpStValor = v2(calc.fcpSt.valor);
  }
  if (calc.creditoSn) {
    c.pCredSN = p4(calc.creditoSn.aliquota);
    c.vCredICMSSN = v2(calc.creditoSn.valor);
  }
  if (calc.monofasicoRetido) {
    c.qBCMonoRet = p4(calc.monofasicoRetido.quantidade);
    c.adRemICMSRet = p4(calc.monofasicoRetido.adRem);
    c.vICMSMonoRet = v2(calc.monofasicoRetido.valor);
  }
  if (calc.pis) {
    c.pisBc = v2(calc.pis.bc);
    c.pisAliquota = p4(calc.pis.aliquota);
    c.pisValor = v2(calc.pis.valor);
  }
  if (calc.cofins) {
    c.cofinsBc = v2(calc.cofins.bc);
    c.cofinsAliquota = p4(calc.cofins.aliquota);
    c.cofinsValor = v2(calc.cofins.valor);
  }
  if (calc.ipi) {
    c.ipiBc = v2(calc.ipi.bc);
    c.ipiAliquota = p4(calc.ipi.aliquota);
    c.ipiValor = v2(calc.ipi.valor);
  }
  return c;
}
