import { descobrirUltraPdvConector, fetchLocalConector } from "@/lib/impressao/descobrir";
import { interpretarRespostaMotor, type RespostaMotorCsharp } from "@/lib/pdv/tef/motor-csharp";
import { respostaInconclusiva, respostaPerdida } from "@/lib/pdv/tef/resposta-perdida";
import type { ConfigNuvem, OrdemEmitida, PagamentoNuvem, PontoTerminal } from "@/lib/pdv/tef/nuvem/servidor";

/**
 * O navegador só transporta mensagens assinadas entre o UltraPDV e o Connector deste computador.
 * Nada daqui decide valor, terminal ou aprovação: `pagamentoRecebido` só sai verdadeiro depois que o
 * servidor confere a prova do computador.
 */
export const TRANSPORTE_NAVEGADOR = "TRANSPORTE_NAVEGADOR";
const RECURSO_NUVEM = "tef-nuvem-operacao-v1";
const PRAZO_OPERACAO_MS = 330_000;
const PERMISSAO_NEGADA =
  "O navegador bloqueou o acesso ao UltraPDV Connector deste computador. Clique no ícone ao lado do endereço do site, permita o acesso à rede local e tente de novo.";
const CONECTOR_ANTIGO = "O UltraPDV Connector deste computador ainda não cobra pela nuvem. Atualize o Connector e tente de novo. Nenhuma cobrança foi iniciada.";
const DESCONHECIDO =
  "O resultado do pagamento ainda não foi comprovado. A cobrança pode ter ocorrido. Recupere a operação antes de cobrar de novo.";

type Ambiente = "homologacao" | "producao";
type Bruto = Record<string, unknown>;
type Falha = { ok: false; codigo?: string; erro: string; pendentes?: string[] };
type Local = { ok: true; origem: string; dispositivoId: string };
type Assinada = Local & { empresaId: string; chaveId: string; desafio: string; envelope: unknown };
type Execucao = { comando: string; operacaoId: string; desafio: string; chavePdv: string; origem: string };

export type EntradaMotor = {
  origem: string | null;
  comando?: string;
  modalidade?: string;
  valorCentavos?: number;
  parcelas?: number;
  chave?: string;
  sessao?: string | null;
  valor?: string;
  cancelar?: boolean;
  autorizarPinPad?: boolean;
  /** Carrinho, para concluir a venda depois se a aba fechar. O servidor recalcula tudo na venda. */
  retomada?: unknown;
};

/** Operações abertas nesta aba, por sessão do motor: a resposta de um menu precisa voltar para a ordem certa. */
const emAndamento = new Map<string, Execucao>();

async function servidor<T>(rota: string, metodo: "GET" | "POST" | "PUT", corpo?: object, tentativas = 1): Promise<T | Falha> {
  for (let tentativa = 1; ; tentativa += 1) {
    try {
      const resposta = await fetch(`/api/pdv/tef/nuvem/${rota}`, {
        method: metodo,
        cache: "no-store",
        ...(corpo ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) } : {}),
        signal: AbortSignal.timeout(20_000),
      });
      const lido = (await resposta.json().catch(() => null)) as (T & Partial<Falha>) | null;
      if (lido?.ok) return lido as T;
      if (lido && resposta.status < 500) {
        return { ok: false, codigo: lido.codigo, erro: lido.erro || "O UltraPDV recusou o pedido. Nada foi alterado.", pendentes: lido.pendentes };
      }
      if (tentativa >= tentativas) {
        return { ok: false, codigo: lido?.codigo ?? "SERVIDOR_INDISPONIVEL", erro: lido?.erro || "O UltraPDV não respondeu. Tente de novo." };
      }
    } catch {
      if (tentativa >= tentativas) {
        return { ok: false, codigo: "SEM_INTERNET", erro: "O UltraPDV não respondeu. Verifique a internet e tente de novo." };
      }
    }
    await new Promise((pronto) => setTimeout(pronto, 1500 * tentativa));
  }
}

/** Nulo quando a resposta se perdeu: o pedido pode ter chegado. */
async function conector(origem: string, corpo: object, prazo = 25_000): Promise<Bruto | null> {
  try {
    const resposta = await fetchLocalConector(`${origem}/tef/csharp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(prazo),
    });
    const lido: unknown = await resposta.json();
    return lido && typeof lido === "object" ? (lido as Bruto) : null;
  } catch {
    return null;
  }
}

async function acessoLocalNegado() {
  for (const name of ["loopback-network", "local-network-access"]) {
    try {
      if ((await navigator.permissions.query({ name: name as PermissionName })).state === "denied") return true;
    } catch {
      // Navegador sem esta permissão.
    }
  }
  return false;
}

async function localizar(): Promise<Local | Falha> {
  const local = await descobrirUltraPdvConector();
  if (!local.ok) return { ok: false, codigo: "CONECTOR_INDISPONIVEL", erro: (await acessoLocalNegado()) ? PERMISSAO_NEGADA : local.erro };
  if (!local.saude.recursos?.includes(RECURSO_NUVEM)) return { ok: false, codigo: "CONECTOR_ANTIGO", erro: CONECTOR_ANTIGO };
  return { ok: true, origem: local.origem, dispositivoId: local.saude.dispositivoId ?? "" };
}

/** Situação deste computador, assinada por ele. Traz também o desafio que ele aceita na próxima ordem. */
async function assinarSituacao(): Promise<Assinada | Falha> {
  const local = await localizar();
  if (!local.ok) return local;
  const inicio = await servidor<{ ok: true; empresaId: string; chaveId: string; desafio: string }>("situacao", "POST", { dispositivoId: local.dispositivoId });
  if (!inicio.ok) return inicio;
  const prova = await conector(local.origem, { comando: "nuvem_situacao", empresaId: inicio.empresaId, codigo: inicio.desafio, chaveId: inicio.chaveId });
  if (!prova?.envelope) {
    return { ok: false, codigo: texto(prova?.codigo) || "CONECTOR_SEM_RESPOSTA", erro: texto(prova?.erro) || "O UltraPDV Connector não respondeu. Nenhuma cobrança foi iniciada." };
  }
  return { ...local, ...inicio, envelope: prova.envelope };
}

const texto = (valor: unknown) => (typeof valor === "string" ? valor : "");

export async function consultarNuvem(): Promise<ConfigNuvem | Falha> {
  const assinada = await assinarSituacao();
  return assinada.ok ? servidor<ConfigNuvem>("situacao", "PUT", { desafio: assinada.desafio, envelope: assinada.envelope }) : assinada;
}

type ConfigTela = Omit<ConfigNuvem, "ok" | "transporte" | "terminal" | "motorOcupado" | "pontoSituacao"> & Partial<ConfigNuvem> & { codigo?: string };

/** Situação do TEF para as telas, seja qual for o transporte da empresa. */
export async function consultarConfigTef(origem: string): Promise<ConfigTela | null> {
  const corpo = await fetch("/api/pdv/tef/motor/config", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ origem }),
  }).then(async (resposta) => (resposta.ok ? ((await resposta.json()) as ConfigTela) : null)).catch(() => null);
  if (corpo?.codigo !== TRANSPORTE_NAVEGADOR) return corpo;
  const nuvem = await consultarNuvem();
  return nuvem.ok ? nuvem : { ...corpo, podeCobrar: false, mensagem: nuvem.erro };
}

/** Instalação, configuração e teste de PinPad de produção, seja qual for o transporte da empresa. */
export async function executarMotorProducao(entrada: EntradaMotor & { operacao?: string }): Promise<RespostaMotorCsharp | null> {
  const corpo = (await fetch("/api/pdv/tef/motor/producao", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(entrada),
  }).then((resposta) => resposta.json()).catch(() => null)) as (RespostaMotorCsharp & Bruto) | null;
  if (corpo?.codigo === TRANSPORTE_NAVEGADOR) return executarPelaNuvem(entrada, "producao");
  if (corpo?.codigo === "AUTORIZACAO_OBRIGATORIA" && (await voltarAoModoLocal())) {
    return { ...interpretarRespostaMotor(corpo), erro: "Este computador voltou a cobrar pelo modo local. Repita a operação." };
  }
  return corpo;
}

const resposta = (codigo: string, erro: string, extra: Bruto = {}) => interpretarRespostaMotor({ codigo, erro, ...extra });
const deFalha = (falha: Falha, chave = "") => resposta(falha.codigo ?? "TEF_RECUSADO", falha.erro, { chave });
const paga = (bruto: Bruto, chave: string) =>
  interpretarRespostaMotor({ ...bruto, fase: "resultado", nativo: true, confirmada: true, pagamentoRecebido: true, codigoNativo: 0, codigo: texto(bruto.codigo) || "confirmada", erro: "", chave });

/** `ambiente` é o da empresa, informado pelo servidor. Quem autoriza de fato é a ordem assinada. */
export async function executarPelaNuvem(entrada: EntradaMotor, ambiente: Ambiente, empresaId = ""): Promise<RespostaMotorCsharp> {
  const comando = entrada.comando ?? "vender";
  const chavePdv = entrada.chave ?? "";
  switch (comando) {
    case "vender":
      return vender(entrada, chavePdv);
    case "responder":
      return responder(entrada);
    case "confirmar":
      return confirmarPelaChave(chavePdv);
    case "situacao": {
      const config = await consultarNuvem();
      if (!config.ok) return deFalha(config);
      const instalado = config.ambiente === "producao" ? config.pontoProducaoInstalado : config.pontoInstalado;
      return resposta(config.pendencia ? "venda_pendente" : instalado ? "ponto_instalado" : "ponto_nao_instalado", config.mensagem || config.conciliacao || config.rotulo);
    }
    case "recuperar":
    case "recuperar_interrupcao":
    case "encerrar_pendencia_administrativa":
      return recuperar(comando, ambiente, empresaId);
    case "administrar":
    case "instalar":
    case "configurar":
    case "pinpad":
      return ordemSemValor(entrada, comando, ambiente);
    default:
      return resposta("COMANDO_INDISPONIVEL", "Esta operação não existe no TEF pela nuvem. Nenhuma cobrança foi iniciada.");
  }
}

type RespostaOrdem = OrdemEmitida | { ok: true; estado: "ja_confirmada" };

async function pedirOrdem(corpo: object): Promise<{ ok: true; assinada: Assinada; ordem: RespostaOrdem } | Falha> {
  const assinada = await assinarSituacao();
  if (!assinada.ok) return assinada;
  const ordem = await servidor<RespostaOrdem>("ordem", "POST", { ...corpo, desafio: assinada.desafio, envelope: assinada.envelope });
  return ordem.ok ? { ok: true, assinada, ordem } : ordem;
}

const levarOrdem = (assinada: Assinada, ordem: OrdemEmitida) =>
  conector(assinada.origem, { comando: "nuvem_executar", empresaId: assinada.empresaId, codigo: ordem.desafio, envelope: ordem.envelope }, PRAZO_OPERACAO_MS);

async function vender(entrada: EntradaMotor, chavePdv: string) {
  const pedido = { comando: "vender", chave: chavePdv, parcelas: entrada.parcelas ?? 1, retomada: entrada.retomada };
  let emitida = await pedirOrdem(pedido);
  if (!emitida.ok && (emitida.codigo === "terminal_ocupado" || emitida.codigo === "pagamento_ja_cobrado")) {
    // Uma tentativa anterior ficou sem resposta. O journal deste computador diz se ela foi paga.
    await sincronizarPagamentosTef();
    emitida = await pedirOrdem(pedido);
  }
  if (!emitida.ok) {
    // Perdida a resposta do servidor, a ordem pode ter sido gravada, mas nunca chegou à maquininha.
    return emitida.codigo === "SEM_INTERNET"
      ? resposta("SEM_INTERNET", "Sem internet para autorizar a cobrança. Nenhuma cobrança foi iniciada.", { chave: chavePdv })
      : deFalha(emitida, chavePdv);
  }
  const { assinada, ordem } = emitida;
  if (ordem.estado === "ja_confirmada") return paga({}, chavePdv);
  const execucao: Execucao = {
    comando: "vender", operacaoId: ordem.operacaoId, desafio: ordem.desafio, chavePdv, origem: assinada.origem,
  };
  return tratar(execucao, await levarOrdem(assinada, ordem));
}

async function ordemSemValor(entrada: EntradaMotor, comando: string, ambiente: Ambiente) {
  const emitida = await pedirOrdem({ comando, ambiente, autorizarPinPad: entrada.autorizarPinPad });
  if (!emitida.ok) return deFalha(emitida, entrada.chave);
  const { assinada, ordem } = emitida;
  if (ordem.estado !== "aberta") return resposta("TEF_RECUSADO", "A operação não foi iniciada.");
  const prefixo = { administrar: "adm", instalar: "ins", configurar: "cfg", pinpad: "pin" }[comando] ?? "loc";
  const execucao: Execucao = {
    comando, operacaoId: ordem.operacaoId, desafio: ordem.desafio, chavePdv: `${prefixo}:${ordem.operacaoId}`, origem: assinada.origem,
  };
  return tratar(execucao, await levarOrdem(assinada, ordem));
}

async function responder(entrada: EntradaMotor) {
  const sessao = entrada.sessao ?? "";
  const execucao = emAndamento.get(sessao);
  if (!execucao) return resposta("SESSAO_ENCERRADA", "Esta operação não está mais aberta nesta tela. Recupere a operação antes de cobrar de novo.", { chave: entrada.chave });
  const bruto = await conector(execucao.origem, { comando: "responder", sessao, valor: entrada.valor, cancelar: entrada.cancelar === true }, PRAZO_OPERACAO_MS);
  // Só o aviso de que o pedido de cancelamento foi recebido. O resultado chega pela chamada que está aberta.
  if (bruto?.codigo === "interrupcao_solicitada") return interpretarRespostaMotor({ ...bruto, chave: execucao.chavePdv });
  const tratada = await tratar(execucao, bruto);
  if (tratada.sessao !== sessao) emAndamento.delete(sessao);
  return tratada;
}

async function tratar(execucao: Execucao, bruto: Bruto | null): Promise<RespostaMotorCsharp> {
  const { chavePdv } = execucao;
  if (bruto?.fase === "captura" && typeof bruto.sessao === "string") {
    emAndamento.set(bruto.sessao, execucao);
    return interpretarRespostaMotor({ ...bruto, chave: chavePdv });
  }
  return execucao.comando === "vender" ? tratarCobranca(execucao, bruto) : tratarOrdem(execucao, bruto);
}

type Registrado = { ok: true; estado: string; cancelada: boolean };

async function tratarCobranca(execucao: Execucao, bruto: Bruto | null) {
  const { chavePdv, operacaoId, desafio } = execucao;
  let registrado: Registrado | Falha = { ok: false, erro: DESCONHECIDO };
  if (bruto?.envelope) registrado = await servidor<Registrado>("resultado", "PUT", { operacaoId, desafio, envelope: bruto.envelope }, 3);
  if (!registrado.ok || registrado.estado === "autorizada" || registrado.estado === "desconhecida") {
    registrado = await reconsultar(operacaoId);
  }
  if (!registrado.ok || registrado.estado === "autorizada" || registrado.estado === "desconhecida") {
    return resposta("resultado_desconhecido", DESCONHECIDO, { chave: chavePdv });
  }
  if (registrado.cancelada) return resposta("cancelada", "O pagamento foi cancelado na maquininha.", { chave: chavePdv });
  if (registrado.estado === "confirmada" || registrado.estado === "vinculada") return paga(bruto ?? {}, chavePdv);
  const perdida = !bruto || respostaInconclusiva(bruto) || texto(bruto.codigo).includes("desconhecido");
  return perdida
    ? resposta("nao_efetivada", "Este computador comprovou que a cobrança não ocorreu. Você pode cobrar de novo.", { chave: chavePdv })
    : interpretarRespostaMotor({ ...bruto, pagamentoRecebido: false, confirmada: false, chave: chavePdv });
}

async function tratarOrdem(execucao: Execucao, bruto: Bruto | null) {
  const { comando, operacaoId, chavePdv } = execucao;
  if (!bruto || respostaInconclusiva(bruto)) {
    return interpretarRespostaMotor({ ...respostaPerdida({ comando, chave: chavePdv, falha: "sem_resposta" }), chave: chavePdv });
  }
  if (!bruto.envelope) return interpretarRespostaMotor({ ...bruto, pagamentoRecebido: false, chave: chavePdv });
  const registrada = await servidor<{ ok: true }>("ordem", "PUT", { operacaoId, envelope: bruto.envelope }, 3);
  const lida = interpretarRespostaMotor({ ...bruto, pagamentoRecebido: false, chave: chavePdv });
  return registrada.ok ? lida : { ...lida, servidorValidado: false, erro: registrada.erro };
}

/** Pergunta de novo ao journal deste computador. Repetir não cobra nada. */
async function reconsultar(operacaoId: string): Promise<Registrado | Falha> {
  const local = await localizar();
  if (!local.ok) return local;
  const lista = await servidor<Lista>("pagamentos", "POST", { dispositivoId: local.dispositivoId }, 2);
  if (!lista.ok) return lista;
  const pagamento = lista.pagamentos.find((item) => item.id === operacaoId);
  // Fora da lista, já foi concluída por outra consulta. Não há como afirmar o resultado daqui.
  return pagamento ? consultarPagamento(local, lista, pagamento) : { ok: false, erro: DESCONHECIDO };
}

type Lista = { ok: true; empresaId: string; desafio: string; administrador: boolean; pagamentos: PagamentoNuvem[] };

async function consultarPagamento(local: Local, lista: Lista, pagamento: PagamentoNuvem): Promise<Registrado | Falha> {
  if (!pagamento.desteComputador) return { ok: false, erro: `Consulte este pagamento no computador do ${pagamento.terminal || "terminal que cobrou"}.` };
  const prova = await conector(local.origem, {
    comando: "nuvem_resultado", empresaId: lista.empresaId, codigo: lista.desafio, chaveId: pagamento.chaveId, ambiente: pagamento.ambiente, chave: pagamento.chave,
  });
  if (!prova?.envelope) return { ok: false, codigo: texto(prova?.codigo), erro: texto(prova?.erro) || DESCONHECIDO };
  return servidor<Registrado>("resultado", "PUT", { operacaoId: pagamento.id, desafio: lista.desafio, envelope: prova.envelope }, 3);
}

async function levarVinculo(pagamento: PagamentoNuvem) {
  const emitida = await pedirOrdem({ comando: "vincular", operacaoId: pagamento.id });
  if (!emitida.ok || emitida.ordem.estado !== "aberta") return;
  await levarOrdem(emitida.assinada, emitida.ordem);
}

let sincronizando: Promise<Lista | Falha> | null = null;

/**
 * Compara o banco com o journal deste computador: descobre o que ficou sem resposta e grava no journal as
 * vendas já registradas. Pode rodar a qualquer hora e quantas vezes for preciso.
 */
export function sincronizarPagamentosTef(): Promise<Lista | Falha> {
  sincronizando ??= sincronizar().finally(() => {
    sincronizando = null;
  });
  return sincronizando;
}

async function sincronizar(): Promise<Lista | Falha> {
  const local = await localizar();
  const dispositivoId = local.ok ? local.dispositivoId : "";
  const lista = await servidor<Lista>("pagamentos", "POST", { dispositivoId }, 2);
  if (!lista.ok || !local.ok) return lista;
  const daqui = lista.pagamentos.filter((item) => item.desteComputador);
  if (daqui.length === 0) return lista;
  for (const pagamento of daqui.filter((item) => item.estado === "vinculada")) await levarVinculo(pagamento);
  // O desafio vale um minuto: a ligação das vendas pode ter consumido parte dele.
  const atual = await servidor<Lista>("pagamentos", "POST", { dispositivoId }, 2);
  if (!atual.ok) return atual;
  for (const pagamento of atual.pagamentos.filter((item) => item.desteComputador)) await consultarPagamento(local, atual, pagamento);
  return servidor<Lista>("pagamentos", "POST", { dispositivoId }, 2);
}

async function confirmarPelaChave(chavePdv: string) {
  // O Connector confirma sozinho logo após a aprovação. Aqui só se confere o que ficou gravado.
  const lista = await sincronizarPagamentosTef();
  const pagamento = lista.ok ? lista.pagamentos.find((item) => item.chavePdv === chavePdv) : undefined;
  return pagamento && (pagamento.estado === "confirmada" || pagamento.estado === "vinculada")
    ? paga({}, chavePdv)
    : resposta("resultado_desconhecido", DESCONHECIDO, { chave: chavePdv });
}

async function recuperar(comando: string, ambiente: Ambiente, empresaId: string) {
  const local = await localizar();
  if (!local.ok) return deFalha(local);
  const bruto = await conector(local.origem, {
    comando, empresaId, ...(ambiente === "producao" ? { ambiente: 0, finalidade: "consulta_producao" } : { ambiente: 1 }),
  }, PRAZO_OPERACAO_MS);
  await sincronizarPagamentosTef();
  return interpretarRespostaMotor(bruto && !respostaInconclusiva(bruto) ? bruto : respostaPerdida({ comando, falha: "sem_resposta" }));
}

/** A empresa voltou ao modo local, mas este computador ainda exige ordem. Uma última ordem assinada o devolve. */
export async function voltarAoModoLocal() {
  return (await ordemSemValor({ origem: null }, "modo_local", "homologacao")).codigo === "modo_local";
}

export type ConfiguracaoNuvem = { ok: true; transporte: "local" | "navegador"; ambiente: Ambiente; chaveInstalada: boolean; terminais: PontoTerminal[] };

export const lerConfiguracaoNuvem = () => servidor<ConfiguracaoNuvem>("configuracao", "GET");
export const alterarConfiguracaoNuvem = (alteracao: object) => servidor<{ ok: true }>("configuracao", "PUT", alteracao);
export const resolverPagamentoTef = (operacaoId: string, motivo: string) => servidor<{ ok: true }>("pagamentos", "PUT", { operacaoId, motivo });

export async function autorizarProducaoPelaNuvem(): Promise<{ ok: true } | Falha> {
  const assinada = await assinarSituacao();
  return assinada.ok
    ? servidor("configuracao", "PUT", { acao: "autorizar_producao", desafio: assinada.desafio, envelope: assinada.envelope })
    : assinada;
}

/** Leitura direta do Connector para mostrar e reimprimir. Não é gravada: o servidor não tem como conferir o texto. */
export async function lerCancelamentosDesteComputador(empresaId: string, ambiente: Ambiente, filtro: { chave?: string; vendaId?: string }) {
  const local = await localizar();
  if (!local.ok) return null;
  const bruto = await conector(local.origem, {
    comando: "comprovantes_cancelamento", empresaId, ...(ambiente === "producao" ? { ambiente: 0, finalidade: "consulta_producao" } : { ambiente: 1 }), ...filtro,
  });
  return bruto?.codigo === "comprovantes_cancelamento" ? bruto.cancelamentos : null;
}
