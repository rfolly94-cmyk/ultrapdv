"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  ClipboardList,
  Lock,
  PanelBottomOpen,
  Wallet,
} from "lucide-react";

import { DataTable, DataTableEmpty } from "@/components/ui/data-table";
import { DetailDrawer } from "@/components/ui/detail-drawer";
import { PageAlert } from "@/components/ui/page-alert";
import { StatusBadge } from "@/components/ui/status-badge";
import { CaixaMovimentosTabela } from "@/components/caixa/caixa-movimentos-tabela";
import {
  ModalAbrirCaixa,
  ModalMovimentoCaixa,
} from "@/components/caixa/caixa-modais";
import { CaixaConferenciaMeios } from "@/components/caixa/caixa-conferencia-meios";
import { CaixaDevolucoesPendentes } from "@/components/caixa/caixa-devolucoes-pendentes";
import { ModalFecharCaixa } from "@/components/caixa/caixa-fechamento-modal";
import { CaixaOutrosAbertos } from "@/components/caixa/caixa-outros-abertos";
import { CaixaResumoSessao } from "@/components/caixa/caixa-resumo-sessao";
import { CaixaResumoValores } from "@/components/caixa/caixa-resumo-valores";
import { definirFechamentoCaixaCego, iniciarFechamentoCaixa } from "@/app/caixa/actions";
import { CaixaHistoricoCiclos } from "@/components/caixa/caixa-historico-ciclos";
import { CaixaEventosGaveta } from "@/components/caixa/caixa-eventos-gaveta";
import { CaixaRelatorioAcoes } from "@/components/caixa/caixa-relatorio-acoes";
import { CaixaHistoricoLista } from "@/components/caixa/caixa-historico-lista";
import { CaixaConsolidado } from "@/components/caixa/caixa-consolidado";
import { CaixaLinhaDoTempo } from "@/components/caixa/caixa-linha-do-tempo";
import { CaixaValoresResumo } from "@/components/caixa/caixa-valores-resumo";
import {
  valoresResumoCaixa,
  type CaixaHistoricoItem,
  type HistoricoCaixas,
} from "@/lib/caixa/historico";
import { ModalReabrirCaixa } from "@/components/caixa/caixa-reabrir-modal";
import { conferenciaRevelaEsperado } from "@/lib/caixa/conferencia";
import { useTemPermissao } from "@/lib/permissoes/contexto-ui";
import type {
  AbaCaixa,
  CaixaResumoAnterior,
  ConferenciaCaixa,
  PainelCaixa,
} from "@/lib/caixa/tipos";
import {
  formatarData,
  formatarDataHora,
  formatarMoeda,
} from "@/lib/relatorios/formatacao";
import {
  MENSAGEM_CONTROLE_CAIXA_DESATIVADO,
  MENSAGEM_CONTROLE_CAIXA_DESATIVADO_DETALHE,
} from "@/lib/caixa/mensagens";
import { executarAberturaGaveta } from "@/lib/caixa/abrir-gaveta-cliente";

const STATUS_LABEL: Record<string, string> = {
  aberto: "Aberto",
  fechado: "Fechado",
  cancelado: "Cancelado",
};

function ehItemHistorico(
  caixa: CaixaResumoAnterior
): caixa is CaixaHistoricoItem {
  return "intervencoes" in caixa && Array.isArray((caixa as CaixaHistoricoItem).intervencoes);
}

export function CaixaWorkspace({
  aba,
  painel,
  historico = null,
}: {
  aba: AbaCaixa;
  painel: PainelCaixa;
  /** Histórico filtrado das abas Histórico e Consolidado. */
  historico?: HistoricoCaixas | null;
}) {
  const atual = painel.atual;
  const podeAbrir = useTemPermissao("caixa", "abrir") && painel.controleAtivo;
  const podeMovimentarCaixa = useTemPermissao("caixa", "movimentar");
  const podeMovimentar = podeMovimentarCaixa && painel.controleAtivo;
  const podeFechar = useTemPermissao("caixa", "fechar");
  const podeReabrir =
    useTemPermissao("caixa", "reabrir") && painel.controleAtivo;
  const podeConfigurar = useTemPermissao("configuracoes", "editar_empresa");
  const router = useRouter();
  const [pendingCego, startCego] = useTransition();
  const [erroCego, setErroCego] = useState<string | null>(null);
  const [erroFechar, setErroFechar] = useState<string | null>(null);
  const [pendingFechar, startFechar] = useTransition();
  const [pendingGaveta, startGaveta] = useTransition();
  const [msgGaveta, setMsgGaveta] = useState<{
    tipo: "ok" | "erro";
    texto: string;
  } | null>(null);
  const [conferenciaInicial, setConferenciaInicial] =
    useState<ConferenciaCaixa | null>(null);
  const [modal, setModal] = useState<
    "abrir" | "suprimento" | "sangria" | "fechar" | "resumo" | "reabrir" | null
  >(null);
  const [anterior, setAnterior] = useState<CaixaResumoAnterior | null>(null);
  const terminalOcupado = painel.outrosAbertos.find(
    (caixa) => caixa.nesteTerminal
  );
  const caixaReabrir =
    anterior && anterior.id === painel.caixaReabrirElegivelId
      ? anterior
      : !atual
        ? painel.anteriores.find((caixa) => caixa.id === painel.caixaReabrirElegivelId) ??
          null
        : null;

  function abrirFechamento() {
    if (!atual) {
      return;
    }
    startFechar(async () => {
      const saida = await iniciarFechamentoCaixa({ caixaId: atual.id });
      if (!saida.ok) {
        setErroFechar(saida.erro);
        return;
      }
      if (
        saida.conferencia.fechamento_cego &&
        conferenciaRevelaEsperado(saida.conferencia)
      ) {
        setErroFechar("Não foi possível iniciar a conferência.");
        return;
      }
      setErroFechar(null);
      setConferenciaInicial(saida.conferencia);
      setModal("fechar");
    });
  }

  function fecharModalFechamento() {
    setModal(null);
    setConferenciaInicial(null);
  }

  function abrirGavetaManual() {
    startGaveta(async () => {
      const saida = await executarAberturaGaveta({ origem: "caixa" });
      if (!saida.ok) {
        setMsgGaveta({ tipo: "erro", texto: saida.erro });
        return;
      }
      setMsgGaveta({ tipo: "ok", texto: saida.mensagem });
      router.refresh();
    });
  }

  function alternarCego(habilitado: boolean) {
    startCego(async () => {
      const saida = await definirFechamentoCaixaCego({ habilitado });
      if (!saida.ok) {
        setErroCego(saida.erro);
        return;
      }
      setErroCego(null);
      router.refresh();
    });
  }

  return (
    <div className="space-y-5 pb-8 pt-5">
      <div className="space-y-5 px-[var(--page-pad)]">
      {erroCego || erroFechar || msgGaveta?.tipo === "erro" ? (
        <PageAlert type="erro" className="mx-0 mt-0">
          {erroCego || erroFechar || msgGaveta?.texto}
        </PageAlert>
      ) : null}
      {msgGaveta?.tipo === "ok" ? (
        <PageAlert type="sucesso" className="mx-0 mt-0">
          {msgGaveta.texto}
        </PageAlert>
      ) : null}

      {!painel.controleAtivo ? (
        <div data-caixa-controle-desativado="true">
          <PageAlert type="aviso" className="mx-0 mt-0">
            <p className="font-semibold">{MENSAGEM_CONTROLE_CAIXA_DESATIVADO}</p>
            <p>{MENSAGEM_CONTROLE_CAIXA_DESATIVADO_DETALHE}</p>
          </PageAlert>
        </div>
      ) : null}

      {podeConfigurar ? (
        <label className="flex cursor-pointer items-start gap-3 rounded-[var(--radius-md)] border border-[var(--line)] bg-white px-4 py-3 text-[13px] text-zinc-700 shadow-[var(--shadow-card)]">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 shrink-0 rounded border-zinc-300"
            checked={painel.fechamentoCego}
            disabled={pendingCego}
            onChange={(event) => alternarCego(event.target.checked)}
          />
          <span className="leading-5">
            Fechamento cego (não mostra o esperado durante a conferência)
          </span>
        </label>
      ) : null}

      {aba === "atual" ? (
        <CaixaDevolucoesPendentes
          devolucoes={painel.devolucoesPendentes}
          podeRegistrar={
            podeMovimentarCaixa &&
            !painel.intervencao &&
            (Boolean(atual) || !painel.controleAtivo)
          }
        />
      ) : null}

      {aba === "atual" && painel.intervencao && atual ? (
        <PageAlert type="aviso" className="mx-0 mt-0">
          Você está intervindo no caixa de{" "}
          {atual.usuario_abertura_nome || "outro operador"}. As operações ficam
          registradas no seu nome.{" "}
          <Link href="/caixa" className="font-semibold underline">
            Voltar ao meu caixa
          </Link>
        </PageAlert>
      ) : null}

      {aba === "atual" ? (
        atual ? (
          <section className="space-y-5 rounded-[var(--radius-lg)] border border-[var(--line)] bg-white p-5 shadow-[var(--shadow-card)] sm:p-6">
            <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
              <div className="flex min-w-0 items-start gap-3">
                <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--primary-soft)] text-[var(--primary)]">
                  <Wallet className="h-5 w-5" strokeWidth={1.75} aria-hidden />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[20px] font-semibold tracking-tight text-zinc-950">
                      Caixa #{atual.numero}
                    </h2>
                    <StatusBadge status="aberto">Aberto</StatusBadge>
                    {atual.reaberto ? (
                      <StatusBadge status="reaberto">REABERTO</StatusBadge>
                    ) : null}
                  </div>
                  <p className="mt-1.5 text-[13px] leading-5 text-zinc-500">
                    Aberto em {formatarDataHora(atual.aberto_em)} · Operador{" "}
                    {atual.usuario_abertura_nome || "—"}
                    {painel.porTerminal && atual.terminal_nome
                      ? ` · ${atual.terminal_nome}`
                      : ""}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 xl:max-w-[min(100%,42rem)] xl:justify-end">
                {podeMovimentar ? (
                  <>
                    <button
                      type="button"
                      className="updv-btn updv-btn-ghost"
                      onClick={() => setModal("suprimento")}
                    >
                      <ArrowDownToLine className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
                      Suprimento
                    </button>
                    <button
                      type="button"
                      className="updv-btn updv-btn-ghost"
                      onClick={() => setModal("sangria")}
                    >
                      <ArrowUpFromLine className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
                      Sangria
                    </button>
                  </>
                ) : null}
                {painel.intervencao ? null : (
                  <button
                    type="button"
                    className="updv-btn updv-btn-ghost"
                    disabled={pendingGaveta}
                    onClick={abrirGavetaManual}
                  >
                    <PanelBottomOpen className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
                    {pendingGaveta ? "Abrindo..." : "Abrir gaveta"}
                  </button>
                )}
                <button
                  type="button"
                  className="updv-btn updv-btn-ghost"
                  onClick={() => setModal("resumo")}
                >
                  <ClipboardList className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
                  Ver Resumo
                </button>
                <CaixaRelatorioAcoes
                  caixaId={atual.id}
                  numero={atual.numero}
                  abertoEm={atual.aberto_em}
                />
                {podeFechar ? (
                  <button
                    type="button"
                    className="updv-btn updv-btn-primary"
                    disabled={pendingFechar}
                    onClick={abrirFechamento}
                  >
                    <Lock className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
                    {pendingFechar ? "Preparando..." : "Fechar Caixa"}
                  </button>
                ) : null}
              </div>
            </div>

            {atual.reaberto ? (
              <div
                className="rounded-[var(--radius-md)] border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] leading-5 text-amber-950"
                data-caixa-bloco-reaberto="true"
              >
                <p>
                  Reaberto em{" "}
                  {formatarDataHora(atual.reaberturas.at(-1)?.reaberto_em)}
                </p>
                <p>
                  Reaberto por {atual.reaberturas.at(-1)?.reaberto_por_nome || "—"}
                </p>
                <p>Motivo: {atual.reaberturas.at(-1)?.motivo || "—"}</p>
                {atual.reaberturas.length > 1 ? (
                  <p>{atual.reaberturas.length} reaberturas nesta sessão.</p>
                ) : null}
              </div>
            ) : null}

            <CaixaResumoSessao totais={atual} />

            <div>
              <h3 className="mb-3 text-[15px] font-semibold tracking-tight text-zinc-950">
                Movimentações
              </h3>
              <CaixaMovimentosTabela movimentos={atual.movimentos} />
            </div>
            <CaixaEventosGaveta eventos={atual.eventos_gaveta} />
            <CaixaHistoricoCiclos
              ciclos={atual.ciclos_fechamento}
              reaberturas={atual.reaberturas}
            />
          </section>
        ) : (
          <section className="flex flex-col items-center rounded-[var(--radius-lg)] border border-dashed border-zinc-300 bg-white px-6 py-14 text-center shadow-[var(--shadow-card)]">
            <span className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-full bg-zinc-100 text-zinc-500">
              <Wallet className="h-6 w-6" strokeWidth={1.75} aria-hidden />
            </span>
            <StatusBadge status="fechado">Fechado</StatusBadge>
            <h2 className="mt-3 text-[18px] font-semibold tracking-tight text-zinc-950">
              {painel.controleAtivo ? "Caixa fechado" : MENSAGEM_CONTROLE_CAIXA_DESATIVADO}
            </h2>
            <p className="mt-1 max-w-md text-[13px] leading-5 text-zinc-500">
              {terminalOcupado
                ? `O caixa deste terminal está aberto por ${terminalOcupado.operadorNome ?? "outro operador"}. Ele precisa ser fechado antes de você abrir o seu.`
                : painel.controleAtivo
                  ? "Abra uma sessão para registrar suprimentos e sangrias."
                  : MENSAGEM_CONTROLE_CAIXA_DESATIVADO_DETALHE}
            </p>
            {painel.controleAtivo && podeAbrir && !terminalOcupado ? (
              <button
                type="button"
                className="updv-btn updv-btn-primary mt-5"
                onClick={() => setModal("abrir")}
              >
                Abrir Caixa
              </button>
            ) : null}
            {painel.controleAtivo && !podeAbrir ? (
              <p className="mt-4 text-[13px] text-zinc-500">
                Você não tem permissão para abrir o caixa.
              </p>
            ) : null}
            {podeReabrir && caixaReabrir ? (
              <button
                type="button"
                className="updv-btn updv-btn-ghost mt-2"
                onClick={() => setModal("reabrir")}
              >
                Reabrir Caixa
              </button>
            ) : null}
            {caixaReabrir ? (
              <div className="mt-4 flex justify-center">
                <CaixaRelatorioAcoes
                  caixaId={caixaReabrir.id}
                  numero={caixaReabrir.numero}
                  abertoEm={caixaReabrir.aberto_em}
                />
              </div>
            ) : null}
          </section>
        )
      ) : null}

      {aba === "atual" ? (
        <CaixaOutrosAbertos
          caixas={painel.outrosAbertos}
          podeIntervir={podeConfigurar}
        />
      ) : null}
      </div>

      {aba === "anteriores" && historico ? (
        <CaixaHistoricoLista historico={historico} onSelecionar={setAnterior} />
      ) : null}

      {aba === "consolidado" && historico ? (
        <CaixaConsolidado historico={historico} onSelecionar={setAnterior} />
      ) : null}

      {aba === "anteriores" && !historico ? (
        <DataTable minWidth={980}>
          <thead>
            <tr>
              <th>Data</th>
              <th>Abertura</th>
              <th>Fechamento</th>
              <th>Operador</th>
              <th className="num">Saldo inicial</th>
              <th className="num">Entradas</th>
              <th className="num">Saídas</th>
              <th className="num">Saldo final</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {painel.anteriores.length === 0 ? (
              <DataTableEmpty colSpan={9}>
                Nenhum caixa anterior nesta empresa.
              </DataTableEmpty>
            ) : (
              painel.anteriores.map((caixa) => (
                <tr
                  key={caixa.id}
                  className="cursor-pointer"
                  onClick={() => setAnterior(caixa)}
                >
                  <td>{formatarData(caixa.aberto_em)}</td>
                  <td>{formatarDataHora(caixa.aberto_em)}</td>
                  <td>{formatarDataHora(caixa.fechado_em)}</td>
                  <td>{caixa.usuario_abertura_nome || "—"}</td>
                  <td className="num">{formatarMoeda(caixa.saldoInicial)}</td>
                  <td className="num">{formatarMoeda(caixa.entradas)}</td>
                  <td className="num">{formatarMoeda(caixa.saidas)}</td>
                  <td className="num">{formatarMoeda(caixa.saldoAtual)}</td>
                  <td>
                    <div className="flex flex-wrap gap-1">
                      <StatusBadge status={caixa.status}>
                        {STATUS_LABEL[caixa.status] ?? caixa.status}
                      </StatusBadge>
                      {caixa.reaberto ? (
                        <StatusBadge status="reaberto">REABERTO</StatusBadge>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </DataTable>
      ) : null}

      <ModalAbrirCaixa
        open={modal === "abrir"}
        onClose={() => setModal(null)}
      />
      {atual ? (
        <>
          <ModalMovimentoCaixa
            open={modal === "suprimento"}
            tipo="suprimento"
            caixaId={atual.id}
            saldoAtual={atual.saldoAtual}
            onClose={() => setModal(null)}
          />
          <ModalMovimentoCaixa
            open={modal === "sangria"}
            tipo="sangria"
            caixaId={atual.id}
            saldoAtual={atual.saldoAtual}
            onClose={() => setModal(null)}
          />
          <ModalFecharCaixa
            key={conferenciaInicial?.versao_livro ?? "fechamento"}
            open={modal === "fechar"}
            caixaId={atual.id}
            operadorNome={atual.usuario_abertura_nome}
            conferenciaInicial={conferenciaInicial}
            onClose={fecharModalFechamento}
          />
          <AppResumoAtual
            open={modal === "resumo"}
            onClose={() => setModal(null)}
            caixa={atual}
          />
        </>
      ) : null}

      <DetailDrawer
        title={
          anterior
            ? `Caixa #${anterior.numero}${anterior.terminal_nome ? ` · ${anterior.terminal_nome}` : ""}`
            : "Caixa anterior"
        }
        open={Boolean(anterior)}
        onClose={() => setAnterior(null)}
        size="md"
      >
        {anterior ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              {anterior.reaberto ? (
                <StatusBadge status="reaberto">REABERTO</StatusBadge>
              ) : null}
              <CaixaRelatorioAcoes
                caixaId={anterior.id}
                numero={anterior.numero}
                abertoEm={anterior.aberto_em}
              />
              {podeReabrir && anterior.id === painel.caixaReabrirElegivelId ? (
                <button
                  type="button"
                  className="updv-btn updv-btn-primary"
                  onClick={() => setModal("reabrir")}
                >
                  Reabrir Caixa
                </button>
              ) : null}
            </div>
            {podeReabrir &&
            anterior.status === "fechado" &&
            anterior.id !== painel.caixaReabrirElegivelId ? (
              <PageAlert type="aviso" className="mx-0 mt-0">
                Só é possível reabrir o último caixa fechado desta empresa.
              </PageAlert>
            ) : null}
            {anterior.reaberto && anterior.reaberturas.length > 0 ? (
              <div className="rounded-[var(--radius-md)] border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] text-amber-950">
                <p>
                  Reaberto em{" "}
                  {formatarDataHora(anterior.reaberturas.at(-1)?.reaberto_em)}
                </p>
                <p>
                  Reaberto por{" "}
                  {anterior.reaberturas.at(-1)?.reaberto_por_nome || "—"}
                </p>
                <p>Motivo: {anterior.reaberturas.at(-1)?.motivo || "—"}</p>
                {anterior.reaberturas.length > 1 ? (
                  <p>{anterior.reaberturas.length} reaberturas nesta sessão.</p>
                ) : null}
              </div>
            ) : null}
            <p className="text-[13px] text-zinc-500">
              Aberto em {formatarDataHora(anterior.aberto_em)} por{" "}
              {anterior.usuario_abertura_nome || "—"}
              {anterior.fechado_em
                ? ` · Fechado em ${formatarDataHora(anterior.fechado_em)} por ${
                    anterior.usuario_fechamento_nome || "—"
                  }`
                : ""}
            </p>
            <CaixaResumoValores
              saldoInicial={anterior.saldoInicial}
              suprimentos={anterior.suprimentos}
              sangrias={anterior.sangrias}
              saldoAtual={anterior.saldoAtual}
              rotuloSaldoAtual="Dinheiro físico esperado"
              dinheiroContado={anterior.dinheiro_contado}
              diferenca={anterior.diferenca}
            />
            {ehItemHistorico(anterior) ? (
              <CaixaValoresResumo valores={valoresResumoCaixa(anterior)} />
            ) : (
              <CaixaResumoSessao totais={anterior} />
            )}
            {anterior.conferencia.length > 0 ? (
              <div>
                <h3 className="mb-2 text-[13px] font-semibold text-zinc-950">
                  Conferência por meio
                </h3>
                <CaixaConferenciaMeios
                  meios={anterior.conferencia}
                  somenteLeitura
                />
              </div>
            ) : null}
            {anterior.observacao_fechamento ? (
              <p className="text-[13px] text-zinc-500">
                {anterior.observacao_fechamento}
              </p>
            ) : null}
            <CaixaMovimentosTabela movimentos={anterior.movimentos} />
            <CaixaEventosGaveta eventos={anterior.eventos_gaveta} />
            {ehItemHistorico(anterior) ? (
              <CaixaLinhaDoTempo
                aberto_em={anterior.aberto_em}
                usuario_abertura_nome={anterior.usuario_abertura_nome}
                terminal_nome={anterior.terminal_nome}
                ciclos_fechamento={anterior.ciclos_fechamento}
                reaberturas={anterior.reaberturas}
                intervencoes={anterior.intervencoes}
              />
            ) : (
              <CaixaHistoricoCiclos
                ciclos={anterior.ciclos_fechamento}
                reaberturas={anterior.reaberturas}
              />
            )}
          </div>
        ) : null}
      </DetailDrawer>
      <ModalReabrirCaixa
        open={modal === "reabrir"}
        onClose={() => setModal(null)}
        caixaId={caixaReabrir?.id ?? anterior?.id ?? ""}
        numero={caixaReabrir?.numero ?? anterior?.numero ?? 0}
        ciclo={
          (caixaReabrir ?? anterior)?.ciclos_fechamento.at(-1) ?? null
        }
        ocultarEsperado={painel.fechamentoCego && !podeConfigurar}
      />
    </div>
  );
}

function AppResumoAtual({
  open,
  onClose,
  caixa,
}: {
  open: boolean;
  onClose: () => void;
  caixa: NonNullable<PainelCaixa["atual"]>;
}) {
  return (
    <DetailDrawer title={`Resumo · Caixa #${caixa.numero}`} open={open} onClose={onClose} size="md">
      <div className="space-y-4">
        <CaixaResumoSessao totais={caixa} />
        {caixa.observacao_abertura ? (
          <p className="text-[13px] text-zinc-500">{caixa.observacao_abertura}</p>
        ) : null}
        <CaixaMovimentosTabela movimentos={caixa.movimentos} />
        <CaixaEventosGaveta eventos={caixa.eventos_gaveta} />
      </div>
    </DetailDrawer>
  );
}
