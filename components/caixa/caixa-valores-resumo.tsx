import type { ValoresResumoCaixa } from "@/lib/caixa/historico";
import { formatarMoeda } from "@/lib/relatorios/formatacao";

function valor(v: number | null) {
  return v == null ? "—" : formatarMoeda(v);
}

function Linha({
  rotulo,
  v,
  destaque,
  sinal,
}: {
  rotulo: string;
  v: number | null;
  destaque?: boolean;
  sinal?: "+" | "-";
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1">
      <dt className={destaque ? "font-semibold text-zinc-900" : "text-zinc-600"}>
        {rotulo}
      </dt>
      <dd
        className={[
          "tabular-nums",
          destaque ? "font-semibold text-zinc-950" : "text-zinc-800",
        ].join(" ")}
      >
        {sinal && v ? `${sinal} ` : ""}
        {valor(v)}
      </dd>
    </div>
  );
}

function corDiferenca(diferenca: number | null) {
  if (diferenca == null || Math.round(diferenca * 100) === 0) {
    return "text-emerald-700";
  }
  return diferenca < 0 ? "text-rose-700" : "text-amber-700";
}

/**
 * Detalhamento por meio, igual no resumo individual e no consolidado.
 * Valor nulo aparece como "—": é o fechamento cego ocultando o caixa aberto.
 */
export function CaixaValoresResumo({
  valores,
  fiadoEstimado = true,
}: {
  valores: ValoresResumoCaixa;
  /** O fiado é calculado pelo horário e operador das vendas. */
  fiadoEstimado?: boolean;
}) {
  const temContagem = valores.dinheiroContado != null;
  return (
    <div className="grid gap-4 sm:grid-cols-2" data-caixa-valores-resumo="true">
      <section className="rounded-[var(--radius-md)] border border-[var(--line)] bg-white px-4 py-3">
        <h4 className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-zinc-500">
          Vendas por meio
        </h4>
        <dl className="divide-y divide-zinc-100 text-[13px]">
          <Linha rotulo="Dinheiro" v={valores.dinheiro} />
          <Linha rotulo="PIX" v={valores.pix} />
          <Linha rotulo="Crédito" v={valores.credito} />
          <Linha rotulo="Débito" v={valores.debito} />
          {valores.outros ? <Linha rotulo="Outros" v={valores.outros} /> : null}
          <Linha rotulo="Fiado" v={valores.fiado} />
          <Linha rotulo="Recebimentos de fiado" v={valores.recebimentosCarteira} />
        </dl>
        {fiadoEstimado ? (
          <p className="mt-2 text-[11px] leading-4 text-zinc-500">
            Fiado calculado pelo período do caixa e pelo operador da venda. Não entra
            no dinheiro da gaveta.
          </p>
        ) : null}
      </section>
      <section className="rounded-[var(--radius-md)] border border-[var(--line)] bg-white px-4 py-3">
        <h4 className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-zinc-500">
          Dinheiro na gaveta
        </h4>
        <dl className="divide-y divide-zinc-100 text-[13px]">
          <Linha rotulo="Saldo inicial" v={valores.saldoInicial} />
          <Linha rotulo="Suprimentos" v={valores.suprimentos} sinal="+" />
          <Linha rotulo="Sangrias" v={valores.sangrias} sinal="-" />
          <Linha rotulo="Devoluções" v={valores.devolucoes} sinal="-" />
          <Linha rotulo="Esperado" v={valores.dinheiroEsperado} destaque />
          {temContagem ? <Linha rotulo="Contado" v={valores.dinheiroContado} /> : null}
        </dl>
        {temContagem ? (
          <p
            className={[
              "mt-2 flex items-baseline justify-between text-[13px] font-semibold",
              corDiferenca(valores.diferenca),
            ].join(" ")}
          >
            <span>Divergência</span>
            <span className="tabular-nums">{valor(valores.diferenca)}</span>
          </p>
        ) : null}
      </section>
    </div>
  );
}
