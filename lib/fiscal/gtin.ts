/**
 * Validação de GTIN (cEAN / cEANTrib) para NF-e e NFC-e.
 *
 * A NF-e só aceita no cEAN um GTIN-8, 12, 13 ou 14 com dígito verificador
 * válido, ou o literal "SEM GTIN" (MOC 7.0, campos I03 e I12; NT 2017.001).
 * Códigos internos, de balança ou de circulação restrita não são GTIN e
 * provocam rejeição se forem enviados: nesses casos a nota usa "SEM GTIN".
 *
 * Limite conhecido: a SEFAZ também confere prefixos GS1 Brasil (789/790)
 * no Cadastro Centralizado de GTIN (CCG). Essa consulta não é feita aqui.
 */

export const SEM_GTIN = "SEM GTIN";

const TAMANHOS_GTIN = new Set([8, 12, 13, 14]);

export type ResultadoGtin =
  | { valido: true; gtin: string }
  | {
      valido: false;
      motivo:
        | "vazio"
        | "caracteres_invalidos"
        | "tamanho_invalido"
        | "digito_verificador"
        | "circulacao_restrita"
        | "zerado";
    };

export function digitoVerificadorGtin(semDigito: string) {
  let soma = 0;
  // Da direita para a esquerda, pesos 3,1,3,1...
  for (let i = semDigito.length - 1, peso = 3; i >= 0; i -= 1) {
    soma += Number(semDigito[i]) * peso;
    peso = peso === 3 ? 1 : 3;
  }
  return (10 - (soma % 10)) % 10;
}

export function validarGtin(valor: unknown): ResultadoGtin {
  const bruto = String(valor ?? "").trim();
  if (!bruto || bruto.toUpperCase() === SEM_GTIN) {
    return { valido: false, motivo: "vazio" };
  }

  // Aceita espaços e hífens de digitação; qualquer outra coisa não é GTIN.
  const limpo = bruto.replace(/[\s-]/g, "");
  if (!/^\d+$/.test(limpo)) {
    return { valido: false, motivo: "caracteres_invalidos" };
  }

  if (!TAMANHOS_GTIN.has(limpo.length)) {
    return { valido: false, motivo: "tamanho_invalido" };
  }

  if (/^0+$/.test(limpo)) {
    return { valido: false, motivo: "zerado" };
  }

  const dv = Number(limpo.at(-1));
  if (digitoVerificadorGtin(limpo.slice(0, -1)) !== dv) {
    return { valido: false, motivo: "digito_verificador" };
  }

  // Faixas GS1 de circulação restrita (uso interno, peso variável).
  // GTIN-12/13/14 normalizados para 13 dígitos sem o indicador.
  if (limpo.length >= 12) {
    const gtin13 = limpo.padStart(14, "0").slice(1);
    if (
      gtin13.startsWith("2") ||
      gtin13.startsWith("02") ||
      gtin13.startsWith("04")
    ) {
      return { valido: false, motivo: "circulacao_restrita" };
    }
  }

  return { valido: true, gtin: limpo };
}

/** Valor para o campo cEAN/cEANTrib: o GTIN válido ou "SEM GTIN". */
export function gtinParaNotaFiscal(valor: unknown) {
  const resultado = validarGtin(valor);
  return resultado.valido ? resultado.gtin : SEM_GTIN;
}

const DESCRICAO_MOTIVO: Record<Exclude<ResultadoGtin, { valido: true }>["motivo"], string> = {
  vazio: "sem código de barras",
  caracteres_invalidos: "o código de barras tem letras ou símbolos",
  tamanho_invalido: "o código de barras não tem 8, 12, 13 ou 14 dígitos",
  digito_verificador: "o dígito verificador do código de barras não confere",
  circulacao_restrita: "o código de barras é de uso interno ou de balança (circulação restrita)",
  zerado: "o código de barras está zerado",
};

/**
 * Aviso para cadastro: código preenchido que não é GTIN. Não bloqueia;
 * a nota sairá com "SEM GTIN".
 */
export function avisoGtinCadastro(valor: unknown): string | null {
  const resultado = validarGtin(valor);
  if (resultado.valido || resultado.motivo === "vazio") return null;
  return `Código de barras não é um GTIN válido (${DESCRICAO_MOTIVO[resultado.motivo]}); a nota fiscal sairá com "SEM GTIN".`;
}
