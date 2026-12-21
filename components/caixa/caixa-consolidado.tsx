"use client";

import { DataTable, DataTableEmpty } from "@/components/ui/data-table";
import { PageAlert } from "@/components/ui/page-alert";
import { CaixaFiltrosHistorico } from "@/components/caixa/caixa-filtros-historico";
import { CaixaRelatorioAcoes } from "@/components/caixa/caixa-relatorio-acoes";
import { CaixaValoresResumo } from "@/components/caixa/caixa-valores-resumo";
import {
  consolidarCaixas,
  nomeArquivoConsolidadoCaixas,
  urlPdfConsolidadoCaixas,
  type CaixaHistoricoItem,
  type GrupoConsolidadoCaixa,
  type HistoricoCaixas,
} from "@/lib/caixa/historico";
import { formatarData, formatarDataHora, formatarMoeda } from "@/lib/relatorios/formatacao";

function moeda(valor: number | null) {
  return valor == null ? "—" : formatarMoeda(valor);
}

function totalVendas(grupo: GrupoConsolidadoCaixa) {
  const v = grupo.valores;
  const partes = [v.dinheiro, v.pix, v.credito, v.debito, v.outros];
  if (partes.some((parte) => parte == null)) {
    return null;
  }
  return Math.round(partes.reduce<number>((soma, parte) => soma + Number(parte) * 100, 0)) / 100;
}

function Cartao({ rotulo, valor, detalhe }: { rotulo: string; valor: string; detalhe?: string }) {
  return (
    <div className="rounded-[var(--radius-md)] border border-[var(--line)] bg-white px-4 py-3 shadow-[var(--shadow-card)]">
      <p className="text-[12px] font-medium text-zinc-500">{rotulo}</p>
      <p className="mt-1 text-[20px] font-semibold tabular-nums tracking-tight text-zinc-950">
        {valor}
      </p>
      {detalhe ? <p className="text-[11px] text-zinc-500">{detalhe}</p> : null}
    </div>
  );
}

function TabelaGrupos({
  titulo,
  coluna,
  grupos,
}: {
  titulo: string;
  coluna: string;
  grupos: GrupoConsolidadoCaixa[];
}) {
  return (
    <section className="space-y-2">
      <h3 className="px-[var(--page-pad)] text-[15px] font-semibold tracking-tight text-zinc-950">
        {titulo}
      </h3>
      <DataTable minWidth={860}>
        <thead>
          <tr>
            <th>{coluna}</th>
            <th className="num">Caixas</th>
            <th className="num">Vendas</th>
            <th className="num">Dinheiro</th>
            <th className="num">PIX</th>
            <th className="num">Cartões</th>
            <th className="num">Fiado</th>
            <th className="num">Divergência</th>
          </tr>
        </thead>
        <tbody>
          {grupos.length === 0 ? (
            <DataTableEmpty colSpan={8}>Nada no período.</DataTableEmpty>
          ) : (
            grupos.map((grupo) => (
              <tr key={grupo.chave}>
                <td className="font-medium">{grupo.nome}</td>
                <td className="num">
                  {grupo.caixas}
                  {grupo.abertos ? ` (${grupo.abertos} aberto${grupo.abertos > 1 ? "s" : ""})` : ""}
                </td>
                <td className="num">{moeda(totalVendas(grupo))}</td>
                <td className="num">{moeda(grupo.valores.dinheiro)}</td>
                <td className="num">{moeda(grupo.valores.pix)}</td>
                <td className="num">
                  {grupo.valores.credito == null || grupo.valores.debito == null
                    ? "—"
                    : formatarMoeda(grupo.valores.credito + grupo.valores.debito)}
                </td>
                <td className="num">{moeda(grupo.valores.fiado)}</td>
                <td
                  className={`num ${
                    grupo.divergentes ? "font-semibold text-rose-700" : ""
                  }`}
                >
                  {moeda(grupo.valores.diferenca)}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </DataTable>
    </section>
  );
}

/** Visão de todos os caixas da empresa no período. Só para o administrador. */
export function CaixaConsolidado({
  historico,
  onSelecionar,
}: {
  historico: HistoricoCaixas;
  onSelecionar: (caixa: CaixaHistoricoItem) => void;
}) {
  const consolidado = consolidarCaixas(historico.caixas);
  const { filtros } = historico;
  const periodo =
    filtros.situacao === "aberto"
      ? "Caixas abertos agora"
      : filtros.de === filtros.ate
        ? formatarData(`${filtros.de}T12:00:00-03:00`)
        : `${formatarData(`${filtros.de}T12:00:00-03:00`)} a ${formatarData(`${filtros.ate}T12:00:00-03:00`)}`;
  const vendas = totalVendas({
    chave: "",
    nome: "",
    caixas: 0,
    abertos: 0,
    divergentes: 0,
    valores: consolidado.valores,
  });

  return (
    <div className="space-y-5" data-caixa-consolidado="true">
      <div className="space-y-3 px-[var(--page-pad)]">
        <CaixaFiltrosHistorico
          aba="consolidado"
          filtros={filtros}
          terminais={historico.terminais}
          operadores={historico.operadores}
        />
        {historico.limiteAtingido ? (
          <PageAlert type="aviso" className="mx-0 mt-0">
            Há mais caixas neste período do que o consolidado soma. Escolha um
            período menor para ter o total completo.
          </PageAlert>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-[13px] text-zinc-600">
            <span className="font-semibold text-zinc-900">{periodo}</span> ·{" "}
            {consolidado.caixas} caixa{consolidado.caixas === 1 ? "" : "s"}
            {consolidado.abertos ? ` · ${consolidado.abertos} aberto(s)` : ""}
            {consolidado.reabertos ? ` · ${consolidado.reabertos} reaberto(s)` : ""}
          </p>
          <CaixaRelatorioAcoes
            urlPdf={(download, papel) => urlPdfConsolidadoCaixas(filtros, download, papel)}
            nomeArquivo={nomeArquivoConsolidadoCaixas(filtros)}
            rotulo="Imprimir consolidado"
          />
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Cartao rotulo="Vendas" valor={moeda(vendas)} />
          <Cartao
            rotulo="Dinheiro esperado"
            valor={moeda(consolidado.valores.dinheiroEsperado)}
            detalhe="Soma das gavetas"
          />
          <Cartao rotulo="Fiado" valor={moeda(consolidado.valores.fiado)} detalhe="Calculado pelo período" />
          <Cartao
            rotulo="Divergências"
            valor={moeda(consolidado.valores.diferenca)}
            detalhe={`${consolidado.divergentes} caixa(s) com diferença`}
          />
        </div>
        <CaixaValoresResumo valores={consolidado.valores} />
      </div>

      {consolidado.comDivergencia.length > 0 ? (
        <section className="space-y-2">
          <h3 className="px-[var(--page-pad)] text-[15px] font-semibold tracking-tight text-rose-800">
            Caixas com divergência
          </h3>
          <DataTable minWidth={720}>
            <thead>
              <tr>
                <th>Caixa</th>
                <th>Operador</th>
                <th>Terminal</th>
                <th>Fechamento</th>
                <th className="num">Divergência</th>
              </tr>
            </thead>
            <tbody>
              {consolidado.comDivergencia.map((linha) => {
                const caixa = historico.caixas.find((item) => item.id === linha.id);
                return (
                  <tr
                    key={linha.id}
                    className="cursor-pointer"
                    onClick={() => caixa && onSelecionar(caixa)}
                  >
                    <td className="font-medium">#{linha.numero}</td>
                    <td>{linha.operadorNome || "—"}</td>
                    <td>{linha.terminalNome || "—"}</td>
                    <td>{formatarDataHora(linha.fechadoEm)}</td>
                    <td className="num font-semibold text-rose-700">{moeda(linha.diferenca)}</td>
                  </tr>
                );
              })}
            </tbody>
          </DataTable>
        </section>
      ) : null}

      {historico.porTerminal || consolidado.porTerminal.some((grupo) => grupo.chave !== "sem-terminal") ? (
        <TabelaGrupos titulo="Por terminal" coluna="Terminal" grupos={consolidado.porTerminal} />
      ) : null}
      <TabelaGrupos titulo="Por operador" coluna="Operador" grupos={consolidado.porOperador} />
    </div>
  );
}
