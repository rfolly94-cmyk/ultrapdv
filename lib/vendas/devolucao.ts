/**
 * Devolução de mercadoria vendida: cálculo usado na tela para mostrar o valor
 * estimado. O valor que vale é o da RPC srv_registrar_devolucao_mercadoria,
 * que repete esta conta dentro da transação.
 */

export type DestinoRestituicao = "DEVOLUCAO" | "CREDITO";

function centavos(valor: number) {
  return Math.round((Number(valor) + Number.EPSILON) * 100) / 100;
}

/** Desconto e acréscimo da venda entram na proporção; o frete não é restituído. */
export function fatorRateioVenda(p: { valorTotal: number; frete: number; somaItens: number }) {
  const somaItens = Number(p.somaItens) || 0;
  if (somaItens <= 0) return 0;
  return Math.max(Number(p.valorTotal || 0) - Number(p.frete || 0), 0) / somaItens;
}

/** Valor a restituir de um item, com a última parte da linha levando o resto exato. */
export function valorDevolucaoItem(p: {
  valorTotalLinha: number;
  fator: number;
  quantidadeVendida: number;
  quantidadeJaDevolvida: number;
  valorJaDevolvido: number;
  quantidade: number;
}) {
  const liquidoLinha = centavos(Number(p.valorTotalLinha || 0) * p.fator);
  const restante = Math.max(centavos(liquidoLinha - Number(p.valorJaDevolvido || 0)), 0);
  const quantidade = Number(p.quantidade);
  if (!(quantidade > 0) || !(p.quantidadeVendida > 0)) return 0;
  if (quantidade + Number(p.quantidadeJaDevolvida || 0) >= Number(p.quantidadeVendida) - 1e-9) {
    return restante;
  }
  return Math.min(centavos((liquidoLinha * quantidade) / Number(p.quantidadeVendida)), restante);
}

export type PedidoDevolucao = {
  idempotencyKey: string;
  itens: Array<{ venda_item_id: string; quantidade: number }>;
  motivo: string;
  destino: DestinoRestituicao;
  restituicoes: Array<{ pagamento_id: string; valor: number }>;
  dinheiroEntregue: boolean;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Normaliza o corpo do POST. Não confia em nada: a RPC valida tudo de novo. */
export function lerPedidoDevolucao(corpo: unknown): { ok: true; pedido: PedidoDevolucao } | { ok: false; erro: string } {
  const b = (corpo && typeof corpo === "object" ? corpo : {}) as Record<string, unknown>;
  const idempotencyKey = String(b.idempotency_key ?? "").trim();
  if (!UUID.test(idempotencyKey)) {
    return { ok: false, erro: "Chave da operação inválida. Abra a devolução de novo." };
  }
  const motivo = String(b.motivo ?? "").trim();
  if (motivo.length < 5) {
    return { ok: false, erro: "Informe o motivo com pelo menos 5 caracteres." };
  }
  if (motivo.length > 500) {
    return { ok: false, erro: "Motivo muito longo (máximo de 500 caracteres)." };
  }
  const destino = b.destino === "CREDITO" ? "CREDITO" : b.destino === "DEVOLUCAO" ? "DEVOLUCAO" : null;
  if (!destino) {
    return { ok: false, erro: "Escolha entre devolver o valor ou gerar crédito para o cliente." };
  }
  const itensBrutos = Array.isArray(b.itens) ? b.itens : [];
  const itens: PedidoDevolucao["itens"] = [];
  for (const bruto of itensBrutos) {
    const item = (bruto ?? {}) as Record<string, unknown>;
    const vendaItemId = String(item.venda_item_id ?? "").trim();
    const quantidade = Number(item.quantidade);
    if (!UUID.test(vendaItemId)) return { ok: false, erro: "Item inválido." };
    if (!Number.isFinite(quantidade) || quantidade < 0) return { ok: false, erro: "Quantidade inválida." };
    if (quantidade > 0) itens.push({ venda_item_id: vendaItemId, quantidade });
  }
  if (itens.length === 0) {
    return { ok: false, erro: "Informe a quantidade de pelo menos um item." };
  }
  if (new Set(itens.map((item) => item.venda_item_id)).size !== itens.length) {
    return { ok: false, erro: "Um mesmo item foi informado mais de uma vez." };
  }
  const restituicoes: PedidoDevolucao["restituicoes"] = [];
  if (destino === "DEVOLUCAO" && Array.isArray(b.restituicoes)) {
    for (const bruto of b.restituicoes) {
      const linha = (bruto ?? {}) as Record<string, unknown>;
      const pagamentoId = String(linha.pagamento_id ?? "").trim();
      const valor = centavos(Number(linha.valor));
      if (!UUID.test(pagamentoId) || !Number.isFinite(valor) || valor < 0) {
        return { ok: false, erro: "Divisão da restituição inválida." };
      }
      if (valor > 0) restituicoes.push({ pagamento_id: pagamentoId, valor });
    }
  }
  return {
    ok: true,
    pedido: {
      idempotencyKey,
      itens,
      motivo,
      destino,
      restituicoes,
      dinheiroEntregue: destino === "DEVOLUCAO" && b.dinheiro_entregue === true,
    },
  };
}

export const SITUACAO_FISCAL_DEVOLUCAO_LABEL: Record<string, string> = {
  nao_exigida: "Sem nota fiscal",
  pendente: "NF-e de devolução pendente",
  em_emissao: "NF-e de devolução em preparação",
  emitida: "NF-e de devolução autorizada",
};
