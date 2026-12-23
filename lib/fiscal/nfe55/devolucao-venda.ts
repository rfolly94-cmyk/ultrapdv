import { gtinParaNotaFiscal } from "@/lib/fiscal/gtin";
import {
  impostoXmlDoSnapshot,
  parseTributosOriginaisNfe,
  type ItemNfeEntradaXml,
} from "@/lib/fiscal/entrada/parse-xml-nfe";
import { espelharIbscbsOriginal } from "@/lib/fiscal/entrada/montar-item-devolucao";
import { calcularTotaisItemGeranet, type ItemGeranet } from "@/lib/fiscal/geranet/montar-item";
import { resolverCamposIcmsItemGeranet } from "@/lib/fiscal/geranet/resolver-icms-geranet";
import {
  resolverPoliticaIbscbs,
  type AmbienteGeranet,
  type CodigoRegimeTributario,
} from "@/lib/fiscal/geranet/resolver-politica-ibscbs";
import { dec, div, fixo, max, mul, percentual, soma, sub, ZERO } from "@/lib/fiscal/motor-tributario/calculo/decimal";
import type { ResultadoItemTributacao } from "@/lib/fiscal/motor-tributario/tipos";
import { dataDaChaveAcesso } from "@/lib/fiscal/reforma/aliquotas-ibscbs";
import { pisCofinsOmissivelNaData } from "@/lib/fiscal/reforma/pis-cofins-2027";
import { CST_COM_GRUPO_IBSCBS } from "@/lib/fiscal/reforma/base-ibscbs";
import { montarCamposReformaItem, type CamposReformaItem } from "@/lib/fiscal/reforma/campos-reforma-item";

/** IBS/CBS do grupo fiscal do produto, usado só quando a nota original não tem o grupo. */
export type IbsGrupoFiscal = {
  cstIbscbs?: string | null;
  classificacaoIbscbs?: string | null;
  aliquotaIbsUf?: number | string | null;
  aliquotaIbsMunicipio?: number | string | null;
  aliquotaCbs?: number | string | null;
  percentualReducaoIbsUf?: number | string | null;
  percentualReducaoIbsMunicipio?: number | string | null;
  percentualReducaoCbs?: number | string | null;
};

/**
 * NF-e de devolução de venda (entrada, finNFe 4) e NF-e complementar (finNFe 2)
 * da própria empresa. As duas espelham o item da nota original autorizada:
 * mesmos CST/CSOSN, alíquotas, IBS/CBS e IPI, com valores proporcionais. Nada
 * aqui inventa alíquota ou classificação: sem o dado na nota original, vira
 * pendência e a emissão é bloqueada.
 */

function texto(valor: unknown) {
  return String(valor ?? "").trim();
}

function somenteDigitos(valor: unknown) {
  return texto(valor).replace(/\D/g, "");
}

function decimal(valor: unknown, casas: number) {
  const n = Number(valor ?? 0);
  return Number.isFinite(n) && n >= 0 ? n.toFixed(casas) : (0).toFixed(casas);
}

function centavos(valor: number) {
  return Math.round(Number(valor ?? 0) * 100) / 100;
}

/** Dados do item original congelados na operação (snapshot_fiscal do item). */
export type OrigemItemNotaPropria = {
  chaveAcesso: string;
  numeroItem: number;
  codigo: string;
  descricao: string;
  ean: string;
  ncm: string;
  cest: string;
  cfop: string;
  unidade: string;
  quantidade: number;
  valorUnitario: number;
  valorTotal: number;
  desconto: number;
  frete: number;
  dadosFiscais: Record<string, unknown>;
};

export function origemDoItemXml(chaveAcesso: string, item: ItemNfeEntradaXml): OrigemItemNotaPropria {
  return {
    chaveAcesso: somenteDigitos(chaveAcesso),
    numeroItem: item.numeroItem,
    codigo: item.codigoFornecedor,
    descricao: item.descricao,
    ean: item.ean,
    ncm: item.ncm,
    cest: item.cest,
    cfop: item.cfop,
    unidade: item.unidade,
    quantidade: item.quantidade,
    valorUnitario: item.valorUnitario,
    valorTotal: item.valorTotal,
    desconto: item.desconto,
    frete: item.frete,
    dadosFiscais: item.dadosFiscais,
  };
}

export function lerOrigemItemNotaPropria(snapshot: unknown): OrigemItemNotaPropria | null {
  const bruto = (snapshot as { origem_nota?: unknown } | null)?.origem_nota;
  if (!bruto || typeof bruto !== "object") return null;
  const o = bruto as Record<string, unknown>;
  const chave = somenteDigitos(o.chaveAcesso);
  const numeroItem = Number(o.numeroItem);
  if (chave.length !== 44 || !(numeroItem > 0)) return null;
  return {
    chaveAcesso: chave,
    numeroItem,
    codigo: texto(o.codigo),
    descricao: texto(o.descricao),
    ean: texto(o.ean),
    ncm: somenteDigitos(o.ncm),
    cest: somenteDigitos(o.cest),
    cfop: somenteDigitos(o.cfop),
    unidade: texto(o.unidade) || "UN",
    quantidade: Number(o.quantidade ?? 0),
    valorUnitario: Number(o.valorUnitario ?? 0),
    valorTotal: Number(o.valorTotal ?? 0),
    desconto: Number(o.desconto ?? 0),
    frete: Number(o.frete ?? 0),
    dadosFiscais: (o.dadosFiscais && typeof o.dadosFiscais === "object" ? o.dadosFiscais : {}) as Record<string, unknown>,
  };
}

export type ItemVendaParaAssociar = {
  vendaItemId: string;
  produtoCodigo: string;
  quantidade: number;
  valorUnitario: number;
};

/**
 * Liga cada item da venda ao item (nItem) da nota autorizada. Itens da mesma
 * venda podem ter a mesma hora de criação, então a ordem não serve: casa pelo
 * código do produto e, entre iguais, pela quantidade e pelo preço.
 */
export function associarItensVendaAoXml(
  itensVenda: ItemVendaParaAssociar[],
  itensXml: ItemNfeEntradaXml[]
): { ok: true; associacao: Map<string, ItemNfeEntradaXml> } | { ok: false; erro: string } {
  const usados = new Set<number>();
  const associacao = new Map<string, ItemNfeEntradaXml>();
  const mesmoValor = (a: number, b: number, tolerancia: number) => Math.abs(Number(a) - Number(b)) <= tolerancia;

  for (const item of itensVenda) {
    const codigo = texto(item.produtoCodigo);
    const candidatos = itensXml.filter(
      (xml) => !usados.has(xml.numeroItem) && texto(xml.codigoFornecedor) === codigo
    );
    const exatos = candidatos.filter(
      (xml) => mesmoValor(xml.quantidade, item.quantidade, 0.00005) && mesmoValor(xml.valorUnitario, item.valorUnitario, 0.005)
    );
    const escolhido = exatos[0] ?? (candidatos.length === 1 ? candidatos[0] : undefined);
    if (!escolhido) {
      return {
        ok: false,
        erro: `Não foi possível localizar na nota original o item de código ${codigo || "sem código"}. Confira se a nota autorizada corresponde a esta venda.`,
      };
    }
    usados.add(escolhido.numeroItem);
    associacao.set(item.vendaItemId, escolhido);
  }
  return { ok: true, associacao };
}

type ParametrosEspelho = {
  origem: OrigemItemNotaPropria;
  /** CFOP da própria operação (devolução: matriz da natureza; complementar: o da nota original). */
  cfop: string;
  quantidade: number;
  valorUnitario: number;
  desconto: number;
  frete: number;
  /** Fração do item original (base de IBS/CBS proporcional). */
  fator: number;
  codigoRegimeTributario: CodigoRegimeTributario;
  ambiente: AmbienteGeranet;
  dataEmissao: Date | string;
  informacaoAdicional: string;
  produtoCodigo: string;
  finalidade: "2" | "4";
  ibs?: IbsGrupoFiscal | null;
};

function montarItemEspelhado(params: ParametrosEspelho): { item?: ItemGeranet; pendencias: string[] } {
  const { origem } = params;
  const dataReferencia = dataDaChaveAcesso(origem.chaveAcesso);
  const tributos = parseTributosOriginaisNfe(impostoXmlDoSnapshot(origem.dadosFiscais), {
    pisCofinsOmissivel: pisCofinsOmissivelNaData(dataReferencia),
  });
  const pendencias = [...tributos.pendencias];
  if (!dataReferencia) {
    pendencias.push("Chave de acesso da nota original inválida: não há como seguir a data e a tributação dela.");
  }
  const ncm = somenteDigitos(origem.ncm);
  const cfop = somenteDigitos(params.cfop);
  if (ncm.length !== 8) pendencias.push(`NCM ausente ou inválido no item ${origem.numeroItem} da nota original.`);
  if (!/^\d{4}$/.test(cfop)) pendencias.push(`CFOP não definido para o item ${origem.numeroItem}.`);
  if (!(params.quantidade > 0)) pendencias.push("Quantidade deve ser maior que zero.");
  if (!(params.valorUnitario >= 0)) pendencias.push("Valor unitário inválido.");

  let camposIcms: ReturnType<typeof resolverCamposIcmsItemGeranet> | null = null;
  try {
    camposIcms = resolverCamposIcmsItemGeranet({
      codigoRegimeTributario: params.codigoRegimeTributario,
      codigoIcms: tributos.icmsCstCsosn,
    });
  } catch (erro) {
    pendencias.push(
      `${erro instanceof Error ? erro.message : "ICMS da nota original incompatível."} O regime tributário da empresa mudou desde a nota original ou o código não é aceito pela GeraNet.`
    );
  }
  if (pendencias.length > 0) return { pendencias };

  const totais = calcularTotaisItemGeranet({
    quantidade: params.quantidade,
    valorUnitario: params.valorUnitario,
    desconto: params.desconto,
  });
  const cest = somenteDigitos(origem.cest);
  const item: ItemGeranet = {
    numeroPedido: "",
    numeroItemPedido: "",
    desconto: decimal(params.desconto, 8),
    frete: decimal(params.frete, 8),
    seguro: "0.00000000",
    outro: "0.00000000",
    quantidade: decimal(params.quantidade, 8),
    valorUnitario: decimal(params.valorUnitario, 8),
    valorTotal: totais.valorBrutoItem.toFixed(2),
    informacaoAdicional: params.informacaoAdicional,
    ncmProduto: ncm,
    cest: cest.length === 7 ? cest : "",
    tipoItem: "00",
    eanProduto: gtinParaNotaFiscal(origem.ean),
    codigoProduto: texto(params.produtoCodigo) || texto(origem.codigo),
    nomeProduto: texto(origem.descricao),
    cfop,
    unidadeMedidaProduto: texto(origem.unidade) || "UN",
    origemProduto: tributos.origem,
    ...(camposIcms ?? {}),
    pisCst: tributos.pisCst,
    pisAliquota: tributos.pisCst ? decimal(tributos.pisAliquota, 4) : "",
    cofinsCst: tributos.cofinsCst,
    cofinsAliquota: tributos.cofinsCst ? decimal(tributos.cofinsAliquota, 4) : "",
    federaisRetido: "nao",
    aliquotaInss: "0.0000",
    aliquotaIrrf: "0.0000",
    aliquotaCsll: "0.0000",
  };

  const politica = resolverPoliticaIbscbs({
    codigoRegimeTributario: params.codigoRegimeTributario,
    dataEmissao: params.dataEmissao,
    ambiente: params.ambiente,
  });
  if (politica.incluirIbscbs) {
    const valorOperacao = max(ZERO, sub(mul(dec(params.quantidade), dec(params.valorUnitario)), dec(params.desconto)));
    let campos: CamposReformaItem | null = null;
    if (tributos.ibscbs) {
      const cAtivProduto = somenteDigitos((origem.dadosFiscais as { cAtivSN?: unknown }).cAtivSN);
      const espelho = espelharIbscbsOriginal(
        { ...tributos.ibscbs, cAtivSN: tributos.ibscbs.cAtivSN || cAtivProduto },
        dec(params.fator)
      );
      if (espelho.pendencias.length > 0) return { pendencias: espelho.pendencias };
      campos = espelho.campos;
    } else if (params.codigoRegimeTributario === 3) {
      // Mesma regra da devolução ao fornecedor: nota original sem o grupo usa o
      // grupo fiscal do produto, com as alíquotas da data da nota original.
      const cst = texto(params.ibs?.cstIbscbs);
      const classe = texto(params.ibs?.classificacaoIbscbs);
      if (!cst || !classe) {
        return {
          pendencias: [
            `IBS/CBS obrigatório nesta emissão, a nota original não tem o grupo no item ${origem.numeroItem} e o grupo fiscal do produto não possui CST/classificação.`,
          ],
        };
      }
      const reforma = montarCamposReformaItem({
        crt: 3,
        incluirIbscbs: true,
        config: {
          cst_ibscbs: cst,
          classificacao_ibscbs: classe,
          aliquota_ibs_uf: params.ibs?.aliquotaIbsUf ?? null,
          aliquota_ibs_municipio: params.ibs?.aliquotaIbsMunicipio ?? null,
          aliquota_cbs: params.ibs?.aliquotaCbs ?? null,
          percentual_reducao_ibs_uf: params.ibs?.percentualReducaoIbsUf ?? null,
          percentual_reducao_ibs_municipio: params.ibs?.percentualReducaoIbsMunicipio ?? null,
          percentual_reducao_cbs: params.ibs?.percentualReducaoCbs ?? null,
        },
        dataEmissao: params.dataEmissao,
        finalidade: params.finalidade,
        dataReferencia,
      });
      if (reforma.erros.length > 0) return { pendencias: reforma.erros };
      const fora = mul(
        soma(dec(tributos.valorIcms), dec(tributos.valorFcp), dec(tributos.valorPis), dec(tributos.valorCofins)),
        dec(params.fator)
      );
      campos = {
        ...reforma.campos,
        ...(CST_COM_GRUPO_IBSCBS.has(cst) ? { baseCalculoIbscbs: fixo(max(ZERO, sub(valorOperacao, fora)), 2) } : {}),
      };
    }
    // Simples sem o grupo na nota original: não há o que espelhar.
    if (campos) {
      const ipi = tributos.ipiCst && tributos.ipiAliquota > 0 ? percentual(valorOperacao, dec(tributos.ipiAliquota)) : ZERO;
      Object.assign(item, campos, { valorTotalItemFiscal: fixo(soma(valorOperacao, ipi), 2) });
    }
  }

  if (tributos.ipiCst) {
    item.ipiCst = tributos.ipiCst;
    item.ipiEnquadramento = tributos.ipiEnquadramento || "999";
    if (tributos.ipiAliquota > 0) item.ipiAliquota = decimal(tributos.ipiAliquota, 4);
  }

  item.documentoFiscalReferenciado = { chaveAcesso: origem.chaveAcesso, numeroItem: origem.numeroItem };
  return { item, pendencias: [] };
}

/** Item da NF-e de devolução de venda: quantidade devolvida, valores proporcionais à nota original. */
export function montarItemDevolucaoVenda(params: {
  origem: OrigemItemNotaPropria;
  cfop: string;
  quantidadeDevolvida: number;
  produtoCodigo: string;
  codigoRegimeTributario: CodigoRegimeTributario;
  ambiente: AmbienteGeranet;
  dataEmissao: Date | string;
  ibs?: IbsGrupoFiscal | null;
}) {
  const { origem } = params;
  const quantidadeOriginal = Number(origem.quantidade);
  const quantidade = Number(params.quantidadeDevolvida);
  if (!(quantidadeOriginal > 0) || !(quantidade > 0) || quantidade > quantidadeOriginal + 1e-9) {
    return {
      pendencias: [
        `A quantidade devolvida do item ${origem.numeroItem} (${quantidade}) não cabe na quantidade da nota original (${quantidadeOriginal}).`,
      ],
    };
  }
  const fator = quantidade / quantidadeOriginal;
  return montarItemEspelhado({
    origem,
    cfop: params.cfop,
    quantidade,
    valorUnitario: Number(origem.valorUnitario),
    desconto: centavos(Number(origem.desconto) * fator),
    frete: centavos(Number(origem.frete) * fator),
    fator,
    codigoRegimeTributario: params.codigoRegimeTributario,
    ambiente: params.ambiente,
    dataEmissao: params.dataEmissao,
    informacaoAdicional: "Devolução de venda",
    produtoCodigo: params.produtoCodigo,
    finalidade: "4",
    ibs: params.ibs,
  });
}

/**
 * Preço unitário do complemento: o valor dividido pela quantidade precisa voltar
 * ao valor exato (vProd = vUnCom × qCom), senão a nota sairia com outro total.
 */
export function precoUnitarioComplemento(valorComplementar: number, quantidade: number) {
  const complemento = centavos(valorComplementar);
  if (!(complemento > 0) || !(Number(quantidade) > 0)) return null;
  const valorUnitario = Number(fixo(div(dec(complemento), dec(quantidade)), 8));
  return Math.abs(centavos(Number(quantidade) * valorUnitario) - complemento) > 0.001 ? null : valorUnitario;
}

/**
 * Item da NF-e complementar (Ato Conjunto RFB/CGIBS 12/2026, art. 5º, I):
 * acréscimo do valor da operação por erro ou ajuste de preço ou de quantidade.
 * Mesmo CFOP e tributação da nota original. Sem quantidadeComplementar, repete a
 * quantidade original (complemento de preço); com ela, a quantidade é a que faltou
 * faturar. O preço unitário é o complemento dividido pela quantidade.
 * A base de IBS/CBS acompanha a proporção do complemento sobre o item original.
 */
export function montarItemComplementar(params: {
  origem: OrigemItemNotaPropria;
  valorComplementar: number;
  quantidadeComplementar?: number | null;
  produtoCodigo: string;
  codigoRegimeTributario: CodigoRegimeTributario;
  ambiente: AmbienteGeranet;
  dataEmissao: Date | string;
  ibs?: IbsGrupoFiscal | null;
}) {
  const { origem } = params;
  const complemento = centavos(params.valorComplementar);
  const quantidadeInformada = params.quantidadeComplementar == null ? null : Number(params.quantidadeComplementar);
  if (quantidadeInformada !== null && !(quantidadeInformada > 0)) {
    return { pendencias: [`A quantidade complementar do item ${origem.numeroItem} precisa ser maior que zero.`] };
  }
  const quantidade = quantidadeInformada ?? Number(origem.quantidade);
  const liquidoOriginal = Number(origem.valorTotal) - Number(origem.desconto);
  if (!(complemento > 0)) {
    return { pendencias: [`Informe um valor complementar maior que zero para o item ${origem.numeroItem}.`] };
  }
  if (!(Number(origem.quantidade) > 0) || !(liquidoOriginal > 0)) {
    return { pendencias: [`O item ${origem.numeroItem} da nota original não tem quantidade ou valor para complementar.`] };
  }
  const valorUnitario = precoUnitarioComplemento(complemento, quantidade);
  if (valorUnitario === null) {
    return {
      pendencias: [
        `O complemento de ${complemento.toFixed(2)} não se divide exatamente pela quantidade ${quantidade} do item ${origem.numeroItem}.`,
      ],
    };
  }
  return montarItemEspelhado({
    origem,
    cfop: origem.cfop,
    quantidade,
    valorUnitario,
    desconto: 0,
    frete: 0,
    fator: complemento / liquidoOriginal,
    codigoRegimeTributario: params.codigoRegimeTributario,
    ambiente: params.ambiente,
    dataEmissao: params.dataEmissao,
    informacaoAdicional: quantidadeInformada === null ? "Complemento de valor" : "Complemento de quantidade",
    produtoCodigo: params.produtoCodigo,
    finalidade: "2",
    ibs: params.ibs,
  });
}

/** Quantidade gravada no item da complementar; ausente = complemento de preço. */
export function quantidadeComplementarDoSnapshot(snapshot: unknown): number | null {
  const bruto = (snapshot as { quantidade_complementar?: unknown } | null)?.quantidade_complementar;
  if (bruto == null || String(bruto).trim() === "") return null;
  const n = Number(bruto);
  return Number.isFinite(n) ? n : null;
}

/** Registro da decisão fiscal (o que foi espelhado), no mesmo formato do motor. */
export function resultadoEspelhado(indice: number, produtoId: string | null, item: ItemGeranet): ResultadoItemTributacao {
  return {
    indice,
    produtoId,
    ok: true,
    operacao: "interna",
    cfop: item.cfop,
    tributacao: {
      ncm: item.ncmProduto,
      cest: item.cest || null,
      origem_produto: item.origemProduto,
      icms_cst_csosn: item.icmsCst ?? item.icmsCsosn ?? null,
      pis_cst: item.pisCst ?? null,
      pis_aliquota: item.pisAliquota ?? null,
      cofins_cst: item.cofinsCst ?? null,
      cofins_aliquota: item.cofinsAliquota ?? null,
      cst_ibscbs: (item as { cstIbscbs?: string }).cstIbscbs ?? null,
      classificacao_ibscbs: (item as { cClassTribIbscbs?: string }).cClassTribIbscbs ?? null,
    } as unknown as ResultadoItemTributacao["tributacao"],
    origemCampos: {},
    regrasAplicadas: [],
    erros: [],
    avisos: ["Tributação espelhada da nota original."],
    calculo: null,
    reforma: null,
  };
}

/** Texto de infCpl com a nota referenciada. */
export function textoReferenciaNotaOriginal(params: {
  finalidade: "2" | "4";
  chaveAcesso: string;
  modelo: string;
}) {
  const documento = params.modelo === "65" ? "NFC-e" : "NF-e";
  const acao = params.finalidade === "4" ? "Devolução referente à" : "Complemento referente à";
  return `${acao} ${documento} ${somenteDigitos(params.chaveAcesso)}.`;
}
