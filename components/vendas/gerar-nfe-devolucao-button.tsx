"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { gerarNfeDevolucaoVendaAction } from "@/app/fiscal/nfe/devolucao-venda-actions";

/** Cria o rascunho da NF-e de devolução e abre o editor da nota. Não transmite. */
export function GerarNfeDevolucaoButton({ devolucaoId }: { devolucaoId: string }) {
  const router = useRouter();
  const [pendente, iniciar] = useTransition();
  const [erro, setErro] = useState<string | null>(null);

  function gerar() {
    setErro(null);
    iniciar(async () => {
      const resultado = await gerarNfeDevolucaoVendaAction({ devolucaoId });
      if (!resultado.ok) {
        setErro(resultado.erro);
        return;
      }
      router.push(`/fiscal/nfe/${resultado.operacaoId}/editar`);
    });
  }

  return (
    <div className="space-y-1">
      <button type="button" onClick={gerar} disabled={pendente} className="updv-btn updv-btn-primary">
        {pendente ? "Preparando..." : "Gerar NF-e de devolução"}
      </button>
      {erro && <p className="max-w-md text-xs text-red-700">{erro}</p>}
    </div>
  );
}
