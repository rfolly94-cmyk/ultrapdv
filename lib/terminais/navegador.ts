import { descobrirUltraPdvConector } from "@/lib/impressao/descobrir";
import {
  aplicarDispositivoIdDoConector,
  obterDispositivoId,
} from "@/lib/impressao/dispositivo";
import { ehUuid } from "@/lib/impressao/regras";

import { telaCadastraTerminal, telaProcuraConector } from "./tipos";

/** Avisa a tela de gestão de que este computador acabou de ser identificado. */
export const EVENTO_TERMINAL_IDENTIFICADO = "ultrapdv:terminal-identificado";

/** Usa o identificador que o Connector já informa; sem ele, o do navegador. */
export async function lerComputador(procurarConector: boolean) {
  let conector = false;
  if (procurarConector) {
    const busca = await descobrirUltraPdvConector();
    if (busca.ok && ehUuid(busca.saude.dispositivoId)) {
      aplicarDispositivoIdDoConector(busca.saude.dispositivoId);
      conector = true;
    }
  }
  return { dispositivoId: obterDispositivoId(), conector };
}

export async function identificarComputador(pathname: string) {
  const computador = await lerComputador(telaProcuraConector(pathname));
  const resposta = await fetch("/api/terminais/identificar", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...computador,
      cadastrar: telaCadastraTerminal(pathname, computador.conector),
    }),
  });
  return resposta.ok;
}
