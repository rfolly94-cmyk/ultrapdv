import { createHash, createPublicKey, verify } from "node:crypto";

import {
  operacaoAssinada,
  resumoDosDados,
  textoDaOperacao,
  type AssinaturaOperacao,
  type TipoOperacaoAssinada,
} from "./operacao";

/** Folga entre assinar e chegar ao servidor. O banco guarda as usadas por uma hora. */
export const VALIDADE_ASSINATURA_S = 120;

const ALEATORIO = /^[A-Za-z0-9_-]{43}$/;
const ASSINATURA = /^[A-Za-z0-9_-]{86}$/;
const CHAVE = /^[A-Za-z0-9_-]{80,200}$/;

/** No formato de UUID v4. Manter igual a print-agent/src/operacao-assinada.mjs. */
export function impressaoDaChave(chave: string) {
  const hex = createHash("sha256")
    .update(Buffer.from(chave, "base64url"))
    .digest("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join("-");
}

/**
 * Confere se a assinatura é exatamente destes dados, nesta operação, login,
 * empresa e endereço, e se é recente. Não diz de qual computador é a chave:
 * isso e o uso único são conferidos pelo banco, com `impressao` e `nonce`.
 */
export async function conferirOperacaoAssinada(
  valor: unknown,
  esperado: {
    tipo: TipoOperacaoAssinada;
    alvo: string;
    dados: unknown;
    origem: string;
    empresaId: string;
    sessaoId: string;
    agoraMs: number;
  }
): Promise<{ impressao: string; nonce: string } | null> {
  const recebida = valor as Partial<AssinaturaOperacao> | null;
  const { chave, assinatura, nonce, momento } = recebida ?? {};
  if (
    typeof chave !== "string" ||
    !CHAVE.test(chave) ||
    typeof assinatura !== "string" ||
    !ASSINATURA.test(assinatura) ||
    typeof nonce !== "string" ||
    !ALEATORIO.test(nonce) ||
    !Number.isSafeInteger(momento) ||
    Math.abs(esperado.agoraMs / 1000 - Number(momento)) > VALIDADE_ASSINATURA_S
  ) {
    return null;
  }
  const texto = textoDaOperacao({
    origem: esperado.origem,
    empresaId: esperado.empresaId,
    sessaoId: esperado.sessaoId,
    operacao: operacaoAssinada(esperado.tipo, esperado.alvo),
    resumo: await resumoDosDados(esperado.dados),
    nonce,
    momento: Number(momento),
  });
  try {
    const publica = createPublicKey({
      key: Buffer.from(chave, "base64url"),
      format: "der",
      type: "spki",
    });
    return publica.asymmetricKeyDetails?.namedCurve === "prime256v1" &&
      verify(
        "sha256",
        Buffer.from(texto, "utf8"),
        { key: publica, dsaEncoding: "ieee-p1363" },
        Buffer.from(assinatura, "base64url")
      )
      ? { impressao: impressaoDaChave(chave), nonce }
      : null;
  } catch {
    return null;
  }
}
