"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";

import {
  EVENTO_TERMINAL_IDENTIFICADO,
  identificarComputador,
} from "@/lib/terminais/navegador";
import { telaProcuraConector } from "@/lib/terminais/tipos";

const INTERVALO_ULTIMO_ACESSO_MS = 10 * 60 * 1000;
/** Caixa por terminal ou venda assinada: a credencial dura 15 minutos e é renovada aos 5. */
const INTERVALO_RENOVACAO_MS = 4 * 60 * 1000;
/** O Connector pode estar abrindo ou aguardando a permissão do navegador. */
const ESPERAS_CONECTOR_MS = [5_000, 15_000, 30_000, 60_000];

/** Identifica o computador em segundo plano. Falha aqui nunca atrapalha a tela. */
export function IdentificadorTerminal() {
  const pathname = usePathname();
  const router = useRouter();
  // Trocar de tela dentro da mesma área não repete a chamada.
  const area = !telaProcuraConector(pathname)
    ? "/painel"
    : pathname.startsWith("/configuracoes")
      ? "/configuracoes/terminais"
      : "/pdv";

  useEffect(() => {
    let ativo = true;
    let espera = 0;
    let ultima = 0;
    let renovar = false;
    let emCurso = false;
    let semConector = false;
    let tentativas = 0;

    const executar = async () => {
      if (emCurso) {
        return;
      }
      emCurso = true;
      window.clearTimeout(espera);
      const saida = await identificarComputador(area, {
        soComConector: semConector && tentativas <= ESPERAS_CONECTOR_MS.length,
      }).catch(() => null);
      emCurso = false;
      ultima = Date.now();
      semConector = area !== "/painel" && !saida?.conector;
      tentativas = semConector ? tentativas + 1 : 0;
      if (!ativo) {
        return;
      }
      if (saida?.ok) {
        renovar =
          (saida.porTerminal === true || saida.exigeAssinatura === true) &&
          saida.pareado === true;
        window.dispatchEvent(
          new CustomEvent(EVENTO_TERMINAL_IDENTIFICADO, { detail: saida })
        );
        // A página foi montada sem saber de qual terminal é o caixa.
        if (renovar && saida.renovada && saida.primeira) {
          router.refresh();
        }
      }
      agendar();
    };
    const agendar = () => {
      espera = window.setTimeout(
        () => {
          if (renovar || document.visibilityState === "visible") {
            void executar();
          } else {
            agendar();
          }
        },
        (semConector && ESPERAS_CONECTOR_MS[tentativas - 1]) ||
          (renovar ? INTERVALO_RENOVACAO_MS : INTERVALO_ULTIMO_ACESSO_MS)
      );
    };
    // O computador voltou da suspensão: não espera o próximo intervalo.
    const aoVoltar = () => {
      if (
        renovar &&
        document.visibilityState === "visible" &&
        Date.now() - ultima > INTERVALO_RENOVACAO_MS
      ) {
        void executar();
      }
    };

    espera = window.setTimeout(() => void executar(), 800);
    document.addEventListener("visibilitychange", aoVoltar);
    window.addEventListener("focus", aoVoltar);
    return () => {
      ativo = false;
      window.clearTimeout(espera);
      document.removeEventListener("visibilitychange", aoVoltar);
      window.removeEventListener("focus", aoVoltar);
    };
  }, [area, router]);

  return null;
}
