import { formatarDataHoraGeranet } from "@/lib/fiscal/geranet/data-hora";
import type {
  GrupoFiscalVivo,
  ProdutoFiscalVivo,
  ProdutoVivo,
} from "@/lib/fiscal/snapshot-tributario-venda";

import { baseTributariaDoItem } from "./base-tributaria";
import { montarDecisaoFiscal } from "./decisao-fiscal";
import { mensagensResultado, resolverTributacaoOperacao } from "./resolver-tributacao";
import type { ContextoOperacaoFiscal, Crt, ItemOperacaoFiscal, RegraMatrizTributaria } from "./tipos";

/**
 * Pré-validação fiscal de uma venda de PDV (NFC-e, consumidor final,
 * operação interna) ANTES da cobrança. Função pura sobre dados já
 * carregados e filtrados pela empresa da sessão.
 *
 * Duas categorias:
 * - impeditivos: tornam a NFC-e inválida. Com a emissão automática ligada,
 *   impedem iniciar a cobrança TEF ou PIX integrado (tela e servidor); o
 *   operador não consegue ignorá-los.
 * - avisos: informativos, não impedem a operação.
 * Com a emissão automática desligada a pré-validação não se aplica (fluxo
 * comercial preservado). Pagamento já confirmado nunca é bloqueado.
 */

export type DadosEmpresaFiscalPdv = {
  empresaId: string;
  crt: unknown;
  uf: unknown;
  ambiente: unknown;
  fusoHorario: unknown;
  tpRegimeIbscbs?: string | null;
  /** Produto da MESMA empresa usado como fonte fiscal do item avulso. */
  produtoFiscalPadraoAvulsoId?: string | null;
};

export type ItemPdvParaValidar = {
  produtoId: string | null;
  descricao?: string | null;
  avulso?: boolean;
  quantidade?: number | null;
  valorUnitarioCentavos?: number | null;
};

export type ProdutoCarregado = ProdutoVivo & { id: string; empresa_id?: string | null };
export type ProdutoFiscalCarregado = ProdutoFiscalVivo & { produto_id: string; empresa_id?: string | null };
export type GrupoCarregado = GrupoFiscalVivo & { id: string; empresa_id?: string | null };

export type ResultadoPreValidacaoVenda = {
  ok: boolean;
  /** Erros fiscais impeditivos (NFC-e inválida). */
  impeditivos: string[];
  /** Avisos informativos. */
  avisos: string[];
  /** Hash da decisão fiscal (parâmetros), comparável com o da emissão. */
  hashDecisao: string | null;
};

function texto(valor: unknown) {
  return String(valor ?? "").trim();
}

export function preValidarTributacaoVendaPdv(params: {
  empresa: DadosEmpresaFiscalPdv;
  itens: readonly ItemPdvParaValidar[];
  produtos: readonly ProdutoCarregado[];
  produtosFiscal: readonly ProdutoFiscalCarregado[];
  grupos: readonly GrupoCarregado[];
  regras: readonly RegraMatrizTributaria[];
  agora?: Date;
}): ResultadoPreValidacaoVenda {
  const impeditivos: string[] = [];
  const avisos: string[] = [];
  const empresaId = texto(params.empresa.empresaId);

  // Defesa: nada de outra empresa entra na decisão.
  const daEmpresa = <T extends { empresa_id?: string | null }>(lista: readonly T[]) =>
    lista.filter((r) => !r.empresa_id || r.empresa_id === empresaId);
  const produtos = new Map(daEmpresa(params.produtos).map((p) => [p.id, p]));
  const fiscais = new Map(daEmpresa(params.produtosFiscal).map((f) => [f.produto_id, f]));
  const grupos = new Map(daEmpresa(params.grupos).map((g) => [g.id, g]));

  let dataEmissao = "";
  try {
    dataEmissao = formatarDataHoraGeranet(params.agora ?? new Date(), texto(params.empresa.fusoHorario)).slice(0, 10);
  } catch (error) {
    impeditivos.push(error instanceof Error ? error.message : "Fuso horário fiscal inválido.");
  }

  const crt = Number(params.empresa.crt);
  if (![1, 2, 3, 4].includes(crt)) {
    impeditivos.push("CRT da empresa não configurado.");
  }
  if (impeditivos.length > 0) {
    return { ok: false, impeditivos, avisos, hashDecisao: null };
  }

  const itens: ItemOperacaoFiscal[] = [];
  params.itens.forEach((item, posicao) => {
    const indice = posicao + 1;
    const avulso = item.avulso || !item.produtoId;
    const produtoId = avulso ? texto(params.empresa.produtoFiscalPadraoAvulsoId) : (item.produtoId as string);
    if (avulso && !produtoId) {
      impeditivos.push(`Item ${indice}${item.descricao ? ` (${item.descricao})` : ""}: item avulso sem configuração fiscal. Configure o produto fiscal padrão para item avulso.`);
      return;
    }
    const produto = produtos.get(produtoId) ?? null;
    if (!produto) {
      impeditivos.push(
        avulso
          ? `Item ${indice}: o produto fiscal padrão do item avulso não foi encontrado nesta empresa.`
          : `Item ${indice}: produto não encontrado nesta empresa.`
      );
      return;
    }
    const grupo = produto.grupo_fiscal_id ? grupos.get(produto.grupo_fiscal_id) ?? null : null;
    const centavos = Number(item.valorUnitarioCentavos);
    itens.push({
      indice,
      produtoId,
      descricao: item.descricao ?? null,
      base: baseTributariaDoItem({
        grupo,
        fiscalProduto: fiscais.get(produtoId) ?? null,
        produto,
      }),
      quantidade: Number(item.quantidade) > 0 ? Number(item.quantidade) : undefined,
      valorUnitario: Number.isFinite(centavos) && centavos > 0 ? (centavos / 100).toFixed(2) : undefined,
    });
  });

  let hashDecisao: string | null = null;
  if (itens.length > 0) {
    const ufEmitente = texto(params.empresa.uf).toUpperCase();
    // Mesmo contexto da rota de emissão da NFC-e (nfce-emitir-venda).
    const contexto: ContextoOperacaoFiscal = {
      empresaId,
      crt: crt as Crt,
      ufEmitente,
      modelo: "65",
      tipoNota: "1",
      finalidade: "1",
      dataEmissao,
      ambiente: Number(params.empresa.ambiente) === 1 ? "1" : "2",
      tpRegimeIbscbs: params.empresa.tpRegimeIbscbs ?? null,
      destinatario: { uf: ufEmitente, consumidorFinal: true, indicadorIe: "9" },
    };
    const resultado = resolverTributacaoOperacao({ contexto, itens, regras: params.regras });
    impeditivos.push(...mensagensResultado(resultado));
    avisos.push(...resultado.itens.flatMap((i) => i.avisos));
    if (resultado.ok) hashDecisao = montarDecisaoFiscal(contexto, resultado.itens).hash;
  }

  return { ok: impeditivos.length === 0, impeditivos, avisos: [...new Set(avisos)], hashDecisao };
}
