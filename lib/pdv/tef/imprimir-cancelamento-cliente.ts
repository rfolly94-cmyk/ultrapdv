"use client";

import { buscarConfiguracoesImpressaoAction } from "@/app/configuracoes/impressao/actions";
import { consultarSaudeAgente } from "@/lib/impressao/agente";
import { preferenciaComprovantesTefAusente } from "@/lib/impressao/comprovantes-tef";
import { descobrirUltraPdvConector } from "@/lib/impressao/descobrir";
import { aplicarDispositivoIdDoConector, obterDispositivoId } from "@/lib/impressao/dispositivo";
import { imprimirPdfNoUltraPdvConector } from "@/lib/impressao/imprimir-pdf";
import { gerarPdfSimples } from "@/lib/impressao/pdf-simples";
import { ehUuid } from "@/lib/impressao/regras";
import { filaImpressaoVazia, gravarFilaImpressaoPdv, lerFilaImpressaoPdv, type FilaImpressaoPdv } from "@/lib/pdv/impressao-fila";
import {
  armazenamentoCancelamento,
  destinoComprovanteTef,
  executarImpressaoCancelamento,
  interpretarCancelamentos,
  MENSAGEM_CANCELAMENTO_PRESERVADO,
  mensagemImpressaoCancelamento,
  type ComprovanteCancelamentoTef,
  type ModoImpressaoCancelamento,
} from "@/lib/pdv/tef/comprovante-cancelamento";

const emCurso = new Set<string>();

let filaNaMemoria = filaImpressaoVazia();

function lerFila() {
  return temArmazenamento() ? lerFilaImpressaoPdv(armazenamentoCancelamento(window.localStorage)) : filaNaMemoria;
}

function gravarFila(fila: FilaImpressaoPdv) {
  filaNaMemoria = fila;
  if (temArmazenamento()) gravarFilaImpressaoPdv(fila, armazenamentoCancelamento(window.localStorage));
}

function temArmazenamento() {
  try {
    return Boolean(window.localStorage);
  } catch {
    return false;
  }
}

export async function buscarComprovantesCancelamento(filtro: { chave?: string; vendaId?: string } = {}) {
  const descoberta = await descobrirUltraPdvConector().catch(() => null);
  const origem = descoberta?.ok ? descoberta.origem : undefined;
  try {
    const resposta = await fetch("/api/impressao/comprovante-cancelamento-tef", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...filtro, origem }),
    });
    const corpo = (await resposta.json().catch(() => null)) as Record<string, unknown> | null;
    if (!resposta.ok || corpo?.ok !== true || typeof corpo.empresaId !== "string") {
      return { ok: false as const, erro: typeof corpo?.erro === "string" ? corpo.erro : "Não foi possível consultar os comprovantes." };
    }
    const guardados = interpretarCancelamentos(corpo.comprovantes);
    if (corpo.lerNoNavegador === "producao" || corpo.lerNoNavegador === "homologacao") {
      const { lerCancelamentosDesteComputador } = await import("@/lib/pdv/tef/nuvem/navegador");
      const lidos = await lerCancelamentosDesteComputador(corpo.empresaId, corpo.lerNoNavegador, filtro);
      const conhecidas = new Set(guardados.map((item) => item.chave));
      return {
        ok: true as const,
        empresaId: corpo.empresaId,
        connector: lidos !== null,
        comprovantes: [...guardados, ...interpretarCancelamentos(lidos).filter((item) => !conhecidas.has(item.chave))]
          .sort((a, b) => b.concluidoEm.localeCompare(a.concluidoEm)),
      };
    }
    return {
      ok: true as const,
      empresaId: corpo.empresaId,
      connector: corpo.connector === true,
      comprovantes: guardados,
    };
  } catch {
    return { ok: false as const, erro: "Não foi possível consultar os comprovantes." };
  }
}

async function preferenciasDesteComputador() {
  const saude = await consultarSaudeAgente();
  if (saude.ok && ehUuid(saude.dispositivoId)) {
    aplicarDispositivoIdDoConector(saude.dispositivoId);
  }
  const configs = await buscarConfiguracoesImpressaoAction(obterDispositivoId());
  return {
    empresaId: configs.ok ? configs.empresaId : "",
    configs: configs.ok ? configs.configs : [],
    preferencia: (configs.ok && configs.comprovantesTef) || preferenciaComprovantesTefAusente(),
  };
}

async function imprimirComprovante(comprovante: ComprovanteCancelamentoTef, modo: ModoImpressaoCancelamento) {
  const { empresaId, configs, preferencia } = await preferenciasDesteComputador();
  if (!empresaId) {
    return { impressas: 0, jaImpressas: 0, falhas: ["As configurações de impressão não puderam ser lidas."], motivo: "" };
  }
  const destino = destinoComprovanteTef(preferencia, configs);
  return executarImpressaoCancelamento({
    empresaId,
    comprovante,
    preferencia,
    modo,
    ler: lerFila,
    gravar: gravarFila,
    emCurso,
    agora: () => new Date().toISOString(),
    imprimirVia: async (via) => {
      const pdf = gerarPdfSimples({ papel: destino.papel, linhas: via.linhas });
      let binario = "";
      for (let i = 0; i < pdf.length; i += 0x8000) {
        binario += String.fromCharCode(...pdf.subarray(i, i + 0x8000));
      }
      const enviado = await imprimirPdfNoUltraPdvConector({
        pdfBase64: btoa(binario),
        tipoDocumento: via.documento,
        papel: destino.papel,
        copias: 1,
        impressora: destino.impressora,
      });
      return enviado.ok ? { ok: true } : { ok: false, erro: enviado.erro };
    },
  });
}

/** Chamada quando a PayGo conclui o cancelamento. As vias já vieram na resposta da operação. */
export async function imprimirCancelamentoConcluido(comprovante: ComprovanteCancelamentoTef) {
  // A consulta guarda o comprovante no servidor. A falha dela não atrasa nem impede a impressão.
  const guardar = buscarComprovantesCancelamento({ chave: comprovante.chave });
  try {
    const resultado = await imprimirComprovante(comprovante, "automatica");
    await guardar;
    return { ok: resultado.falhas.length === 0, mensagem: mensagemImpressaoCancelamento(resultado, "automatica") };
  } catch {
    return { ok: false, mensagem: `${MENSAGEM_CANCELAMENTO_PRESERVADO} A impressão falhou. Reimprima o comprovante.` };
  }
}

/** Reimprime o que está guardado. Não abre operação TEF. */
export async function reimprimirCancelamentoTef(filtro: { chave: string } | { vendaId: string }, reserva?: ComprovanteCancelamentoTef | null) {
  const consulta = await buscarComprovantesCancelamento(filtro);
  const comprovantes = consulta.ok && consulta.comprovantes.length > 0 ? consulta.comprovantes : reserva ? [reserva] : [];
  if (comprovantes.length === 0) {
    if (!consulta.ok) return { ok: false, mensagem: consulta.erro };
    return {
      ok: false,
      mensagem: consulta.connector
        ? "Não há comprovante de cancelamento TEF guardado para esta operação. Cancelar a venda no sistema não cancela o cartão: confira se o cancelamento foi feito no menu TEF."
        : "O comprovante não foi encontrado no sistema e o UltraPDV Connector deste computador não respondeu à consulta. Tente no caixa que fez o cancelamento, com o Connector atualizado.",
    };
  }
  try {
    const total = { impressas: 0, jaImpressas: 0, falhas: [] as string[], motivo: "" };
    for (const comprovante of comprovantes) {
      const parcial = await imprimirComprovante(comprovante, "reimpressao");
      total.impressas += parcial.impressas;
      total.jaImpressas += parcial.jaImpressas;
      total.falhas.push(...parcial.falhas);
    }
    const mensagem = total.impressas > 2 && total.falhas.length === 0
      ? `${total.impressas} vias de ${comprovantes.length} cancelamentos TEF foram enviadas para a impressora.`
      : mensagemImpressaoCancelamento(total, "reimpressao");
    return { ok: total.falhas.length === 0 && total.impressas > 0, mensagem };
  } catch {
    return { ok: false, mensagem: `${MENSAGEM_CANCELAMENTO_PRESERVADO} A impressão falhou. Tente de novo.` };
  }
}
