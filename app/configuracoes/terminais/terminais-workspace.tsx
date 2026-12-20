"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";

import { ActionMenu } from "@/components/ui/action-menu";
import { AppModal } from "@/components/ui/app-modal";
import { DataTable, DataTableEmpty } from "@/components/ui/data-table";
import { PageAlert } from "@/components/ui/page-alert";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatarDataHora } from "@/lib/relatorios/formatacao";
import {
  EVENTO_TERMINAL_IDENTIFICADO,
  identificarComputador,
  lerComputador,
} from "@/lib/terminais/navegador";
import type {
  AcessoTerminal,
  EventoTerminal,
  TerminalListado,
} from "@/lib/terminais/tipos";

import {
  ativarTerminal,
  desativarTerminal,
  renomearTerminal,
  substituirComputador,
  usarEsteComputador,
  type ResultadoTerminal,
} from "./actions";

const ROTULO_STATUS = {
  ativo: "Ativo",
  pendente: "Aguardando autorização",
  desativado: "Desativado",
} as const;

type Janela = {
  tipo: "renomear" | "desativar" | "substituir" | "historico";
  terminal: TerminalListado;
};

const TITULO_JANELA = {
  renomear: "Renomear terminal",
  desativar: "Desativar terminal?",
  substituir: "Substituir computador",
  historico: "Histórico do terminal",
} as const;

export function TerminaisWorkspace({
  terminais,
  acessos,
  eventos,
  terminalAtualId,
  podeEditar,
}: {
  terminais: TerminalListado[];
  acessos: AcessoTerminal[];
  eventos: EventoTerminal[];
  terminalAtualId: string | null;
  podeEditar: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [janela, setJanela] = useState<Janela | null>(null);
  const [nome, setNome] = useState("");
  const [novoId, setNovoId] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState<string | null>(null);

  const atual = terminais.find((item) => item.id === terminalAtualId) ?? null;
  const candidatos = janela
    ? terminais.filter(
        (item) => item.id !== janela.terminal.id && item.status !== "desativado"
      )
    : [];

  useEffect(() => {
    const atualizar = () => router.refresh();
    window.addEventListener(EVENTO_TERMINAL_IDENTIFICADO, atualizar);
    return () =>
      window.removeEventListener(EVENTO_TERMINAL_IDENTIFICADO, atualizar);
  }, [router]);

  function abrir(tipo: Janela["tipo"], terminal: TerminalListado) {
    setErro(null);
    setSucesso(null);
    setNome(terminal.nome);
    setNovoId("");
    setJanela({ tipo, terminal });
  }

  function executar(
    acao: () => Promise<ResultadoTerminal>,
    mensagem: string
  ) {
    setErro(null);
    setSucesso(null);
    start(async () => {
      const saida = await acao();
      if (!saida.ok) {
        setErro(saida.erro);
        return;
      }
      setJanela(null);
      setSucesso(mensagem);
      // Este computador pode ter mudado de terminal: renova a credencial.
      await identificarComputador("/configuracoes/terminais").catch(() => false);
      router.refresh();
    });
  }

  function confirmar() {
    if (!janela) {
      return;
    }
    const terminalId = janela.terminal.id;
    if (janela.tipo === "renomear") {
      executar(() => renomearTerminal({ terminalId, nome }), "Nome alterado.");
    } else if (janela.tipo === "desativar") {
      executar(() => desativarTerminal({ terminalId }), "Terminal desativado.");
    } else if (janela.tipo === "substituir") {
      executar(
        () => substituirComputador({ terminalId, novoTerminalId: novoId }),
        "Computador substituído. O histórico do terminal foi mantido."
      );
    }
  }

  return (
    <div className="space-y-4 pt-4">
      {erro && !janela ? <PageAlert type="erro">{erro}</PageAlert> : null}
      {sucesso ? <PageAlert type="sucesso">{sucesso}</PageAlert> : null}

      <div className="mx-[var(--page-pad)] flex flex-wrap items-center justify-between gap-3 rounded-md border border-zinc-200 bg-white p-4">
        <div>
          <h2 className="text-[15px] font-semibold text-zinc-950">
            Este computador
          </h2>
          <p className="mt-1 text-[13px] text-zinc-500">
            {atual
              ? `${atual.nome} · ${ROTULO_STATUS[atual.status]}`
              : "Ainda não identificado. Com o UltraPDV Connector instalado, a identificação é automática."}
          </p>
        </div>
        {podeEditar && atual?.status !== "ativo" ? (
          <button
            type="button"
            className="updv-btn updv-btn-primary"
            disabled={pending}
            onClick={() =>
              executar(
                async () => usarEsteComputador(await lerComputador(true)),
                "Este computador foi identificado."
              )
            }
          >
            {pending ? "Aguarde..." : "Usar este computador"}
          </button>
        ) : null}
      </div>

      <DataTable minWidth={760}>
        <thead>
          <tr>
            <th>Terminal</th>
            <th>Situação</th>
            <th>Connector</th>
            <th>Último acesso</th>
            <th>Último usuário</th>
            <th aria-label="Ações" />
          </tr>
        </thead>
        <tbody>
          {terminais.length === 0 ? (
            <DataTableEmpty colSpan={6}>
              Nenhum computador identificado.
            </DataTableEmpty>
          ) : (
            terminais.map((item) => (
              <tr key={item.id}>
                <td>
                  {item.nome}
                  {item.id === terminalAtualId ? (
                    <span className="ml-2 text-[11px] text-zinc-500">
                      este computador
                    </span>
                  ) : null}
                </td>
                <td>
                  <span className="inline-flex flex-wrap gap-1">
                    <StatusBadge
                      status={
                        item.status === "desativado" ? "inativo" : item.status
                      }
                    >
                      {ROTULO_STATUS[item.status]}
                    </StatusBadge>
                    {item.caixaAberto ? (
                      <StatusBadge status="aberto">Caixa aberto</StatusBadge>
                    ) : null}
                  </span>
                </td>
                <td>{item.usaConector ? "Sim" : "Não"}</td>
                <td>{formatarDataHora(item.ultimoAcessoEm)}</td>
                <td>{item.ultimoUsuario ?? "—"}</td>
                <td className="text-right">
                  <ActionMenu
                    items={[
                      {
                        label:
                          item.status === "pendente" ? "Autorizar" : "Reativar",
                        hidden: !podeEditar || item.status === "ativo",
                        onClick: () =>
                          executar(
                            () => ativarTerminal({ terminalId: item.id }),
                            "Terminal ativo."
                          ),
                      },
                      {
                        label: "Renomear",
                        hidden: !podeEditar,
                        onClick: () => abrir("renomear", item),
                      },
                      {
                        label: "Substituir computador",
                        hidden: !podeEditar || item.status !== "ativo",
                        onClick: () => abrir("substituir", item),
                      },
                      {
                        label: "Histórico",
                        onClick: () => abrir("historico", item),
                      },
                      {
                        label: "Desativar",
                        danger: true,
                        hidden: !podeEditar || item.status === "desativado",
                        onClick: () => abrir("desativar", item),
                      },
                    ]}
                  />
                </td>
              </tr>
            ))
          )}
        </tbody>
      </DataTable>

      <h2 className="px-[var(--page-pad)] text-[15px] font-semibold text-zinc-950">
        Acessos recentes
      </h2>
      <TabelaAcessos acessos={acessos.slice(0, 30)} comTerminal />

      <AppModal
        open={janela !== null}
        title={janela ? TITULO_JANELA[janela.tipo] : ""}
        size={janela?.tipo === "historico" ? "lg" : "sm"}
        onClose={() => {
          if (!pending) {
            setJanela(null);
            setErro(null);
          }
        }}
        footer={
          janela && janela.tipo !== "historico" ? (
            <>
              <button
                type="button"
                className="updv-btn updv-btn-ghost"
                disabled={pending}
                onClick={() => {
                  setJanela(null);
                  setErro(null);
                }}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="updv-btn updv-btn-primary"
                disabled={pending || (janela.tipo === "substituir" && !novoId)}
                onClick={confirmar}
              >
                {pending
                  ? "Aguarde..."
                  : janela.tipo === "renomear"
                    ? "Salvar"
                    : janela.tipo === "desativar"
                      ? "Desativar"
                      : "Substituir"}
              </button>
            </>
          ) : undefined
        }
      >
        {erro ? (
          <PageAlert type="erro" className="mx-0 mb-3">
            {erro}
          </PageAlert>
        ) : null}

        {janela?.tipo === "renomear" ? (
          <label className="block text-[13px] text-zinc-700">
            Nome do terminal
            <input
              type="text"
              className="updv-input mt-1 w-full"
              maxLength={60}
              value={nome}
              autoFocus
              onChange={(event) => setNome(event.target.value)}
            />
          </label>
        ) : null}

        {janela?.tipo === "desativar" ? (
          <p className="text-[13px] text-zinc-600">
            {janela.terminal.nome} deixará de ser um terminal ativo. O histórico
            é mantido e você pode reativar depois. Não é possível desativar com
            o caixa aberto.
          </p>
        ) : null}

        {janela?.tipo === "substituir" ? (
          candidatos.length === 0 ? (
            <p className="text-[13px] text-zinc-600">
              Abra o UltraPDV no novo computador e entre no PDV. Ele aparecerá
              nesta lista e poderá assumir {janela.terminal.nome}.
            </p>
          ) : (
            <label className="block text-[13px] text-zinc-700">
              Novo computador
              <select
                className="updv-input mt-1 w-full"
                value={novoId}
                onChange={(event) => setNovoId(event.target.value)}
              >
                <option value="">Selecione</option>
                {candidatos.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.nome}
                    {item.id === terminalAtualId ? " (este computador)" : ""}
                  </option>
                ))}
              </select>
              <span className="mt-2 block text-zinc-500">
                O novo computador assume {janela.terminal.nome}, com o nome, o
                caixa e o histórico. O cadastro provisório dele deixa de
                existir.
              </span>
            </label>
          )
        ) : null}

        {janela?.tipo === "historico" ? (
          <HistoricoTerminal
            eventos={eventos.filter(
              (item) => item.terminalId === janela.terminal.id
            )}
            acessos={acessos.filter(
              (item) => item.terminalId === janela.terminal.id
            )}
          />
        ) : null}
      </AppModal>
    </div>
  );
}

function HistoricoTerminal({
  eventos,
  acessos,
}: {
  eventos: EventoTerminal[];
  acessos: AcessoTerminal[];
}) {
  return (
    <div className="space-y-4">
      <DataTable minWidth={520}>
        <thead>
          <tr>
            <th>Data</th>
            <th>Alteração</th>
            <th>Usuário</th>
          </tr>
        </thead>
        <tbody>
          {eventos.length === 0 ? (
            <DataTableEmpty colSpan={3}>Sem alterações.</DataTableEmpty>
          ) : (
            eventos.map((item) => (
              <tr key={item.id}>
                <td>{formatarDataHora(item.em)}</td>
                <td>{item.descricao}</td>
                <td>{item.usuario}</td>
              </tr>
            ))
          )}
        </tbody>
      </DataTable>
      <TabelaAcessos acessos={acessos} />
    </div>
  );
}

function TabelaAcessos({
  acessos,
  comTerminal = false,
}: {
  acessos: AcessoTerminal[];
  comTerminal?: boolean;
}) {
  return (
    <DataTable minWidth={620}>
      <thead>
        <tr>
          <th>Usuário</th>
          {comTerminal ? <th>Terminal</th> : null}
          <th>Entrada</th>
          <th>Último acesso</th>
          <th>Saída</th>
        </tr>
      </thead>
      <tbody>
        {acessos.length === 0 ? (
          <DataTableEmpty colSpan={comTerminal ? 5 : 4}>
            Nenhum acesso registrado.
          </DataTableEmpty>
        ) : (
          acessos.map((item) => (
            <tr key={item.id}>
              <td>{item.usuario}</td>
              {comTerminal ? <td>{item.terminal ?? "Não identificado"}</td> : null}
              <td>{formatarDataHora(item.loginEm)}</td>
              <td>{formatarDataHora(item.ultimoAcessoEm)}</td>
              <td>{formatarDataHora(item.logoutEm)}</td>
            </tr>
          ))
        )}
      </tbody>
    </DataTable>
  );
}
