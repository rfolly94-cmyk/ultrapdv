import {
  lerSnapshotTributarioItem,
  montarSnapshotTributarioDoCadastro,
  ORIGEM_SNAPSHOT_FALLBACK_LEGADO,
  snapshotTributarioItemCompleto,
  type GrupoFiscalVivo,
  type ItemVendaParaTributacao,
  type ProdutoFiscalVivo,
  type ProdutoVivo,
  type SnapshotTributarioItemVenda,
} from "@/lib/fiscal/snapshot-tributario-venda";

/**
 * Regra base de um item para o motor tributário.
 *
 * 1. Snapshot congelado na venda (fonte de verdade da operação).
 * 2. Sem snapshot (pré-validação antes da venda existir): o grupo fiscal
 *    atual do produto, no mesmo formato do snapshot.
 * 3. Nada disso: null (o motor devolve erro, sem inventar tributos).
 */
export function baseTributariaDoItem(params: {
  snapshot?: unknown;
  item?: ItemVendaParaTributacao | null;
  grupo?: GrupoFiscalVivo | null;
  fiscalProduto?: ProdutoFiscalVivo | null;
  produto?: ProdutoVivo | null;
}): SnapshotTributarioItemVenda | null {
  const snap = lerSnapshotTributarioItem(params.snapshot);
  if (snap && snapshotTributarioItemCompleto(snap)) {
    return snap;
  }
  if (!params.grupo || params.grupo.ativo === false) {
    return null;
  }
  return montarSnapshotTributarioDoCadastro({
    item: params.item ?? {},
    grupo: params.grupo,
    fiscalProduto: params.fiscalProduto,
    produto: params.produto,
    origem: ORIGEM_SNAPSHOT_FALLBACK_LEGADO,
  });
}
