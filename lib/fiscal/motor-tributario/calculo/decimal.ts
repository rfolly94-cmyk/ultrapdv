/**
 * Aritmética decimal exata para cálculos fiscais.
 *
 * Valores são inteiros BigInt em escala fixa (10 casas). Nenhuma conta
 * intermediária passa por ponto flutuante: 0,1 + 0,2 = 0,3 exatamente.
 * Arredondamento: meio para cima (half-up, afastando de zero), aplicado só
 * quando o valor é fixado em casas (valores de 2 casas por item, alíquotas
 * de 4 casas), como no leiaute da NF-e.
 */

const ESCALA = 10;
const FATOR = BigInt(10) ** BigInt(ESCALA);

export type Decimal = { readonly v: bigint };

const cache = new Map<number, bigint>();
function potencia(casas: number) {
  let p = cache.get(casas);
  if (p === undefined) {
    p = BigInt(10) ** BigInt(casas);
    cache.set(casas, p);
  }
  return p;
}

/** Divide com arredondamento meio para cima (afastando de zero). */
function dividirArredondando(numerador: bigint, divisor: bigint): bigint {
  if (divisor === BigInt(0)) throw new Error("Divisão por zero em cálculo fiscal.");
  const negativo = numerador < BigInt(0) !== divisor < BigInt(0);
  const n = numerador < BigInt(0) ? -numerador : numerador;
  const d = divisor < BigInt(0) ? -divisor : divisor;
  let q = n / d;
  if ((n % d) * BigInt(2) >= d) q += BigInt(1);
  return negativo ? -q : q;
}

/**
 * Converte texto/número para Decimal. Aceita "1234.56", "1.234,56", "1234,56".
 * Número JS é convertido pela representação textual mais curta (0.1 → "0.1"),
 * nunca pelo valor binário.
 */
export function dec(valor: Decimal | number | string | null | undefined, nome = "Valor"): Decimal {
  if (valor && typeof valor === "object" && "v" in valor) return valor;
  if (valor === null || valor === undefined || valor === "") return { v: BigInt(0) };
  if (typeof valor === "number" && !Number.isFinite(valor)) throw new Error(`${nome} possui valor inválido.`);

  let texto = String(valor).trim();
  if (typeof valor === "number" && /e/i.test(texto)) {
    texto = valor.toFixed(ESCALA);
  }
  if (texto.includes(",")) {
    texto = texto.replace(/\./g, "").replace(",", ".");
  }
  const m = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(texto);
  if (!m || (m[2] === "" && (m[3] ?? "") === "")) throw new Error(`${nome} possui valor inválido.`);
  const sinal = m[1] === "-" ? BigInt(-1) : BigInt(1);
  const inteiro = BigInt(m[2] || "0");
  let fracao = m[3] ?? "";
  let extra = BigInt(0);
  if (fracao.length > ESCALA) {
    // arredonda o excedente meio para cima
    extra = Number(fracao[ESCALA]) >= 5 ? BigInt(1) : BigInt(0);
    fracao = fracao.slice(0, ESCALA);
  }
  const frac = BigInt((fracao + "0".repeat(ESCALA)).slice(0, ESCALA) || "0");
  return { v: sinal * (inteiro * FATOR + frac + extra) };
}

export const ZERO: Decimal = { v: BigInt(0) };
export const CEM: Decimal = dec(100);
export const UM: Decimal = dec(1);

export function soma(...valores: Decimal[]): Decimal {
  return { v: valores.reduce((acc, x) => acc + x.v, BigInt(0)) };
}

export function sub(a: Decimal, b: Decimal): Decimal {
  return { v: a.v - b.v };
}

export function mul(a: Decimal, b: Decimal): Decimal {
  return { v: dividirArredondando(a.v * b.v, FATOR) };
}

export function div(a: Decimal, b: Decimal): Decimal {
  return { v: dividirArredondando(a.v * FATOR, b.v) };
}

/** a × p / 100 (aplica percentual). */
export function percentual(a: Decimal, p: Decimal): Decimal {
  return { v: dividirArredondando(a.v * p.v, FATOR * BigInt(100)) };
}

export function arredondar(a: Decimal, casas: number): Decimal {
  const corte = potencia(ESCALA - casas);
  return { v: dividirArredondando(a.v, corte) * corte };
}

export function max(a: Decimal, b: Decimal): Decimal {
  return a.v >= b.v ? a : b;
}

export function positivo(a: Decimal) {
  return a.v > BigInt(0);
}

export function negativo(a: Decimal) {
  return a.v < BigInt(0);
}

export function ehZero(a: Decimal) {
  return a.v === BigInt(0);
}

export function igual(a: Decimal, b: Decimal) {
  return a.v === b.v;
}

export function maiorQue(a: Decimal, b: Decimal) {
  return a.v > b.v;
}

/** Texto com ponto decimal e exatamente `casas` casas (arredondado). */
export function fixo(a: Decimal, casas: number): string {
  const r = arredondar(a, casas).v;
  const neg = r < BigInt(0);
  const abs = neg ? -r : r;
  const inteiro = abs / FATOR;
  const frac = (abs % FATOR).toString().padStart(ESCALA, "0").slice(0, casas);
  return `${neg ? "-" : ""}${inteiro.toString()}${casas > 0 ? `.${frac}` : ""}`;
}

/** Apenas para exibição e compatibilidade com código legado. */
export function paraNumero(a: Decimal): number {
  return Number(fixo(a, ESCALA));
}
