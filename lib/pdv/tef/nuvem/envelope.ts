import { createPublicKey, sign, verify, type KeyObject } from "node:crypto";

/**
 * Envelope assinado entre o servidor e o motor C# (ECDSA P-256 com SHA-256).
 * A assinatura cobre os bytes exatos do corpo recebido; nenhum lado precisa reordenar o JSON.
 * Manter igual a UltraPDV.TEF/src/UltraPDV.TEF/Nuvem/EnvelopeAssinado.cs.
 */
export type TipoEnvelope = "autorizacao" | "resultado" | "pareamento" | "situacao" | "prova";

export type EnvelopeAssinado = {
  versao: 1;
  tipo: TipoEnvelope;
  kid: string;
  corpo: string;
  assinatura: string;
};

export type ResultadoEnvelope =
  | { ok: true; corpo: Record<string, unknown> }
  | { ok: false; motivo: "formato" | "tipo" | "chave" | "assinatura" };

const KID = /^[A-Za-z0-9._-]{1,64}$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;
const TAMANHO_MAXIMO_CORPO = 16384;
const CAMPOS = ["assinatura", "corpo", "kid", "tipo", "versao"];

function mensagem(tipo: string, kid: string, corpo: string) {
  return Buffer.from(`ultrapdv-tef-nuvem-v1\n${tipo}\n${kid}\n${corpo}`, "utf8");
}

function curvaP256(chave: KeyObject) {
  return chave.asymmetricKeyType === "ec" && chave.asymmetricKeyDetails?.namedCurve === "prime256v1";
}

export function assinarEnvelope(input: {
  tipo: TipoEnvelope;
  kid: string;
  corpo: Record<string, unknown>;
  chavePrivada: KeyObject;
}): EnvelopeAssinado {
  if (!KID.test(input.kid) || !curvaP256(input.chavePrivada)) {
    throw new Error("CHAVE_INVALIDA");
  }
  const corpo = Buffer.from(JSON.stringify(input.corpo), "utf8").toString("base64url");
  if (corpo.length > TAMANHO_MAXIMO_CORPO) {
    throw new Error("CORPO_GRANDE");
  }
  const assinatura = sign("sha256", mensagem(input.tipo, input.kid, corpo), {
    key: input.chavePrivada,
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
  return { versao: 1, tipo: input.tipo, kid: input.kid, corpo, assinatura };
}

/** A chave pública vem sempre do servidor (por `kid` ou terminal), nunca do próprio envelope. */
export function abrirEnvelope(
  valor: unknown,
  tipo: TipoEnvelope,
  chavePublicaDe: (kid: string) => string | null | undefined,
): ResultadoEnvelope {
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return { ok: false, motivo: "formato" };
  const envelope = valor as Record<string, unknown>;
  const { kid, corpo, assinatura } = envelope;
  if (
    Object.keys(envelope).sort().join() !== CAMPOS.join() ||
    envelope.versao !== 1 ||
    typeof kid !== "string" || !KID.test(kid) ||
    typeof corpo !== "string" || !BASE64URL.test(corpo) || corpo.length > TAMANHO_MAXIMO_CORPO ||
    typeof assinatura !== "string" || !BASE64URL.test(assinatura) || assinatura.length !== 86
  ) {
    return { ok: false, motivo: "formato" };
  }
  if (envelope.tipo !== tipo) return { ok: false, motivo: "tipo" };
  const publica = chavePublicaDe(kid);
  if (!publica) return { ok: false, motivo: "chave" };
  try {
    const chave = createPublicKey({ key: Buffer.from(publica, "base64"), format: "der", type: "spki" });
    if (!curvaP256(chave)) return { ok: false, motivo: "chave" };
    const confere = verify(
      "sha256",
      mensagem(tipo, kid, corpo),
      { key: chave, dsaEncoding: "ieee-p1363" },
      Buffer.from(assinatura, "base64url"),
    );
    if (!confere) return { ok: false, motivo: "assinatura" };
  } catch {
    return { ok: false, motivo: "chave" };
  }
  try {
    const lido: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(corpo, "base64url")));
    if (!lido || typeof lido !== "object" || Array.isArray(lido)) return { ok: false, motivo: "formato" };
    return { ok: true, corpo: lido as Record<string, unknown> };
  } catch {
    return { ok: false, motivo: "formato" };
  }
}
