"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { PageAlert } from "@/components/ui/page-alert";
import type { DevolucaoPendente } from "@/lib/caixa/tipos";
import { formatarDataHora, formatarMoeda } from "@/lib/relatorios/formatacao";
import { enviarDevolucaoVenda } from "@/lib/terminais/operacoes-tela";

export function CaixaDevolucoesPendentes({
  devolucoes,
  podeRegistrar,
}: {
  devolucoes: DevolucaoPendente[];
  podeRegistrar: boolean;
}) {
  const router = useRouter();
  const [erro, setErro] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (devolucoes.length === 0) {
    return null;
  }

  function registrar(devolucao: DevolucaoPendente) {
    const confirmou = window.confirm(
      devolucao.afeta_caixa_fisico
        ? `Confirma que ${formatarMoeda(devolucao.valor)} em dinheiro foram entregues ao cliente?`
        : `Confirma que o estorno de ${formatarMoeda(devolucao.valor)} (${devolucao.forma_nome || "outro meio"}) já foi feito? Esta confirmação não estorna o pagamento na operadora nem no banco.`
    );
    if (!confirmou) {
      return;
    }
    startTransition(async () => {
      const resultado = await enviarDevolucaoVenda({ devolucaoId: devolucao.id });
      setErro(resultado.ok ? null : resultado.erro);
      router.refresh();
    });
  }

  return (
    <section className="rounded-[var(--radius-lg)] border border-amber-200 bg-white p-5 shadow-[var(--shadow-card)]">
      <h2 className="text-[15px] font-semibold text-zinc-950">
        Devoluções pendentes
      </h2>
      <p className="mt-1 text-[13px] text-zinc-500">
        Vendas canceladas com valor ainda não devolvido ao cliente. A saída entra
        no caixa aberto quando você confirma.
      </p>
      {erro ? (
        <PageAlert type="erro" className="mx-0 mt-3">
          {erro}
        </PageAlert>
      ) : null}
      <ul className="mt-3 divide-y divide-zinc-100">
        {devolucoes.map((devolucao) => (
          <li
            key={devolucao.id}
            className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-[13px]"
          >
            <div className="min-w-0">
              <Link
                href={`/vendas/${devolucao.venda_id}`}
                className="font-semibold text-zinc-900 hover:underline"
              >
                Venda #{devolucao.venda_numero ?? "—"}
              </Link>
              <span className="text-zinc-500">
                {" "}
                · {devolucao.cliente_nome || "Sem cliente"} ·{" "}
                {devolucao.forma_nome || "—"} ·{" "}
                {formatarDataHora(devolucao.created_at)}
              </span>
            </div>
            <div className="flex items-center gap-3">
              <span className="font-semibold text-zinc-950">
                {formatarMoeda(devolucao.valor)}
              </span>
              {podeRegistrar ? (
                <button
                  type="button"
                  className="updv-btn updv-btn-ghost"
                  disabled={pending}
                  onClick={() => registrar(devolucao)}
                >
                  Registrar devolução
                </button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
