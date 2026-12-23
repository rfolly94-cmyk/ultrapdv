import Link from "next/link";

import {
  dataBr,
  diasAte,
  type GravidadePendencia,
  type PendenciaReforma,
  type ResultadoPendenciasReforma,
} from "@/lib/fiscal/reforma/pendencias-reforma";

const ESTILO: Record<GravidadePendencia, { caixa: string; selo: string; rotulo: string }> = {
  bloqueando: { caixa: "border-red-200 bg-red-50", selo: "bg-red-600 text-white", rotulo: "Recusando notas" },
  configuracao: { caixa: "border-orange-200 bg-orange-50", selo: "bg-orange-600 text-white", rotulo: "Configuração pendente" },
  prazo: { caixa: "border-amber-200 bg-amber-50", selo: "bg-amber-500 text-white", rotulo: "Prazo" },
  informativo: { caixa: "border-zinc-200 bg-white", selo: "bg-zinc-200 text-zinc-700", rotulo: "Informativo" },
};

function quando(p: PendenciaReforma, hoje: string) {
  if (!p.prazo) return null;
  const dias = diasAte(hoje, p.prazo);
  if (dias > 1) return `A partir de ${dataBr(p.prazo)} (faltam ${dias} dias)`;
  if (dias === 1) return `A partir de amanhã, ${dataBr(p.prazo)}`;
  if (dias === 0) return `A partir de hoje, ${dataBr(p.prazo)}`;
  return `Desde ${dataBr(p.prazo)}`;
}

/**
 * Avisos da Reforma Tributária. `resumido` (painel inicial): só as que pedem
 * ação, com link para a configuração fiscal. Nada aqui bloqueia vendas.
 */
export function PendenciasReformaAviso({
  resultado,
  resumido = false,
}: {
  resultado: ResultadoPendenciasReforma | null;
  resumido?: boolean;
}) {
  if (!resultado) return null;
  const lista = resumido ? resultado.pendencias.filter((p) => p.gravidade !== "informativo") : resultado.pendencias;
  if (lista.length === 0) {
    return resumido ? null : (
      <section id="reforma-2027" className="mb-4 rounded-md border border-emerald-200 bg-emerald-50 p-4 text-[13px] text-emerald-800">
        Reforma Tributária: nenhuma pendência de configuração encontrada para o regime desta empresa.
      </section>
    );
  }

  if (resumido) {
    const bloqueando = lista.some((p) => p.gravidade === "bloqueando");
    const cadastro = lista.some((p) => p.gravidade === "configuracao");
    const proximo = lista.map((p) => p.prazo).filter((d): d is string => Boolean(d)).sort()[0];
    return (
      <section
        className={`rounded-2xl border p-4 ${bloqueando ? ESTILO.bloqueando.caixa : cadastro ? ESTILO.configuracao.caixa : ESTILO.prazo.caixa}`}
        aria-label="Pendências fiscais"
      >
        <p className="text-[14px] font-semibold text-zinc-900">
          {lista.length} pendência{lista.length > 1 ? "s" : ""} fiscal{lista.length > 1 ? "is" : ""}
        </p>
        <p className="mt-1 text-[13px] text-zinc-700">
          {bloqueando
            ? "Há notas sendo recusadas por configuração incompleta."
            : cadastro
              ? "Há produtos que não podem sair em nota fiscal por cadastro incompleto."
              : `Nada muda nas vendas até a data de vigência${proximo ? ` (${dataBr(proximo)})` : ""}. Configure antes para não ter notas recusadas.`}
        </p>
        <ul className="mt-2 list-disc pl-5 text-[13px] text-zinc-700">
          {lista.slice(0, 3).map((p) => (
            <li key={p.id}>{p.titulo}</li>
          ))}
        </ul>
        <Link href="/configuracoes/fiscal#reforma-2027" className="mt-3 inline-block text-[13px] font-semibold text-indigo-700 hover:underline">
          Ver o que configurar
        </Link>
      </section>
    );
  }

  return (
    <section id="reforma-2027" className="mb-4 space-y-2" aria-label="Pendências fiscais">
      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-400">Pendências fiscais e Reforma Tributária 2027</p>
      {lista.map((p) => {
        const estilo = ESTILO[p.gravidade];
        const data = quando(p, resultado.hoje);
        return (
          <article key={p.id} className={`rounded-md border p-3 ${estilo.caixa}`}>
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${estilo.selo}`}>{estilo.rotulo}</span>
              <h3 className="text-[13px] font-semibold text-zinc-900">{p.titulo}</h3>
              {data ? <span className="text-[12px] text-zinc-600">{data}</span> : null}
            </div>
            <p className="mt-1 text-[13px] text-zinc-700">{p.detalhe}</p>
            {p.itens?.length ? (
              <ul className="mt-1 list-disc pl-5 text-[13px] text-zinc-700">
                {p.itens.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            ) : null}
            {p.produtos?.length ? (
              <p className="mt-1 text-[12px] text-zinc-500">
                Exemplos: {p.produtos.join(", ")}
                {p.totalProdutos && p.totalProdutos > p.produtos.length ? ` e mais ${p.totalProdutos - p.produtos.length}` : ""}
              </p>
            ) : null}
            {p.acao || p.acoesExtras?.length ? (
              <div className="mt-2 flex flex-wrap gap-4">
                {[p.acao, ...(p.acoesExtras ?? [])]
                  .filter((a): a is NonNullable<typeof a> => Boolean(a))
                  .map((a) => (
                    <Link key={a.href} href={a.href} className="text-[13px] font-semibold text-indigo-700 hover:underline">
                      {a.rotulo}
                    </Link>
                  ))}
              </div>
            ) : null}
          </article>
        );
      })}
      {resultado.amostraParcial ? (
        <p className="text-[12px] text-zinc-500">A conferência leu parte dos produtos ativos; pode haver outras pendências.</p>
      ) : null}
    </section>
  );
}
