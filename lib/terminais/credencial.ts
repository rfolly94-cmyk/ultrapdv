import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";

/** Guardada só em cookie httpOnly: o JavaScript da página não a lê. */
export const COOKIE_TERMINAL = "ultrapdv_terminal";

export type CredencialTerminal = {
  empresaId: string;
  terminalId: string;
  versao: number;
};

function assinar(segredo: string, conteudo: string) {
  const chave = Buffer.from(
    hkdfSync("sha256", segredo, "", "ultrapdv-terminal-v1", 32)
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
  const conteudo = `${credencial.empresaId}.${credencial.terminalId}.${credencial.versao}`;
  return `${conteudo}.${assinar(segredo, conteudo).toString("base64url")}`;
}

/** Devolve null para credencial alterada ou emitida para outra empresa. */
export function lerCredencialTerminal(
  segredo: string,
  valor: unknown,
  empresaId: string
): CredencialTerminal | null {
  const partes =
    /^([0-9a-f-]{36})\.([0-9a-f-]{36})\.(\d{1,9})\.([A-Za-z0-9_-]{43})$/.exec(
      String(valor ?? "")
    );
  if (!segredo || !partes || partes[1] !== empresaId) {
    return null;
  }
  const esperado = assinar(segredo, `${partes[1]}.${partes[2]}.${partes[3]}`);
  const recebido = Buffer.from(partes[4], "base64url");
  if (
    recebido.length !== esperado.length ||
    !timingSafeEqual(recebido, esperado)
  ) {
    return null;
  }
  return { empresaId, terminalId: partes[2], versao: Number(partes[3]) };
}
