/**
 * CNPJ alfanumérico (IN RFB nº 2.229/2024; atribuído a novas inscrições
 * desde julho de 2026). Formato: 12 posições alfanuméricas (0-9, A-Z)
 * seguidas de 2 dígitos verificadores numéricos.
 *
 * Dígito verificador: cada caractere vale (código ASCII − 48), ou seja,
 * "0".."9" = 0..9 e "A".."Z" = 17..42; pesos 2..9 da direita para a
 * esquerda, em ciclo; resto da divisão por 11; resto 0 ou 1 → DV 0,
 * senão 11 − resto. Para CNPJ só numérico o cálculo coincide com o
 * algoritmo tradicional.
 *
 * Fase 0: este módulo é a base para o suporte completo (cadastro,
 * destinatário, chave de acesso). Até lá, a emissão recusa CNPJ
 * alfanumérico com mensagem clara, em vez de apagar as letras.
 */

export const MENSAGEM_CNPJ_ALFANUMERICO_NAO_SUPORTADO =
  "CNPJ alfanumérico ainda não é suportado na emissão fiscal do UltraPDV. " +
  "A emissão foi interrompida para não enviar um CNPJ incorreto. " +
  "O suporte está previsto no plano do motor fiscal.";

export function normalizarCnpj(valor: unknown) {
  return String(valor ?? "")
    .trim()
    .toUpperCase()
    .replace(/[.\-/\s]/g, "");
}

function valorCaractere(caractere: string) {
  return caractere.charCodeAt(0) - 48;
}

export function digitoVerificadorCnpj(base: string) {
  let soma = 0;
  let peso = 2;
  for (let i = base.length - 1; i >= 0; i -= 1) {
    soma += valorCaractere(base[i]!) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  return resto < 2 ? 0 : 11 - resto;
}

export function cnpjValidoAlfanumerico(valor: unknown) {
  const cnpj = normalizarCnpj(valor);
  if (!/^[0-9A-Z]{12}\d{2}$/.test(cnpj)) return false;
  if (/^(\d)\1{13}$/.test(cnpj)) return false;
  const dv1 = digitoVerificadorCnpj(cnpj.slice(0, 12));
  const dv2 = digitoVerificadorCnpj(cnpj.slice(0, 12) + dv1);
  return cnpj.endsWith(`${dv1}${dv2}`);
}

/** CNPJ no formato novo (com ao menos uma letra nas 12 primeiras posições). */
export function ehCnpjAlfanumerico(valor: unknown) {
  const cnpj = normalizarCnpj(valor);
  return /^[0-9A-Z]{12}\d{2}$/.test(cnpj) && /[A-Z]/.test(cnpj);
}

/**
 * Proteção temporária: impede que um CNPJ alfanumérico perca as letras
 * ao passar por uma limpeza "só dígitos".
 */
export function recusarCnpjAlfanumericoNaoSuportado(valor: unknown) {
  if (ehCnpjAlfanumerico(valor)) {
    throw new Error(MENSAGEM_CNPJ_ALFANUMERICO_NAO_SUPORTADO);
  }
}
