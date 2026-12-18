"use client";

import { useState } from "react";

import { useVendasCanceladasNoTef } from "@/components/pdv/use-cancelamentos-tef";
import { reimprimirCancelamentoTef } from "@/lib/pdv/tef/imprimir-cancelamento-cliente";

export const ROTULO_REIMPRIMIR_CANCELAMENTO_TEF = "Reimprimir comprovante de cancelamento TEF";

export function TefReimprimirCancelamento({
  filtro,
  className = "updv-btn updv-btn-ghost",
}: {
  filtro: { chave: string } | { vendaId: string };
  className?: string;
}) {
  const [imprimindo, setImprimindo] = useState(false);
  const [resultado, setResultado] = useState<{ ok: boolean; mensagem: string } | null>(null);

  async function reimprimir() {
    setImprimindo(true);
    setResultado(null);
    try {
      setResultado(await reimprimirCancelamentoTef(filtro));
    } finally {
      setImprimindo(false);
    }
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <button type="button" disabled={imprimindo} className={className} onClick={() => void reimprimir()}>
        {imprimindo ? "Imprimindo..." : ROTULO_REIMPRIMIR_CANCELAMENTO_TEF}
      </button>
      {resultado ? (
        <p role="status" className={`max-w-prose text-xs ${resultado.ok ? "text-emerald-700" : "text-amber-800"}`}>
          {resultado.mensagem}
        </p>
      ) : null}
    </div>
  );
}

/** Detalhe da venda: aparece quando há cancelamento TEF, mesmo que a venda continue finalizada. */
export function TefCancelamentoDaVenda({ vendaId, disponivel }: { vendaId: string; disponivel: boolean }) {
  const canceladas = useVendasCanceladasNoTef(!disponivel);
  if (!disponivel && !canceladas.has(vendaId)) return null;
  return (
    <div className="flex flex-col gap-2 rounded-md border border-zinc-200 bg-white px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
      <p className="text-[13px] text-zinc-500">
        Reimprime o comprovante original da PayGo. Nenhum novo cancelamento é feito.
      </p>
      <TefReimprimirCancelamento filtro={{ vendaId }} />
    </div>
  );
}
