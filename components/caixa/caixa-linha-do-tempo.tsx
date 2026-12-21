import { LockKeyhole, LockKeyholeOpen, RotateCcw, ShieldAlert } from "lucide-react";

import { linhaDoTempoCaixa, type CaixaIntervencao } from "@/lib/caixa/historico";
import type { CaixaCicloFechamento, CaixaReabertura } from "@/lib/caixa/tipos";
import { formatarDataHora, formatarMoeda } from "@/lib/relatorios/formatacao";

const ICONE = {
  abertura: LockKeyholeOpen,
  fechamento: LockKeyhole,
  reabertura: RotateCcw,
  intervencao: ShieldAlert,
  encerramento: ShieldAlert,
} as const;

const ROTULO = {
  abertura: "Abertura",
  fechamento: "Fechamento",
  reabertura: "Reabertura",
  intervencao: "Intervenção",
  encerramento: "Encerramento administrativo",
} as const;

const COR = {
  abertura: "bg-emerald-50 text-emerald-700",
  fechamento: "bg-zinc-100 text-zinc-700",
  reabertura: "bg-amber-50 text-amber-800",
  intervencao: "bg-rose-50 text-rose-700",
  encerramento: "bg-rose-50 text-rose-700",
} as const;

/** Abertura, fechamentos, reaberturas e encerramentos administrativos, em ordem. */
export function CaixaLinhaDoTempo(props: {
  aberto_em: string;
  usuario_abertura_nome: string | null;
  terminal_nome: string | null;
  ciclos_fechamento: CaixaCicloFechamento[];
  reaberturas: CaixaReabertura[];
  intervencoes: CaixaIntervencao[];
}) {
  const eventos = linhaDoTempoCaixa(props);
  return (
    <div data-caixa-linha-do-tempo="true">
      <h3 className="mb-3 text-[15px] font-semibold tracking-tight text-zinc-950">
        Histórico do caixa
      </h3>
      <ol className="relative space-y-3 border-l border-zinc-200 pl-5">
        {eventos.map((evento, indice) => {
          const Icone = ICONE[evento.tipo];
          return (
            <li key={`${evento.tipo}-${evento.em}-${indice}`} className="relative">
              <span
                className={[
                  "absolute -left-[31px] top-0 flex h-5 w-5 items-center justify-center rounded-full ring-4 ring-white",
                  COR[evento.tipo],
                ].join(" ")}
              >
                <Icone className="h-3 w-3" strokeWidth={2} aria-hidden />
              </span>
              <p className="text-[13px] font-medium text-zinc-900">
                {ROTULO[evento.tipo]}
                <span className="ml-2 font-normal text-zinc-500">
                  {formatarDataHora(evento.em)}
                </span>
              </p>
              <p className="text-[12px] text-zinc-600">
                {evento.porNome || "—"}
                {evento.diferenca !== undefined
                  ? ` · Divergência ${formatarMoeda(evento.diferenca)}`
                  : ""}
              </p>
              {evento.detalhe ? (
                <p className="mt-0.5 text-[12px] text-zinc-500">{evento.detalhe}</p>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
