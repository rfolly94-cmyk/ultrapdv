import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";

/** Guardada só em cookie httpOnly: o JavaScript da página não a lê. */
export const COOKIE_TERMINAL = "ultrapdv_terminal";

/**
 * Emitida só depois de uma prova assinada. Vale para um login em um terminal;
 * o banco confere de novo se a chave ainda é a atual e se não venceu.
 */
export type CredencialTerminal = {
  empresaId: string;
  terminalId: string;
  sessaoId: string;
  /** Segundos desde 1970. */
  expiraEm: number;
};

const UUID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const FORMATO = new RegExp(
  `^(${UUID})\\.(${UUID})\\.(${UUID})\\.(\\d{10})\\.([A-Za-z0-9_-]{43})$`
);

function assinar(segredo: string, conteudo: string) {
  const chave = Buffer.from(
    hkdfSync("sha256", segredo, "", "ultrapdv-terminal-v2", 32)
  );
  return createHmac("sha256", chave).update(conteudo).digest();
}

export function criarCredencialTerminal(
  segredo: string,
  credencial: CredencialTerminal
) {
  if (!segredo) {
    throw new Error("SEGREDO_AUSENTE");
  }
  const { empresaId, terminalId, sessaoId, expiraEm } = credencial;
  const conteudo = [empresaId, terminalId, sessaoId, Math.floor(expiraEm)].join(".");
  return `${conteudo}.${assinar(segredo, conteudo).toString("base64url")}`;
}

/** Devolve null para credencial alterada, de outro login ou de outra empresa. */
export function lerCredencialTerminal(
  segredo: string,
  valor: unknown,
  esperado: { sessaoId: string; empresaId?: string }
): CredencialTerminal | null {
  const texto = String(valor ?? "");
  const partes = FORMATO.exec(texto);
  if (
    !segredo ||
    !partes ||
    partes[3] !== esperado.sessaoId ||
    (esperado.empresaId !== undefined && partes[1] !== esperado.empresaId)
  ) {
    return null;
  }
  const recebido = Buffer.from(partes[5], "base64url");
  const correto = assinar(segredo, texto.slice(0, texto.lastIndexOf(".")));
  if (
    recebido.length !== correto.length ||
    !timingSafeEqual(recebido, correto)
  ) {
    return null;
  }
  return {
    empresaId: partes[1],
    terminalId: partes[2],
    sessaoId: partes[3],
    expiraEm: Number(partes[4]),
  };
}
