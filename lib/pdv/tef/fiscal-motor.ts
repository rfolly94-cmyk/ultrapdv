import { cnpjCredenciadoraPayGo } from "@/lib/fiscal/tef/credenciadoras-paygo";

export type DadosFiscaisMotor = {
  autorizacao: string | null;
  bandeiraNome: string | null;
  rede: string | null;
  instituicao: string | null;
  cnpjCredenciadora: string | null;
  cnpjRecebedor: string | null;
  parcelas: number | null;
};

function texto(valor: unknown, limite: number) {
  const limpo = String(valor ?? "").replace(/[\r\n]/g, "").trim();
  if (!limpo || limpo.length > limite || /^\d{13,19}$/.test(limpo)) {
    return null;
  }
  return limpo;
}

function cnpj(valor: unknown) {
  const digitos = String(valor ?? "").replace(/\D/g, "");
  return digitos.length === 14 ? digitos : null;
}

function mesmo(esquerda: string | null, direita: string | null) {
  return Boolean(esquerda && direita && esquerda.localeCompare(direita, undefined, { sensitivity: "accent" }) === 0);
}

/**
 * Aceita só o que a biblioteca devolveu na sessão da venda.
 * O nome da rede não vira bandeira. Referência de confirmação não vira cAut.
 * O comprovante não entra neste objeto.
 */
export function dadosFiscaisDoMotor(bruto: unknown): DadosFiscaisMotor | null {
  const fiscal = bruto && typeof bruto === "object" ? bruto as Record<string, unknown> : null;
  if (!fiscal) {
    return null;
  }
  const rede = texto(fiscal.rede, 40);
  let bandeiraNome = texto(fiscal.bandeiraNome, 40);
  if (mesmo(bandeiraNome, rede)) {
    bandeiraNome = null;
  }
  const autorizacao = texto(fiscal.autorizacao, 20);
  const instituicao = texto(fiscal.instituicao, 40);
  const cnpjInformado = cnpj(fiscal.cnpjCredenciadora);
  const cnpjCredenciadora = cnpjInformado ?? cnpjCredenciadoraPayGo(rede);
  const cnpjRecebedor = cnpj(fiscal.cnpjRecebedor);
  const parcelas = parcelasAutorizadas(fiscal.parcelas);
  if (!autorizacao && !bandeiraNome && !rede && !instituicao && !cnpjCredenciadora && !cnpjRecebedor && !parcelas) {
    return null;
  }
  return {
    autorizacao,
    bandeiraNome,
    rede,
    instituicao,
    cnpjCredenciadora,
    cnpjRecebedor,
    parcelas,
  };
}

function parcelasAutorizadas(valor: unknown) {
  return typeof valor === "number" && Number.isInteger(valor) && valor >= 1 && valor <= 99 ? valor : null;
}

/**
 * Escolhe a linha de crédito que corresponde à cobrança autorizada.
 * Sem correspondência única, nenhuma linha é alterada.
 */
export function pagamentoParcelado<T extends { valor?: unknown; autorizacao?: unknown }>(
  pagamentos: T[],
  cobranca: { valorCentavos: number; autorizacao: string | null }
): T | null {
  const doValor = pagamentos.filter((item) => Math.round(Number(item.valor ?? 0) * 100) === cobranca.valorCentavos);
  const daAutorizacao = cobranca.autorizacao
    ? doValor.filter((item) => String(item.autorizacao ?? "").trim() === cobranca.autorizacao)
    : [];
  if (daAutorizacao.length === 1) {
    return daAutorizacao[0];
  }
  const semAutorizacao = doValor.filter((item) => !String(item.autorizacao ?? "").trim());
  return daAutorizacao.length === 0 && semAutorizacao.length === 1 ? semAutorizacao[0] : null;
}

export function recebedorFiscal(fiscal: DadosFiscaisMotor, cnpjEmpresa: string | null) {
  return fiscal.cnpjRecebedor ?? cnpj(cnpjEmpresa);
}
