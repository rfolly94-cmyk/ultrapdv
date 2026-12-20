import "server-only";

import { cookies } from "next/headers";

import { ehUuid } from "@/lib/impressao/regras";
import { createAdminClient } from "@/lib/supabase/admin";
import { rpcServidor } from "@/lib/supabase/rpc-servidor";

import {
  COOKIE_TERMINAL,
  criarCredencialTerminal,
  lerCredencialTerminal,
} from "./credencial";
import {
  dadosDaSessao,
  descreverEventoTerminal,
  estruturaTerminaisAusente,
  type AcessoTerminal,
  type EstadoIdentificacao,
  type EventoTerminal,
  type IdentificacaoTerminal,
  type TerminalListado,
} from "./tipos";

const VALIDADE_COOKIE_S = 400 * 24 * 60 * 60;

function segredo() {
  return process.env.SUPABASE_SECRET_KEY ?? "";
}

/** Credencial do computador que fez a requisição, se for desta empresa. */
export async function credencialDoComputador(empresaId: string) {
  return lerCredencialTerminal(
    segredo(),
    (await cookies()).get(COOKIE_TERMINAL)?.value,
    empresaId
  );
}

/**
 * Reconhece o computador, registra o acesso e renova a credencial.
 * `empresaId`, `usuarioId` e `claims` vêm da sessão; `gestor`, da permissão
 * conferida no servidor. Só use em Server Action ou Route Handler.
 */
export async function identificarTerminal(input: {
  usuarioId: string;
  empresaId: string;
  claims: Record<string, unknown>;
  gestor: boolean;
  dispositivoId: unknown;
  conector: boolean;
  cadastrar: boolean;
}): Promise<IdentificacaoTerminal> {
  const sessao = dadosDaSessao(input.claims);
  if (!sessao) {
    return { estado: "indisponivel", terminalId: null, nome: null };
  }
  const credencial = await credencialDoComputador(input.empresaId);
  const { data, error } = await rpcServidor(
    input.usuarioId,
    "rpc_identificar_terminal",
    {
      p_sessao_id: sessao.sessaoId,
      p_login_em: sessao.loginEm,
      p_terminal_id: credencial?.terminalId ?? null,
      p_credencial_versao: credencial?.versao ?? null,
      p_dispositivo_id: ehUuid(input.dispositivoId)
        ? String(input.dispositivoId).trim().toLowerCase()
        : null,
      p_usa_conector: input.conector,
      p_cadastrar: input.cadastrar,
      p_gestor: input.gestor,
    }
  );

  if (error) {
    if (!estruturaTerminaisAusente(error)) {
      console.error("[terminais] identificação", error.code);
    }
    return { estado: "indisponivel", terminalId: null, nome: null };
  }

  const saida = data as {
    estado: EstadoIdentificacao;
    terminal_id?: string;
    nome?: string;
    versao?: number;
  };
  if (saida.terminal_id && saida.versao) {
    (await cookies()).set(
      COOKIE_TERMINAL,
      criarCredencialTerminal(segredo(), {
        empresaId: input.empresaId,
        terminalId: saida.terminal_id,
        versao: saida.versao,
      }),
      {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: VALIDADE_COOKIE_S,
      }
    );
  }
  return {
    estado: saida.estado,
    terminalId: saida.terminal_id ?? null,
    nome: saida.nome ?? null,
  };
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

/**
 * Abre o caixa registrando o terminal. Devolve null quando não há credencial ou
 * estrutura no banco: nada foi executado e o caixa deve abrir sem terminal.
 */
export async function abrirCaixaNoTerminal(
  usuarioId: string,
  empresaId: string,
  args: { p_saldo_inicial: number; p_observacao: string | null }
) {
  const credencial = await credencialDoComputador(empresaId);
  if (!credencial) {
    return null;
  }
  const resposta = await rpcServidor(usuarioId, "rpc_abrir_caixa_terminal", {
    ...args,
    p_terminal_id: credencial.terminalId,
    p_credencial_versao: credencial.versao,
  });
  // PGRST202: a função não existe. Qualquer outro erro é uma recusa de verdade.
  return resposta.error?.code === "PGRST202" ? null : resposta;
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
      .select("id, numero, nome, status, usa_conector, ultimo_acesso_em")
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
