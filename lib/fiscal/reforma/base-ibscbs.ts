/**
 * Base de cálculo e valores de IBS/CBS por item.
 *
 * LC 214/2025, art. 12: a base é o valor da operação, com frete, seguro e
 * demais importâncias cobradas; não a integram os descontos incondicionais, o
 * IPI, o próprio IBS/CBS e, de 2026 a 2032, o ICMS, o ISS, o PIS e a COFINS.
 * ICMS-ST, FCP-ST e IPI são cobrados por fora e já não estão no valor da
 * operação calculado pelo motor.
 *
 * Sem `baseCalculoIbscbs`, a Geranet usa o valor bruto do produto (sem tirar
 * desconto nem ICMS), por isso a base é sempre enviada.
 */

import type { CalculoItem } from "@/lib/fiscal/motor-tributario/calculo/calcular-item";
import {
  arredondar,
  CEM,
  dec,
  div,
  max,
  mul,
  percentual,
  soma,
  sub,
  UM,
  ZERO,
  type Decimal,
} from "@/lib/fiscal/motor-tributario/calculo/decimal";

/** CST com ind_gIBSCBS = 1 (Tabela CST/cClassTrib do Portal da NF-e). */
export const CST_COM_GRUPO_IBSCBS: ReadonlySet<string> = new Set([
  "000", "010", "011", "200", "220", "221", "222", "510", "515", "550",
]);

type BaseDoCalculo = Pick<CalculoItem, "valorOperacao" | "desoneracao" | "icms" | "fcp" | "pis" | "cofins">;

/** Desoneração do ICMS abatida do total reduz o valor cobrado do cliente. */
function valorCobrado(c: Pick<CalculoItem, "valorOperacao" | "desoneracao">): Decimal {
  return c.desoneracao?.deduz ? sub(c.valorOperacao, c.desoneracao.valor) : c.valorOperacao;
}

/** vBC do IBS/CBS no regime regular. */
export function baseRegularIbscbs(c: BaseDoCalculo): Decimal {
  const fora = soma(
    c.icms?.valor ?? ZERO,
    c.fcp?.valor ?? ZERO,
    c.pis?.valor ?? ZERO,
    c.cofins?.valor ?? ZERO
  );
  return arredondar(max(ZERO, sub(valorCobrado(c), fora)), 2);
}

/** Receita bruta do item no Simples (LC 123/2006, art. 3º, § 1º): sem descontos incondicionais. */
export function baseSimplesIbscbs(c: BaseDoCalculo): Decimal {
  return arredondar(max(ZERO, valorCobrado(c)), 2);
}

/** Valor total do item (vItem), regra VB01-10: vProd − desconto − desoneração + ST + FCP-ST + acessórias + IPI. */
export function valorTotalItemFiscal(
  c: Pick<CalculoItem, "valorOperacao" | "desoneracao" | "st" | "fcpSt" | "ipi">
): Decimal {
  return arredondar(soma(valorCobrado(c), c.st?.valor ?? ZERO, c.fcpSt?.valor ?? ZERO, c.ipi?.valor ?? ZERO), 2);
}

/** pAliqEfet = p × (1 − pRedAliq/100), 4 casas (regras UB27-10, UB46-10 e UB65-10). */
export function aliquotaEfetiva(aliquota: Decimal, reducao: Decimal): Decimal {
  return arredondar(mul(aliquota, sub(UM, div(reducao, CEM))), 4);
}

export type ValoresIbscbs = {
  base: Decimal;
  aliqEfetUf: Decimal;
  aliqEfetMun: Decimal;
  aliqEfetCbs: Decimal;
  vIBSUF: Decimal;
  vIBSMun: Decimal;
  vIBS: Decimal;
  vCBS: Decimal;
};

type Entrada = Decimal | number | string | null | undefined;

/** Valores do item pelas fórmulas das rejeições 1041, 1052, 1150 e 1069, para conferência. */
export function calcularValoresIbscbs(p: {
  base: Entrada;
  ibsUf: Entrada;
  ibsMunicipio: Entrada;
  cbs: Entrada;
  reducaoIbsUf?: Entrada;
  reducaoIbsMunicipio?: Entrada;
  reducaoCbs?: Entrada;
}): ValoresIbscbs {
  const base = arredondar(dec(p.base), 2);
  const aliqEfetUf = aliquotaEfetiva(dec(p.ibsUf), dec(p.reducaoIbsUf));
  const aliqEfetMun = aliquotaEfetiva(dec(p.ibsMunicipio), dec(p.reducaoIbsMunicipio));
  const aliqEfetCbs = aliquotaEfetiva(dec(p.cbs), dec(p.reducaoCbs));
  const v = (a: Decimal) => arredondar(percentual(base, a), 2);
  const vIBSUF = v(aliqEfetUf);
  const vIBSMun = v(aliqEfetMun);
  return { base, aliqEfetUf, aliqEfetMun, aliqEfetCbs, vIBSUF, vIBSMun, vIBS: soma(vIBSUF, vIBSMun), vCBS: v(aliqEfetCbs) };
}
