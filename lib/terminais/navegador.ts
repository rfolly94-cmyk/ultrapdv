import {
  descobrirUltraPdvConector,
  fetchLocalConector,
} from "@/lib/impressao/descobrir";
import {
  aplicarDispositivoIdDoConector,
  obterDispositivoId,
} from "@/lib/impressao/dispositivo";
import { ehUuid } from "@/lib/impressao/regras";

import {
  CODIGO_COMPUTADOR,
  RECURSO_OPERACAO,
  base64Url,
  operacaoAssinada,
  resumoDosDados,
  type AssinaturaOperacao,
  type TipoOperacaoAssinada,
} from "./operacao";
import {
  telaCadastraTerminal,
  telaProcuraConector,
  type PedidoConector,
  type ProvaDoConector,
  type RespostaIdentificacao,
} from "./tipos";

/** Avisa as telas de que este computador acabou de ser identificado. */
export const EVENTO_TERMINAL_IDENTIFICADO = "ultrapdv:terminal-identificado";

const RECURSO_PROVA = "terminal-prova-v1";
const CONECTOR_FORA =
  "Abra o UltraPDV Connector neste computador e tente de novo. Se o navegador pedir, permita o acesso à rede local.";
const CONECTOR_ANTIGO =
  "O UltraPDV Connector deste computador precisa ser atualizado para identificar o terminal.";

/**
 * O que esta página sabe sobre a assinatura das vendas. `undefined`: ainda não
 * perguntou; `null`: a empresa não exige. É só para decidir se procura o
 * Connector: quem exige de verdade é o banco.
 */
let exigencia:
  | { empresaId: string; sessaoId: string; diferencaMs: number; confirmadoEm: number }
  | null
  | undefined;
let origemConector: string | null = null;

const CONECTOR_SEM_ASSINATURA =
  "O UltraPDV Connector deste computador precisa ser atualizado para registrar vendas nesta empresa.";
/** Menor que os 15 minutos da credencial. */
const VALIDADE_CONFIRMACAO_MS = 5 * 60 * 1000;

/** Usa o identificador que o Connector já informa; sem ele, o do navegador. */
async function lerComputador(procurarConector: boolean) {
  let conector = false;
  let chaveOperacao: string | undefined;
  if (procurarConector) {
    const busca = await descobrirUltraPdvConector();
    if (busca.ok && ehUuid(busca.saude.dispositivoId)) {
      aplicarDispositivoIdDoConector(busca.saude.dispositivoId);
      conector = true;
      chaveOperacao = busca.saude.chaveOperacao;
      origemConector = busca.origem;
    }
  }
  return { dispositivoId: obterDispositivoId(), conector, chaveOperacao };
}

/**
 * Leva o pedido do servidor ao Connector e traz a assinatura. O navegador só
 * transporta: não escolhe terminal, operação nem resultado.
 */
async function assinarNoConector(
  pedido: PedidoConector
): Promise<{ ok: true; prova: ProvaDoConector } | { ok: false; erro: string }> {
  const busca = await descobrirUltraPdvConector();
  if (!busca.ok) {
    return { ok: false, erro: CONECTOR_FORA };
  }
  if (!busca.saude.recursos?.includes(RECURSO_PROVA)) {
    return { ok: false, erro: CONECTOR_ANTIGO };
  }
  try {
    const resposta = await fetchLocalConector(`${busca.origem}/tef/csharp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(pedido),
      signal: AbortSignal.timeout(25_000),
    });
    const corpo = (await resposta.json()) as {
      ok?: boolean;
      erro?: string;
      envelope?: unknown;
      chavePublica?: string;
    };
    if (corpo.ok === true && corpo.envelope) {
      return {
        ok: true,
        prova: {
          desafio: pedido.codigo,
          envelope: corpo.envelope,
          chavePublica: corpo.chavePublica,
        },
      };
    }
    return { ok: false, erro: corpo.erro || CONECTOR_FORA };
  } catch {
    return { ok: false, erro: CONECTOR_FORA };
  }
}

/**
 * Envia a operação. Se o servidor pedir a prova deste computador, busca a
 * assinatura no Connector e envia de novo. Sem pedido, é uma chamada só.
 */
export async function comProva<T extends { ok: boolean; pedido?: PedidoConector }>(
  enviar: (prova?: ProvaDoConector) => Promise<T>
): Promise<T> {
  const primeira = await enviar();
  if (primeira.ok || !primeira.pedido) {
    return primeira;
  }
  const assinatura = await assinarNoConector(primeira.pedido);
  return assinatura.ok
    ? enviar(assinatura.prova)
    : { ...primeira, erro: assinatura.erro, pedido: undefined };
}

const enviarIdentificacao = async (metodo: "POST" | "PUT", corpo: object) => {
  const resposta = await fetch("/api/terminais/identificar", {
    method: metodo,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(corpo),
  });
  return (await resposta.json().catch(() => null)) as RespostaIdentificacao | null;
};

/**
 * Identifica o computador e, se estiver pareado, renova a credencial do login.
 * Com `soComConector`, não envia nada se ele continuar sem responder.
 */
export async function identificarComputador(
  pathname: string,
  opcoes: { soComConector?: boolean } = {}
): Promise<RespostaIdentificacao | null> {
  const computador = await lerComputador(telaProcuraConector(pathname));
  if (opcoes.soComConector && !computador.conector) {
    return null;
  }
  const resposta = await enviarIdentificacao("POST", {
    ...computador,
    cadastrar: telaCadastraTerminal(pathname, computador.conector),
  });
  anotarExigencia(resposta);
  const inicial = resposta && { ...resposta, conector: computador.conector };
  if (!inicial?.ok || !inicial.pedido) {
    return inicial;
  }
  const assinatura = await assinarNoConector(inicial.pedido);
  if (!assinatura.ok) {
    return inicial;
  }
  const final = await enviarIdentificacao("PUT", { prova: assinatura.prova });
  const renovada = final?.ok === true;
  if (renovada && exigencia) {
    exigencia.confirmadoEm = Date.now();
  }
  return { ...inicial, ...final, renovada };
}

/**
 * Cadastro pedido pelo administrador em computador que não tem o Connector.
 * Procura mais uma vez: se ele responder, vale a identificação normal.
 */
export async function cadastrarSemConector<T>(
  cadastrar: (dispositivoId: string) => Promise<T>
): Promise<T | { ok: true }> {
  const computador = await lerComputador(true);
  return computador.conector ? { ok: true } : cadastrar(computador.dispositivoId);
}

function anotarExigencia(resposta: RespostaIdentificacao | null) {
  if (!resposta?.ok || resposta.estado === "indisponivel") {
    return;
  }
  const { empresaId, sessaoId, agoraMs } = resposta;
  exigencia =
    resposta.exigeAssinatura && empresaId && sessaoId && agoraMs
      ? {
          empresaId,
          sessaoId,
          diferencaMs: agoraMs - Date.now(),
          confirmadoEm: resposta.confirmado ? Date.now() : 0,
        }
      : null;
}

const pedirAssinatura = (origem: string, corpo: object) =>
  fetchLocalConector(`${origem}/tef/csharp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(5_000),
  })
    .then((resposta) => resposta.json())
    .then((corpoResposta) =>
      corpoResposta?.ok === true && corpoResposta.assinatura
        ? (corpoResposta as { chave: string; assinatura: string })
        : null
    )
    .catch(() => null);

/** O Connector assina em memória, sem abrir o motor do TEF. */
async function assinarOperacao(
  quem: NonNullable<typeof exigencia>,
  tipo: TipoOperacaoAssinada,
  alvo: string,
  dados: unknown
): Promise<{ ok: true; assinatura: AssinaturaOperacao } | { ok: false; erro: string }> {
  const nonce = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  const momento = Math.floor((Date.now() + quem.diferencaMs) / 1000);
  const corpo = {
    comando: "operacao_assinar",
    empresaId: quem.empresaId,
    sessaoId: quem.sessaoId,
    operacao: operacaoAssinada(tipo, alvo),
    resumo: await resumoDosDados(dados),
    nonce,
    momento,
  };
  // O endereço já conhecido evita procurar o Connector a cada venda.
  let saida = origemConector ? await pedirAssinatura(origemConector, corpo) : null;
  if (!saida) {
    const busca = await descobrirUltraPdvConector();
    if (!busca.ok) {
      return { ok: false, erro: CONECTOR_FORA };
    }
    if (!busca.saude.recursos?.includes(RECURSO_OPERACAO)) {
      return { ok: false, erro: CONECTOR_SEM_ASSINATURA };
    }
    origemConector = busca.origem;
    saida = await pedirAssinatura(busca.origem, corpo);
  }
  return saida
    ? {
        ok: true,
        assinatura: { chave: saida.chave, assinatura: saida.assinatura, nonce, momento },
      }
    : { ok: false, erro: CONECTOR_FORA };
}

/**
 * Envia a operação assinada por este computador, quando a empresa exige. Se o
 * servidor não reconhecer o computador (Connector reiniciado, credencial
 * vencida), identifica de novo e repete uma vez a mesma operação: a recusa não
 * gravou nada e a chave de idempotência é a mesma.
 */
export async function comAssinatura<
  T extends { ok: boolean; erro?: string; codigo?: string },
>(
  tipo: TipoOperacaoAssinada,
  alvo: string,
  dados: unknown,
  enviar: (assinatura?: AssinaturaOperacao) => Promise<T>
): Promise<T> {
  const tentar = async (): Promise<T> => {
    const assinada = exigencia
      ? await assinarOperacao(exigencia, tipo, alvo, dados)
      : null;
    return assinada && !assinada.ok
      ? ({ ok: false, erro: assinada.erro, codigo: CODIGO_COMPUTADOR } as T)
      : enviar(assinada?.assinatura);
  };
  const primeira = await tentar();
  if (primeira.ok || primeira.codigo !== CODIGO_COMPUTADOR) {
    return primeira;
  }
  await identificarComputador("/pdv").catch(() => null);
  return exigencia ? tentar() : primeira;
}

/**
 * Antes de cobrar no TEF ou no PIX: confere se a venda poderá ser registrada
 * por este computador. Não cobra nem grava nada.
 */
export async function conferirComputadorAntesDeCobrar(): Promise<
  { ok: true } | { ok: false; erro: string }
> {
  if (exigencia === null || recemConfirmado()) {
    return { ok: true };
  }
  const saida = await identificarComputador("/pdv").catch(() => null);
  if (!exigencia || recemConfirmado()) {
    return { ok: true };
  }
  return {
    ok: false,
    erro: `${
      saida?.bloqueado
        ? "Este computador foi bloqueado. O administrador precisa parear de novo em Configurações > Terminais."
        : origemConector && saida?.pareado === false
          ? "Este computador não está pareado. O administrador faz o pareamento em Configurações > Terminais."
          : CONECTOR_FORA
    } Nenhuma cobrança foi iniciada.`,
  };
}

function recemConfirmado() {
  return Boolean(exigencia && Date.now() - exigencia.confirmadoEm < VALIDADE_CONFIRMACAO_MS);
}
