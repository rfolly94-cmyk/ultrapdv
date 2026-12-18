"use client";

import { useEffect, useState } from "react";

import { EVENTO_CANCELAMENTO_TEF } from "@/lib/pdv/tef/comprovante-cancelamento";
import { buscarComprovantesCancelamento } from "@/lib/pdv/tef/imprimir-cancelamento-cliente";

/** Vendas com cancelamento TEF concluído. O cancelamento no menu TEF não muda o status comercial da venda. */
export function useVendasCanceladasNoTef(ativo: boolean) {
  const [vendas, setVendas] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    if (!ativo) return;
    let montado = true;
    const carregar = async () => {
      const consulta = await buscarComprovantesCancelamento();
      if (montado && consulta.ok) {
        setVendas(new Set(consulta.comprovantes.flatMap((item) => (item.vendaId ? [item.vendaId] : []))));
      }
    };
    void carregar();
    const aoCancelar = () => void carregar();
    window.addEventListener(EVENTO_CANCELAMENTO_TEF, aoCancelar);
    return () => {
      montado = false;
      window.removeEventListener(EVENTO_CANCELAMENTO_TEF, aoCancelar);
    };
  }, [ativo]);

  return vendas;
}
