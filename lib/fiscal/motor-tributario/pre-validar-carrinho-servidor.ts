import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { carregarRegrasMatrizEmpresa, carregarTpRegimeIbscbsEmpresa } from "./carregar-regras";
import {
  preValidarTributacaoVendaPdv,
  type GrupoCarregado,
  type ItemPdvParaValidar,
  type ProdutoCarregado,
  type ProdutoFiscalCarregado,
} from "./pre-validar-venda";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAXIMO_ITENS_PRE_VALIDACAO = 500;

export type ResultadoPreValidacaoTributacaoPdv =
  | { ok: true; aplicavel: false }
  | {
      ok: boolean;
      aplicavel: true;
      impeditivos: string[];
      avisos: string[];
      hashDecisao: string | null;
      matrizDisponivel: boolean;
    }
  | { ok: false; aplicavel: false; erro: string };

/** Higieniza a entrada do navegador: ids são só filtro, conferidos contra a empresa. */
export function normalizarItensPreValidacao(entrada: unknown): ItemPdvParaValidar[] {
  return (Array.isArray(entrada) ? entrada : []).slice(0, MAXIMO_ITENS_PRE_VALIDACAO).map((bruto) => {
    const item = (bruto ?? {}) as Record<string, unknown>;
    const produtoId = typeof item.produtoId === "string" && UUID.test(item.produtoId) ? item.produtoId : null;
    const quantidade = Number(item.quantidade);
    const centavos = Number(item.valorUnitarioCentavos);
    return {
      produtoId,
      descricao: typeof item.descricao === "string" ? item.descricao.slice(0, 120) : null,
      avulso: item.avulso === true || item.origem === "avulso",
      quantidade: Number.isFinite(quantidade) && quantidade > 0 ? quantidade : null,
      valorUnitarioCentavos: Number.isFinite(centavos) && centavos > 0 ? Math.round(centavos) : null,
    };
  });
}

/**
 * Pré-validação fiscal do carrinho do PDV no servidor (só leitura).
 * `empresaId` vem da sessão já validada pelo chamador (vínculo ativo e
 * permissão de PDV). Todas as leituras filtram por empresa_id.
 * Só se aplica quando a própria empresa emite NFC-e automaticamente no PDV.
 */
export async function preValidarCarrinhoPdvNoServidor(
  supabase: SupabaseClient,
  empresaId: string,
  itens: ItemPdvParaValidar[]
): Promise<ResultadoPreValidacaoTributacaoPdv> {
  if (!empresaId) return { ok: false, aplicavel: false, erro: "Empresa não identificada." };
  if (itens.length === 0) return { ok: true, aplicavel: false };

  const [configNfce, empresaFiscal, configPdv] = await Promise.all([
    supabase.from("fiscal_nfce_config").select("emitir_nfce_automatico_pdv").eq("empresa_id", empresaId).maybeSingle(),
    supabase
      .from("empresas_fiscal")
      .select("empresa_id, codigo_regime_tributario, uf, ambiente, fuso_horario")
      .eq("empresa_id", empresaId)
      .maybeSingle(),
    supabase
      .from("pdv_configuracoes")
      .select("empresa_id, produto_fiscal_padrao_item_avulso_id")
      .eq("empresa_id", empresaId)
      .maybeSingle(),
  ]);

  if (configNfce.error) return { ok: false, aplicavel: false, erro: "Não foi possível ler a configuração da NFC-e." };
  if (configNfce.data?.emitir_nfce_automatico_pdv !== true) {
    // Emissão automática desligada: fluxo comercial preservado.
    return { ok: true, aplicavel: false };
  }
  if (empresaFiscal.error || configPdv.error) {
    return { ok: false, aplicavel: false, erro: "Não foi possível ler a configuração fiscal." };
  }
  if (!empresaFiscal.data) {
    return {
      ok: false,
      aplicavel: true,
      impeditivos: ["A configuração fiscal da empresa não foi concluída."],
      avisos: [],
      hashDecisao: null,
      matrizDisponivel: false,
    };
  }

  const produtoAvulso =
    configPdv.data?.produto_fiscal_padrao_item_avulso_id && UUID.test(String(configPdv.data.produto_fiscal_padrao_item_avulso_id))
      ? String(configPdv.data.produto_fiscal_padrao_item_avulso_id)
      : null;
  const temAvulso = itens.some((i) => i.avulso || !i.produtoId);
  const produtoIds = [
    ...new Set([
      ...itens.map((i) => i.produtoId).filter((id): id is string => Boolean(id)),
      ...(temAvulso && produtoAvulso ? [produtoAvulso] : []),
    ]),
  ];

  const [produtos, produtosFiscal] = produtoIds.length
    ? await Promise.all([
        supabase
          .from("produtos")
          .select("id, empresa_id, grupo_fiscal_id, codigo_barras, tipo_item, ativo")
          .eq("empresa_id", empresaId)
          .in("id", produtoIds),
        supabase
          .from("produtos_fiscal")
          .select("produto_id, empresa_id, ncm, cest, origem_produto")
          .eq("empresa_id", empresaId)
          .in("produto_id", produtoIds),
      ])
    : [{ data: [], error: null }, { data: [], error: null }];

  if (produtos.error || produtosFiscal.error) {
    return { ok: false, aplicavel: false, erro: "Não foi possível ler os produtos da venda." };
  }

  const grupoIds = [
    ...new Set(
      ((produtos.data ?? []) as ProdutoCarregado[]).map((p) => p.grupo_fiscal_id).filter((id): id is string => Boolean(id))
    ),
  ];
  const grupos = grupoIds.length
    ? await supabase
        .from("grupos_fiscais")
        .select(
          "id, empresa_id, nome, ativo, cfop_interno, cfop_interestadual, icms_cst_csosn, icms_aliquota, pis_cst, pis_aliquota, cofins_cst, cofins_aliquota, cst_ibscbs, classificacao_ibscbs, aliquota_ibs_uf, aliquota_ibs_municipio, aliquota_cbs, percentual_reducao_ibs_uf, percentual_reducao_ibs_municipio, percentual_reducao_cbs, ipi_aplicavel, ipi_cst, ipi_aliquota, ipi_enquadramento, ibscbs_manual"
        )
        .eq("empresa_id", empresaId)
        .in("id", grupoIds)
    : { data: [], error: null };
  if (grupos.error) return { ok: false, aplicavel: false, erro: "Não foi possível ler os grupos fiscais." };

  let matriz: Awaited<ReturnType<typeof carregarRegrasMatrizEmpresa>>;
  let tpRegimeIbscbs: string | null;
  try {
    [matriz, tpRegimeIbscbs] = await Promise.all([
      carregarRegrasMatrizEmpresa(supabase as unknown as Parameters<typeof carregarRegrasMatrizEmpresa>[0], empresaId),
      carregarTpRegimeIbscbsEmpresa(supabase as unknown as Parameters<typeof carregarTpRegimeIbscbsEmpresa>[0], empresaId),
    ]);
  } catch {
    return { ok: false, aplicavel: false, erro: "Não foi possível ler a matriz tributária." };
  }

  const resultado = preValidarTributacaoVendaPdv({
    empresa: {
      empresaId,
      crt: empresaFiscal.data.codigo_regime_tributario,
      uf: empresaFiscal.data.uf,
      ambiente: empresaFiscal.data.ambiente,
      fusoHorario: empresaFiscal.data.fuso_horario,
      tpRegimeIbscbs,
      produtoFiscalPadraoAvulsoId: produtoAvulso,
    },
    itens,
    produtos: (produtos.data ?? []) as ProdutoCarregado[],
    produtosFiscal: (produtosFiscal.data ?? []) as ProdutoFiscalCarregado[],
    grupos: (grupos.data ?? []) as GrupoCarregado[],
    regras: matriz.regras,
  });

  return { ...resultado, aplicavel: true, matrizDisponivel: matriz.matrizDisponivel };
}

/** Mensagem única para bloquear a cobrança quando há erro fiscal impeditivo. */
export function mensagemBloqueioFiscalCobranca(impeditivos: readonly string[]) {
  const lista = impeditivos.slice(0, 3).join(" ");
  return (
    `Erro fiscal impeditivo: a NFC-e desta venda seria inválida. ${lista}${impeditivos.length > 3 ? ` (e mais ${impeditivos.length - 3}).` : ""} ` +
    "Corrija o cadastro fiscal antes de cobrar. Nenhuma cobrança foi iniciada."
  );
}
