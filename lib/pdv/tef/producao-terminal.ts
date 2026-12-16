import type { createAdminClient } from "@/lib/supabase/admin";
import { pinpadAprovadoNaCobranca, type RegistroPinpadProducao } from "@/lib/pdv/tef/habilitacao-producao";

type Admin = Pick<ReturnType<typeof createAdminClient>, "from">;

export type CaixaTef = {
  empresaId: string;
  terminalId: string;
  dispositivoId: string;
  journalInstalacao: string;
};

export type LiberacaoCaixa = { autorizada: boolean; pinpadAprovado: boolean };

const BLOQUEADO: LiberacaoCaixa = { autorizada: false, pinpadAprovado: false };
const COLUNAS_PINPAD = "empresa_id, terminal_id, dispositivo_id, journal_instalacao, codigo_nativo, aprovado";

/** Só a ausência da tabela mantém a regra antiga. Qualquer outra falha de leitura bloqueia. */
export function tabelaTerminaisAusente(erro: { code?: string } | null | undefined) {
  return erro?.code === "42P01" || erro?.code === "PGRST205";
}

/**
 * A aprovação vale para um caixa, um computador e uma instalação.
 * Validar outro servidor comercial depois dela exige nova aprovação em todos os caixas.
 */
export function aprovacaoValeParaCaixa(input: {
  caixa: CaixaTef;
  aprovacao: {
    empresaId: string;
    terminalId: string;
    dispositivoId: string;
    autorizada: boolean;
    journal: string;
    autorizadaEm: string | null;
  } | null;
  servidorValidadoEm: string | null;
}) {
  const { caixa, aprovacao } = input;
  if (!aprovacao?.autorizada || !caixa.journalInstalacao || !aprovacao.autorizadaEm || !input.servidorValidadoEm) return false;
  const aprovadoEm = Date.parse(aprovacao.autorizadaEm);
  const validadoEm = Date.parse(input.servidorValidadoEm);
  return aprovacao.empresaId === caixa.empresaId
    && aprovacao.terminalId === caixa.terminalId
    && aprovacao.dispositivoId === caixa.dispositivoId
    && aprovacao.journal === caixa.journalInstalacao
    && Number.isFinite(aprovadoEm)
    && Number.isFinite(validadoEm)
    && aprovadoEm >= validadoEm;
}

function registroPinpad(data: Record<string, unknown>): RegistroPinpadProducao {
  return {
    empresaId: String(data.empresa_id),
    terminalId: String(data.terminal_id),
    dispositivoId: String(data.dispositivo_id),
    journalInstalacao: String(data.journal_instalacao ?? ""),
    codigoNativo: Number(data.codigo_nativo),
    aprovado: data.aprovado === true,
  };
}

export async function carregarLiberacaoCaixa(
  admin: Admin,
  caixa: CaixaTef,
  autorizadaNaEmpresa: boolean,
): Promise<LiberacaoCaixa> {
  if (!caixa.terminalId || !caixa.dispositivoId) return BLOQUEADO;
  try {
    const terminal = await admin
      .from("tef_motor_terminais")
      .select("empresa_id, terminal_id, dispositivo_id, producao_autorizada, producao_journal, producao_autorizada_em")
      .eq("empresa_id", caixa.empresaId)
      .eq("terminal_id", caixa.terminalId)
      .maybeSingle();

    if (terminal.error) {
      if (!tabelaTerminaisAusente(terminal.error)) return BLOQUEADO;
      // Sem aprovação por caixa, só o último teste da empresa conta. Procurar por caixa aqui
      // liberaria um segundo caixa com a aprovação dada ao primeiro.
      const ultimo = await admin
        .from("tef_motor_pinpad_producao")
        .select(COLUNAS_PINPAD)
        .eq("empresa_id", caixa.empresaId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      return {
        autorizada: autorizadaNaEmpresa,
        pinpadAprovado: !ultimo.error && ultimo.data !== null
          && pinpadAprovadoNaCobranca({ ...caixa, registro: registroPinpad(ultimo.data) }),
      };
    }

    const [pinpad, empresa] = await Promise.all([
      admin
        .from("tef_motor_pinpad_producao")
        .select(COLUNAS_PINPAD)
        .eq("empresa_id", caixa.empresaId)
        .eq("terminal_id", caixa.terminalId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      admin
        .from("tef_motor_empresas")
        .select("servidor_validado_em")
        .eq("empresa_id", caixa.empresaId)
        .maybeSingle(),
    ]);
    const linha = terminal.data;
    return {
      autorizada: !empresa.error && aprovacaoValeParaCaixa({
        caixa,
        aprovacao: linha
          ? {
              empresaId: String(linha.empresa_id),
              terminalId: String(linha.terminal_id),
              dispositivoId: String(linha.dispositivo_id),
              autorizada: linha.producao_autorizada === true,
              journal: String(linha.producao_journal ?? ""),
              autorizadaEm: linha.producao_autorizada_em ? String(linha.producao_autorizada_em) : null,
            }
          : null,
        servidorValidadoEm: empresa.data?.servidor_validado_em ? String(empresa.data.servidor_validado_em) : null,
      }),
      pinpadAprovado: !pinpad.error && pinpad.data !== null
        && pinpadAprovadoNaCobranca({ ...caixa, registro: registroPinpad(pinpad.data) }),
    };
  } catch {
    return BLOQUEADO;
  }
}
