import "server-only";

import { randomBytes } from "node:crypto";

import { cookies } from "next/headers";

import { ehUuid } from "@/lib/impressao/regras";
import { identificadorDaChave } from "@/lib/pdv/tef/nuvem/mensagens";
import { createAdminClient } from "@/lib/supabase/admin";
import { rpcServidor } from "@/lib/supabase/rpc-servidor";
import { createClient } from "@/lib/supabase/server";

import { credencialDoComputador, origemDaRequisicao } from "./cabecalho";
import { COOKIE_TERMINAL, criarCredencialTerminal } from "./credencial";
import {
  conferirProva,
  estadoTefDaProva,
  operacaoDaProva,
  resumoDoElo,
} from "./prova";
import {
  dadosDaSessao,
  descreverEventoTerminal,
  estruturaTerminaisAusente,
  type AcessoTerminal,
  type EstadoIdentificacao,
  type EventoTerminal,
  type FinalidadeProva,
  type IdentificacaoTerminal,
  type PedidoConector,
  type ProvaDoConector,
  type TerminalListado,
} from "./tipos";

/** Renova com folga: a credencial do caixa por terminal dura 15 minutos. */
const RENOVAR_ANTES_S = 10 * 60;

const MENSAGEM_NAO_PAREADO =
  "Este computador não está pareado. O administrador faz o pareamento em Configurações > Terminais.";
const MENSAGEM_BLOQUEADO =
  "Este terminal foi bloqueado: a mesma identidade foi usada em dois computadores. O administrador precisa parear de novo em Configurações > Terminais.";
const MENSAGEM_PROVA_RECUSADA =
  "A identificação deste computador não pôde ser confirmada. Tente de novo.";

type Falha = { ok: false; erro: string };

type ContextoTerminal = {
  /** Os dois vêm da sessão conferida no servidor. */
  usuarioId: string;
  empresaId: string;
};

async function sessaoDoUsuario(usuarioId: string) {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return String(data?.claims?.sub ?? "") === usuarioId
    ? dadosDaSessao(data?.claims)
    : null;
}

async function gravarCredencial(credencial: {
  empresaId: string;
  terminalId: string;
  sessaoId: string;
  expiraEm: string;
}) {
  const expiraEm = Date.parse(credencial.expiraEm) / 1000;
  (await cookies()).set(
    COOKIE_TERMINAL,
    criarCredencialTerminal(process.env.SUPABASE_SECRET_KEY ?? "", {
      ...credencial,
      expiraEm,
    }),
    {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      // Vencida, ainda serve para saber de qual terminal pedir a prova.
      maxAge: 24 * 60 * 60,
    }
  );
}

/**
 * Cria o desafio de uso único que o Connector precisa assinar. Sem `terminalId`
 * o terminal é procurado pelo identificador do computador, que não é segredo:
 * quem decide é a assinatura.
 */
export async function criarDesafioTerminal(
  input: ContextoTerminal & {
    finalidade: FinalidadeProva;
    alvo?: string;
    terminalId?: string;
    dispositivoId?: string;
  }
): Promise<{ ok: true; pedido: PedidoConector } | (Falha & { codigo?: string })> {
  const [sessao, origem] = await Promise.all([
    sessaoDoUsuario(input.usuarioId),
    origemDaRequisicao(),
  ]);
  if (!sessao || !origem) {
    return { ok: false, erro: MENSAGEM_PROVA_RECUSADA };
  }
  const codigo = randomBytes(32).toString("base64url");
  const { data, error } = await rpcServidor(
    input.usuarioId,
    "rpc_criar_desafio_terminal",
    {
      p_sessao_id: sessao.sessaoId,
      p_desafio: codigo,
      p_finalidade: input.finalidade,
      p_alvo: input.alvo ?? null,
      p_origem: origem,
      p_terminal_id: input.terminalId ?? null,
      p_dispositivo_id: input.dispositivoId ?? null,
    }
  );
  if (error) {
    return {
      ok: false,
      codigo: error.code,
      // P0001: recusa escrita para quem usa o sistema.
      erro: error.code === "P0001" ? error.message : MENSAGEM_PROVA_RECUSADA,
    };
  }
  const saida = data as {
    estado: "ok" | "nao_pareado" | "bloqueado";
    chave_id: string | null;
    referencia: string | null;
    janela_segundos: number;
  };
  if (saida.estado !== "ok") {
    return {
      ok: false,
      codigo: saida.estado,
      erro:
        saida.estado === "bloqueado" ? MENSAGEM_BLOQUEADO : MENSAGEM_NAO_PAREADO,
    };
  }
  return {
    ok: true,
    pedido: {
      comando:
        input.finalidade === "parear" ? "terminal_parear" : "terminal_provar",
      empresaId: input.empresaId,
      codigo,
      operacao: operacaoDaProva(input.finalidade, input.alvo ?? null),
      chaveId: saida.chave_id ?? undefined,
      referencia: saida.referencia ?? undefined,
      janelaSegundos: saida.janela_segundos,
    },
  };
}

/**
 * Confere a assinatura contra o desafio guardado e registra a prova. Deixa este
 * login com a credencial do terminal e o desafio pronto para uma operação.
 */
export async function aceitarProvaTerminal(
  input: ContextoTerminal & { prova: unknown }
): Promise<{ ok: true; desafio: string; primeira: boolean } | Falha> {
  const prova = input.prova as ProvaDoConector | null;
  const desafio = String(prova?.desafio ?? "");
  const sessao = await sessaoDoUsuario(input.usuarioId);
  if (!sessao || !/^[A-Za-z0-9_-]{43}$/.test(desafio)) {
    return { ok: false, erro: MENSAGEM_PROVA_RECUSADA };
  }
  const { data: guardado } = await createAdminClient()
    .from("terminais_desafios")
    .select(
      "finalidade, alvo, origem, janela_segundos, terminais(chave_id, chave_publica, dispositivo_id)"
    )
    .eq("desafio", desafio)
    .eq("empresa_id", input.empresaId)
    .eq("usuario_id", input.usuarioId)
    .eq("sessao_id", sessao.sessaoId)
    .maybeSingle();
  const terminal = guardado?.terminais as unknown as {
    chave_id: string | null;
    chave_publica: string;
    dispositivo_id: string;
  } | null;
  if (!guardado || !terminal?.chave_id) {
    return { ok: false, erro: MENSAGEM_PROVA_RECUSADA };
  }
  const conferida = conferirProva(
    prova?.envelope,
    { id: terminal.chave_id, publica: terminal.chave_publica },
    {
      desafio,
      operacao: operacaoDaProva(guardado.finalidade, guardado.alvo),
      empresaId: input.empresaId,
      dispositivoId: terminal.dispositivo_id,
      origem: guardado.origem,
      janelaSegundos: guardado.janela_segundos,
    }
  );
  if (!conferida.ok) {
    console.error("[terminais] prova recusada", conferida.motivo);
    return { ok: false, erro: MENSAGEM_PROVA_RECUSADA };
  }
  const { data, error } = await rpcServidor(
    input.usuarioId,
    "rpc_aceitar_prova_terminal",
    {
      p_sessao_id: sessao.sessaoId,
      p_desafio: desafio,
      p_elo_anterior: resumoDoElo(conferida.prova.eloAnterior),
      p_elo_novo: conferida.prova.eloNovo,
      p_tef_estado: estadoTefDaProva(conferida.prova),
    }
  );
  if (error) {
    return {
      ok: false,
      erro: error.code === "UP001" ? error.message : MENSAGEM_PROVA_RECUSADA,
    };
  }
  const saida = data as {
    estado: "ok" | "bloqueado";
    terminal_id: string;
    expira_em: string;
  };
  if (saida.estado !== "ok") {
    return { ok: false, erro: MENSAGEM_BLOQUEADO };
  }
  const primeira = (await credencialDoComputador(input.empresaId)) === null;
  await gravarCredencial({
    empresaId: input.empresaId,
    terminalId: saida.terminal_id,
    sessaoId: sessao.sessaoId,
    expiraEm: saida.expira_em,
  });
  return { ok: true, desafio, primeira };
}

/** O banco confere de novo que é o administrador e registra quem pareou. */
export async function parearTerminal(
  input: ContextoTerminal & { prova: unknown }
): Promise<{ ok: true } | Falha> {
  const prova = input.prova as ProvaDoConector | null;
  const desafio = String(prova?.desafio ?? "");
  const publica = String(prova?.chavePublica ?? "");
  const sessao = await sessaoDoUsuario(input.usuarioId);
  if (!sessao || !/^[A-Za-z0-9_-]{43}$/.test(desafio) || publica.length > 200) {
    return { ok: false, erro: MENSAGEM_PROVA_RECUSADA };
  }
  const { data: guardado } = await createAdminClient()
    .from("terminais_desafios")
    .select("origem")
    .eq("desafio", desafio)
    .eq("empresa_id", input.empresaId)
    .eq("usuario_id", input.usuarioId)
    .eq("sessao_id", sessao.sessaoId)
    .eq("finalidade", "parear")
    .maybeSingle();
  const conferida = guardado
    ? conferirProva(
        prova?.envelope,
        { id: identificadorDaChave(publica), publica },
        {
          desafio,
          operacao: operacaoDaProva("parear", null),
          empresaId: input.empresaId,
          origem: guardado.origem,
          janelaSegundos: 0,
        }
      )
    : null;
  if (!conferida?.ok) {
    return { ok: false, erro: MENSAGEM_PROVA_RECUSADA };
  }
  const { data, error } = await rpcServidor(
    input.usuarioId,
    "rpc_parear_terminal",
    {
      p_sessao_id: sessao.sessaoId,
      p_desafio: desafio,
      p_dispositivo_id: conferida.prova.dispositivoId,
      p_chave_id: conferida.chaveId,
      p_chave_publica: publica,
      p_protecao: conferida.prova.protecao,
      p_elo: conferida.prova.eloNovo,
    }
  );
  if (error) {
    return {
      ok: false,
      erro: error.code === "P0001" ? error.message : MENSAGEM_PROVA_RECUSADA,
    };
  }
  const saida = data as { terminal_id: string; expira_em: string };
  await gravarCredencial({
    empresaId: input.empresaId,
    terminalId: saida.terminal_id,
    sessaoId: sessao.sessaoId,
    expiraEm: saida.expira_em,
  });
  return { ok: true };
}

type RespostaBanco = {
  data: unknown;
  error: { code?: string; message: string } | null;
};

/**
 * Executa uma operação de caixa. Só quando o banco exige a prova do computador
 * (caixa por terminal) devolve o `pedido` para a tela assinar e repetir.
 * No caixa tradicional é a mesma chamada única de antes.
 */
export async function executarComProva(
  input: ContextoTerminal & {
    finalidade: Exclude<FinalidadeProva, "parear" | "identificar">;
    alvo?: string;
    prova: unknown;
    executar: (desafio?: string) => PromiseLike<RespostaBanco>;
  }
): Promise<RespostaBanco & { pedido?: PedidoConector; semTerminal?: boolean }> {
  let desafio: string | undefined;
  if (input.prova) {
    const aceita = await aceitarProvaTerminal(input);
    if (!aceita.ok) {
      return { data: null, error: { code: "UP001", message: aceita.erro } };
    }
    desafio = aceita.desafio;
  }
  const { data, error } = await input.executar(desafio);
  if (error?.code !== "UP001" || desafio) {
    return { data, error };
  }
  const credencial = await credencialDoComputador(input.empresaId, {
    vencida: true,
  });
  if (!credencial) {
    return { data, error, semTerminal: true };
  }
  const criado = await criarDesafioTerminal({
    ...input,
    terminalId: credencial.terminalId,
  });
  return criado.ok
    ? { data, error, pedido: criado.pedido }
    : {
        data,
        error: { code: "UP001", message: criado.erro },
        semTerminal: criado.codigo === "nao_pareado",
      };
}

/**
 * Reconhece o computador e registra o acesso. Só informa: a credencial depende
 * da prova assinada, pedida aqui quando falta ou está perto de vencer.
 * `empresaId`, `usuarioId` e `claims` vêm da sessão.
 */
export async function identificarTerminal(
  input: ContextoTerminal & {
    claims: Record<string, unknown>;
    gestor: boolean;
    dispositivoId: unknown;
    conector: boolean;
    cadastrar: boolean;
    /** Chave temporária que o Connector anunciou. A prova assinada a confirma. */
    chaveOperacao?: unknown;
  }
): Promise<IdentificacaoTerminal> {
  const nada: IdentificacaoTerminal = {
    estado: "indisponivel",
    terminalId: null,
    nome: null,
    pareado: false,
    bloqueado: false,
    porTerminal: false,
    exigeAssinatura: false,
  };
  const sessao = dadosDaSessao(input.claims);
  if (!sessao) {
    return nada;
  }
  const dispositivoId = ehUuid(input.dispositivoId)
    ? String(input.dispositivoId).trim().toLowerCase()
    : null;
  const { data, error } = await rpcServidor(
    input.usuarioId,
    "rpc_identificar_terminal",
    {
      p_sessao_id: sessao.sessaoId,
      p_login_em: sessao.loginEm,
      p_terminal_id: null,
      p_credencial_versao: null,
      p_dispositivo_id: dispositivoId,
      p_usa_conector: input.conector,
      p_cadastrar: input.cadastrar,
      p_gestor: input.gestor,
    }
  );

  if (error) {
    if (!estruturaTerminaisAusente(error)) {
      console.error("[terminais] identificação", error.code);
    }
    return nada;
  }

  const saida = data as {
    estado: EstadoIdentificacao;
    terminal_id?: string;
    nome?: string;
    pareado?: boolean;
    bloqueado?: boolean;
    por_terminal?: boolean;
    /** Ausentes enquanto o banco não tiver a venda assinada. */
    exige_assinatura?: boolean;
    chave_operacao?: string | null;
  };
  const terminal: IdentificacaoTerminal = {
    estado: saida.estado,
    terminalId: saida.terminal_id ?? null,
    nome: saida.nome ?? null,
    pareado: saida.pareado === true,
    bloqueado: saida.bloqueado === true,
    porTerminal: saida.por_terminal === true,
    exigeAssinatura: saida.exige_assinatura === true,
  };
  if (!terminal.pareado || terminal.bloqueado || !input.conector) {
    return terminal;
  }
  const chaveOperacao =
    terminal.exigeAssinatura && ehUuid(input.chaveOperacao)
      ? String(input.chaveOperacao).trim().toLowerCase()
      : null;
  const chaveReconhecida =
    !chaveOperacao || saida.chave_operacao === chaveOperacao;
  const credencial = await credencialDoComputador(input.empresaId);
  if (
    chaveReconhecida &&
    credencial?.terminalId === terminal.terminalId &&
    credencial.expiraEm - Date.now() / 1000 > RENOVAR_ANTES_S
  ) {
    return { ...terminal, confirmado: true };
  }
  const criado = await criarDesafioTerminal({
    ...input,
    finalidade: "identificar",
    alvo: chaveOperacao ?? undefined,
    dispositivoId: dispositivoId ?? undefined,
  });
  return criado.ok ? { ...terminal, pedido: criado.pedido } : terminal;
}

/** Nunca impede a saída. */
export async function registrarLogoutTerminal(
  usuarioId: string,
  claims: Record<string, unknown> | null | undefined
) {
  const sessao = dadosDaSessao(claims);
  if (!sessao) {
    return;
  }
  try {
    const { error } = await rpcServidor(
      usuarioId,
      "rpc_registrar_logout_terminal",
      { p_sessao_id: sessao.sessaoId }
    );
    if (error && !estruturaTerminaisAusente(error)) {
      console.error("[terminais] logout", error.code);
    }
  } catch {
    console.error("[terminais] logout");
  }
}

export type PainelTerminais =
  | { disponivel: false; motivo: "estrutura" | "banco" }
  | {
      disponivel: true;
      terminais: TerminalListado[];
      acessos: AcessoTerminal[];
      eventos: EventoTerminal[];
    };

/** `empresaId` deve vir da sessão, com permissão já conferida. */
export async function carregarPainelTerminais(
  empresaId: string
): Promise<PainelTerminais> {
  const admin = createAdminClient();
  const [terminais, acessos, eventos, caixas] = await Promise.all([
    admin
      .from("terminais")
      // "*" também funciona enquanto o banco não tiver as colunas do pareamento.
      .select("*")
      .eq("empresa_id", empresaId)
      .order("numero"),
    admin
      .from("terminais_acessos")
      .select("id, usuario_id, terminal_id, login_em, ultimo_acesso_em, logout_em")
      .eq("empresa_id", empresaId)
      .order("ultimo_acesso_em", { ascending: false })
      .limit(200),
    admin
      .from("terminais_eventos")
      .select("id, terminal_id, tipo, usuario_id, detalhes, created_at")
      .eq("empresa_id", empresaId)
      .order("created_at", { ascending: false })
      .limit(500),
    admin
      .from("caixas")
      .select("terminal_id")
      .eq("empresa_id", empresaId)
      .eq("status", "aberto")
      .not("terminal_id", "is", null),
  ]);

  const erro =
    terminais.error ?? acessos.error ?? eventos.error ?? caixas.error;
  if (erro) {
    const ausente = estruturaTerminaisAusente(erro);
    if (!ausente) {
      console.error("[terminais] painel", erro.code);
    }
    return { disponivel: false, motivo: ausente ? "estrutura" : "banco" };
  }

  const linhasAcesso = acessos.data ?? [];
  const linhasEvento = eventos.data ?? [];
  const ids = [
    ...new Set(
      [...linhasAcesso, ...linhasEvento].map((item) => String(item.usuario_id))
    ),
  ];
  const { data: usuarios } = ids.length
    ? await admin.from("usuarios").select("id, nome").in("id", ids)
    : { data: [] };
  const nomeUsuario = new Map(
    (usuarios ?? []).map((item) => [String(item.id), String(item.nome ?? "")])
  );
  const quem = (id: unknown) => nomeUsuario.get(String(id)) || "Usuário";
  const nomeTerminal = new Map(
    (terminais.data ?? []).map((item) => [String(item.id), String(item.nome)])
  );
  const comCaixa = new Set(
    (caixas.data ?? []).map((item) => String(item.terminal_id))
  );

  return {
    disponivel: true,
    terminais: (terminais.data ?? []).map((item) => {
      const ultimo = linhasAcesso.find((a) => a.terminal_id === item.id);
      return {
        id: String(item.id),
        numero: Number(item.numero),
        nome: String(item.nome),
        status: item.status as TerminalListado["status"],
        usaConector: item.usa_conector === true,
        protecao: item.chave_id ? item.chave_protecao : null,
        bloqueado: Boolean(item.bloqueado_em),
        caixaAberto: comCaixa.has(String(item.id)),
        ultimoAcessoEm: item.ultimo_acesso_em ?? null,
        ultimoUsuario: ultimo ? quem(ultimo.usuario_id) : null,
      };
    }),
    acessos: linhasAcesso.map((item) => ({
      id: String(item.id),
      usuario: quem(item.usuario_id),
      terminalId: item.terminal_id ? String(item.terminal_id) : null,
      terminal: nomeTerminal.get(String(item.terminal_id)) ?? null,
      loginEm: String(item.login_em),
      ultimoAcessoEm: String(item.ultimo_acesso_em),
      logoutEm: item.logout_em ?? null,
    })),
    eventos: linhasEvento.map((item) => ({
      id: String(item.id),
      terminalId: String(item.terminal_id),
      descricao: descreverEventoTerminal(
        String(item.tipo),
        item.detalhes as Record<string, unknown> | null
      ),
      usuario: quem(item.usuario_id),
      em: String(item.created_at),
    })),
  };
}
