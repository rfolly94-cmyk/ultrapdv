import Link from "next/link";

import {
  ROTULO_SITUACAO_FILTRO_CAIXA,
  SITUACOES_FILTRO_CAIXA,
  hrefHistoricoCaixa,
  periodoRapidoHistoricoCaixa,
  type FiltrosHistoricoCaixa,
} from "@/lib/caixa/historico";

/**
 * Filtros por período, terminal, operador e situação. Formulário GET: os
 * filtros ficam na URL e o servidor valida cada um antes de consultar.
 */
export function CaixaFiltrosHistorico({
  aba,
  filtros,
  terminais,
  operadores,
}: {
  aba: "anteriores" | "consolidado";
  filtros: FiltrosHistoricoCaixa;
  terminais: Array<{ id: string; nome: string }>;
  operadores: Array<{ id: string; nome: string }>;
}) {
  const atalhos: Array<{ rotulo: string; dias: 1 | 7 | 30 }> = [
    { rotulo: "Hoje", dias: 1 },
    { rotulo: "7 dias", dias: 7 },
    { rotulo: "30 dias", dias: 30 },
  ];
  return (
    <form
      method="get"
      action="/caixa"
      className="rounded-[var(--radius-md)] border border-[var(--line)] bg-white p-3 shadow-[var(--shadow-card)]"
      data-caixa-filtros="true"
    >
      <input type="hidden" name="aba" value={aba} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <label className="flex flex-col gap-1 text-[12px] font-medium text-zinc-600">
          De
          <input className="updv-input" type="date" name="de" defaultValue={filtros.de} />
        </label>
        <label className="flex flex-col gap-1 text-[12px] font-medium text-zinc-600">
          Até
          <input className="updv-input" type="date" name="ate" defaultValue={filtros.ate} />
        </label>
        <label className="flex flex-col gap-1 text-[12px] font-medium text-zinc-600">
          Terminal
          <select
            className="updv-input"
            name="terminal"
            defaultValue={filtros.terminalId ?? ""}
            disabled={terminais.length === 0}
          >
            <option value="">Todos</option>
            {terminais.map((terminal) => (
              <option key={terminal.id} value={terminal.id}>
                {terminal.nome}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[12px] font-medium text-zinc-600">
          Operador
          <select className="updv-input" name="operador" defaultValue={filtros.operadorId ?? ""}>
            <option value="">Todos</option>
            {operadores.map((operador) => (
              <option key={operador.id} value={operador.id}>
                {operador.nome}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[12px] font-medium text-zinc-600">
          Situação
          <select className="updv-input" name="situacao" defaultValue={filtros.situacao}>
            {SITUACOES_FILTRO_CAIXA.map((situacao) => (
              <option key={situacao} value={situacao}>
                {ROTULO_SITUACAO_FILTRO_CAIXA[situacao]}
              </option>
            ))}
          </select>
        </label>
        <div className="col-span-2 flex items-end gap-2 md:col-span-1">
          <button type="submit" className="updv-btn updv-btn-primary w-full">
            Filtrar
          </button>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-[12px] text-zinc-500">
        <span>Período:</span>
        {atalhos.map((atalho) => (
          <Link
            key={atalho.dias}
            className="rounded-full border border-[var(--line)] px-2.5 py-0.5 text-zinc-700 hover:bg-zinc-50"
            href={hrefHistoricoCaixa(aba, {
              ...filtros,
              ...periodoRapidoHistoricoCaixa(atalho.dias),
            })}
          >
            {atalho.rotulo}
          </Link>
        ))}
        {filtros.situacao === "aberto" ? (
          <span>Caixas abertos aparecem qualquer que seja o período.</span>
        ) : (
          <span>Até 31 dias por consulta, pela data de abertura.</span>
        )}
      </div>
    </form>
  );
}
