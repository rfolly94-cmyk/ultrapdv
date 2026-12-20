import path from "node:path";

import { lerTerminalEmpresa } from "./tef-terminal.mjs";

/** Anunciado no /health para o sistema reconhecer um Connector que ainda não comprova o terminal. */
export const RECURSO_PROVA = "terminal-prova-v1";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ALEATORIO = /^[A-Za-z0-9_-]{43}$/;
const OPERACAO = /^[a-z_]{1,20}:[0-9a-f-]{0,36}$/;
const JANELA_MAXIMA = 31536000;

export function ehComandoTerminal(comando) {
  return comando === "terminal_parear" || comando === "terminal_provar";
}

/**
 * Assinatura só para os endereços do UltraPDV escritos na lista. Aqui não valem a rede local
 * nem pedido sem origem, aceitos na impressão. Um programa do computador pode mentir a origem:
 * ela só reduz quem pede, e quem decide é o servidor, pelo desafio e pela assinatura.
 */
export function origemPodeAssinar(origem, origens) {
  return typeof origem === "string" && origem !== "" && origens.includes(origem);
}

export function recusaAssinatura(codigo, erro) {
  return { ok: false, pagamentoRecebido: false, codigo, erro };
}

/** Só lê o terminal do TEF: comprovar o computador nunca cria terminal nem journal. */
export function prepararPedidoTerminal(corpo, { raiz, dispositivoId, origem, motorOcupado, chaveOperacao }) {
  const empresaId = String(corpo?.empresaId ?? "").toLowerCase();
  const parear = corpo?.comando === "terminal_parear";
  const { codigo, operacao, chaveId, referencia } = corpo ?? {};
  const janelaSegundos = corpo?.janelaSegundos ?? 0;
  const aleatorio = (valor) => typeof valor === "string" && ALEATORIO.test(valor);
  const valido =
    UUID.test(empresaId) &&
    aleatorio(codigo) &&
    typeof operacao === "string" &&
    OPERACAO.test(operacao) &&
    operacao.startsWith("parear:") === parear &&
    // O computador só reconhece a própria chave de vendas, nunca a de outro.
    (!operacao.startsWith("identificar:") || ["identificar:", `identificar:${chaveOperacao}`].includes(operacao)) &&
    (parear || (aleatorio(chaveId) && aleatorio(referencia))) &&
    Number.isInteger(janelaSegundos) &&
    janelaSegundos >= 0 &&
    janelaSegundos <= JANELA_MAXIMA;
  if (!valido) {
    return {
      ok: false,
      resposta: recusaAssinatura("pedido_invalido", "O pedido de identificação deste computador não é válido. Nada foi alterado."),
    };
  }
  const dispositivo = String(dispositivoId ?? "").toLowerCase();
  if (!UUID.test(dispositivo)) {
    return {
      ok: false,
      resposta: recusaAssinatura("DISPOSITIVO_INVALIDO", "A identificação deste computador não pôde ser lida. Nada foi alterado."),
    };
  }
  const tef = lerTerminalEmpresa(raiz, empresaId);
  return {
    ok: true,
    pedido: {
      comando: corpo.comando,
      empresaId,
      dispositivoId: dispositivo,
      codigo,
      operacao,
      ...(parear ? {} : { chaveId, referencia }),
      janelaSegundos,
      origem,
      motorOcupado: motorOcupado === true,
      terminalTef: tef.estado,
      ...(tef.estado === "valido" ? { terminalId: tef.terminalId } : {}),
      raizJournals: raiz,
      raizIdentidade: path.join(path.dirname(path.resolve(raiz)), "terminal-identidade"),
    },
  };
}
