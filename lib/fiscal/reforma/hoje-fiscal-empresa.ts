import "server-only";

import { carregarFusoHorarioFiscal } from "@/lib/fiscal/fuso-horario-empresa";

import { hojeFiscal } from "./data-fiscal";

type ClienteLeitura = {
  from: (tabela: string) => {
    select: (colunas: string) => {
      eq: (coluna: string, valor: string) => {
        maybeSingle: () => PromiseLike<{ data: unknown; error: unknown }>;
      };
    };
  };
};

/**
 * Dia fiscal de hoje (AAAA-MM-DD) no fuso da empresa, para as vigências
 * (ex.: CST de PIS/COFINS opcional a partir de 2027). Lê só a empresa
 * informada, que o chamador já validou na sessão. Sem fuso configurado ou
 * com erro de leitura, usa o horário de Brasília.
 */
export async function carregarHojeFiscalEmpresa(
  supabase: unknown,
  empresaId: string,
  agora: Date = new Date()
): Promise<string> {
  try {
    const { data } = await (supabase as ClienteLeitura)
      .from("empresas_fiscal")
      .select("empresa_id, fuso_horario")
      .eq("empresa_id", empresaId)
      .maybeSingle();
    return hojeFiscal(
      carregarFusoHorarioFiscal(data as { empresa_id?: string; fuso_horario?: string | null } | null, empresaId),
      agora
    );
  } catch {
    return hojeFiscal(null, agora);
  }
}
