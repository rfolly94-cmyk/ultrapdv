import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { formatarDataHoraGeranet } from "@/lib/fiscal/geranet/data-hora";
import { carregarRegrasMatrizEmpresa, carregarTpRegimeIbscbsEmpresa } from "@/lib/fiscal/motor-tributario/carregar-regras";
import type {
  GrupoCarregado,
  ProdutoCarregado,
  ProdutoFiscalCarregado,
} from "@/lib/fiscal/motor-tributario/pre-validar-venda";

import { avaliarPendenciasReforma, type ResultadoPendenciasReforma } from "./pendencias-reforma";

/** Limite de produtos lidos: acima disso o aviso diz que a conferência foi parcial. */
export const MAXIMO_PRODUTOS_PENDENCIAS = 5000;

const COLUNAS_GRUPO =
  "id, empresa_id, nome, ativo, cfop_interno, cfop_interestadual, icms_cst_csosn, icms_aliquota, pis_cst, pis_aliquota, cofins_cst, cofins_aliquota, cst_ibscbs, classificacao_ibscbs, aliquota_ibs_uf, aliquota_ibs_municipio, aliquota_cbs, percentual_reducao_ibs_uf, percentual_reducao_ibs_municipio, percentual_reducao_cbs, ipi_aplicavel, ipi_cst, ipi_aliquota, ipi_enquadramento, ibscbs_manual";

/**
 * Pendências da Reforma Tributária da empresa da sessão. Só leitura; todas as
 * consultas filtram por `empresaId`, que o chamador já validou na sessão.
 * Devolve null quando não dá para avaliar (empresa sem configuração fiscal ou
 * erro de leitura): a tela simplesmente não mostra o aviso.
 */
export async function carregarPendenciasReforma(
  supabase: SupabaseClient,
  empresaId: string,
  agora: Date = new Date()
): Promise<ResultadoPendenciasReforma | null> {
  if (!empresaId) return null;
  try {
    const fiscal = await supabase
      .from("empresas_fiscal")
      .select("empresa_id, codigo_regime_tributario, uf, ambiente, fuso_horario")
      .eq("empresa_id", empresaId)
      .maybeSingle();
    if (fiscal.error || !fiscal.data || String(fiscal.data.empresa_id) !== empresaId) return null;

    const [produtos, produtosFiscal, grupos, matriz, tpRegimeIbscbs] = await Promise.all([
      supabase
        .from("produtos")
        .select("id, empresa_id, nome, grupo_fiscal_id, codigo_barras, tipo_item, ativo")
        .eq("empresa_id", empresaId)
        .eq("ativo", true)
        .limit(MAXIMO_PRODUTOS_PENDENCIAS + 1),
      supabase
        .from("produtos_fiscal")
        .select("produto_id, empresa_id, ncm, cest, origem_produto")
        .eq("empresa_id", empresaId)
        .limit(MAXIMO_PRODUTOS_PENDENCIAS * 2),
      supabase.from("grupos_fiscais").select(COLUNAS_GRUPO).eq("empresa_id", empresaId),
      carregarRegrasMatrizEmpresa(supabase as unknown as Parameters<typeof carregarRegrasMatrizEmpresa>[0], empresaId),
      carregarTpRegimeIbscbsEmpresa(supabase as unknown as Parameters<typeof carregarTpRegimeIbscbsEmpresa>[0], empresaId),
    ]);
    if (produtos.error || produtosFiscal.error || grupos.error) return null;

    const listaProdutos = (produtos.data ?? []) as (ProdutoCarregado & { nome?: string | null })[];
    const fuso = String(fiscal.data.fuso_horario ?? "").trim() || "America/Sao_Paulo";
    const hoje = formatarDataHoraGeranet(agora, fuso).slice(0, 10);

    return avaliarPendenciasReforma({
      empresa: {
        empresaId,
        crt: fiscal.data.codigo_regime_tributario,
        uf: fiscal.data.uf,
        ambiente: fiscal.data.ambiente,
        fusoHorario: fuso,
        tpRegimeIbscbs,
      },
      produtos: listaProdutos.slice(0, MAXIMO_PRODUTOS_PENDENCIAS),
      produtosFiscal: (produtosFiscal.data ?? []) as ProdutoFiscalCarregado[],
      grupos: (grupos.data ?? []) as GrupoCarregado[],
      regras: matriz.regras,
      hoje,
      amostraParcial: listaProdutos.length > MAXIMO_PRODUTOS_PENDENCIAS,
    });
  } catch {
    return null;
  }
}
