"use client";

import { useState, useTransition } from "react";

import { iniciarEncerramentoCaixa } from "@/app/caixa/encerramento-actions";
import { ModalFecharCaixa } from "@/components/caixa/caixa-fechamento-modal";
import { PageAlert } from "@/components/ui/page-alert";
import type { CaixaAbertoOutro, ConferenciaCaixa } from "@/lib/caixa/tipos";
import { formatarDataHora } from "@/lib/relatorios/formatacao";

function avisoDoCaixa(caixa: CaixaAbertoOutro) {
  if (caixa.proprio) {
    return "É o seu caixa. Use o computador em que ele foi aberto.";
  }
  return caixa.nesteTerminal
    ? null
    : "Para encerrar, entre no sistema no computador deste caixa.";
}

/**
 * Caixas de outros operadores. O administrador só acompanha: a única ação é o
 * encerramento administrativo, no computador do próprio caixa.
 */
export function CaixaOutrosAbertos({
  caixas,
  podeEncerrar,
}: {
  caixas: CaixaAbertoOutro[];
  podeEncerrar: boolean;
}) {
  const [alvo, setAlvo] = useState<{
    caixa: CaixaAbertoOutro;
    conferencia: ConferenciaCaixa;
  } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function abrir(caixa: CaixaAbertoOutro) {
    startTransition(async () => {
      const saida = await iniciarEncerramentoCaixa({ caixaId: caixa.id });
      if (!saida.ok) {
        setErro(saida.erro);
        return;
      }
      setErro(null);
      setAlvo({ caixa, conferencia: saida.conferencia });
    });
  }

  return (
    <>
      {caixas.length > 0 ? (
        <section className="rounded-[var(--radius-lg)] border border-[var(--line)] bg-white p-5 shadow-[var(--shadow-card)]">
          <h2 className="text-[15px] font-semibold tracking-tight text-zinc-950">
            Outros caixas abertos
          </h2>
          {erro ? (
            <PageAlert type="erro" className="mx-0 mt-3">
              {erro}
            </PageAlert>
          ) : null}
          <ul className="mt-3 divide-y divide-[var(--line)]">
            {caixas.map((caixa) => {
              const aviso = podeEncerrar ? avisoDoCaixa(caixa) : null;
              return (
                <li
                  key={caixa.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-[13px]"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-zinc-900">
                      Caixa #{caixa.numero} · {caixa.terminalNome ?? "Terminal"}
                      {caixa.nesteTerminal ? " (este computador)" : ""}
                    </p>
                    <p className="text-zinc-500">
                      Operador {caixa.operadorNome ?? "—"} · Aberto em{" "}
                      {formatarDataHora(caixa.abertoEm)}
                    </p>
                    {aviso ? <p className="mt-0.5 text-zinc-500">{aviso}</p> : null}
                  </div>
                  {podeEncerrar && caixa.nesteTerminal && !caixa.proprio ? (
                    <button
                      type="button"
                      className="updv-btn updv-btn-ghost"
                      disabled={pending}
                      onClick={() => abrir(caixa)}
                    >
                      {pending ? "Preparando..." : "Encerrar caixa"}
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      {alvo ? (
        <ModalFecharCaixa
          key={alvo.caixa.id}
          open
          administrativo
          caixaId={alvo.caixa.id}
          operadorNome={alvo.caixa.operadorNome}
          conferenciaInicial={alvo.conferencia}
          onClose={() => setAlvo(null)}
        />
      ) : null}
    </>
  );
}
