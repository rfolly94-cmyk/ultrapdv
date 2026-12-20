"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

import {
  EVENTO_TERMINAL_IDENTIFICADO,
  identificarComputador,
} from "@/lib/terminais/navegador";
import { telaProcuraConector } from "@/lib/terminais/tipos";

const INTERVALO_ULTIMO_ACESSO_MS = 10 * 60 * 1000;

/** Identifica o computador em segundo plano. Falha aqui nunca atrapalha a tela. */
export function IdentificadorTerminal() {
  const pathname = usePathname();
  // Trocar de tela dentro da mesma área não repete a chamada.
  const area = !telaProcuraConector(pathname)
    ? "/painel"
    : pathname.startsWith("/configuracoes")
      ? "/configuracoes/terminais"
      : "/pdv";

  useEffect(() => {
    const executar = () =>
      void identificarComputador(area)
        .then((ok) => {
          if (ok) {
            window.dispatchEvent(new Event(EVENTO_TERMINAL_IDENTIFICADO));
          }
        })
        .catch(() => undefined);
    const inicio = window.setTimeout(executar, 800);
    const repeticao = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        executar();
      }
    }, INTERVALO_ULTIMO_ACESSO_MS);
    return () => {
      window.clearTimeout(inicio);
      window.clearInterval(repeticao);
    };
  }, [area]);

  return null;
}
