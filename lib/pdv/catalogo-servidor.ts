import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { filtrarRegistrosDaEmpresaAtiva } from "@/lib/empresa/assert-registro-empresa-ativa";

/**
 * Produtos com estoque e clientes com saldo, para o PDV se atualizar depois de
 * cada venda sem renderizar a tela inteira. Mesmos campos de `app/pdv/page.tsx`.
 *
 * `empresaId` vem da sessão, nunca do navegador.
 */
export async function carregarCatalogoPdv(
  supabase: SupabaseClient,
  empresaId: string
) {
  const [produtos, clientes, estoque] = await Promise.all([
    supabase
      .from("produtos")
      .select(
        "id, empresa_id, codigo, codigo_barras, nome, unidade_medida, preco_venda, catalogo_imagem_path"
      )
      .eq("empresa_id", empresaId)
      .eq("ativo", true)
      .order("nome"),
    supabase
      .from("clientes")
      .select(
        "id, empresa_id, nome, cpf_cnpj, telefone, limite_credito, saldo_devedor, bloqueado"
      )
      .eq("empresa_id", empresaId)
      .eq("ativo", true)
      .order("nome"),
    supabase
      .from("estoque_atual")
      .select("empresa_id, produto_id, quantidade")
      .eq("empresa_id", empresaId),
  ]);

  if (produtos.error || clientes.error || estoque.error) {
    throw new Error("Não foi possível atualizar o catálogo do PDV.");
  }

  const estoquePorProduto = new Map(
    filtrarRegistrosDaEmpresaAtiva(estoque.data ?? [], empresaId).map((item) => [
      String(item.produto_id),
      Number(item.quantidade),
    ])
  );

  return {
    produtos: filtrarRegistrosDaEmpresaAtiva(produtos.data ?? [], empresaId).map(
      ({ empresa_id: _empresa, ...produto }) => ({
        ...produto,
        estoqueDisponivel: estoquePorProduto.get(String(produto.id)) ?? 0,
      })
    ),
    clientes: filtrarRegistrosDaEmpresaAtiva(clientes.data ?? [], empresaId).map(
      ({ empresa_id: _empresa, ...cliente }) => cliente
    ),
  };
}
