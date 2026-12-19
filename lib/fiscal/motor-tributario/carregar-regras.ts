import type { RegraMatrizTributaria } from "./tipos";

/**
 * Carrega as regras da matriz tributária de UMA empresa.
 *
 * - O filtro por empresa_id é explícito (vale também para o admin client,
 *   que ignora RLS). O empresaId deve vir da sessão, nunca do navegador.
 * - Enquanto a migration 20261218150000 não estiver aplicada, a tabela não
 *   existe: o motor segue só com a regra base (comportamento atual) e o
 *   resultado informa `matrizDisponivel: false`.
 * - Qualquer outro erro de leitura é propagado: sem saber as regras, a
 *   emissão não prossegue.
 */

type ErroConsulta = { code?: string | null; message?: string | null } | null;

type ClienteConsulta = {
  from: (tabela: string) => {
    select: (colunas: string) => {
      eq: (coluna: string, valor: unknown) => {
        eq: (coluna: string, valor: unknown) => PromiseLike<{
          data: unknown[] | null;
          error: ErroConsulta;
        }>;
      };
    };
  };
};

export function erroTabelaMatrizAusente(erro: ErroConsulta) {
  if (!erro) return false;
  const codigo = String(erro.code ?? "");
  const mensagem = String(erro.message ?? "");
  return (
    codigo === "42P01" ||
    codigo === "PGRST205" ||
    (/fiscal_matriz_regras/.test(mensagem) &&
      /(does not exist|could not find|não existe)/i.test(mensagem))
  );
}

export async function carregarRegrasMatrizEmpresa(
  cliente: ClienteConsulta,
  empresaId: string
): Promise<{ regras: RegraMatrizTributaria[]; matrizDisponivel: boolean }> {
  const id = String(empresaId ?? "").trim();
  if (!id) {
    throw new Error("Empresa não identificada para carregar a matriz tributária.");
  }

  const { data, error } = await cliente
    .from("fiscal_matriz_regras")
    .select("*")
    .eq("empresa_id", id)
    .eq("ativo", true);

  if (error) {
    if (erroTabelaMatrizAusente(error)) {
      return { regras: [], matrizDisponivel: false };
    }
    throw new Error(`Não foi possível carregar a matriz tributária: ${error.message ?? "erro"}`);
  }

  const regras = (data ?? []) as RegraMatrizTributaria[];
  if (regras.some((r) => r.empresa_id !== id)) {
    throw new Error("A matriz tributária retornou regras de outra empresa.");
  }
  return { regras, matrizDisponivel: true };
}

/** Coluna ainda inexistente (migration da Fase 4 não aplicada). */
export function erroColunaAusente(erro: { code?: string; message?: string } | null | undefined) {
  if (!erro) return false;
  return erro.code === "42703" || erro.code === "PGRST204" || /column .* does not exist/i.test(erro.message ?? "");
}

/**
 * tpRegimeIBSCBS da empresa (empresas_fiscal.tp_regime_ibscbs, NT 2026.005).
 * Sem a coluna (migration pendente), devolve null: o campo é omitido, como hoje.
 */
export async function carregarTpRegimeIbscbsEmpresa(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  cliente: { from: (t: "empresas_fiscal") => any },
  empresaId: string
): Promise<string | null> {
  if (!empresaId) throw new Error("Empresa não identificada.");
  const r = (await cliente
    .from("empresas_fiscal")
    .select("tp_regime_ibscbs")
    .eq("empresa_id", empresaId)
    .maybeSingle()) as { data: { tp_regime_ibscbs?: string | null } | null; error: { code?: string; message?: string } | null };
  if (r.error) {
    if (erroColunaAusente(r.error)) return null;
    throw new Error(`Não foi possível ler o regime do IBS/CBS da empresa: ${r.error.message ?? "erro"}`);
  }
  const v = String(r.data?.tp_regime_ibscbs ?? "").trim();
  return v || null;
}
