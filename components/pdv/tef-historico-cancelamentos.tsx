"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { TefReimprimirCancelamento } from "@/components/pdv/tef-reimprimir-cancelamento";
import { EVENTO_CANCELAMENTO_TEF, type ComprovanteCancelamentoTef } from "@/lib/pdv/tef/comprovante-cancelamento";
import { buscarComprovantesCancelamento } from "@/lib/pdv/tef/imprimir-cancelamento-cliente";

const moeda = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const dataHora = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });

export function TefHistoricoCancelamentos() {
  const [itens, setItens] = useState<ComprovanteCancelamentoTef[]>([]);
  const [aviso, setAviso] = useState("Consultando os cancelamentos TEF.");

  useEffect(() => {
    let montado = true;
    const carregar = async () => {
      const consulta = await buscarComprovantesCancelamento();
      if (!montado) return;
      if (!consulta.ok) {
        setAviso(consulta.erro);
        return;
      }
      setItens(consulta.comprovantes);
      setAviso(
        !consulta.connector
          ? "O UltraPDV Connector deste computador não respondeu à consulta de comprovantes. Confira se ele está aberto e atualizado."
          : consulta.comprovantes.length === 0
            ? "Nenhum cancelamento TEF concluído foi encontrado."
            : ""
      );
    };
    void carregar();
    const aoCancelar = () => void carregar();
    window.addEventListener(EVENTO_CANCELAMENTO_TEF, aoCancelar);
    return () => {
      montado = false;
      window.removeEventListener(EVENTO_CANCELAMENTO_TEF, aoCancelar);
    };
  }, []);

  return (
    <div className="mt-5 space-y-3 border-t border-zinc-200 pt-4">
      <h3 className="text-sm font-semibold text-zinc-950">Cancelamentos TEF concluídos</h3>
      {aviso ? <p className="text-sm text-zinc-600">{aviso}</p> : null}
      {itens.length > 0 ? (
        <ul className="divide-y divide-zinc-200 rounded-lg border border-zinc-200">
          {itens.map((item) => (
            <li key={item.chave} className="space-y-2 px-3 py-3">
              <p className="text-sm font-medium text-zinc-950">
                {dataHora.format(new Date(item.concluidoEm))}
                {item.valorCentavos ? ` · ${moeda.format(item.valorCentavos / 100)}` : ""}
              </p>
              <p className="text-xs text-zinc-600">
                {item.requisicao ? `REQNUM ${item.requisicao}` : "Sem REQNUM"}
                {item.referenciaOriginal ? ` · REF da venda ${item.referenciaOriginal}` : ""}
                {" · "}
                {item.vendaId ? (
                  <Link href={`/vendas/${item.vendaId}`} className="font-semibold text-zinc-900 underline">
                    Abrir venda
                  </Link>
                ) : (
                  "Venda original não identificada"
                )}
              </p>
              <TefReimprimirCancelamento
                filtro={{ chave: item.chave }}
                className="rounded-lg border border-zinc-300 px-3 py-2 text-sm font-semibold text-zinc-900 disabled:opacity-40"
              />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
