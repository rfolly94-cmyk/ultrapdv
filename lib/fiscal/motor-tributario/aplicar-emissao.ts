/**
 * Aplicação do motor tributário nas rotas reais de emissão (NF-e e NFC-e).
 *
 * As rotas já resolvem a regra base do item (snapshot congelado na venda ou,
 * em venda antiga, o grupo fiscal) com `resolverTributacaoItemVenda`. Aqui o
 * mesmo núcleo da pré-validação e do simulador aplica a matriz da empresa e
 * valida o cálculo, devolvendo a entrada do montador Geranet. Sem regras na
 * matriz, o item montado é idêntico ao de antes (teste de equivalência).
 *
 * Tudo acontece ANTES de reservar numeração ou chamar a Geranet: erro aqui
 * não consome número nem cria tentativa.
 */

import type { GrupoFiscalGeranetFonte } from "@/lib/fiscal/geranet/montar-item";
import type { SnapshotTributarioItemVenda } from "@/lib/fiscal/snapshot-tributario-venda";

import {
  grupoGeranetDoResultado,
  mensagensResultado,
  resolverTributacaoOperacao,
} from "./resolver-tributacao";
import type {
  ContextoOperacaoFiscal,
  RegraMatrizTributaria,
  ResultadoItemTributacao,
} from "./tipos";

export type ItemEmissaoMotor = {
  indice: number;
  produtoId?: string | null;
  descricao?: string | null;
  snapshot: SnapshotTributarioItemVenda;
  quantidade?: number | string | null;
  valorUnitario?: number | string | null;
  desconto?: number | string | null;
  frete?: number | string | null;
  seguro?: number | string | null;
  outro?: number | string | null;
};

export type ResultadoAplicacaoEmissao =
  | {
      ok: true;
      grupo: GrupoFiscalGeranetFonte;
      cfop: string;
      resultado: ResultadoItemTributacao;
      avisos: string[];
    }
  | { ok: false; mensagem: string };

/** Data local AAAA-MM-DD a partir da data/hora fiscal já formatada pela rota. */
export function dataLocalDaEmissao(dataHoraFiscal: string) {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(dataHoraFiscal ?? ""));
  if (!m) throw new Error("Data/hora fiscal da emissão inválida.");
  return m[1]!;
}

export function aplicarMotorTributarioNaEmissao(p: {
  contexto: ContextoOperacaoFiscal;
  regras: readonly RegraMatrizTributaria[];
  item: ItemEmissaoMotor;
}): ResultadoAplicacaoEmissao {
  const resultado = resolverTributacaoOperacao({
    contexto: p.contexto,
    itens: [
      {
        indice: p.item.indice,
        produtoId: p.item.produtoId ?? null,
        descricao: p.item.descricao ?? null,
        base: p.item.snapshot,
        quantidade: p.item.quantidade,
        valorUnitario: p.item.valorUnitario,
        desconto: p.item.desconto,
        frete: p.item.frete,
        seguro: p.item.seguro,
        outro: p.item.outro,
      },
    ],
    regras: p.regras,
  });
  const item = resultado.itens[0]!;
  if (!resultado.ok || !item.cfop) {
    return {
      ok: false,
      mensagem: `Tributação inválida: ${mensagensResultado(resultado).join(" ")} Nenhum número foi reservado.`,
    };
  }
  return { ok: true, grupo: grupoGeranetDoResultado(item), cfop: item.cfop, resultado: item, avisos: item.avisos };
}
