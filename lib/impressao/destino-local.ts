"use client";

import { buscarConfiguracoesImpressaoAction } from "@/app/configuracoes/impressao/actions";

import { consultarSaudeAgente } from "./agente";
import {
  aplicarDispositivoIdDoConector,
  obterDispositivoId,
} from "./dispositivo";
import { configDoTipo, configuracaoPadrao, ehUuid } from "./regras";
import type { PapelImpressao, TipoDocumentoImpressao } from "./tipos";

export type DestinoImpressaoLocal = {
  papel: PapelImpressao;
  impressora: string | null;
  copias: number;
  definido: boolean;
};

export async function lerDestinoImpressao(
  tipo: TipoDocumentoImpressao
): Promise<DestinoImpressaoLocal> {
  const padrao = configuracaoPadrao(tipo);
  try {
    const saude = await consultarSaudeAgente();
    let dispositivoId = obterDispositivoId();
    if (saude.ok && ehUuid(saude.dispositivoId)) {
      aplicarDispositivoIdDoConector(saude.dispositivoId);
      dispositivoId = saude.dispositivoId;
    }
    const configs = dispositivoId
      ? await buscarConfiguracoesImpressaoAction(dispositivoId)
      : { ok: false as const };
    const config = configs.ok ? configDoTipo(configs.configs, tipo) : padrao;
    return {
      papel: config.papel,
      impressora:
        config.impressoraNome ||
        (saude.ok ? saude.lastPrinter ?? null : null) ||
        null,
      copias: config.copias,
      definido: Boolean(config.id),
    };
  } catch {
    return {
      papel: padrao.papel,
      impressora: null,
      copias: padrao.copias,
      definido: false,
    };
  }
}
