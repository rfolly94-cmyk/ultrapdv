import { gtinParaNotaFiscal } from "@/lib/fiscal/gtin";
import {
  impostoXmlDoSnapshot,
  parseTributosOriginaisNfe,
} from "@/lib/fiscal/entrada/parse-xml-nfe";
import {
  resolverIcmsDevolucaoFornecedor,
  valoresProporcionaisDevolucao,
} from "@/lib/fiscal/entrada/resolver-icms-devolucao-fornecedor";
import { calcularTotaisItemGeranet } from "@/lib/fiscal/geranet/montar-item";
import { resolverCamposIcmsItemGeranet } from "@/lib/fiscal/geranet/resolver-icms-geranet";
import {
  resolverPoliticaIbscbs,
  type AmbienteGeranet,
  type CodigoRegimeTributario,
} from "@/lib/fiscal/geranet/resolver-politica-ibscbs";
import type { ItemGeranet } from "@/lib/fiscal/geranet/montar-item";
import {
  dec,
  div,
  fixo,
  max,
  mul,
  percentual,
  soma,
  sub,
  ZERO,
  type Decimal,
} from "@/lib/fiscal/motor-tributario/calculo/decimal";
import { dataDaChaveAcesso } from "@/lib/fiscal/reforma/aliquotas-ibscbs";
import { CST_COM_GRUPO_IBSCBS } from "@/lib/fiscal/reforma/base-ibscbs";
import { montarCamposReformaItem, type CamposReformaItem } from "@/lib/fiscal/reforma/campos-reforma-item";
import { pisCofinsOmissivelNaData } from "@/lib/fiscal/reforma/pis-cofins-2027";

import type { IbscbsOriginalNfe } from "./parse-xml-nfe";

export type PendenciaItemDevolucao = {
  itemId: string;
  descricao: string;
  mensagem: string;
};

function texto(valor: unknown) {
  return String(valor ?? "").trim();
}

function somenteDigitos(valor: unknown) {
  return texto(valor).replace(/\D/g, "");
}

function decimal(valor: unknown, casas: number) {
  const n = Number(valor ?? 0);
  if (!Number.isFinite(n) || n < 0) {
    return (0).toFixed(casas);
  }
  return n.toFixed(casas);
}

/**
 * IBS/CBS da devolução = espelho do item da nota referenciada (NT 2026.005,
 * item 2.4): mesmos códigos e alíquotas, com base e valores proporcionais à
 * quantidade devolvida.
 */
export function espelharIbscbsOriginal(
  original: IbscbsOriginalNfe,
  fator: Decimal
): { campos: CamposReformaItem; pendencias: string[] } {
  const pendencias: string[] = [];
  if (!/^\d{3}$/.test(original.cst) || !/^\d{6}$/.test(original.cClassTrib)) {
    pendencias.push("O grupo IBS/CBS da nota original está sem CST ou cClassTrib válidos.");
  }
  if (original.gruposNaoSuportados.length > 0) {
    pendencias.push(
      `A nota original tem IBS/CBS com ${original.gruposNaoSuportados.join(", ")}, que o UltraPDV ainda não reproduz na devolução. Emita esta devolução com apoio da contabilidade.`
    );
  }
  if (pendencias.length > 0) return { campos: {}, pendencias };

  const proporcional = (valor: string) => fixo(mul(dec(valor), fator), 2);
  const aliquota = (valor: string | null) => fixo(dec(valor), 4);
  const reducao = (valor: string | null) => fixo(dec(valor), 2);
  const campos: CamposReformaItem = {
    cstIbscbs: original.cst,
    cClassTribIbscbs: original.cClassTrib,
    ...(/^\d{2}$/.test(original.cAtivSN) ? { cAtivSN: original.cAtivSN } : {}),
  };
  if (CST_COM_GRUPO_IBSCBS.has(original.cst) && original.base !== null) {
    Object.assign(campos, {
      baseCalculoIbscbs: proporcional(original.base),
      aliquotaIbsUf: aliquota(original.ibsUf),
      percentualReducaoIbsUf: reducao(original.reducaoIbsUf),
      aliquotaIbsMun: aliquota(original.ibsMunicipio),
      percentualReducaoIbsMun: reducao(original.reducaoIbsMunicipio),
      aliquotaCbs: aliquota(original.cbs),
      percentualReducaoCbs: reducao(original.reducaoCbs),
      ibscbsManual: "0",
    });
  }
  if (original.simplesCbs) {
    campos.gTribSN = {
      ...(original.simplesIbs
        ? { gIBSSN: { pIBSSN: aliquota(original.simplesIbs.aliquota), vIBSSN: proporcional(original.simplesIbs.valor) } }
        : {}),
      gCBSSN: { pCBSSN: aliquota(original.simplesCbs.aliquota), vCBSSN: proporcional(original.simplesCbs.valor) },
    };
  }
  return { campos, pendencias };
}

export function montarItemDevolucaoFornecedor(params: {
  descricao: string;
  codigo: string;
  ean?: string | null;
  unidade: string;
  ncm: string;
  cest?: string | null;
  cfop: string;
  quantidade: number;
  valorUnitario: number;
  desconto?: number;
  dadosFiscaisOriginal?: unknown;
  regraIcmsDevolucao?: string | null;
  icmsCstCsosnGrupo?: string | null;
  grupoFiscalNome?: string | null;
  grupoFiscalEmpresaId?: string | null;
  produtoEmpresaId?: string | null;
  empresaIdAtiva?: string | null;
  quantidadeOriginal?: number | null;
  codigoRegimeTributario: CodigoRegimeTributario;
  ambiente: AmbienteGeranet;
  dataEmissao: Date | string;
  ibs?: {
    cstIbscbs?: string | null;
    classificacaoIbscbs?: string | null;
    aliquotaIbsUf?: number | string | null;
    aliquotaIbsMunicipio?: number | string | null;
    aliquotaCbs?: number | string | null;
    percentualReducaoIbsUf?: number | string | null;
    percentualReducaoIbsMunicipio?: number | string | null;
    percentualReducaoCbs?: number | string | null;
  } | null;
  documentoFiscalReferenciado?: {
    chaveAcesso: string;
    numeroItem: number;
  } | null;
  /** Chave da nota original, para datar as alíquotas; padrão: a do documento referenciado. */
  chaveReferencia?: string | null;
}): {
  item?: ItemGeranet;
  pendencias: string[];
} {
  const dataReferencia = dataDaChaveAcesso(
    params.documentoFiscalReferenciado?.chaveAcesso || params.chaveReferencia
  );
  const tributos = parseTributosOriginaisNfe(
    impostoXmlDoSnapshot(params.dadosFiscaisOriginal),
    { pisCofinsOmissivel: pisCofinsOmissivelNaData(dataReferencia) }
  );
  const pendencias = [...tributos.pendencias];
  if (!dataReferencia) {
    // A devolução segue a data e a tributação da nota original (PIS/COFINS
    // de 2026 x 2027, alíquotas de IBS/CBS): sem a chave não há como datar.
    pendencias.push("Chave de acesso da nota original ausente ou inválida: a devolução precisa dela para seguir a tributação da nota original.");
  }
  const ncm = somenteDigitos(params.ncm);
  const cfop = somenteDigitos(params.cfop);
  const quantidade = Number(params.quantidade);
  const valorUnitario = Number(params.valorUnitario);

  if (ncm.length !== 8) {
    pendencias.push("NCM da nota original inválido ou ausente.");
  }
  if (!(quantidade > 0)) {
    pendencias.push("Quantidade da devolução deve ser maior que zero.");
  }
  if (!(valorUnitario >= 0)) {
    pendencias.push("Valor unitário original inválido.");
  }
  if (!texto(params.codigo)) {
    pendencias.push("Código do produto UltraPDV ausente.");
  }
  if (!texto(params.descricao)) {
    pendencias.push("Descrição do item ausente.");
  }

  const icms = resolverIcmsDevolucaoFornecedor({
    empresaIdAtiva: params.empresaIdAtiva,
    produtoEmpresaId: params.produtoEmpresaId,
    grupoFiscalEmpresaId: params.grupoFiscalEmpresaId,
    codigoRegimeTributario: params.codigoRegimeTributario,
    ambiente: params.ambiente,
    dataEmissao: params.dataEmissao,
    tributosOriginais: tributos,
    regraIcmsDevolucao: params.regraIcmsDevolucao,
    icmsCstCsosnGrupo: params.icmsCstCsosnGrupo,
    grupoFiscalNome: params.grupoFiscalNome,
    produtoNome: params.descricao,
  });
  if (!icms.ok) {
    pendencias.push(icms.mensagem);
  }

  const quantidadeOriginal = Number(params.quantidadeOriginal ?? 0);
  if (quantidadeOriginal > 0) {
    const proporcional = valoresProporcionaisDevolucao({
      quantidadeOriginal,
      quantidadeDevolucao: quantidade,
      valorUnitario,
      descontoOriginal: params.desconto ?? 0,
    });
    if (!proporcional.ok) {
      pendencias.push(proporcional.mensagem);
    }
  }

  const politica = resolverPoliticaIbscbs({
    codigoRegimeTributario: params.codigoRegimeTributario,
    dataEmissao: params.dataEmissao,
    ambiente: params.ambiente,
  });

  if (pendencias.length > 0 || !icms.ok) {
    return { pendencias };
  }

  const totais = calcularTotaisItemGeranet({
    quantidade,
    valorUnitario,
    desconto: params.desconto ?? 0,
  });

  const cest = somenteDigitos(params.cest);
  const camposIcms = icms.ok
    ? resolverCamposIcmsItemGeranet({
        codigoRegimeTributario: params.codigoRegimeTributario,
        codigoIcms: icms.icmsCst,
      })
    : {};
  const item: ItemGeranet = {
    numeroPedido: "",
    numeroItemPedido: "",
    desconto: (params.desconto ?? 0).toFixed(8),
    frete: "0.00000000",
    seguro: "0.00000000",
    outro: "0.00000000",
    quantidade: quantidade.toFixed(8),
    valorUnitario: valorUnitario.toFixed(8),
    valorTotal: totais.valorBrutoItem.toFixed(2),
    informacaoAdicional: "Devolução ao fornecedor",
    ncmProduto: ncm,
    cest: cest.length === 7 ? cest : "",
    tipoItem: "00",
    eanProduto: gtinParaNotaFiscal(params.ean),
    codigoProduto: texto(params.codigo),
    nomeProduto: texto(params.descricao),
    cfop,
    unidadeMedidaProduto: texto(params.unidade) || "UN",
    origemProduto: icms.ok ? icms.origem : "0",
    ...camposIcms,
    pisCst: tributos.pisCst,
    pisAliquota: tributos.pisCst ? decimal(tributos.pisAliquota, 4) : "",
    cofinsCst: tributos.cofinsCst,
    cofinsAliquota: tributos.cofinsCst ? decimal(tributos.cofinsAliquota, 4) : "",
    federaisRetido: "nao",
    aliquotaInss: "0.0000",
    aliquotaIrrf: "0.0000",
    aliquotaCsll: "0.0000",
  };

  if (politica.incluirIbscbs) {
    const valorOperacao = max(
      ZERO,
      sub(mul(dec(quantidade), dec(valorUnitario)), dec(params.desconto ?? 0))
    );
    const fator = quantidadeOriginal > 0 ? div(dec(quantidade), dec(quantidadeOriginal)) : dec(1);
    let campos: CamposReformaItem | null = null;

    if (tributos.ibscbs) {
      // cAtivSN fica no grupo prod do XML (I17d), fora do imposto.
      const cAtivProduto = (params.dadosFiscaisOriginal as { cAtivSN?: unknown } | null)?.cAtivSN;
      const espelho = espelharIbscbsOriginal(
        { ...tributos.ibscbs, cAtivSN: tributos.ibscbs.cAtivSN || somenteDigitos(cAtivProduto) },
        fator
      );
      if (espelho.pendencias.length > 0) return { pendencias: espelho.pendencias };
      campos = espelho.campos;
    } else if (params.codigoRegimeTributario === 3) {
      // Nota original sem o grupo (ex.: fornecedor do Simples antes de março/2027):
      // usa o grupo fiscal do produto, com as alíquotas da data da nota original.
      const cst = texto(params.ibs?.cstIbscbs);
      const classe = texto(params.ibs?.classificacaoIbscbs);
      if (!cst || !classe) {
        return {
          pendencias: [
            "IBS/CBS obrigatório nesta emissão, mas o grupo fiscal do produto não possui CST/classificação.",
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
        finalidade: "4",
        dataReferencia,
      });
      if (reforma.erros.length > 0) return { pendencias: reforma.erros };
      const fora = mul(
        soma(dec(tributos.valorIcms), dec(tributos.valorFcp), dec(tributos.valorPis), dec(tributos.valorCofins)),
        fator
      );
      campos = {
        ...reforma.campos,
        ...(CST_COM_GRUPO_IBSCBS.has(cst)
          ? { baseCalculoIbscbs: fixo(max(ZERO, sub(valorOperacao, fora)), 2) }
          : {}),
      };
    }
    // Simples devolvendo nota sem o grupo: não há o que espelhar.
    if (campos) {
      const ipi = tributos.ipiCst && tributos.ipiAliquota > 0
        ? percentual(valorOperacao, dec(tributos.ipiAliquota))
        : ZERO;
      Object.assign(item, campos, { valorTotalItemFiscal: fixo(soma(valorOperacao, ipi), 2) });
    }
  }

  if (tributos.ipiCst) {
    item.ipiCst = tributos.ipiCst;
    item.ipiEnquadramento = tributos.ipiEnquadramento || "999";
    if (tributos.ipiAliquota > 0) {
      item.ipiAliquota = decimal(tributos.ipiAliquota, 4);
    }
  }

  const chaveRef = somenteDigitos(params.documentoFiscalReferenciado?.chaveAcesso);
  const numeroItem = Number(params.documentoFiscalReferenciado?.numeroItem ?? 0);
  if (chaveRef.length === 44 && numeroItem > 0) {
    item.documentoFiscalReferenciado = {
      chaveAcesso: chaveRef,
      numeroItem,
    };
  }

  return { item, pendencias: [] };
}
