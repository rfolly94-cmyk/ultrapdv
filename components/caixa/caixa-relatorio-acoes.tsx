"use client";

import { FileDown } from "lucide-react";
import { useEffect, useState } from "react";

import { buscarConfiguracoesImpressaoAction } from "@/app/configuracoes/impressao/actions";
import { BotaoImprimirConector } from "@/components/impressao/botao-imprimir-conector";
import { consultarSaudeAgente } from "@/lib/impressao/agente";
import {
  aplicarDispositivoIdDoConector,
  obterDispositivoId,
} from "@/lib/impressao/dispositivo";
import { MENSAGEM_CONECTOR_AUSENTE } from "@/lib/impressao/mensagens";
import { configDoTipo, ehUuid } from "@/lib/impressao/regras";
import { nomeArquivoRelatorioCaixa, urlPdfRelatorioCaixa } from "@/lib/caixa/relatorio";
import type { PapelImpressao } from "@/lib/impressao/tipos";

type PropsRelatorioAcoes =
  | { caixaId: string; numero: number; abertoEm: string }
  | {
      /** Relatório que não é de um caixa só, como o consolidado. */
      urlPdf: (download: boolean, papel: PapelImpressao) => string;
      nomeArquivo: string;
      rotulo?: string;
    };

export function CaixaRelatorioAcoes(props: PropsRelatorioAcoes) {
  const [impressora, setImpressora] = useState<string>("");
  const [papel, setPapel] = useState<PapelImpressao>("80mm");
  const [erroConector, setErroConector] = useState<string | null>(null);
  const [baixando, setBaixando] = useState(false);
  const [erroPdf, setErroPdf] = useState<string | null>(null);
  const urlDoPdf = (download: boolean) =>
    "urlPdf" in props
      ? props.urlPdf(download, papel)
      : urlPdfRelatorioCaixa(props.caixaId, download, papel);
  const pdfUrl = urlDoPdf(false);
  const filename =
    "urlPdf" in props
      ? props.nomeArquivo
      : nomeArquivoRelatorioCaixa({
          numero: props.numero,
          aberto_em: props.abertoEm,
        });
  const rotulo = "urlPdf" in props && props.rotulo ? props.rotulo : "Imprimir relatório";

  useEffect(() => {
    let ativo = true;
    void (async () => {
      const saude = await consultarSaudeAgente();
      let dispositivoId = obterDispositivoId();
      if (saude.ok && ehUuid(saude.dispositivoId)) {
        aplicarDispositivoIdDoConector(saude.dispositivoId);
        dispositivoId = saude.dispositivoId;
      }
      const configs = dispositivoId
        ? await buscarConfiguracoesImpressaoAction(dispositivoId)
        : { ok: false as const };
      if (!ativo) {
        return;
      }
      const recibo = configs.ok ? configDoTipo(configs.configs, "recibo") : null;
      const papelRecibo = recibo?.papel;
      setPapel(
        papelRecibo === "58mm" || papelRecibo === "80mm" || papelRecibo === "a4"
          ? papelRecibo
          : "80mm"
      );
      setImpressora(
        String(recibo?.impressoraNome ?? "").trim() ||
          String(saude.lastPrinter ?? "").trim()
      );
      setErroConector(saude.ok ? null : MENSAGEM_CONECTOR_AUSENTE);
    })();
    return () => {
      ativo = false;
    };
  }, []);

  async function baixarPdf() {
    setBaixando(true);
    setErroPdf(null);
    try {
      const resposta = await fetch(urlDoPdf(true), {
        credentials: "same-origin",
      });
      if (!resposta.ok) {
        const data = (await resposta.json().catch(() => ({}))) as {
          erro?: string;
        };
        throw new Error(data.erro || "Não foi possível gerar o PDF.");
      }
      const blob = await resposta.blob();
      const href = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = href;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(href);
    } catch (error) {
      setErroPdf(
        error instanceof Error ? error.message : "Não foi possível gerar o PDF."
      );
    } finally {
      setBaixando(false);
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <BotaoImprimirConector
          pdfUrl={pdfUrl}
          tipoDocumento="recibo"
          papel={papel}
          impressora={impressora || null}
          label={rotulo}
          className="updv-btn updv-btn-ghost"
          onResultado={(ok, mensagem) => {
            setErroConector(ok ? null : mensagem);
          }}
        />
        <button
          type="button"
          className="updv-btn updv-btn-ghost"
          disabled={baixando}
          onClick={() => void baixarPdf()}
        >
          <FileDown className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
          {baixando ? "Gerando..." : "Baixar PDF"}
        </button>
        <label className="inline-flex items-center gap-1.5 text-xs text-zinc-500">
          Papel
          <select
            className="updv-input h-8 w-auto py-0 text-xs"
            value={papel}
            onChange={(event) => setPapel(event.target.value as PapelImpressao)}
          >
            <option value="58mm">58 mm</option>
            <option value="80mm">80 mm</option>
            <option value="a4">A4</option>
          </select>
        </label>
      </div>
      {erroConector ? (
        <p className="max-w-md whitespace-pre-line text-xs text-amber-800">
          {erroConector}
        </p>
      ) : null}
      {erroPdf ? (
        <p className="max-w-md text-xs text-rose-700">{erroPdf}</p>
      ) : null}
    </div>
  );
}
