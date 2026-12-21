/** Carrinho guardado com a cobrança. Serve só para remontar a tela: a venda confere preço, estoque e valor de novo. */
export type ItemRetomada = {
  linhaId: string;
  origem: "produto" | "avulso";
  produtoId: string | null;
  codigo: string;
  nome: string;
  unidadeMedida: string;
  quantidade: number;
  valorUnitarioCentavos: number;
};

export type RetomadaVenda = {
  versao: 1;
  itens: ItemRetomada[];
  clienteId: string | null;
  descontoCentavos: number;
  catalogoPedidoId: string | null;
  pagamentos: Array<{ formaPagamentoId: string; valorTexto: string }>;
};

const texto = (valor: unknown, limite: number): valor is string => typeof valor === "string" && valor.length <= limite;
const textoOuNulo = (valor: unknown): valor is string | null => valor === null || texto(valor, 80);

function itemValido(valor: unknown): valor is ItemRetomada {
  const item = valor as ItemRetomada | null;
  return item !== null && typeof item === "object"
    && texto(item.linhaId, 80) && (item.origem === "produto" || item.origem === "avulso") && textoOuNulo(item.produtoId)
    && texto(item.codigo, 120) && texto(item.nome, 300) && texto(item.unidadeMedida, 20)
    && Number.isFinite(item.quantidade) && item.quantidade > 0
    && Number.isInteger(item.valorUnitarioCentavos) && item.valorUnitarioCentavos >= 0
    && (item.origem === "avulso" || item.produtoId !== null);
}

export function lerRetomada(valor: unknown): RetomadaVenda | null {
  const lida = valor as RetomadaVenda | null;
  if (!lida || typeof lida !== "object" || lida.versao !== 1) return null;
  if (!Array.isArray(lida.itens) || lida.itens.length === 0 || !lida.itens.every(itemValido)) return null;
  if (!textoOuNulo(lida.clienteId) || !textoOuNulo(lida.catalogoPedidoId)) return null;
  if (!Number.isInteger(lida.descontoCentavos) || lida.descontoCentavos < 0) return null;
  if (!Array.isArray(lida.pagamentos) || !lida.pagamentos.every((item) => texto(item?.formaPagamentoId, 80) && texto(item?.valorTexto, 30))) return null;
  return {
    versao: 1,
    itens: lida.itens,
    clienteId: lida.clienteId,
    descontoCentavos: lida.descontoCentavos,
    catalogoPedidoId: lida.catalogoPedidoId,
    pagamentos: lida.pagamentos,
  };
}
