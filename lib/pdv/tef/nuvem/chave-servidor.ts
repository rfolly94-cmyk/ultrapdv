import { createPrivateKey, createPublicKey, type KeyObject } from "node:crypto";
import { identificadorDaChave, type AmbienteTef } from "@/lib/pdv/tef/nuvem/mensagens";

/**
 * Chave privada que assina as ordens, uma por ambiente, só em variável de ambiente do servidor
 * (base64 do PKCS#8 em DER, curva P-256). A pública correspondente vai dentro do instalador do Connector.
 */
const VARIAVEIS: Record<AmbienteTef, string> = {
  homologacao: "ULTRAPDV_TEF_CHAVE_HOMOLOGACAO",
  producao: "ULTRAPDV_TEF_CHAVE_PRODUCAO",
};

export type ChaveServidor = { kid: string; privada: KeyObject };

export function lerChaveServidor(ambiente: AmbienteTef, env: Record<string, string | undefined> = process.env): ChaveServidor | null {
  const valor = env[VARIAVEIS[ambiente]]?.trim();
  if (!valor) return null;
  try {
    const privada = createPrivateKey({ key: Buffer.from(valor, "base64"), format: "der", type: "pkcs8" });
    if (privada.asymmetricKeyDetails?.namedCurve !== "prime256v1") return null;
    const publica = createPublicKey(privada).export({ format: "der", type: "spki" }).toString("base64");
    return { kid: identificadorDaChave(publica), privada };
  } catch {
    // Nunca registrar o valor: é a chave que autoriza cobranças.
    return null;
  }
}
