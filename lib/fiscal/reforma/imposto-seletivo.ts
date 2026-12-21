/**
 * Imposto Seletivo (LC 214/2025, arts. 409 a 438; Lei 15.588/2026).
 *
 * Leiaute e regras: NT 2026.013 v1.00 (campos em produção em 02/02/2027,
 * regras de validação em 15/03/2027). Produtos, alíquotas e vigências: tabela
 * NCMIS do IT 2026.004 v1.00 (tabela-ncmis.ts, cópia da planilha oficial).
 *
 * Estado: estrutura e cálculo prontos, SEM transmissão. A API da Geranet não
 * documenta o grupo IS; item marcado como sujeito ao imposto bloqueia a
 * emissão (campos-reforma-item.ts). Só avisar pelo NCM é proposital: constar
 * da tabela não diz quem é o contribuinte da operação (fabricante, importador
 * ou revendedor), e a regra que exige o grupo pelo NCM (UB01-30, rejeição
 * 1013) ainda é "implementação futura".
 */

import {
  arredondar,
  CEM,
  dec,
  div,
  mul,
  percentual,
  soma,
  sub,
  UM,
  ZERO,
  type Decimal,
} from "@/lib/fiscal/motor-tributario/calculo/decimal";

import { LINHAS_NCMIS } from "./tabela-ncmis";

export const IMPOSTO_SELETIVO_CAMPOS_PRODUCAO = "2027-02-02";
export const IMPOSTO_SELETIVO_REGRAS_PRODUCAO = "2027-03-15";

export type LinhaNcmIs = {
  ncm: string;
  /** Destaque da TIPI; null = NCM sem destaque. */
  extipi: string | null;
  anexo: string | null;
  /** Alíquota ad valorem (%); null quando a alíquota depende de regra. */
  pIS: string | null;
  regraAliquota: string | null;
  adRemIS: string | null;
  uTrib: string | null;
  /** Regra própria da base de cálculo (fumígenos até 31/12/2027). */
  regraBase: string | null;
  exigeAdRem: boolean;
  exigeQTrib: boolean;
  exigeInfAlcool: boolean;
  inicio: string;
  fim: string | null;
};

export const TABELA_NCMIS: readonly LinhaNcmIs[] = LINHAS_NCMIS.map(
  ([ncm, extipi, anexo, pIS, regraAliquota, adRemIS, uTrib, regraBase, exigeAdRem, exigeQTrib, exigeInfAlcool, inicio, fim]) => ({
    ncm, extipi, anexo, pIS, regraAliquota, adRemIS, uTrib, regraBase, exigeAdRem, exigeQTrib, exigeInfAlcool, inicio, fim,
  })
);

/** Linhas vigentes do NCM na data (uma por destaque EXTIPI). */
export function linhasNcmIs(
  ncm: unknown,
  data: string,
  linhas: readonly LinhaNcmIs[] = TABELA_NCMIS
): LinhaNcmIs[] {
  const codigo = String(ncm ?? "").replace(/\D/g, "");
  return linhas.filter((l) => l.ncm === codigo && data >= l.inicio && (!l.fim || data <= l.fim));
}

/** Aviso de conferência para NCM da tabela NCMIS. MEI é dispensado (UB01-30, exceção 1). */
export function avisoImpostoSeletivo(p: { ncm: unknown; data: string; crt: number }): string | null {
  if (p.crt === 4 || p.data < IMPOSTO_SELETIVO_CAMPOS_PRODUCAO) return null;
  if (linhasNcmIs(p.ncm, p.data).length === 0) return null;
  return "o NCM consta da tabela do Imposto Seletivo. Confirme com a contabilidade se a sua empresa é contribuinte nesta operação (fabricante ou importador); o envio do imposto ainda depende da Geranet.";
}

export type EntradaImpostoSeletivo = {
  linha: LinhaNcmIs;
  /** vBCIS, já definida conforme a regra da base (valor da operação, de referência etc.). */
  base: number | string;
  /** Exigida quando a linha tem alíquota por regra (veículos): nunca é deduzida aqui. */
  aliquota?: number | string | null;
  /** qTrib, na unidade uTrib da linha. */
  quantidadeTributavel?: number | string | null;
  /** pRedAliqIS (%). */
  reducao?: number | string | null;
};

export type ResultadoImpostoSeletivo =
  | { ok: true; base: Decimal; pIS: Decimal; pAliqEfetIS: Decimal; adRemIS: Decimal; vIS: Decimal }
  | { ok: false; erros: string[] };

/**
 * vIS = vBCIS × pAliqEfetIS/100 + adRemIS × qTrib (NT 2026.013, UB11).
 * A redução só alcança a parcela ad valorem, exceto a de 100%, que zera as duas.
 */
export function calcularImpostoSeletivo(p: EntradaImpostoSeletivo): ResultadoImpostoSeletivo {
  const erros: string[] = [];
  const informada = p.linha.pIS ?? p.aliquota;
  if (informada === null || informada === undefined || String(informada).trim() === "") {
    erros.push(`A alíquota do Imposto Seletivo do NCM ${p.linha.ncm} depende de regra (${p.linha.regraAliquota ?? "não informada"}) e precisa ser informada.`);
  }
  const semQuantidade = p.quantidadeTributavel === null || p.quantidadeTributavel === undefined || p.quantidadeTributavel === "";
  if (p.linha.exigeAdRem && (!p.linha.adRemIS || semQuantidade)) {
    erros.push(`O NCM ${p.linha.ncm} tem alíquota específica e exige a quantidade em ${p.linha.uTrib ?? "unidade tributável"}.`);
  }
  if (erros.length > 0) return { ok: false, erros };

  const base = arredondar(dec(p.base), 2);
  const pIS = dec(informada);
  const reducao = dec(p.reducao);
  if (reducao.v < ZERO.v || reducao.v > CEM.v) return { ok: false, erros: ["Redução do Imposto Seletivo deve estar entre 0 e 100."] };
  const pAliqEfetIS = arredondar(mul(pIS, sub(UM, div(reducao, CEM))), 4);
  const adRemIS = p.linha.exigeAdRem && reducao.v < CEM.v ? dec(p.linha.adRemIS) : ZERO;
  const vIS = arredondar(soma(percentual(base, pAliqEfetIS), mul(adRemIS, dec(p.quantidadeTributavel))), 2);
  return { ok: true, base, pIS, pAliqEfetIS, adRemIS, vIS };
}
