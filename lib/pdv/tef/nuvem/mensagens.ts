import { createHash, type KeyObject } from "node:crypto";
import { abrirEnvelope, assinarEnvelope } from "@/lib/pdv/tef/nuvem/envelope";

export type AmbienteTef = "homologacao" | "producao";
export type ComandoAutorizado = "vender" | "vincular" | "administrar" | "instalar" | "configurar" | "pinpad" | "modo_local";
export type ModalidadeNuvem = "debito" | "credito" | "pix";

export type AutorizacaoNuvem = {
  operacaoId: string;
  comando: ComandoAutorizado;
  empresaId: string;
  terminalId: string;
  dispositivoId: string;
  chaveId: string;
  ambiente: AmbienteTef;
  valorCentavos: number;
  modalidade: ModalidadeNuvem | null;
  parcelas: number;
  chave: string;
  vendaId: string | null;
  cnpj: string;
  /** Só na instalação. */
  ponto: string;
  /** Só na instalação e na configuração. */
  servidor: string;
  servidorValidado: boolean;
  /** Número aleatório criado pelo Connector. Vale uma vez e o prazo é contado por ele. */
  desafio: string;
};

export type FiscalNuvem = {
  autorizacao: string | null;
  bandeiraNome: string | null;
  rede: string | null;
  instituicao: string | null;
  cnpjCredenciadora: string | null;
  cnpjRecebedor: string | null;
  parcelas: number | null;
};

/** Manter igual a UltraPDV.TEF/src/UltraPDV.TEF/Nuvem/ResultadoNuvem.cs. */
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
  /** O journal registra o cancelamento desta venda pelo menu da biblioteca. */
  cancelada: boolean;
  nativo: boolean;
  vendaId: string | null;
  journalEm: string | null;
  fiscal: FiscalNuvem | null;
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
const CNPJ = /^(?:[0-9A-Z]{14})?$/;
const PONTO = /^[A-Za-z0-9._-]{0,40}$/;
const SERVIDOR = /^(?:[A-Za-z0-9.-]{1,60}:[0-9]{1,5})?$/;
const COMANDOS = new Set(["vender", "vincular", "administrar", "instalar", "configurar", "pinpad", "modo_local"]);
const MODALIDADES = new Set(["debito", "credito", "pix"]);
const PREFIXOS: Record<string, string> = { administrar: "adm:", instalar: "ins:", configurar: "cfg:", pinpad: "pin:", modo_local: "loc:" };
const CAMPOS_AUTORIZACAO = ["ambiente", "chave", "chaveId", "cnpj", "comando", "desafio", "dispositivoId", "empresaId", "modalidade", "operacaoId", "parcelas", "ponto", "servidor", "servidorValidado", "terminalId", "valorCentavos", "vendaId"];
const CAMPOS_RESULTADO = ["ambiente", "cancelada", "chave", "confirmacaoChamada", "dispositivoId", "empresaId", "fiscal", "journalEm", "nativo", "nonce", "pagamentoRecebido", "situacao", "terminalId", "valorCentavos", "vendaId"];
const CAMPOS_FISCAL = ["autorizacao", "bandeiraNome", "cnpjCredenciadora", "cnpjRecebedor", "instituicao", "parcelas", "rede"];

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
    !uuid(a.operacaoId) || !uuid(a.empresaId) || !uuid(a.terminalId) || !uuid(a.dispositivoId) || !uuidOuNulo(a.vendaId) ||
    typeof a.chaveId !== "string" || !ALEATORIO.test(a.chaveId) ||
    typeof a.cnpj !== "string" || !CNPJ.test(a.cnpj) ||
    typeof a.ponto !== "string" || !PONTO.test(a.ponto) ||
    typeof a.servidor !== "string" || !SERVIDOR.test(a.servidor) || typeof a.servidorValidado !== "boolean" ||
    typeof a.comando !== "string" || !COMANDOS.has(a.comando) || !ambiente(a.ambiente) ||
    typeof a.chave !== "string" || typeof a.desafio !== "string" || !ALEATORIO.test(a.desafio) ||
    !inteiro(a.valorCentavos, 0, VALOR_MAXIMO) || !inteiro(a.parcelas, 1, 99)
  ) {
    return false;
  }
  if (
    (a.ponto !== "") !== (a.comando === "instalar") ||
    (a.servidor !== "" && a.comando !== "instalar" && a.comando !== "configurar") ||
    (a.servidorValidado && a.comando !== "instalar")
  ) {
    return false;
  }
  const financeiro = a.comando === "vender" || a.comando === "vincular";
  if (!financeiro) {
    return a.valorCentavos === 0 && a.modalidade === null && a.vendaId === null && a.parcelas === 1
      && a.chave === `${PREFIXOS[a.comando]}${a.operacaoId}`;
  }
  if (
    a.valorCentavos < 1 || typeof a.modalidade !== "string" || !MODALIDADES.has(a.modalidade) ||
    a.chave !== chaveDaOperacaoNuvem(a.operacaoId, a.modalidade, a.valorCentavos)
  ) {
    return false;
  }
  return (a.comando === "vincular") === (a.vendaId !== null);
}

function fiscalValido(valor: unknown): valor is FiscalNuvem | null {
  if (valor === null) return true;
  if (!valor || typeof valor !== "object" || !mesmosCampos(valor, CAMPOS_FISCAL)) return false;
  const { parcelas, ...textos } = valor as FiscalNuvem;
  return (parcelas === null || inteiro(parcelas, 0, 99))
    && Object.values(textos).every((texto) => texto === null || (typeof texto === "string" && texto.length <= 200));
}

export function resultadoValido(valor: unknown): valor is ResultadoNuvem {
  if (!valor || typeof valor !== "object" || !mesmosCampos(valor, CAMPOS_RESULTADO)) return false;
  const r = valor as ResultadoNuvem;
  return uuid(r.empresaId) && uuid(r.terminalId) && uuid(r.dispositivoId) && uuidOuNulo(r.vendaId)
    && ambiente(r.ambiente)
    && typeof r.chave === "string" && CHAVE_VENDA.test(r.chave)
    && typeof r.situacao === "string" && SITUACAO.test(r.situacao)
    && inteiro(r.valorCentavos, 0, VALOR_MAXIMO)
    && typeof r.pagamentoRecebido === "boolean" && typeof r.confirmacaoChamada === "boolean" && typeof r.cancelada === "boolean" && fiscalValido(r.fiscal) && typeof r.nativo === "boolean"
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
  // Cancelada depois de paga: houve pagamento, e o servidor registra o cancelamento.
  if (resultado.situacao === "cancelada" && resultado.nativo) return "confirmada";
  // O desfazimento também marca confirmacaoChamada no journal; essa marca sozinha não indica pagamento.
  if (resultado.pagamentoRecebido || resultado.vendaId !== null) return "desconhecida";
  // "registrada" só é atestada com a biblioteca livre: a operação foi anotada e nunca chegou a ela.
  if (["recusada", "interrompida", "registrada"].includes(resultado.situacao)) return "nao_efetivada";
  return resultado.situacao === "sem_journal" ? "expirada" : "desconhecida";
}

/** Retorno de uma ordem sem valor. Manter igual a ExecucaoNuvem em ResultadoNuvem.cs. */
export type ExecucaoNuvem = {
  empresaId: string;
  terminalId: string;
  dispositivoId: string;
  ambiente: AmbienteTef;
  operacaoId: string;
  comando: ComandoAutorizado;
  codigo: string;
  codigoNativo: number | null;
  nativo: boolean;
  servidorValidado: boolean;
  /** Chave da venda que o menu cancelou, lida do journal. */
  vendaCancelada: string | null;
  nonce: string;
};

const CAMPOS_EXECUCAO = ["ambiente", "codigo", "codigoNativo", "comando", "dispositivoId", "empresaId", "nativo", "nonce", "operacaoId", "servidorValidado", "terminalId", "vendaCancelada"];

export function conferirExecucao(
  envelope: unknown,
  terminal: { chaveId: string; chavePublica: string },
  esperado: Pick<ExecucaoNuvem, "empresaId" | "terminalId" | "dispositivoId" | "ambiente" | "operacaoId" | "comando" | "nonce">,
): Conferencia<ExecucaoNuvem> {
  const aberto = abrirEnvelope(envelope, "execucao", (kid) => (kid === terminal.chaveId ? terminal.chavePublica : null));
  if (!aberto.ok) return { ok: false, motivo: aberto.motivo };
  const e = aberto.corpo as ExecucaoNuvem;
  if (
    !mesmosCampos(e, CAMPOS_EXECUCAO) || typeof e.codigo !== "string" || e.codigo.length > 80 ||
    (e.codigoNativo !== null && !Number.isInteger(e.codigoNativo)) ||
    typeof e.nativo !== "boolean" || typeof e.servidorValidado !== "boolean" ||
    (e.vendaCancelada !== null && (typeof e.vendaCancelada !== "string" || e.vendaCancelada.length > 120))
  ) {
    return { ok: false, motivo: "conteudo" };
  }
  for (const campo of ["empresaId", "terminalId", "dispositivoId", "ambiente", "operacaoId", "comando", "nonce"] as const) {
    if (e[campo] !== esperado[campo]) return { ok: false, motivo: campo };
  }
  return { ok: true, valor: e };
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
  /** Há uma operação aberta na maquininha neste momento. */
  motorOcupado: boolean;
  /** Número de uso único que este Connector aceita na próxima ordem. */
  desafio: string;
  nonce: string;
};

const CAMPOS_SITUACAO = ["desafio", "dispositivoId", "empresaId", "homologacao", "motorOcupado", "nonce", "producao", "terminalId"];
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

/**
 * `terminal` é o computador pareado, lido do banco para a empresa da sessão. O `terminalId` é o do Connector
 * e vem assinado por ele: o banco confere depois se o ponto de captura pertence a essa instalação.
 */
export function conferirSituacao(
  envelope: unknown,
  terminal: { chaveId: string; chavePublica: string },
  esperado: { empresaId: string; dispositivoId: string; nonce: string },
): Conferencia<SituacaoNuvem> {
  const aberto = abrirEnvelope(envelope, "situacao", (kid) => (kid === terminal.chaveId ? terminal.chavePublica : null));
  if (!aberto.ok) return { ok: false, motivo: aberto.motivo };
  const s = aberto.corpo as SituacaoNuvem;
  if (!mesmosCampos(s, CAMPOS_SITUACAO) || !situacaoAmbienteValida(s.homologacao) || !situacaoAmbienteValida(s.producao)
    || !uuid(s.terminalId) || typeof s.motorOcupado !== "boolean" || typeof s.desafio !== "string" || !ALEATORIO.test(s.desafio)) {
    return { ok: false, motivo: "conteudo" };
  }
  for (const campo of ["empresaId", "dispositivoId", "nonce"] as const) {
    if (s[campo] !== esperado[campo]) return { ok: false, motivo: campo };
  }
  return { ok: true, valor: s };
}
