"use client";

import { useEffect, useState } from "react";

import { ControlesImpressao } from "@/components/impressao/controles-impressao";
import { ReciboTermico } from "@/components/impressao/recibo-termico";
import { lerDestinoImpressao } from "@/lib/impressao/destino-local";
import {
  montarReciboVenda,
  urlLogoReciboEfetiva,
  type PapelRecibo,
  type ReciboLayoutConfig,
  type ReciboVendaCompleto,
} from "@/lib/impressao/recibo-layout";

export function PainelReciboImpressao({
  recibo,
  layout,
  autoPrint = false,
}: {
  recibo: ReciboVendaCompleto;
  layout: ReciboLayoutConfig;
  autoPrint?: boolean;
}) {
  const [papel, setPapel] = useState<PapelRecibo>(layout.papel);
  const [pronto, setPronto] = useState(false);
  const [impressora, setImpressora] = useState<string | null>(null);
  const [copias, setCopias] = useState(1);

  useEffect(() => {
    let ativo = true;
    void lerDestinoImpressao("recibo").then((destino) => {
      if (!ativo) {
        return;
      }
      if (
        destino.definido &&
        (destino.papel === "58mm" || destino.papel === "80mm")
      ) {
        setPapel(destino.papel);
      }
      setImpressora(destino.impressora);
      setCopias(destino.copias);
      setPronto(true);
    });
    return () => {
      ativo = false;
    };
  }, []);

  const montado = montarReciboVenda(recibo, layout, { papel });

  return (
    <div
      className="mx-auto w-full"
      style={{ maxWidth: montado.papel === "58mm" ? "58mm" : "80mm" }}
    >
      <ControlesImpressao
        autoPrint={autoPrint && pronto}
        sincronizarPapel={false}
        voltarHref={`/vendas/${recibo.vendaId}`}
        pdfUrl={`/api/impressao/recibo/${recibo.vendaId}?papel=${montado.papel}`}
        tipoDocumento="recibo"
        papel={montado.papel}
        impressora={impressora}
        copias={copias}
      />
      <div className="mt-3">
        <ReciboTermico
          blocos={montado.blocos}
          papel={montado.papel}
          logoUrl={urlLogoReciboEfetiva(layout, recibo.empresa)}
        />
      </div>
    </div>
  );
}
