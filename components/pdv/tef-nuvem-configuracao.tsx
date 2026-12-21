"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { TefPagamentosSemVenda } from "@/components/pdv/tef-pagamentos-sem-venda";
import { alterarConfiguracaoNuvem, lerConfiguracaoNuvem, type ConfiguracaoNuvem } from "@/lib/pdv/tef/nuvem/navegador";

const AMBIENTES = [
  { id: "homologacao", nome: "Homologação" },
  { id: "producao", nome: "Produção" },
] as const;
const SITUACAO: Record<string, string> = {
  cadastrado: "Cadastrado, ainda não instalado",
  instalado: "Instalado neste terminal",
  aguardando_liberacao: "Aguardando a liberação da PayGo",
};
const BOTAO = "min-h-10 rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm font-semibold text-zinc-900 disabled:opacity-40";

/** Forma de cobrar da empresa e ponto de captura de cada terminal. Só o administrador vê e altera. */
export function TefNuvemConfiguracao() {
  const roteador = useRouter();
  const [config, setConfig] = useState<ConfiguracaoNuvem | null>(null);
  const [digitados, setDigitados] = useState<Record<string, string>>({});
  const [aviso, setAviso] = useState("Consultando os pontos de captura.");
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(async () => {
    const lida = await lerConfiguracaoNuvem();
    if (!lida.ok) {
      setAviso(lida.erro);
      return;
    }
    setConfig(lida);
    setAviso("");
  }, []);

  useEffect(() => {
    void Promise.resolve().then(carregar);
  }, [carregar]);

  async function alterar(alteracao: object, sucesso: string) {
    setOcupado(true);
    const resultado = await alterarConfiguracaoNuvem(alteracao);
    if (resultado.ok) {
      setDigitados({});
      await carregar();
      roteador.refresh();
    }
    setAviso(resultado.ok ? sucesso : resultado.erro);
    setOcupado(false);
  }

  const pelaNuvem = config?.transporte === "navegador";

  return (
    <div className="mt-5 space-y-4 border-t border-zinc-200 pt-4">
      <h3 className="text-sm font-semibold text-zinc-950">TEF pela nuvem e pontos de captura</h3>
      {aviso ? <p role="status" className="max-w-prose text-sm text-zinc-700">{aviso}</p> : null}
      {config ? (
        <>
          <div className="space-y-2">
            <p className="text-sm text-zinc-700">
              Forma de cobrar: <strong className="text-zinc-950">{pelaNuvem ? "Pela nuvem, em qualquer terminal pareado" : "Local"}</strong>
            </p>
            {!config.chaveInstalada && !pelaNuvem ? (
              <p className="max-w-prose text-sm text-zinc-600">A cobrança pela nuvem ainda não foi liberada neste sistema. Os pontos já podem ser cadastrados.</p>
            ) : null}
            <button
              type="button"
              className={BOTAO}
              disabled={ocupado || (!pelaNuvem && !config.chaveInstalada)}
              onClick={() => void alterar(
                { acao: "transporte", transporte: pelaNuvem ? "local" : "navegador" },
                pelaNuvem ? "A empresa voltou ao modo local." : "A empresa agora cobra pela nuvem. Cada terminal precisa estar pareado e com o ponto instalado.",
              )}
            >
              {pelaNuvem ? "Voltar ao modo local" : "Cobrar pela nuvem"}
            </button>
          </div>
          <p className="max-w-prose text-sm text-zinc-600">
            Cada terminal precisa de um ponto próprio, fornecido pela PayGo. O mesmo ponto não pode ser usado em dois computadores.
          </p>
          {config.terminais.length === 0 ? (
            <p className="text-sm text-zinc-700">
              Nenhum terminal ativo. Cadastre em <Link className="font-semibold underline" href="/configuracoes/terminais">Configurações &gt; Terminais</Link>.
            </p>
          ) : null}
          <ul className="space-y-3">
            {config.terminais.map((terminal) => (
              <li key={terminal.terminalId} className="space-y-3 rounded-lg border border-zinc-200 px-3 py-3">
                <p className="text-sm font-medium text-zinc-950">
                  {terminal.terminal}
                  <span className="font-normal text-zinc-600"> · {terminal.pareado ? "Computador pareado" : "Computador não pareado"}</span>
                </p>
                {AMBIENTES.map((ambiente) => {
                  const ponto = terminal.pontos[ambiente.id];
                  const campo = `${terminal.terminalId}-${ambiente.id}`;
                  const valor = digitados[campo] ?? ponto?.ponto ?? "";
                  return (
                    <div key={ambiente.id} className="flex flex-wrap items-end gap-2">
                      <label className="grow text-sm text-zinc-700" htmlFor={campo}>
                        Ponto de {ambiente.nome.toLowerCase()}
                        <input
                          id={campo}
                          aria-describedby={`${campo}-situacao`}
                          className="mt-1 block w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm disabled:bg-zinc-50"
                          inputMode="numeric"
                          maxLength={40}
                          disabled={ocupado || (ponto !== undefined && ponto.situacao !== "cadastrado")}
                          value={valor}
                          onChange={(evento) => setDigitados((atual) => ({ ...atual, [campo]: evento.target.value }))}
                        />
                      </label>
                      {!ponto || ponto.situacao === "cadastrado" ? (
                        <button
                          type="button"
                          className={BOTAO}
                          disabled={ocupado || !valor.trim() || valor.trim() === ponto?.ponto}
                          onClick={() => void alterar({ acao: "ponto", terminalId: terminal.terminalId, ambiente: ambiente.id, ponto: valor }, "Ponto salvo.")}
                        >
                          Salvar
                        </button>
                      ) : null}
                      {ponto?.situacao === "instalado" ? (
                        <button
                          type="button"
                          className={BOTAO}
                          disabled={ocupado}
                          onClick={() => {
                            if (window.confirm("Este terminal deixa de cobrar até o ponto ser liberado e instalado de novo. Continuar?")) {
                              void alterar({ acao: "pedir_liberacao", pontoId: ponto.id }, "Peça agora a liberação do ponto à PayGo. Depois, marque como liberado.");
                            }
                          }}
                        >
                          Trocar de computador
                        </button>
                      ) : null}
                      {ponto && ponto.situacao !== "instalado" ? (
                        <button
                          type="button"
                          className={BOTAO}
                          disabled={ocupado}
                          onClick={() => {
                            if (window.confirm(ponto.situacao === "aguardando_liberacao"
                              ? "Confirme só depois que a PayGo liberar o ponto. Ele sai deste terminal e pode ser cadastrado de novo. Continuar?"
                              : "Retirar o ponto deste terminal?")) {
                              void alterar({ acao: "desativar", pontoId: ponto.id }, "Ponto retirado deste terminal.");
                            }
                          }}
                        >
                          {ponto.situacao === "aguardando_liberacao" ? "A PayGo liberou" : "Retirar"}
                        </button>
                      ) : null}
                      <p id={`${campo}-situacao`} className="basis-full text-xs text-zinc-600">
                        {ponto ? SITUACAO[ponto.situacao] ?? ponto.situacao : "Não cadastrado"}
                      </p>
                    </div>
                  );
                })}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <TefPagamentosSemVenda local="configuracao" />
    </div>
  );
}
