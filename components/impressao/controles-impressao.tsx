"use client";

import { useEffect, useRef, useState } from "react";

import { lerDestinoImpressao } from "@/lib/impressao/destino-local";
import { aplicarPapelNaUrl } from "@/lib/impressao/dimensoes-papel";
import { imprimirUrlPdfNoUltraPdvConector } from "@/lib/impressao/imprimir-pdf";
import { MENSAGEM_CONECTOR_AUSENTE, MENSAGEM_CONECTOR_NAO_CONTRATADO } from "@/lib/impressao/mensagens";
import { useRecursoLiberado } from "@/lib/plataforma/entitlements/contexto-ui";

type Props = {
  autoPrint?: boolean;
  voltarHref?: string;
  pdfUrl: string;
  tipoDocumento?: string;
  papel?: string;
  impressora?: string | null;
  copias?: number;
  sincronizarPapel?: boolean;
};

export function ControlesImpressao({
  autoPrint = false,
  voltarHref,
  pdfUrl,
  tipoDocumento = "recibo",
  papel = "80mm",
  impressora = null,
  copias = 1,
  sincronizarPapel = tipoDocumento === "recibo",
}: Props) {
  const [status, setStatus] = useState<"idle" | "imprimindo" | "ok" | "falha">(
    "idle"
  );
  const [mensagem, setMensagem] = useState<string | null>(null);
  const [urlPdf, setUrlPdf] = useState(pdfUrl);
  const disparouAutomatico = useRef(false);
  const conectorLiberado = useRecursoLiberado("impressao_automatica");

  useEffect(() => {
    if (!sincronizarPapel || tipoDocumento !== "recibo") {
      setUrlPdf(pdfUrl);
      return;
    }
    let ativo = true;
    void lerDestinoImpressao("recibo").then((destino) => {
      if (!ativo) {
        return;
      }
      setUrlPdf(
        destino.definido ? aplicarPapelNaUrl(pdfUrl, destino.papel) : pdfUrl
      );
    });
    return () => {
      ativo = false;
    };
  }, [pdfUrl, sincronizarPapel, tipoDocumento]);

  async function imprimir() {
    if (!conectorLiberado) {
      setStatus("falha");
      setMensagem(MENSAGEM_CONECTOR_NAO_CONTRATADO);
      return;
    }

    setStatus("imprimindo");
    setMensagem(null);
    let url = urlPdf;
    let papelEnvio = papel;
    let copiasEnvio = copias;
    let impressoraEnvio = impressora;
    if (sincronizarPapel && tipoDocumento === "recibo") {
      const destino = await lerDestinoImpressao("recibo");
      copiasEnvio = destino.copias;
      impressoraEnvio = destino.impressora ?? impressora;
      if (destino.definido) {
        papelEnvio = destino.papel;
        url = aplicarPapelNaUrl(pdfUrl, destino.papel);
        setUrlPdf(url);
      }
    }
    const resultado = await imprimirUrlPdfNoUltraPdvConector({
      url,
      tipoDocumento,
      papel: papelEnvio,
      copias: copiasEnvio,
      impressora: impressoraEnvio,
    });
    if (resultado.ok) {
      setStatus("ok");
      setMensagem(resultado.mensagem);
      return;
    }
    setStatus("falha");
    setMensagem(resultado.erro || MENSAGEM_CONECTOR_AUSENTE);
  }

  useEffect(() => {
    if (!autoPrint || !conectorLiberado) {
      return;
    }
    const timer = window.setTimeout(() => {
      if (disparouAutomatico.current) {
        return;
      }
      disparouAutomatico.current = true;
      void imprimir();
    }, 350);
    return () => window.clearTimeout(timer);
    // A impressão automática dispara uma única vez.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPrint, conectorLiberado]);

  return (
    <div className="print:hidden mb-5 flex flex-col items-center gap-2">
      <div className="flex flex-wrap justify-center gap-2">
        <button
          type="button"
          disabled={status === "imprimindo"}
          onClick={() => void imprimir()}
          className="inline-flex h-10 items-center justify-center rounded-xl bg-zinc-950 px-4 text-sm font-semibold text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {status === "imprimindo" ? "Enviando..." : "Imprimir"}
        </button>

        <a
          href={urlPdf}
          download
          className="inline-flex h-10 items-center justify-center rounded-xl border border-zinc-300 bg-white px-4 text-sm font-semibold text-zinc-700 hover:bg-zinc-100"
        >
          Baixar PDF
        </a>

        {voltarHref ? (
          <a
            href={voltarHref}
            className="inline-flex h-10 items-center justify-center rounded-xl border border-zinc-300 bg-white px-4 text-sm font-semibold text-zinc-700 hover:bg-zinc-100"
          >
            Voltar
          </a>
        ) : (
          <button
            type="button"
            onClick={() => window.close()}
            className="inline-flex h-10 items-center justify-center rounded-xl border border-zinc-300 bg-white px-4 text-sm font-semibold text-zinc-700 hover:bg-zinc-100"
          >
            Fechar
          </button>
        )}
      </div>
      {mensagem ? (
        <p
          className={`max-w-lg whitespace-pre-line text-center text-xs ${
            status === "falha" ? "text-amber-800" : "text-emerald-700"
          }`}
        >
          {mensagem}
        </p>
      ) : null}
      {status === "falha" ? (
        <button
          type="button"
          className="text-xs font-semibold text-zinc-700 underline"
          onClick={() => void imprimir()}
        >
          Tentar novamente
        </button>
      ) : null}
    </div>
  );
}
