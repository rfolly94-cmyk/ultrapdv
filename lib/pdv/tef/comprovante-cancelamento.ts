import { configDoTipo } from "@/lib/impressao/regras";
import { viasAutomaticasTef, type PapelComprovanteTef, type PreferenciaComprovantesTef } from "@/lib/impressao/comprovantes-tef";
import type { ConfiguracaoImpressao } from "@/lib/impressao/tipos";
import {
  conduzirImpressaoPdv,
  enfileirarImpressaoAutomatica,
  solicitarReimpressao,
  type ArmazenamentoImpressao,
  type FilaImpressaoPdv,
} from "@/lib/pdv/impressao-fila";
import { linhasComprovanteTef, type ViaImpressaoTef } from "@/lib/pdv/tef/comprovantes-impressao";

/** Comprovante original devolvido pela PayGo. O texto nunca é montado pelo UltraPDV. */
export type ComprovanteCancelamentoTef = {
  chave: string;
  requisicao: string;
  referencia: string;
  referenciaOriginal: string;
  autorizacaoOriginal: string;
  valorCentavos: number | null;
  concluidoEm: string;
  vendaId: string | null;
  viaEstabelecimento: string;
  viaCliente: string;
};

export type ModoImpressaoCancelamento = "automatica" | "reimpressao";

export const EVENTO_CANCELAMENTO_TEF = "ultrapdv-tef-cancelamento";
export const CHAVE_FILA_CANCELAMENTO_TEF = "ultrapdv.tef.cancelamento.impressao.v1";
export const MENSAGEM_CANCELAMENTO_PRESERVADO =
  "O cancelamento TEF está concluído e continua válido. Nenhum novo cancelamento foi feito.";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const LIMITE_VIA = 4096;
const PRAZO_INTERROMPIDA_MS = 60_000;

/** Só as chaves que o motor usa em cancelamento: menu administrativo ou cancelamento direto de uma venda. */
export function chaveCancelamentoValida(valor: unknown): valor is string {
  return typeof valor === "string" && valor.length <= 120 && /^(adm|cancelamento):[A-Za-z0-9:-]+$/.test(valor);
}

function via(valor: unknown) {
  if (typeof valor !== "string") return "";
  const texto = valor.replace(/\0/g, "");
  return texto.trim() && texto.length <= LIMITE_VIA ? texto : "";
}

function curto(valor: unknown, limite: number) {
  const texto = typeof valor === "string" ? valor.replace(/[\0\r\n]/g, "").trim() : "";
  return texto.length <= limite ? texto : "";
}

export function interpretarCancelamentos(bruto: unknown): ComprovanteCancelamentoTef[] {
  if (!Array.isArray(bruto)) return [];
  return bruto.slice(0, 50).flatMap((linha) => {
    if (!linha || typeof linha !== "object") return [];
    const item = linha as Record<string, unknown>;
    const viaEstabelecimento = via(item.viaEstabelecimento);
    const viaCliente = via(item.viaCliente);
    const quando = new Date(typeof item.concluidoEm === "string" ? item.concluidoEm : "");
    if (!chaveCancelamentoValida(item.chave) || (!viaEstabelecimento && !viaCliente) || Number.isNaN(quando.getTime())) return [];
    return [{
      chave: item.chave,
      requisicao: curto(item.requisicao, 20),
      referencia: curto(item.referencia, 50),
      referenciaOriginal: curto(item.referenciaOriginal, 50),
      autorizacaoOriginal: curto(item.autorizacaoOriginal, 20),
      valorCentavos: typeof item.valorCentavos === "number" && Number.isSafeInteger(item.valorCentavos) && item.valorCentavos > 0 ? item.valorCentavos : null,
      concluidoEm: quando.toISOString(),
      vendaId: typeof item.vendaId === "string" && UUID.test(item.vendaId) ? item.vendaId : null,
      viaEstabelecimento,
      viaCliente,
    }];
  });
}

/** Vias que a operação recém-concluída já trouxe, quando a consulta do comprovante guardado não responde. */
export function comprovanteDaOperacao(chave: string, vias: string[], agora: string): ComprovanteCancelamentoTef | null {
  if (!chaveCancelamentoValida(chave) || vias.length === 0) return null;
  const [primeira, segunda] = vias;
  const soCliente = !segunda && /VIA\s+(DO\s+)?(CLIENTE|PORTADOR)/i.test(primeira);
  const soLoja = !segunda && /VIA\s+(DO\s+)?(ESTABELECIMENTO|LOJISTA|LOJA)/i.test(primeira);
  return interpretarCancelamentos([{
    chave,
    concluidoEm: agora,
    viaEstabelecimento: soCliente ? "" : primeira,
    // A REDE devolve o mesmo texto para os dois destinos: ele vale para a via que estiver marcada.
    viaCliente: segunda ?? (soLoja ? "" : primeira),
  }])[0] ?? null;
}

export function destinoComprovanteTef(preferencia: PreferenciaComprovantesTef, configs: ConfiguracaoImpressao[]): { papel: PapelComprovanteTef; impressora: string | null } {
  const recibo = configDoTipo(configs, "recibo");
  return {
    papel: preferencia.cadastrada ? preferencia.papel : recibo.papel === "58mm" ? "58mm" : "80mm",
    impressora: (preferencia.cadastrada && preferencia.impressoraNome) || recibo.impressoraNome,
  };
}

export function selecionarViasCancelamento(
  comprovante: Pick<ComprovanteCancelamentoTef, "viaEstabelecimento" | "viaCliente">,
  preferencia: PreferenciaComprovantesTef,
  modo: ModoImpressaoCancelamento
): ViaImpressaoTef[] {
  const querer = viasAutomaticasTef(preferencia);
  const disponiveis: ViaImpressaoTef[] = [];
  if (comprovante.viaEstabelecimento.trim()) {
    disponiveis.push({ destino: "estabelecimento", documento: "tef_estabelecimento", texto: comprovante.viaEstabelecimento, linhas: linhasComprovanteTef(comprovante.viaEstabelecimento) });
  }
  if (comprovante.viaCliente.trim()) {
    disponiveis.push({ destino: "cliente", documento: "tef_cliente", texto: comprovante.viaCliente, linhas: linhasComprovanteTef(comprovante.viaCliente) });
  }
  const marcadas = disponiveis.filter((item) => querer[item.destino]);
  // O pedido manual sempre imprime algo: sem via marcada, saem as que a PayGo devolveu.
  const escolhidas = marcadas.length === 0 && modo === "reimpressao" ? disponiveis : marcadas;
  return escolhidas.filter((item, indice) => escolhidas.findIndex((outra) => outra.texto === item.texto) === indice);
}

/** Fila própria: o PDV não retoma nem marca como interrompida uma via de cancelamento. */
export function armazenamentoCancelamento(storage: ArmazenamentoImpressao | null): ArmazenamentoImpressao | null {
  if (!storage) return null;
  return {
    getItem: () => storage.getItem(CHAVE_FILA_CANCELAMENTO_TEF),
    setItem: (_chave, valor) => storage.setItem(CHAVE_FILA_CANCELAMENTO_TEF, valor),
  };
}

/** Uma tela fechada no meio da impressão não pode impedir a reimpressão para sempre. */
export function liberarInterrompidas(fila: FilaImpressaoPdv, agora: string, emCurso: Set<string>): FilaImpressaoPdv {
  const limite = new Date(agora).getTime() - PRAZO_INTERROMPIDA_MS;
  return {
    trabalhos: fila.trabalhos.map((trabalho) => {
      const ativo = trabalho.estado === "pendente" || trabalho.estado === "executando";
      const desde = new Date(trabalho.atualizadoEm).getTime();
      if (!ativo || emCurso.has(trabalho.id) || desde > limite) return trabalho;
      return { ...trabalho, estado: "falhou" as const, erro: "A tela fechou durante a impressão.", atualizadoEm: agora };
    }),
  };
}

export type ResultadoImpressaoCancelamento = { impressas: number; jaImpressas: number; falhas: string[]; motivo: string };

export async function executarImpressaoCancelamento(input: {
  empresaId: string;
  comprovante: ComprovanteCancelamentoTef;
  preferencia: PreferenciaComprovantesTef;
  modo: ModoImpressaoCancelamento;
  ler: () => FilaImpressaoPdv;
  gravar: (fila: FilaImpressaoPdv) => void;
  emCurso: Set<string>;
  agora: () => string;
  imprimirVia: (via: ViaImpressaoTef) => Promise<{ ok: boolean; erro?: string | null }>;
}): Promise<ResultadoImpressaoCancelamento> {
  const resultado: ResultadoImpressaoCancelamento = { impressas: 0, jaImpressas: 0, falhas: [], motivo: "" };
  const vias = selecionarViasCancelamento(input.comprovante, input.preferencia, input.modo);
  if (vias.length === 0) {
    return { ...resultado, motivo: "Nenhuma via automática está marcada neste computador. O comprovante está guardado e pode ser reimpresso." };
  }
  input.gravar(liberarInterrompidas(input.ler(), input.agora(), input.emCurso));
  for (const item of vias) {
    const pedido = {
      vendaId: input.comprovante.chave,
      empresaId: input.empresaId,
      emissaoId: null,
      documento: item.documento,
      agora: input.agora(),
    };
    const entrada = input.modo === "automatica"
      ? enfileirarImpressaoAutomatica(input.ler(), pedido)
      : solicitarReimpressao(input.ler(), pedido);
    if (!entrada.iniciar || !entrada.trabalho) {
      resultado.jaImpressas += 1;
      continue;
    }
    input.gravar(entrada.fila);
    const conduzido = await conduzirImpressaoPdv({
      ler: input.ler,
      gravar: input.gravar,
      trabalho: entrada.trabalho,
      emCurso: input.emCurso,
      agora: input.agora,
      imprimir: () => input.imprimirVia(item),
    });
    if (conduzido.aplicado && conduzido.trabalho.estado === "concluido") {
      resultado.impressas += 1;
    } else {
      resultado.falhas.push(conduzido.trabalho?.erro || "Não foi possível imprimir.");
    }
  }
  return resultado;
}

export function mensagemImpressaoCancelamento(resultado: ResultadoImpressaoCancelamento, modo: ModoImpressaoCancelamento) {
  if (resultado.falhas.length > 0) {
    return `${MENSAGEM_CANCELAMENTO_PRESERVADO} O comprovante não foi impresso por completo: ${resultado.falhas[0]} Use "Reimprimir comprovante de cancelamento TEF" para tentar de novo.`;
  }
  if (resultado.motivo) return resultado.motivo;
  if (resultado.impressas === 0) {
    return modo === "automatica"
      ? "Este comprovante já foi enviado para a impressora."
      : "Este comprovante já está sendo impresso. Aguarde antes de pedir de novo.";
  }
  return resultado.impressas === 1
    ? "O comprovante de cancelamento TEF foi enviado para a impressora."
    : "As duas vias do comprovante de cancelamento TEF foram enviadas para a impressora.";
}
