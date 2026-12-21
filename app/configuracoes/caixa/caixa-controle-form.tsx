"use client";

import { useState, useTransition } from "react";

import {
  definirAbrirGavetaAposVendaDinheiro,
  definirCaixaPorTerminal,
  definirControleCaixa,
  definirVendaSomentePareado,
} from "@/app/configuracoes/caixa/actions";
import { AppModal } from "@/components/ui/app-modal";
import { ConfirmarSenhaModal } from "@/components/ui/confirmar-senha-modal";
import { PageAlert } from "@/components/ui/page-alert";
import {
  MENSAGEM_CONTROLE_CAIXA_BLOQUEIA_DESATIVAR,
} from "@/lib/caixa/mensagens";

const DESCRICAO_ATIVADO =
  "Exige abertura de Caixa e registra vendas, recebimentos e movimentações para conferência e fechamento.";

const DESCRICAO_DESATIVADO =
  "Permite operar vendas e recebimentos sem sessão de Caixa. O histórico anterior permanece disponível.";

export function CaixaControleForm({
  controleAtivo,
  caixaAberto,
  podeEditar,
  abrirGavetaAposVendaDinheiro,
  caixaPorTerminal,
  venderSomentePareado,
  podeProteger,
}: {
  controleAtivo: boolean;
  caixaAberto: boolean;
  podeEditar: boolean;
  abrirGavetaAposVendaDinheiro: boolean;
  caixaPorTerminal: boolean;
  venderSomentePareado: boolean;
  /** Só o administrador da empresa. */
  podeProteger: boolean;
}) {
  const [pending, start] = useTransition();
  const [pendingGaveta, startGaveta] = useTransition();
  const [ativo, setAtivo] = useState(controleAtivo);
  const [gavetaAuto, setGavetaAuto] = useState(abrirGavetaAposVendaDinheiro);
  const [porTerminal, setPorTerminal] = useState(caixaPorTerminal);
  const [somentePareado, setSomentePareado] = useState(venderSomentePareado);
  const [erroTerminal, setErroTerminal] = useState<string | null>(null);
  const [erroPareado, setErroPareado] = useState<string | null>(null);
  const [erroSenha, setErroSenha] = useState<string | null>(null);
  const [desligando, setDesligando] = useState<
    "porTerminal" | "somentePareado" | null
  >(null);
  const [pendingTerminal, startTerminal] = useTransition();
  const [confirmarDesativar, setConfirmarDesativar] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState<string | null>(null);

  function aplicar(proximo: boolean) {
    start(async () => {
      const saida = await definirControleCaixa({ ativo: proximo });
      if (!saida.ok) {
        setErro(saida.erro);
        setSucesso(null);
        return;
      }
      setAtivo(proximo);
      setErro(null);
      setSucesso(saida.mensagem ?? null);
      setConfirmarDesativar(false);
    });
  }

  function aoAlternar(proximo: boolean) {
    setErro(null);
    setSucesso(null);
    if (proximo === ativo) {
      return;
    }
    if (!proximo && caixaAberto) {
      setErro(MENSAGEM_CONTROLE_CAIXA_BLOQUEIA_DESATIVAR);
      return;
    }
    if (!proximo) {
      setConfirmarDesativar(true);
      return;
    }
    aplicar(true);
  }

  function pedirSenha(opcao: "porTerminal" | "somentePareado") {
    setErroSenha(null);
    setDesligando(opcao);
  }

  function alternarProtecao(
    opcao: "porTerminal" | "somentePareado",
    proximo: boolean,
    senha?: string
  ) {
    const [definir, gravar, mostrarErro] =
      opcao === "porTerminal"
        ? ([definirCaixaPorTerminal, setPorTerminal, setErroTerminal] as const)
        : ([definirVendaSomentePareado, setSomentePareado, setErroPareado] as const);
    startTerminal(async () => {
      const saida = await definir({ ativo: proximo, senha });
      if (proximo) {
        mostrarErro(saida.ok ? null : saida.erro);
      } else {
        setErroSenha(saida.ok ? null : saida.erro);
      }
      if (saida.ok) {
        gravar(proximo);
        setDesligando(null);
      }
    });
  }

  function alternarGavetaAuto(proximo: boolean) {
    setErro(null);
    setSucesso(null);
    startGaveta(async () => {
      const saida = await definirAbrirGavetaAposVendaDinheiro({ ativo: proximo });
      if (!saida.ok) {
        setErro(saida.erro);
        return;
      }
      setGavetaAuto(proximo);
    });
  }

  return (
    <>
    <div className="rounded-md border border-zinc-200 bg-white p-4">
      <h2 className="text-[15px] font-semibold text-zinc-950">
        Usar controle de Caixa
      </h2>
      <p className="mt-1 text-[13px] text-zinc-500">
        {ativo ? DESCRICAO_ATIVADO : DESCRICAO_DESATIVADO}
      </p>

      {erro ? (
        <PageAlert type="erro" className="mx-0 mt-4">
          {erro}
        </PageAlert>
      ) : null}
      {sucesso ? (
        <PageAlert type="sucesso" className="mx-0 mt-4">
          {sucesso}
        </PageAlert>
      ) : null}

      <label className="mt-4 flex items-center gap-3 text-[13px] text-zinc-700">
        <input
          type="checkbox"
          role="switch"
          aria-label="Usar controle de Caixa"
          checked={ativo}
          disabled={!podeEditar || pending}
          onChange={(event) => aoAlternar(event.target.checked)}
        />
        <span>{ativo ? "Ativado" : "Desativado"}</span>
      </label>

      {!podeEditar ? (
        <p className="mt-2 text-[13px] text-zinc-500">
          Você pode visualizar o status, mas não tem permissão para alterar esta
          configuração.
        </p>
      ) : null}

      {podeEditar && caixaAberto && ativo ? (
        <p className="mt-2 text-[13px] text-zinc-500">
          {MENSAGEM_CONTROLE_CAIXA_BLOQUEIA_DESATIVAR}
        </p>
      ) : null}

      <AppModal
        open={confirmarDesativar}
        title="Desativar controle de Caixa?"
        onClose={() => {
          if (!pending) {
            setConfirmarDesativar(false);
          }
        }}
        footer={
          <>
            <button
              type="button"
              className="updv-btn updv-btn-ghost"
              disabled={pending}
              onClick={() => setConfirmarDesativar(false)}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="updv-btn updv-btn-primary"
              disabled={pending}
              onClick={() => aplicar(false)}
            >
              {pending ? "Desativando..." : "Desativar"}
            </button>
          </>
        }
      >
        <p className="text-[13px] text-zinc-600">
          Novas vendas e recebimentos deixarão de fazer parte do fechamento de Caixa. O histórico existente será preservado.
        </p>
      </AppModal>
    </div>

    {ativo ? (
      <div className="rounded-md border border-zinc-200 bg-white p-4">
        <h2 className="text-[15px] font-semibold text-zinc-950">
          Um caixa por terminal
        </h2>
        <p className="mt-1 text-[13px] text-zinc-500">
          {porTerminal
            ? "Cada computador tem o próprio caixa, e só quem abriu vende e recebe nele. O administrador vê todos os caixas e pode encerrar um caixa abandonado, com senha e motivo, mas não movimenta o caixa de outro operador."
            : "A empresa usa um único caixa, compartilhado por todos os computadores e operadores."}
        </p>
        {erroTerminal ? (
          <PageAlert type="erro" className="mx-0 mt-4">
            {erroTerminal}
          </PageAlert>
        ) : null}
        <label className="mt-4 flex items-center gap-3 text-[13px] text-zinc-700">
          <input
            type="checkbox"
            role="switch"
            aria-label="Um caixa por terminal"
            checked={porTerminal}
            disabled={!podeEditar || pendingTerminal}
            onChange={(event) =>
              event.target.checked
                ? alternarProtecao("porTerminal", true)
                : pedirSenha("porTerminal")
            }
          />
          <span>{porTerminal ? "Ativado" : "Desativado"}</span>
        </label>
        <p className="mt-2 text-[13px] text-zinc-500">
          Para mudar, feche todos os caixas.
        </p>
      </div>
    ) : null}

    <div className="rounded-md border border-zinc-200 bg-white p-4">
      <h2 className="text-[15px] font-semibold text-zinc-950">
        Vender só em computadores pareados
      </h2>
      <p className="mt-1 text-[13px] text-zinc-500">
        {porTerminal
          ? "Já garantido por Um caixa por terminal."
          : somentePareado
            ? "Vendas, recebimentos de fiado e cancelamentos pelo site só são aceitos em computador pareado, com o UltraPDV Connector aberto."
            : "Qualquer computador com login na empresa pode vender pelo site."}
      </p>
      {erroPareado ? (
        <PageAlert type="erro" className="mx-0 mt-4">
          {erroPareado}
        </PageAlert>
      ) : null}
      <label className="mt-4 flex items-center gap-3 text-[13px] text-zinc-700">
        <input
          type="checkbox"
          role="switch"
          aria-label="Vender só em computadores pareados"
          checked={somentePareado}
          disabled={!podeEditar || !podeProteger || pendingTerminal}
          onChange={(event) =>
            event.target.checked
              ? alternarProtecao("somentePareado", true)
              : pedirSenha("somentePareado")
          }
        />
        <span>{somentePareado ? "Ativado" : "Desativado"}</span>
      </label>
      <p className="mt-2 text-[13px] text-zinc-500">
        {podeProteger
          ? "Antes de ligar, pareie todos os computadores que vendem em Configurações > Terminais. O aplicativo continua vendendo."
          : "Só o administrador da empresa muda esta opção."}
      </p>
    </div>

    {desligando ? (
      <ConfirmarSenhaModal
        titulo="Desativar a proteção?"
        acao="Desativar"
        pendente={pendingTerminal}
        erro={erroSenha}
        aoFechar={() => setDesligando(null)}
        aoConfirmar={(senha) => alternarProtecao(desligando, false, senha)}
      >
        {desligando === "porTerminal" && somentePareado
          ? "A empresa volta a usar um único caixa. As vendas continuam só em computadores pareados."
          : "Qualquer computador com login na empresa poderá vender pelo site."}
      </ConfirmarSenhaModal>
    ) : null}

    <div className="rounded-md border border-zinc-200 bg-white p-4">
      <h2 className="text-[15px] font-semibold text-zinc-950">
        Abrir gaveta automaticamente após finalizar venda em dinheiro
      </h2>
      <p className="mt-1 text-[13px] text-zinc-500">
        Se a venda tiver pagamento em dinheiro, o PDV solicita a abertura física
        da gaveta no Connector deste computador depois que a venda já estiver
        concluída. Falha na gaveta não cancela nem duplica a venda.
      </p>
      <label className="mt-4 flex items-center gap-3 text-[13px] text-zinc-700">
        <input
          type="checkbox"
          role="switch"
          aria-label="Abrir gaveta automaticamente após finalizar venda em dinheiro"
          checked={gavetaAuto}
          disabled={!podeEditar || pendingGaveta}
          onChange={(event) => alternarGavetaAuto(event.target.checked)}
        />
        <span>{gavetaAuto ? "Ativado" : "Desativado"}</span>
      </label>
    </div>
    </>
  );
}
