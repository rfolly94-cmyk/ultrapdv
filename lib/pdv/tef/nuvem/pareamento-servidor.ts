import { createHash, randomBytes } from "node:crypto";
import type { createAdminClient } from "@/lib/supabase/admin";
import { criarDesafioConsulta, desafioConsultaValido } from "@/lib/pdv/tef/nuvem/desafio-consulta";
import { conferirPareamento, conferirSituacao, type SituacaoNuvem } from "@/lib/pdv/tef/nuvem/mensagens";

type Admin = Pick<ReturnType<typeof createAdminClient>, "from" | "rpc">;
type Erro = { code?: string } | null | undefined;

/** Empresa e usuário vêm sempre da sessão resolvida no servidor. */
export type ContextoNuvem = { admin: Admin; empresaId: string; usuarioId: string };
export type FalhaNuvem = { ok: false; status: number; codigo: string; erro: string };

export type CaixaPareado = {
  terminalId: string;
  nome: string;
  pareadoEm: string;
  revogado: boolean;
};

const PRAZO_CODIGO_MS = 5 * 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** Tabela, coluna ou função que só existe depois das migrations da fase 1. */
const SEM_ESTRUTURA = new Set(["42P01", "42703", "42883", "PGRST202", "PGRST204", "PGRST205"]);

const hash = (codigo: string) => createHash("sha256").update(codigo).digest("hex");

function falha(status: number, codigo: string, erro: string): FalhaNuvem {
  return { ok: false, status, codigo, erro };
}

function falhaBanco(erro: Erro): FalhaNuvem {
  return SEM_ESTRUTURA.has(erro?.code ?? "")
    ? falha(503, "ESTRUTURA_AUSENTE", "O pareamento de caixas ainda não está disponível neste sistema. O TEF atual não foi alterado.")
    : falha(503, "BANCO_INDISPONIVEL", "O cadastro dos caixas não pôde ser consultado. Nada foi alterado.");
}

export async function criarCodigoPareamento({ admin, empresaId, usuarioId }: ContextoNuvem) {
  const codigo = randomBytes(32).toString("base64url");
  const expiraEm = new Date(Date.now() + PRAZO_CODIGO_MS).toISOString();
  const { error } = await admin.from("tef_motor_pareamentos").insert({
    empresa_id: empresaId,
    criado_por: usuarioId,
    codigo_hash: hash(codigo),
    expira_em: expiraEm,
  });
  if (error) return falhaBanco(error);
  return { ok: true as const, codigo, empresaId, expiraEm };
}

export async function concluirPareamento(
  { admin, empresaId, usuarioId }: ContextoNuvem,
  input: { codigo: unknown; chavePublica: unknown; envelope: unknown; nome: unknown },
) {
  const recusado = falha(409, "PAREAMENTO_RECUSADO", "O pareamento não foi comprovado ou o código venceu. Gere um novo código e tente de novo.");
  if (typeof input.codigo !== "string" || typeof input.chavePublica !== "string" || input.chavePublica.length > 200) return recusado;
  const conferido = conferirPareamento(input.envelope, input.chavePublica, { empresaId, codigo: input.codigo });
  if (!conferido.ok) return recusado;
  const { terminalId, dispositivoId, chaveId } = conferido.valor;
  const { data, error } = await admin.rpc("tef_motor_consumir_pareamento", {
    p_empresa_id: empresaId,
    p_usuario_id: usuarioId,
    p_codigo_hash: hash(input.codigo),
    p_terminal_id: terminalId,
    p_dispositivo_id: dispositivoId,
    p_chave_id: chaveId,
    p_chave_publica: input.chavePublica,
  });
  if (error) return falhaBanco(error);
  if (data !== true) return recusado;
  const nome = typeof input.nome === "string" ? input.nome.trim().slice(0, 60) : "";
  if (nome) {
    // O nome é só um rótulo: falhar aqui não desfaz o pareamento.
    await admin.from("tef_motor_terminais").update({ nome }).eq("empresa_id", empresaId).eq("terminal_id", terminalId);
  }
  return { ok: true as const, terminalId };
}

/** Impede cobrança nova. A chave permanece para comprovar operações anteriores. */
export async function revogarPareamento({ admin, empresaId }: ContextoNuvem, terminalId: unknown) {
  if (typeof terminalId !== "string" || !UUID.test(terminalId)) return falha(400, "CAIXA_INVALIDO", "O caixa informado não é válido.");
  const agora = new Date().toISOString();
  const { data, error } = await admin
    .from("tef_motor_terminais")
    .update({ revogado_em: agora, updated_at: agora })
    .eq("empresa_id", empresaId)
    .eq("terminal_id", terminalId)
    .not("chave_id", "is", null)
    .is("revogado_em", null)
    .select("terminal_id");
  if (error) return falhaBanco(error);
  if (!data?.length) return falha(404, "CAIXA_INEXISTENTE", "Este caixa não está pareado nesta empresa.");
  return { ok: true as const };
}

export async function listarCaixasPareados({ admin, empresaId }: Omit<ContextoNuvem, "usuarioId">) {
  const { data, error } = await admin
    .from("tef_motor_terminais")
    .select("terminal_id, nome, pareado_em, revogado_em")
    .eq("empresa_id", empresaId)
    .not("chave_id", "is", null)
    .order("pareado_em", { ascending: true });
  if (error) return falhaBanco(error);
  const caixas: CaixaPareado[] = (data ?? []).map((linha) => ({
    terminalId: String(linha.terminal_id),
    nome: String(linha.nome ?? ""),
    pareadoEm: String(linha.pareado_em),
    revogado: linha.revogado_em !== null,
  }));
  return { ok: true as const, caixas };
}

const segredoServidor = () => process.env.SUPABASE_SECRET_KEY ?? "";

export function iniciarConsultaSituacao({ empresaId, usuarioId }: Omit<ContextoNuvem, "admin">) {
  return { ok: true as const, empresaId, desafio: criarDesafioConsulta({ segredo: segredoServidor(), usuarioId, empresaId }) };
}

/**
 * A chave pública vem do cadastro da empresa da sessão. Um caixa revogado ainda comprova
 * a própria situação, para não esconder pendência anterior.
 */
export async function concluirConsultaSituacao(
  { admin, empresaId, usuarioId }: ContextoNuvem,
  input: { desafio: unknown; envelope: unknown },
): Promise<FalhaNuvem | { ok: true; caixa: CaixaPareado; situacao: Pick<SituacaoNuvem, "homologacao" | "producao"> }> {
  if (!desafioConsultaValido(input.desafio, { segredo: segredoServidor(), usuarioId, empresaId })) {
    return falha(409, "CONSULTA_VENCIDA", "A consulta venceu. Consulte de novo.");
  }
  const kid = (input.envelope as { kid?: unknown } | null)?.kid;
  const naoPareado = falha(409, "CAIXA_NAO_PAREADO", "Este caixa não está pareado nesta empresa. Um administrador precisa pareá-lo.");
  if (typeof kid !== "string" || kid.length > 64) return naoPareado;
  const { data, error } = await admin
    .from("tef_motor_terminais")
    .select("terminal_id, dispositivo_id, nome, chave_id, chave_publica, pareado_em, revogado_em")
    .eq("empresa_id", empresaId)
    .eq("chave_id", kid)
    .maybeSingle();
  if (error) return falhaBanco(error);
  if (!data) return naoPareado;
  const conferido = conferirSituacao(
    input.envelope,
    { chaveId: String(data.chave_id), chavePublica: String(data.chave_publica) },
    {
      empresaId,
      terminalId: String(data.terminal_id),
      dispositivoId: String(data.dispositivo_id),
      nonce: String(input.desafio),
    },
  );
  if (!conferido.ok) return falha(409, "SITUACAO_NAO_COMPROVADA", "A situação deste caixa não foi comprovada. Nenhuma cobrança foi iniciada.");
  return {
    ok: true,
    caixa: {
      terminalId: String(data.terminal_id),
      nome: String(data.nome ?? ""),
      pareadoEm: String(data.pareado_em),
      revogado: data.revogado_em !== null,
    },
    situacao: { homologacao: conferido.valor.homologacao, producao: conferido.valor.producao },
  };
}
