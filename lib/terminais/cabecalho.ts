import "server-only";

import { cookies, headers } from "next/headers";

import { createClient } from "@/lib/supabase/server";

import { COOKIE_TERMINAL, lerCredencialTerminal } from "./credencial";
import { dadosDaSessao } from "./tipos";

/** Endereço do site, só quando a requisição partiu dele mesmo. */
export async function origemDaRequisicao() {
  const lista = await headers();
  const origem = lista.get("origin") ?? "";
  const host = lista.get("x-forwarded-host") ?? lista.get("host");
  try {
    return host && new URL(origem).host === host ? origem : null;
  } catch {
    return null;
  }
}

/**
 * Credencial do computador que fez a requisição. Só vale no login em que foi
 * emitida: copiada para outro login, é ignorada. Com `vencida`, devolve também
 * a que já passou do prazo, para pedir uma prova nova.
 */
export async function credencialDoComputador(
  empresaId?: string,
  opcoes?: { vencida?: boolean }
) {
  let valor: string | undefined;
  try {
    valor = (await cookies()).get(COOKIE_TERMINAL)?.value;
  } catch {
    return null;
  }
  // Computador não pareado: nenhuma consulta a mais.
  if (!valor) {
    return null;
  }
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const sessao = dadosDaSessao(data?.claims);
  const credencial = sessao
    ? lerCredencialTerminal(process.env.SUPABASE_SECRET_KEY ?? "", valor, {
        sessaoId: sessao.sessaoId,
        empresaId,
      })
    : null;
  return credencial &&
    (opcoes?.vencida || credencial.expiraEm * 1000 > Date.now())
    ? credencial
    : null;
}

/**
 * Diz ao banco de qual terminal partiu a operação e, quando há, qual prova a
 * autoriza. Sem credencial vai vazio: computador não identificado.
 */
export async function cabecalhoTerminal(
  desafio?: string
): Promise<Record<string, string>> {
  const credencial = await credencialDoComputador();
  return credencial
    ? {
        "x-ultrapdv-terminal": [
          credencial.terminalId,
          credencial.sessaoId,
          ...(desafio ? [desafio] : []),
        ].join(":"),
      }
    : {};
}
