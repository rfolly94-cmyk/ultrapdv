import { createHash, generateKeyPairSync, sign } from "node:crypto";

import { recusaAssinatura } from "./terminal-prova.mjs";

/** Anunciado no /health para o sistema reconhecer um Connector que ainda não assina as vendas. */
export const RECURSO_OPERACAO = "operacao-assinada-v1";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const ALEATORIO = /^[A-Za-z0-9_-]{43}$/;
const OPERACAO = /^[a-z_]{1,20}:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function ehComandoOperacao(comando) {
  return comando === "operacao_assinar";
}

/** Manter igual a lib/terminais/operacao.ts. */
export function textoDaOperacao({ origem, empresaId, sessaoId, operacao, resumo, nonce, momento }) {
  return ["ultrapdv-operacao-v1", origem, empresaId, sessaoId, operacao, resumo, nonce, momento].join("\n");
}

/** No formato de UUID v4, para caber na prova do terminal, que a chave pareada assina. */
export function impressaoDaChave(chave) {
  const hex = createHash("sha256").update(Buffer.from(chave, "base64url")).digest("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), `4${hex.slice(13, 16)}`, `8${hex.slice(17, 20)}`, hex.slice(20, 32)].join("-");
}

/**
 * Chave só na memória deste processo: some ao fechar o Connector e nunca é gravada.
 * Sozinha não vale nada; o servidor só a aceita depois que a chave pareada do computador a reconhece.
 */
export function criarAssinadorOperacoes() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const chave = publicKey.export({ type: "spki", format: "der" }).toString("base64url");
  return {
    impressao: impressaoDaChave(chave),
    assinar(corpo, origem) {
      const { empresaId, sessaoId, operacao, resumo, nonce, momento } = corpo ?? {};
      const formato = (valor, regra) => typeof valor === "string" && regra.test(valor);
      if (
        !formato(empresaId, UUID) || !formato(sessaoId, UUID) || !formato(operacao, OPERACAO) ||
        !formato(resumo, ALEATORIO) || !formato(nonce, ALEATORIO) || !Number.isSafeInteger(momento) || momento <= 0
      ) {
        return recusaAssinatura("pedido_invalido", "O pedido de confirmação não é válido. Nada foi registrado.");
      }
      const texto = textoDaOperacao({ origem, empresaId, sessaoId, operacao, resumo, nonce, momento });
      return {
        ok: true,
        chave,
        assinatura: sign("sha256", Buffer.from(texto, "utf8"), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url"),
      };
    },
  };
}
