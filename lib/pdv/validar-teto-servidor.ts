import { itemVendaEhAvulso } from "./item-avulso";
import {
  MENSAGEM_PAGAMENTOS_ULTRAPASSAM,
  avaliarPagamentosPdv,
  formatarCentavosBr,
  recalcularTotalLiquidoVenda,
} from "./pagamentos-teto";

type ClienteConsulta = {
  // O client real do Supabase tem genéricos profundos demais para
  // descrever select/eq/in sem TS2589. O contrato usado aqui é só
  // .from().select().eq().in().
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  from: (tabela: string) => any;
};

export async function avaliarTetoPagamentosNoServidor(params: {
  supabase: ClienteConsulta;
  empresaId: string;
  itens: Array<{
    produtoId?: string | null;
    origem?: string;
    origem_item?: string;
    quantidade: number;
    precoUnitarioCentavos?: number;
  }>;
  descontoCentavos: number;
  freteCentavos?: number;
  acrescimoCentavos?: number;
  pagamentos: Array<{
    formaPagamentoId: string;
    valorCentavos: number;
  }>;
  rejeitarPagamentoIncompleto?: boolean;
  coberturaDuplicataCentavos?: number;
}): Promise<
  | {
      ok: true;
      trocoCentavos: number;
      totalVendaCentavos: number;
      restanteCentavos: number;
    }
  | {
      ok: false;
      erro: string;
    }
> {
  const produtoIds = [
    ...new Set(
      params.itens
        .filter((item) => !itemVendaEhAvulso(item) && item.produtoId)
        .map((item) => String(item.produtoId))
    ),
  ];
  const formaIds = [
    ...new Set(params.pagamentos.map((pagamento) => pagamento.formaPagamentoId)),
  ];

  // Preço e forma de pagamento não dependem um do outro: uma espera só.
  const [consultaProdutos, consultaFormas] = await Promise.all([
    produtoIds.length > 0
      ? params.supabase
          .from("produtos")
          .select("id, preco_venda")
          .eq("empresa_id", params.empresaId)
          .in("id", produtoIds)
      : null,
    formaIds.length > 0
      ? params.supabase
          .from("formas_pagamento")
          .select("id, permite_troco")
          .eq("empresa_id", params.empresaId)
          .in("id", formaIds)
      : null,
  ]);

  const precoPorId = new Map<string, number>();
  if (consultaProdutos) {
    const { data: produtos, error: erroProdutos } = consultaProdutos;

    if (erroProdutos || !produtos) {
      return {
        ok: false,
        erro: "Não foi possível validar os produtos da venda.",
      };
    }

    for (const produto of produtos as Array<{
      id: string;
      preco_venda: number | string;
    }>) {
      precoPorId.set(produto.id, Math.round(Number(produto.preco_venda) * 100));
    }

    if (produtoIds.some((id) => !precoPorId.has(id))) {
      return {
        ok: false,
        erro: "Produto não encontrado.",
      };
    }
  }

  for (const item of params.itens) {
    if (!itemVendaEhAvulso(item)) {
      continue;
    }
    if (
      item.precoUnitarioCentavos == null ||
      !Number.isFinite(item.precoUnitarioCentavos) ||
      item.precoUnitarioCentavos <= 0
    ) {
      return {
        ok: false,
        erro: "Item avulso inválido.",
      };
    }
  }

  const totalVendaCentavos = recalcularTotalLiquidoVenda({
    itens: params.itens.map((item) => ({
      quantidade: item.quantidade,
      precoUnitarioCentavos:
        item.precoUnitarioCentavos != null &&
        Number.isFinite(item.precoUnitarioCentavos)
          ? Math.round(item.precoUnitarioCentavos)
          : precoPorId.get(String(item.produtoId ?? "")) ?? 0,
    })),
    descontoCentavos: params.descontoCentavos,
    freteCentavos: params.freteCentavos,
    acrescimoCentavos: params.acrescimoCentavos,
  });

  const coberturaDuplicataCentavos = Math.max(
    0,
    Math.round(params.coberturaDuplicataCentavos ?? 0)
  );
  const permiteTrocoPorId = new Map<string, boolean>();
  if (consultaFormas) {
    const { data: formas, error: erroFormas } = consultaFormas;

    if (erroFormas || !formas) {
      return {
        ok: false,
        erro: "Não foi possível validar as formas de pagamento.",
      };
    }

    for (const forma of formas as Array<{ id: string; permite_troco: boolean | null }>) {
      permiteTrocoPorId.set(forma.id, forma.permite_troco === true);
    }

    if (formaIds.some((id) => !permiteTrocoPorId.has(id))) {
      return {
        ok: false,
        erro: "Forma de pagamento inválida.",
      };
    }
  }

  const avaliacaoBase = avaliarPagamentosPdv({
    totalVendaCentavos,
    pagamentos: params.pagamentos.map((pagamento) => ({
      valorCentavos: pagamento.valorCentavos,
      permiteTroco: permiteTrocoPorId.get(pagamento.formaPagamentoId) === true,
    })),
  });
  const coberturaUsada = Math.min(
    coberturaDuplicataCentavos,
    avaliacaoBase.restanteCentavos
  );
  const avaliacao =
    coberturaUsada > 0
      ? avaliarPagamentosPdv({
          totalVendaCentavos,
          pagamentos: [
            ...params.pagamentos.map((pagamento) => ({
              valorCentavos: pagamento.valorCentavos,
              permiteTroco: permiteTrocoPorId.get(pagamento.formaPagamentoId) === true,
            })),
            { valorCentavos: coberturaUsada, permiteTroco: false },
          ],
        })
      : avaliacaoBase;

  if (avaliacao.bloqueado) {
    return {
      ok: false,
      erro: avaliacao.mensagem ?? MENSAGEM_PAGAMENTOS_ULTRAPASSAM,
    };
  }

  if (params.rejeitarPagamentoIncompleto && avaliacao.restanteCentavos > 0) {
    return {
      ok: false,
      erro: `Pagamentos não conferem com o total da venda. Faltam ${formatarCentavosBr(avaliacao.restanteCentavos)}.`,
    };
  }

  return {
    ok: true,
    trocoCentavos: avaliacao.trocoCentavos,
    totalVendaCentavos,
    restanteCentavos: avaliacao.restanteCentavos,
  };
}
