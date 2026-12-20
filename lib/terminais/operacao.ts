/**
 * Formato comum da operação assinada pelo computador. Usado no navegador e no
 * servidor: os dois precisam chegar ao mesmo resumo dos mesmos dados.
 */

export type TipoOperacaoAssinada =
  | "venda"
  | "editar"
  | "nfe"
  | "receber"
  | "estornar"
  | "cancelar"
  | "cancelar_itens"
  | "devolver";

export type AssinaturaOperacao = {
  /** Chave pública temporária do Connector. */
  chave: string;
  assinatura: string;
  /** Sorteado a cada envio: a mesma assinatura não serve duas vezes. */
  nonce: string;
  /** Segundos desde 1970, no relógio do servidor. */
  momento: number;
};

/** Anunciado pelo Connector que assina operações. */
export const RECURSO_OPERACAO = "operacao-assinada-v1";

/** A tela identifica o computador de novo e repete a operação uma vez. */
export const CODIGO_COMPUTADOR = "COMPUTADOR_NAO_CONFIRMADO";

export function operacaoAssinada(tipo: TipoOperacaoAssinada, alvo: string) {
  return `${tipo}:${alvo.toLowerCase()}`;
}

/** Mesmo texto para os mesmos dados, em qualquer ordem. Campo ausente não conta. */
export function textoCanonico(valor: unknown): string {
  if (Array.isArray(valor)) {
    return `[${valor.map(textoCanonico).join()}]`;
  }
  if (valor !== null && typeof valor === "object") {
    const campos = valor as Record<string, unknown>;
    return `{${Object.keys(campos)
      .filter((nome) => campos[nome] !== undefined)
      .sort()
      .map((nome) => `${JSON.stringify(nome)}:${textoCanonico(campos[nome])}`)
      .join()}}`;
  }
  return JSON.stringify(valor) ?? "null";
}

export function base64Url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export async function resumoDosDados(dados: unknown) {
  return base64Url(
    new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(textoCanonico(dados))
      )
    )
  );
}

/** Manter igual a print-agent/src/operacao-assinada.mjs. */
export function textoDaOperacao(campos: {
  origem: string;
  empresaId: string;
  sessaoId: string;
  operacao: string;
  resumo: string;
  nonce: string;
  momento: number;
}) {
  return [
    "ultrapdv-operacao-v1",
    campos.origem,
    campos.empresaId,
    campos.sessaoId,
    campos.operacao,
    campos.resumo,
    campos.nonce,
    campos.momento,
  ].join("\n");
}
