import { createHash, type KeyObject } from "node:crypto";
import { abrirEnvelope, assinarEnvelope } from "@/lib/pdv/tef/nuvem/envelope";

export type AmbienteTef = "homologacao" | "producao";
export type ComandoAutorizado = "vender" | "cancelar" | "administrar" | "instalar" | "configurar" | "pinpad" | "vincular";
export type ModalidadeNuvem = "debito" | "credito" | "pix";

export type AutorizacaoNuvem = {
  operacaoId: string;
  comando: ComandoAutorizado;
  empresaId: string;
  terminalId: string;
  ambiente: AmbienteTef;
  valorCentavos: number;
  modalidade: ModalidadeNuvem | null;
  parcelas: number;
  chave: string;
  vendaId: string | null;
  /** Número aleatório criado pelo Connector. Vale uma vez e o prazo é contado por ele. */
  desafio: string;
};

export type ResultadoNuvem = {
  empresaId: string;
  terminalId: string;
  dispositivoId: string;
  ambiente: AmbienteTef;
  chave: string;
  /** Status gravado no journal, ou `sem_journal` quando a chave nunca foi usada neste terminal. */
  situacao: string;
  valorCentavos: number;
  pagamentoRecebido: boolean;
  confirmacaoChamada: boolean;
  nativo: boolean;
  vendaId: string | null;
  journalEm: string | null;
  /** Número aleatório enviado pelo servidor. Impede apresentar resposta antiga como atual. */
  nonce: string;
};

export type Conferencia<T> = { ok: true; valor: T } | { ok: false; motivo: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const CHAVE_VENDA = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:(?:debito|credito|pix):[1-9][0-9]{0,9}$/;
const ALEATORIO = /^[A-Za-z0-9_-]{43}$/;
const SITUACAO = /^[a-z_]{1,40}$/;
const INSTANTE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,7})?Z$/;
const VALOR_MAXIMO = 2147483647;
const COMANDOS = new Set(["vender", "cancelar", "administrar", "instalar", "configurar", "pinpad", "vincular"]);
const MODALIDADES = new Set(["debito", "credito", "pix"]);
const PREFIXOS: Record<string, string> = { administrar: "adm:", instalar: "ins:", configurar: "cfg:", pinpad: "pin:" };
const CAMPOS_AUTORIZACAO = ["ambiente", "chave", "comando", "desafio", "empresaId", "modalidade", "operacaoId", "parcelas", "terminalId", "valorCentavos", "vendaId"];
const CAMPOS_RESULTADO = ["ambiente", "chave", "confirmacaoChamada", "dispositivoId", "empresaId", "journalEm", "nativo", "nonce", "pagamentoRecebido", "situacao", "terminalId", "valorCentavos", "vendaId"];

const uuid = (valor: unknown) => typeof valor === "string" && UUID.test(valor);
const uuidOuNulo = (valor: unknown) => valor === null || uuid(valor);
const inteiro = (valor: unknown, minimo: number, maximo: number) =>
  typeof valor === "number" && Number.isInteger(valor) && valor >= minimo && valor <= maximo;
const ambiente = (valor: unknown) => valor === "homologacao" || valor === "producao";
const mesmosCampos = (corpo: object, campos: string[]) => Object.keys(corpo).sort().join() === campos.join();

/** `operacaoId` compõe a chave: cada tentativa tem journal próprio e repetir a mesma nunca cobra de novo. */
export function chaveDaOperacaoNuvem(operacaoId: string, modalidade: ModalidadeNuvem, valorCentavos: number) {
  return `${operacaoId}:${modalidade}:${valorCentavos}`;
}

export function autorizacaoValida(valor: unknown): valor is AutorizacaoNuvem {
  if (!valor || typeof valor !== "object" || !mesmosCampos(valor, CAMPOS_AUTORIZACAO)) return false;
  const a = valor as AutorizacaoNuvem;
  if (
    !uuid(a.operacaoId) || !uuid(a.empresaId) || !uuid(a.terminalId) || !uuidOuNulo(a.vendaId) ||
    typeof a.comando !== "string" || !COMANDOS.has(a.comando) || !ambiente(a.ambiente) ||
    typeof a.chave !== "string" || typeof a.desafio !== "string" || !ALEATORIO.test(a.desafio) ||
    !inteiro(a.valorCentavos, 0, VALOR_MAXIMO) || !inteiro(a.parcelas, 1, 99)
  ) {
    return false;
  }
  const financeiro = a.comando === "vender" || a.comando === "cancelar" || a.comando === "vincular";
  if (!financeiro) {
    return a.valorCentavos === 0 && a.modalidade === null && a.vendaId === null && a.parcelas === 1
      && a.chave === `${PREFIXOS[a.comando]}${a.operacaoId}`;
  }
  if (
    a.valorCentavos < 1 || typeof a.modalidade !== "string" || !MODALIDADES.has(a.modalidade) ||
    !CHAVE_VENDA.test(a.chave) || !a.chave.endsWith(`:${a.modalidade}:${a.valorCentavos}`)
  ) {
    return false;
  }
  if (a.comando === "vender" && a.chave !== chaveDaOperacaoNuvem(a.operacaoId, a.modalidade, a.valorCentavos)) return false;
  return (a.comando === "vincular") === (a.vendaId !== null);
}

export function resultadoValido(valor: unknown): valor is ResultadoNuvem {
  if (!valor || typeof valor !== "object" || !mesmosCampos(valor, CAMPOS_RESULTADO)) return false;
  const r = valor as ResultadoNuvem;
  return uuid(r.empresaId) && uuid(r.terminalId) && uuid(r.dispositivoId) && uuidOuNulo(r.vendaId)
    && ambiente(r.ambiente)
    && typeof r.chave === "string" && CHAVE_VENDA.test(r.chave)
    && typeof r.situacao === "string" && SITUACAO.test(r.situacao)
    && inteiro(r.valorCentavos, 0, VALOR_MAXIMO)
    && typeof r.pagamentoRecebido === "boolean" && typeof r.confirmacaoChamada === "boolean" && typeof r.nativo === "boolean"
    && (r.journalEm === null ? r.situacao === "sem_journal" : typeof r.journalEm === "string" && INSTANTE.test(r.journalEm) && r.situacao !== "sem_journal")
    && typeof r.nonce === "string" && ALEATORIO.test(r.nonce);
}

export function assinarAutorizacao(autorizacao: AutorizacaoNuvem, kid: string, chavePrivada: KeyObject) {
  if (!autorizacaoValida(autorizacao)) throw new Error("AUTORIZACAO_INVALIDA");
  return assinarEnvelope({ tipo: "autorizacao", kid, corpo: autorizacao, chavePrivada });
}

export type OperacaoEsperada = {
  empresaId: string;
  terminalId: string;
  dispositivoId: string;
  ambiente: AmbienteTef;
  chave: string;
  valorCentavos: number;
  nonce: string;
};

/** `terminal` é o cadastro pareado lido do banco para a empresa da sessão. */
export function conferirResultado(
  envelope: unknown,
  terminal: { chaveId: string; chavePublica: string },
  esperado: OperacaoEsperada,
): Conferencia<ResultadoNuvem> {
  const aberto = abrirEnvelope(envelope, "resultado", (kid) => (kid === terminal.chaveId ? terminal.chavePublica : null));
  if (!aberto.ok) return { ok: false, motivo: aberto.motivo };
  const valor: unknown = aberto.corpo;
  if (!resultadoValido(valor)) return { ok: false, motivo: "conteudo" };
  for (const campo of ["empresaId", "terminalId", "dispositivoId", "ambiente", "chave", "nonce"] as const) {
    if (valor[campo] !== esperado[campo]) return { ok: false, motivo: campo };
  }
  const semJournal = valor.situacao === "sem_journal";
  if (valor.valorCentavos !== (semJournal ? 0 : esperado.valorCentavos)) return { ok: false, motivo: "valorCentavos" };
  return { ok: true, valor };
}

export type EstadoOperacaoNuvem = "confirmada" | "nao_efetivada" | "expirada" | "desconhecida";

/** Só estados comprovados encerram a operação. Todo o resto continua bloqueando nova cobrança. */
export function estadoComprovado(resultado: ResultadoNuvem): EstadoOperacaoNuvem {
  if (resultado.situacao === "confirmada") {
    return resultado.nativo && resultado.pagamentoRecebido && resultado.confirmacaoChamada ? "confirmada" : "desconhecida";
  }
  // O desfazimento também marca confirmacaoChamada no journal; essa marca sozinha não indica pagamento.
  if (resultado.pagamentoRecebido || resultado.vendaId !== null) return "desconhecida";
  if (resultado.situacao === "recusada" || resultado.situacao === "interrompida") return "nao_efetivada";
  return resultado.situacao === "sem_journal" ? "expirada" : "desconhecida";
}

export type PareamentoNuvem = {
  codigo: string;
  empresaId: string;
  terminalId: string;
  dispositivoId: string;
  chavePublica: string;
};

const CAMPOS_PAREAMENTO = ["chavePublica", "codigo", "dispositivoId", "empresaId", "terminalId"];

/** A assinatura prova a posse da chave privada. O código de uso único é conferido e consumido no banco. */
export function conferirPareamento(
  envelope: unknown,
  chavePublica: string,
  esperado: { empresaId: string; codigo: string },
): Conferencia<PareamentoNuvem & { chaveId: string }> {
  let chaveId = "";
  const aberto = abrirEnvelope(envelope, "pareamento", (kid) => {
    chaveId = kid;
    return kid === identificadorDaChave(chavePublica) ? chavePublica : null;
  });
  if (!aberto.ok) return { ok: false, motivo: aberto.motivo };
  const p = aberto.corpo as PareamentoNuvem;
  if (
    !mesmosCampos(p, CAMPOS_PAREAMENTO) || !uuid(p.empresaId) || !uuid(p.terminalId) || !uuid(p.dispositivoId) ||
    typeof p.codigo !== "string" || !ALEATORIO.test(p.codigo)
  ) {
    return { ok: false, motivo: "conteudo" };
  }
  if (p.chavePublica !== chavePublica) return { ok: false, motivo: "chave" };
  if (p.empresaId !== esperado.empresaId) return { ok: false, motivo: "empresaId" };
  if (p.codigo !== esperado.codigo) return { ok: false, motivo: "codigo" };
  return { ok: true, valor: { ...p, chaveId } };
}

export function identificadorDaChave(chavePublica: string) {
  return createHash("sha256").update(Buffer.from(chavePublica, "base64")).digest("base64url");
}

export type SituacaoAmbiente = {
  pontoInstalado: boolean;
  instalacao: string | null;
  pendencia: "resultado_desconhecido" | "executando" | "aguardando_confirmacao" | null;
  pagamentosSemVenda: number;
};

export type SituacaoNuvem = {
  empresaId: string;
  terminalId: string;
  dispositivoId: string;
  homologacao: SituacaoAmbiente;
  producao: SituacaoAmbiente;
  nonce: string;
};

const CAMPOS_SITUACAO = ["dispositivoId", "empresaId", "homologacao", "nonce", "producao", "terminalId"];
const CAMPOS_SITUACAO_AMBIENTE = ["instalacao", "pagamentosSemVenda", "pendencia", "pontoInstalado"];
const PENDENCIAS = new Set([null, "resultado_desconhecido", "executando", "aguardando_confirmacao"]);

function situacaoAmbienteValida(valor: unknown): valor is SituacaoAmbiente {
  if (!valor || typeof valor !== "object" || !mesmosCampos(valor, CAMPOS_SITUACAO_AMBIENTE)) return false;
  const s = valor as SituacaoAmbiente;
  return typeof s.pontoInstalado === "boolean"
    && (s.instalacao === null || (s.pontoInstalado && typeof s.instalacao === "string" && s.instalacao.length <= 200))
    && PENDENCIAS.has(s.pendencia)
    && inteiro(s.pagamentosSemVenda, 0, VALOR_MAXIMO);
}

/** `terminal` é o cadastro pareado lido do banco para a empresa da sessão. */
export function conferirSituacao(
  envelope: unknown,
  terminal: { chaveId: string; chavePublica: string },
  esperado: { empresaId: string; terminalId: string; dispositivoId: string; nonce: string },
): Conferencia<SituacaoNuvem> {
  const aberto = abrirEnvelope(envelope, "situacao", (kid) => (kid === terminal.chaveId ? terminal.chavePublica : null));
  if (!aberto.ok) return { ok: false, motivo: aberto.motivo };
  const s = aberto.corpo as SituacaoNuvem;
  if (!mesmosCampos(s, CAMPOS_SITUACAO) || !situacaoAmbienteValida(s.homologacao) || !situacaoAmbienteValida(s.producao)) {
    return { ok: false, motivo: "conteudo" };
  }
  for (const campo of ["empresaId", "terminalId", "dispositivoId", "nonce"] as const) {
    if (s[campo] !== esperado[campo]) return { ok: false, motivo: campo };
  }
  return { ok: true, valor: s };
}
