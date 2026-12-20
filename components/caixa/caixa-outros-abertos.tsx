"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { intervirCaixa } from "@/app/caixa/actions";
import { AppModal } from "@/components/ui/app-modal";
import { PageAlert } from "@/components/ui/page-alert";
import { validarMotivoIntervencao } from "@/lib/caixa/reabertura";
import type { CaixaAbertoOutro } from "@/lib/caixa/tipos";
import { formatarDataHora } from "@/lib/relatorios/formatacao";

export function CaixaOutrosAbertos({
  caixas,
  podeIntervir,
}: {
  caixas: CaixaAbertoOutro[];
  podeIntervir: boolean;
}) {
  const router = useRouter();
  const [alvo, setAlvo] = useState<CaixaAbertoOutro | null>(null);
  const [motivo, setMotivo] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (caixas.length === 0) {
    return null;
  }

  function fechar() {
    setAlvo(null);
    setMotivo("");
    setErro(null);
  }

  function confirmar() {
    const validado = validarMotivoIntervencao(motivo);
    if (!alvo || !validado.ok) {
      setErro(validado.ok ? null : validado.erro);
      return;
    }
    startTransition(async () => {
      const saida = await intervirCaixa({
        caixaId: alvo.id,
        motivo: validado.motivo,
      });
      if (!saida.ok) {
        setErro(saida.erro);
        return;
      }
      fechar();
      router.push(`/caixa?caixa=${alvo.id}`);
      router.refresh();
    });
  }

  return (
    <section className="rounded-[var(--radius-lg)] border border-[var(--line)] bg-white p-5 shadow-[var(--shadow-card)]">
      <h2 className="text-[15px] font-semibold tracking-tight text-zinc-950">
        Outros caixas abertos
      </h2>
      <ul className="mt-3 divide-y divide-[var(--line)]">
        {caixas.map((caixa) => (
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
            </div>
            {podeIntervir ? (
              <button
                type="button"
                className="updv-btn updv-btn-ghost"
                onClick={() => setAlvo(caixa)}
              >
                Intervir
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      <AppModal
        open={alvo !== null}
        title={`Intervir no caixa #${alvo?.numero ?? ""}`}
        onClose={fechar}
        footer={
          <>
            <button
              type="button"
              className="updv-btn updv-btn-ghost"
              onClick={fechar}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="updv-btn updv-btn-primary"
              disabled={pending}
              onClick={confirmar}
            >
              {pending ? "Registrando..." : "Intervir"}
            </button>
          </>
        }
      >
        <div className="space-y-3 text-[13px]">
          {erro ? (
            <PageAlert type="erro" className="mx-0 mt-0">
              {erro}
            </PageAlert>
          ) : null}
          <p className="text-zinc-600">
            Por 30 minutos você poderá registrar sangria, suprimento e fechar o
            caixa de {alvo?.operadorNome ?? "outro operador"}. Seu nome e o motivo
            ficam registrados.
          </p>
          <label className="block font-medium text-zinc-800">
            Motivo
            <textarea
              className="updv-input mt-1 h-auto w-full py-2"
              rows={3}
              maxLength={500}
              value={motivo}
              onChange={(event) => setMotivo(event.target.value)}
              placeholder="Ex.: operador saiu sem fechar o caixa"
            />
          </label>
        </div>
      </AppModal>
    </section>
  );
}
