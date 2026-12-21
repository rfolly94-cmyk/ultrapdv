"use client";

import { useCallback, useEffect, useState } from "react";

import { resolverPagamentoTef, sincronizarPagamentosTef } from "@/lib/pdv/tef/nuvem/navegador";
import { lerRetomada, type RetomadaVenda } from "@/lib/pdv/tef/nuvem/retomada";
import type { PagamentoNuvem } from "@/lib/pdv/tef/nuvem/servidor";

const moeda = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const dataHora = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });
const MODALIDADE = { credito: "Crédito", debito: "Débito", pix: "PIX na maquininha" } as const;
const BOTAO = "min-h-10 rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm font-semibold text-zinc-900 disabled:opacity-40";

export type PagamentoParaConcluir = { pagamento: PagamentoNuvem; retomada: RetomadaVenda };

/**
 * Pagamentos da maquininha sem conclusão ou sem venda. No PDV mostra só os deste computador e some quando
 * não há nenhum; na configuração mostra os da empresa inteira.
 */
export function TefPagamentosSemVenda(props: {
  local: "pdv" | "configuracao";
  bloqueado?: boolean;
  /** Muda quando uma venda termina, para conferir de novo. */
  versao?: number;
  aoConcluir?: (item: PagamentoParaConcluir) => void;
}) {
  const noPdv = props.local === "pdv";
  const [pagamentos, setPagamentos] = useState<PagamentoNuvem[]>([]);
  const [administrador, setAdministrador] = useState(false);
  const [aviso, setAviso] = useState("");
  const [ocupado, setOcupado] = useState(true);
  const [resolvendo, setResolvendo] = useState("");
  const [motivo, setMotivo] = useState("");

  const conferir = useCallback(async () => {
    setOcupado(true);
    const lista = await sincronizarPagamentosTef();
    setOcupado(false);
    if (!lista.ok) {
      setAviso(noPdv ? "" : lista.erro);
      return;
    }
    const abertos = lista.pagamentos.filter((item) => item.estado !== "vinculada" && (!noPdv || item.desteComputador));
    setPagamentos(abertos);
    setAdministrador(lista.administrador);
    setAviso(abertos.length === 0 ? "Nenhum pagamento pendente." : "");
  }, [noPdv]);

  useEffect(() => {
    // Fora do caminho da primeira pintura: conferir pagamentos não pode atrasar a venda.
    const espera = setTimeout(() => void conferir(), noPdv ? 800 : 0);
    return () => clearTimeout(espera);
  }, [conferir, noPdv, props.versao]);

  async function resolver(id: string) {
    setOcupado(true);
    const resultado = await resolverPagamentoTef(id, motivo);
    if (resultado.ok) {
      setResolvendo("");
      setMotivo("");
      await conferir();
      return;
    }
    setOcupado(false);
    setAviso(resultado.erro);
  }

  if (noPdv && pagamentos.length === 0) return null;

  return (
    <section
      aria-label="Pagamentos da maquininha"
      className={noPdv ? "shrink-0 border-b border-amber-300 bg-amber-50 px-4 py-3" : "mt-5 space-y-3 border-t border-zinc-200 pt-4"}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-zinc-950">{noPdv ? "Pagamento na maquininha sem venda" : "Pagamentos da maquininha"}</h3>
        <button type="button" className={BOTAO} disabled={ocupado} onClick={() => void conferir()}>
          {ocupado ? "Conferindo..." : "Conferir de novo"}
        </button>
      </div>
      {noPdv ? null : (
        <p className="max-w-prose text-sm text-zinc-600">
          Cobranças pela nuvem que ainda não têm resultado ou não viraram venda. O caixa que fez a cobrança só fecha depois de resolver.
        </p>
      )}
      {aviso ? <p role="status" className="text-sm text-zinc-700">{aviso}</p> : null}
      <ul className="mt-2 space-y-2">
        {pagamentos.map((item) => {
          const retomada = item.estado === "confirmada" ? lerRetomada(item.retomada) : null;
          return (
            <li key={item.id} className="rounded-lg border border-zinc-200 bg-white px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-medium text-zinc-950">
                    {moeda.format(item.valorCentavos / 100)} · {MODALIDADE[item.modalidade]}
                    {item.ambiente === "homologacao" ? " · Teste" : ""}
                  </p>
                  <p className="text-xs text-zinc-600">
                    {dataHora.format(new Date(item.criadoEm))}
                    {item.terminal ? ` · ${item.terminal}` : ""} ·{" "}
                    {item.estado === "confirmada" ? "Pago, sem venda" : "Resultado ainda não comprovado"}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {noPdv && retomada && props.aoConcluir ? (
                    <button type="button" className={BOTAO} disabled={ocupado || props.bloqueado} onClick={() => props.aoConcluir?.({ pagamento: item, retomada })}>
                      Concluir a venda
                    </button>
                  ) : null}
                  {!noPdv && administrador && resolvendo !== item.id ? (
                    <button type="button" className={BOTAO} disabled={ocupado} onClick={() => { setResolvendo(item.id); setMotivo(""); }}>
                      Marcar como resolvido
                    </button>
                  ) : null}
                </div>
              </div>
              {!item.desteComputador ? <p className="mt-1 text-xs text-zinc-600">Confira no computador que fez a cobrança.</p> : null}
              {resolvendo === item.id ? (
                <div className="mt-2 space-y-2">
                  <label className="block text-sm text-zinc-700" htmlFor={`motivo-${item.id}`}>
                    Diga como o pagamento foi conferido na PayGo ou na adquirente. Isto libera o caixa e não estorna nem registra a venda.
                  </label>
                  <textarea
                    id={`motivo-${item.id}`}
                    className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm"
                    rows={2}
                    maxLength={500}
                    value={motivo}
                    onChange={(evento) => setMotivo(evento.target.value)}
                  />
                  <div className="flex gap-2">
                    <button type="button" className={BOTAO} disabled={ocupado || motivo.trim().length < 15} onClick={() => void resolver(item.id)}>
                      Confirmar
                    </button>
                    <button type="button" className={BOTAO} disabled={ocupado} onClick={() => setResolvendo("")}>
                      Voltar
                    </button>
                  </div>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
