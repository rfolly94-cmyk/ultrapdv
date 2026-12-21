"use client";

import { DataTable, DataTableEmpty } from "@/components/ui/data-table";
import { PageAlert } from "@/components/ui/page-alert";
import { StatusBadge } from "@/components/ui/status-badge";
import { CaixaFiltrosHistorico } from "@/components/caixa/caixa-filtros-historico";
import type { CaixaHistoricoItem, HistoricoCaixas } from "@/lib/caixa/historico";
import { formatarDataHora, formatarMoeda } from "@/lib/relatorios/formatacao";

const STATUS_LABEL: Record<string, string> = {
  aberto: "Aberto",
  fechado: "Fechado",
  cancelado: "Cancelado",
};

function moeda(valor: number | null) {
  return valor == null ? "—" : formatarMoeda(valor);
}

function Selos({ caixa }: { caixa: CaixaHistoricoItem }) {
  return (
    <div className="flex flex-wrap gap-1">
      <StatusBadge status={caixa.status}>
        {STATUS_LABEL[caixa.status] ?? caixa.status}
      </StatusBadge>
      {caixa.reaberto ? <StatusBadge status="reaberto">REABERTO</StatusBadge> : null}
      {caixa.divergente ? (
        <StatusBadge status="cancelada">Divergência</StatusBadge>
      ) : null}
      {caixa.intervencoes.length > 0 ? (
        <StatusBadge status="pendente">
          {caixa.intervencoes.some((item) => item.tipo === "encerramento_administrativo")
            ? "Encerrado pela administração"
            : "Com justificativa"}
        </StatusBadge>
      ) : null}
    </div>
  );
}

function corDiferenca(diferenca: number | null) {
  if (diferenca == null || Math.round(diferenca * 100) === 0) {
    return "";
  }
  return diferenca < 0 ? "text-rose-700" : "text-amber-700";
}

/** Lista do histórico: tabela em telas largas, cartões no celular. */
export function CaixaHistoricoLista({
  historico,
  onSelecionar,
}: {
  historico: HistoricoCaixas;
  onSelecionar: (caixa: CaixaHistoricoItem) => void;
}) {
  const { caixas } = historico;
  const mostrarTerminal =
    historico.porTerminal || caixas.some((caixa) => caixa.terminal_nome);
  const colunas = mostrarTerminal ? 9 : 8;

  return (
    <div className="space-y-4" data-caixa-historico="true">
      <div className="px-[var(--page-pad)]">
        <CaixaFiltrosHistorico
          aba="anteriores"
          filtros={historico.filtros}
          terminais={historico.terminais}
          operadores={historico.operadores}
        />
        {historico.limiteAtingido ? (
          <PageAlert type="aviso" className="mx-0 mb-0 mt-3">
            Há mais caixas neste período do que a tela mostra. Escolha um período
            menor ou filtre por terminal ou operador.
          </PageAlert>
        ) : null}
      </div>

      <div className="hidden md:block">
        <DataTable minWidth={mostrarTerminal ? 1040 : 940}>
          <thead>
            <tr>
              <th>Caixa</th>
              <th>Abertura</th>
              <th>Fechamento</th>
              <th>Operador</th>
              {mostrarTerminal ? <th>Terminal</th> : null}
              <th className="num">Vendas</th>
              <th className="num">Esperado</th>
              <th className="num">Divergência</th>
              <th>Situação</th>
            </tr>
          </thead>
          <tbody>
            {caixas.length === 0 ? (
              <DataTableEmpty colSpan={colunas}>
                Nenhum caixa encontrado com estes filtros.
              </DataTableEmpty>
            ) : (
              caixas.map((caixa) => (
                <tr
                  key={caixa.id}
                  className="cursor-pointer"
                  tabIndex={0}
                  onClick={() => onSelecionar(caixa)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onSelecionar(caixa);
                    }
                  }}
                >
                  <td className="font-medium">#{caixa.numero}</td>
                  <td>{formatarDataHora(caixa.aberto_em)}</td>
                  <td>{formatarDataHora(caixa.fechado_em)}</td>
                  <td>{caixa.usuario_abertura_nome || "—"}</td>
                  {mostrarTerminal ? <td>{caixa.terminal_nome || "—"}</td> : null}
                  <td className="num">{moeda(caixa.vendasTotal)}</td>
                  <td className="num">{moeda(caixa.saldoAtual)}</td>
                  <td className={`num ${corDiferenca(caixa.diferenca)}`}>
                    {caixa.status === "fechado" ? moeda(caixa.diferenca) : "—"}
                  </td>
                  <td>
                    <Selos caixa={caixa} />
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </DataTable>
      </div>

      <ul className="space-y-2 px-[var(--page-pad)] md:hidden">
        {caixas.length === 0 ? (
          <li className="rounded-[var(--radius-md)] border border-dashed border-[var(--line)] px-4 py-6 text-center text-[13px] text-zinc-500">
            Nenhum caixa encontrado com estes filtros.
          </li>
        ) : (
          caixas.map((caixa) => (
            <li key={caixa.id}>
              <button
                type="button"
                className="w-full rounded-[var(--radius-md)] border border-[var(--line)] bg-white px-4 py-3 text-left shadow-[var(--shadow-card)]"
                onClick={() => onSelecionar(caixa)}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[14px] font-semibold text-zinc-950">
                      Caixa #{caixa.numero}
                    </p>
                    <p className="truncate text-[12px] text-zinc-500">
                      {caixa.usuario_abertura_nome || "—"}
                      {caixa.terminal_nome ? ` · ${caixa.terminal_nome}` : ""}
                    </p>
                  </div>
                  <Selos caixa={caixa} />
                </div>
                <div className="mt-2 grid grid-cols-3 gap-2 text-[12px]">
                  <div>
                    <p className="text-zinc-500">Vendas</p>
                    <p className="tabular-nums text-zinc-900">{moeda(caixa.vendasTotal)}</p>
                  </div>
                  <div>
                    <p className="text-zinc-500">Esperado</p>
                    <p className="tabular-nums text-zinc-900">{moeda(caixa.saldoAtual)}</p>
                  </div>
                  <div>
                    <p className="text-zinc-500">Divergência</p>
                    <p className={`tabular-nums ${corDiferenca(caixa.diferenca) || "text-zinc-900"}`}>
                      {caixa.status === "fechado" ? moeda(caixa.diferenca) : "—"}
                    </p>
                  </div>
                </div>
                <p className="mt-2 text-[11px] text-zinc-500">
                  {formatarDataHora(caixa.aberto_em)}
                  {caixa.fechado_em ? ` → ${formatarDataHora(caixa.fechado_em)}` : ""}
                </p>
              </button>
            </li>
          ))
        )}
      </ul>
    </div>
  );
}
