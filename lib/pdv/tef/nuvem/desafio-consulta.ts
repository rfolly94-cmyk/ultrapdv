import { createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Desafio da consulta de situação: 32 bytes com prazo, sorteio e código de autenticação.
 * Vale por um minuto, para o mesmo usuário e a mesma empresa. Não guarda estado porque a consulta só lê;
 * cobrança usa operação gravada no banco e nunca este desafio.
 */
const PRAZO_MS = 60_000;

function autenticar(segredo: string, usuarioId: string, empresaId: string, inicio: Buffer) {
  const chave = Buffer.from(hkdfSync("sha256", segredo, "", "ultrapdv-tef-consulta-v1", 32));
  return createHmac("sha256", chave).update(`${usuarioId}\n${empresaId}\n`).update(inicio).digest().subarray(0, 16);
}

export function criarDesafioConsulta(input: { segredo: string; usuarioId: string; empresaId: string; agora?: number }) {
  if (!input.segredo) throw new Error("SEGREDO_AUSENTE");
  const inicio = Buffer.alloc(16);
  inicio.writeUIntBE((input.agora ?? Date.now()) + PRAZO_MS, 0, 6);
  randomBytes(10).copy(inicio, 6);
  return Buffer.concat([inicio, autenticar(input.segredo, input.usuarioId, input.empresaId, inicio)]).toString("base64url");
}

export function desafioConsultaValido(
  desafio: unknown,
  input: { segredo: string; usuarioId: string; empresaId: string; agora?: number },
) {
  if (!input.segredo || typeof desafio !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(desafio)) return false;
  const bytes = Buffer.from(desafio, "base64url");
  const inicio = bytes.subarray(0, 16);
  if (!timingSafeEqual(bytes.subarray(16), autenticar(input.segredo, input.usuarioId, input.empresaId, inicio))) return false;
  const restante = inicio.readUIntBE(0, 6) - (input.agora ?? Date.now());
  return restante > 0 && restante <= PRAZO_MS;
}
