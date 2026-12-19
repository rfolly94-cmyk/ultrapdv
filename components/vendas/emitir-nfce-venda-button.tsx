"use client";

import {
  useState,
} from "react";
import {
  useRouter,
} from "next/navigation";
import { useRecursoLiberado } from "@/lib/plataforma/entitlements/contexto-ui";

type Props = {
  vendaId: string;
  serie?: number;
  ambiente?: 1 | 2;
  rotulo?: string;
  confirmacao?: string;
};

type Resposta = {
  ok?: boolean;
  autorizada?: boolean;
  erro?: string;
  mensagem?: string;
  numero?: string;
  serie?: number;
  cstat?: string | null;
  revalidacaoTributariaNecessaria?: boolean;
  diferencas?: string[];
};

export function EmitirNfceVendaButton({
  vendaId,
  serie,
  ambiente = 2,
  rotulo = "Emitir NFC-e",
  confirmacao,
}: Props) {
  const router =
    useRouter();
  const nfceLiberada = useRecursoLiberado("nfce");

  const [
    enviando,
    setEnviando,
  ] =
    useState(false);

  const [
    mensagem,
    setMensagem,
  ] =
    useState<
      string | null
    >(null);

  const [
    sucesso,
    setSucesso,
  ] =
    useState(false);

  async function emitir() {
    const confirmou =
      window.confirm(
        confirmacao ??
          (ambiente === 1
            ? "ATENÇÃO: emitir esta NFC-e em PRODUÇÃO?\\n\\nEste documento terá validade fiscal real e consumirá numeração de produção."
            : "Emitir a NFC-e desta venda em HOMOLOGAÇÃO?\\n\\nUm número fiscal será reservado e a venda será transmitida à Geranet.")
      );

    if (!confirmou) {
      return;
    }

    setEnviando(true);
    setMensagem(null);
    setSucesso(false);

    // A tributação congelada na primeira tentativa mudou: o servidor bloqueia
    // (409) até o operador confirmar explicitamente a revalidação.
    let revalidarTributacao = false;
    try {
      for (;;) {
      const response =
        await fetch(
          "/api/fiscal/geranet/nfce-emitir-venda",
          {
            method:
              "POST",
            headers: {
              "Content-Type":
                "application/json",
              "Idempotency-Key":
                vendaId,
            },
            body:
              JSON.stringify({
                confirmar:
                  ambiente === 1
                    ? "EMITIR_NFCE_VENDA_PRODUCAO"
                    : "EMITIR_NFCE_VENDA_HOMOLOGACAO",
                venda_id:
                  vendaId,
                ...(revalidarTributacao
                  ? { revalidar_tributacao: true }
                  : {}),
                ...(serie
                  ? {
                      serie,
                    }
                  : {}),
              }),
          }
        );

      const data =
        (await response.json()) as
          Resposta;

      if (
        response.status === 409 &&
        data.revalidacaoTributariaNecessaria === true &&
        !revalidarTributacao
      ) {
        const diferencas = (data.diferencas ?? []).slice(0, 8).join("\n• ");
        const confirmouRevalidacao = window.confirm(
          `A tributação desta venda mudou desde a primeira tentativa de emissão:\n\n• ${diferencas}\n\nConfira o cadastro fiscal. Emitir com a tributação atual?`
        );
        if (!confirmouRevalidacao) {
          setMensagem(data.erro ?? "Emissão não realizada: revalidação da tributação pendente.");
          router.refresh();
          return;
        }
        revalidarTributacao = true;
        continue;
      }

      if (
        !response.ok ||
        !data.ok
      ) {
        setMensagem(
          data.erro ??
            "Não foi possível emitir a NFC-e."
        );

        router.refresh();
        return;
      }

      setSucesso(
        Boolean(
          data.autorizada
        )
      );

      setMensagem(
        data.autorizada
          ? `NFC-e autorizada. Série ${data.serie ?? "—"}, número ${data.numero ?? "—"}${data.cstat ? `, cStat ${data.cstat}` : ""}.`
          : data.mensagem ??
            "Emissão processada."
      );

      router.refresh();
      return;
      }
    } catch (error) {
      setMensagem(
        error instanceof Error
          ? error.message
          : "Falha inesperada ao emitir NFC-e."
      );
    } finally {
      setEnviando(false);
    }
  }

  if (!nfceLiberada) {
    return null;
  }

  return (
    <div className="space-y-3">
      <button
        type="button"
        onClick={emitir}
        disabled={
          enviando
        }
        className="inline-flex h-10 items-center justify-center rounded-xl bg-zinc-950 px-4 text-sm font-semibold text-white transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {enviando
          ? "Emitindo NFC-e..."
          : rotulo}
      </button>

      {mensagem && (
        <p
          className={[
            "max-w-xl text-sm",
            sucesso
              ? "text-emerald-700"
              : "text-red-700",
          ].join(" ")}
        >
          {mensagem}
        </p>
      )}
    </div>
  );
}
