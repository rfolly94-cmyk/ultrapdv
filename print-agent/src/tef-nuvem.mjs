import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { lerTerminalEmpresa, obterTerminalEmpresa } from "./tef-terminal.mjs";

/** Anunciado no /health para o sistema reconhecer um Connector que ainda não opera pela nuvem. */
export const RECURSO_NUVEM = "tef-nuvem-operacao-v1";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ALEATORIO = /^[A-Za-z0-9_-]{43}$/;
const CHAVE_OPERACAO = /^(?:[a-z]{3}:)?[0-9a-f-]{36}(?::(?:debito|credito|pix):[1-9][0-9]{0,9})?$/;
const CAMPOS_ENVELOPE = ["versao", "tipo", "kid", "corpo", "assinatura"];
const COMANDOS = new Set(["nuvem_situacao", "nuvem_executar", "nuvem_resultado"]);
/** Comandos que, com a empresa operando pela nuvem neste computador, só valem com ordem assinada. */
const SO_COM_ORDEM = new Set(["vender", "cancelar", "administrar", "instalar", "configurar", "pinpad", "vincular"]);

export const PRAZO_DESAFIO_MS = 120_000;
const LIMITE_DESAFIOS = 16;

export function ehComandoNuvem(comando) {
  return COMANDOS.has(comando);
}

const aleatorio = (valor) => typeof valor === "string" && ALEATORIO.test(valor);

export function recusaNuvem(codigo, erro) {
  return { ok: false, pagamentoRecebido: false, codigo, erro };
}

/** Desafios em aberto, só na memória: reiniciar o Connector invalida todos. Cada um vale uma vez, por dois minutos. */
export function criarDesafios({ agora = Date.now } = {}) {
  const abertos = new Map();
  const limpar = () => {
    for (const [desafio, item] of abertos) if (item.expiraEm <= agora()) abertos.delete(desafio);
  };
  return {
    criar(empresaId) {
      limpar();
      while (abertos.size >= LIMITE_DESAFIOS) abertos.delete(abertos.keys().next().value);
      const desafio = randomBytes(32).toString("base64url");
      abertos.set(desafio, { empresaId, expiraEm: agora() + PRAZO_DESAFIO_MS });
      return desafio;
    },
    consumir(empresaId, desafio) {
      limpar();
      const item = abertos.get(desafio);
      abertos.delete(desafio);
      return item?.empresaId === empresaId;
    },
    /** Antes de atestar que uma chave nunca foi usada: nenhuma ordem já emitida pode executar depois. */
    invalidar(empresaId) {
      for (const [desafio, item] of abertos) if (item.empresaId === empresaId) abertos.delete(desafio);
    },
  };
}

export function exigeOrdemAssinada(raiz, empresaId, comando, fsApi = fs) {
  if (!SO_COM_ORDEM.has(comando) || !/^[0-9a-f-]{36}$/i.test(String(empresaId ?? ""))) return false;
  return fsApi.existsSync(path.join(path.resolve(raiz), empresaId.replace(/-/g, "").toLowerCase(), "modo-nuvem"));
}

/**
 * Lido sem conferir a assinatura, só para saber se é uma cobrança e em qual ambiente recuperar antes.
 * Quem decide o que executar é o motor, depois de conferir a ordem.
 */
export function resumoDaOrdem(envelope) {
  try {
    const corpo = JSON.parse(Buffer.from(envelope.corpo, "base64url").toString("utf8"));
    return { comando: String(corpo.comando ?? ""), producao: corpo.ambiente === "producao", chave: String(corpo.chave ?? ""), chaveId: String(corpo.chaveId ?? "") };
  } catch {
    return { comando: "", producao: false, chave: "", chaveId: "" };
  }
}

/** Nada do navegador escolhe terminal, dispositivo ou pasta. */
export function prepararPedidoNuvem(corpo, { raiz, dispositivoId, motorOcupado, desafios }, fsApi = fs) {
  const falha = (codigo, erro) => ({ ok: false, resposta: recusaNuvem(codigo, erro) });
  const invalido = () => falha("pedido_invalido", "O pedido assinado não é válido. Nenhuma cobrança foi iniciada.");
  const empresaId = String(corpo?.empresaId ?? "").toLowerCase();
  const { comando, codigo, chaveId } = corpo ?? {};
  if (!UUID.test(empresaId) || !aleatorio(codigo)) return invalido();
  const executar = comando === "nuvem_executar";
  if (executar ? !envelopeCompleto(corpo.envelope) : !aleatorio(chaveId)) return invalido();
  if (comando === "nuvem_resultado" && (!["homologacao", "producao"].includes(corpo.ambiente) || !CHAVE_OPERACAO.test(String(corpo.chave ?? "")))) {
    return invalido();
  }
  const dispositivo = String(dispositivoId ?? "").toLowerCase();
  if (!UUID.test(dispositivo)) return falha("DISPOSITIVO_INVALIDO", "A identificação deste computador não pôde ser lida. Nada foi alterado.");
  const raizIdentidade = path.join(path.dirname(path.resolve(raiz)), "terminal-identidade");
  if (!executar && !fsApi.existsSync(path.join(raizIdentidade, empresaId.replace(/-/g, ""), `${chaveId}.json`))) {
    return falha("terminal_nao_pareado", "Este computador não tem a chave do terminal neste usuário do Windows. Peça ao administrador para parear em Configurações > Terminais.");
  }
  const atual = lerTerminalEmpresa(raiz, empresaId, fsApi);
  if (atual.estado === "ilegivel") {
    return falha("TERMINAL_ILEGIVEL", "A identificação deste terminal não pôde ser lida. O TEF foi bloqueado para não esconder uma operação anterior. Nenhum arquivo foi alterado. Acione o suporte.");
  }
  if (atual.estado === "ausente" && comando !== "nuvem_situacao") {
    return falha("terminal_nao_pareado", "O TEF ainda não foi preparado neste computador.");
  }
  if (executar && !desafios.consumir(empresaId, codigo)) {
    return falha("desafio_invalido", "A autorização venceu ou já foi usada neste computador. Nenhuma cobrança foi iniciada.");
  }
  if (comando === "nuvem_resultado") desafios.invalidar(empresaId);
  return {
    ok: true,
    pedido: {
      comando,
      empresaId,
      terminalId: atual.terminalId ?? obterTerminalEmpresa(raiz, empresaId),
      dispositivoId: dispositivo,
      codigo,
      motorOcupado: motorOcupado === true,
      raizJournals: path.resolve(raiz),
      raizIdentidade,
      ...(executar ? { envelope: copiarEnvelope(corpo.envelope) } : { chaveId }),
      ...(comando === "nuvem_situacao" ? { desafio: desafios.criar(empresaId) } : {}),
      ...(comando === "nuvem_resultado" ? { ambienteNuvem: corpo.ambiente, chave: corpo.chave } : {}),
    },
  };
}

function envelopeCompleto(envelope) {
  return Boolean(envelope) && typeof envelope === "object" && envelope.versao === 1
    && ["tipo", "kid", "corpo", "assinatura"].every((campo) => typeof envelope[campo] === "string" && envelope[campo].length <= 16384);
}

function copiarEnvelope(envelope) {
  return Object.fromEntries(CAMPOS_ENVELOPE.map((campo) => [campo, envelope[campo]]));
}

/** Envelope assinado que acompanha a resposta de uma ordem. Ausente: o servidor pede o resultado de novo. */
export function envelopeDaResposta(bruto) {
  return envelopeCompleto(bruto?.envelope) ? { envelope: copiarEnvelope(bruto.envelope) } : {};
}

export function respostaNuvem(bruto) {
  if (!envelopeCompleto(bruto?.envelope)) {
    const codigo = typeof bruto?.codigo === "string" ? bruto.codigo : "MOTOR_SEM_RESPOSTA";
    const erro = typeof bruto?.erro === "string" ? bruto.erro : "O motor TEF deste computador não respondeu. Nada foi alterado.";
    return recusaNuvem(codigo, erro);
  }
  return {
    ok: true,
    pagamentoRecebido: false,
    codigo: bruto.codigo,
    envelope: copiarEnvelope(bruto.envelope),
    ...(typeof bruto.chavePublica === "string" ? { chavePublica: bruto.chavePublica } : {}),
  };
}

/** Identificadores das chaves do UltraPDV instaladas com o motor. O sistema confere antes de emitir uma ordem. */
export function chavesInstaladas(executavel, fsApi = fs) {
  try {
    const lista = JSON.parse(fsApi.readFileSync(path.join(path.dirname(executavel), "chaves-servidor.json"), "utf8"));
    return lista.map((item) => String(item.kid)).slice(0, 8);
  } catch {
    return [];
  }
}
