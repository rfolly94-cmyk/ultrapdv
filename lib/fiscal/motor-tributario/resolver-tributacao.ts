import type { GrupoFiscalGeranetFonte, OperacaoFiscal } from "@/lib/fiscal/geranet/montar-item";
import { resolverCamposIcmsItemGeranet } from "@/lib/fiscal/geranet/resolver-icms-geranet";
import { resolverPoliticaIbscbs } from "@/lib/fiscal/geranet/resolver-politica-ibscbs";
import {
  cfopDoSnapshotTributario,
  grupoGeranetDoSnapshotTributario,
} from "@/lib/fiscal/snapshot-tributario-venda";
import { CST_PIS_COFINS, existeCodigo } from "@/lib/fiscal/tabelas-fiscais";

import { operacaoDaOperacao, selecionarRegras } from "./resolver-regras";
import type {
  CampoResultadoMatriz,
  CamposTributariosExtras,
  ContextoOperacaoFiscal,
  ItemOperacaoFiscal,
  OperacaoDestino,
  RegraMatrizTributaria,
  ResultadoItemTributacao,
  ResultadoTributacaoOperacao,
  TributacaoResolvida,
} from "./tipos";
import { CAMPOS_RESULTADO_MATRIZ } from "./tipos";
import { calcularItem } from "./calculo/calcular-item";
import { completarValoresReforma, montarCamposReformaItem } from "@/lib/fiscal/reforma/campos-reforma-item";
import { avisoImpostoSeletivo } from "@/lib/fiscal/reforma/imposto-seletivo";
import { pisCofinsExtintoNoDocumento, pisCofinsOmissivelNaData } from "@/lib/fiscal/reforma/pis-cofins-2027";
import { vigenciaIbscbsDoCrt } from "@/lib/fiscal/reforma/vigencias-ibscbs";

/**
 * Motor tributário único (NF-e, NFC-e, devolução, operações).
 *
 * Resolve QUAL tributação vale para cada item (regra base do grupo
 * fiscal/snapshot + matriz por empresa), valida a coerência e calcula os
 * tributos (Fase 2, ./calculo) e os campos da Reforma (Fase 4). O mesmo
 * núcleo serve à pré-validação do PDV, ao simulador e à emissão.
 *
 * Função pura: mesma entrada, mesma saída. Sem configuração válida, devolve
 * erro; nunca escolhe código ou alíquota por conta própria.
 */

export const VERSAO_MOTOR_TRIBUTARIO = 2;

const UFS = new Set([
  "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA",
  "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO",
]);

/**
 * Campos definidos pela matriz que o payload Geranet ainda não transmite.
 * Desde a Fase 2 todos os campos da matriz são transmitidos ou calculados;
 * as estruturas sem envio homologado (IS, gDif, crédito presumido) bloqueiam
 * com erro explícito em vez de serem ignoradas.
 */
export const CAMPOS_AINDA_NAO_TRANSMITIDOS: readonly CampoResultadoMatriz[] = [];

const EXTRAS_VAZIOS: CamposTributariosExtras = {
  icms_codigo_beneficio: null,
  icms_percentual_diferimento: null,
  icms_motivo_desoneracao: null,
  icms_st_modalidade_bc: null,
  icms_st_mva: null,
  icms_st_aliquota: null,
  icms_st_percentual_reducao_bc: null,
  fcp_st_aliquota: null,
  informacao_adicional: null,
  icms_desoneracao_metodo: null,
  icms_deduz_desoneracao: null,
  icms_st_ajustar_mva: null,
  icms_st_valor_pauta: null,
  credito_sn_aliquota: null,
  icms_monofasico_ad_rem: null,
  pis_cofins_excluir_icms_base: null,
  c_ativ_sn: null,
  ibs_sn_aliquota: null,
  cbs_sn_aliquota: null,
  imposto_seletivo_aplicavel: null,
  ibscbs_percentual_diferimento: null,
  ibscbs_credito_presumido_codigo: null,
};

function texto(valor: unknown) {
  return String(valor ?? "").trim();
}

function digitos(valor: unknown) {
  return texto(valor).replace(/\D/g, "");
}

function primeiroDigitoCfopEsperado(tipoNota: "0" | "1", operacao: OperacaoDestino) {
  if (tipoNota === "1") {
    return operacao === "interna" ? "5" : operacao === "interestadual" ? "6" : "7";
  }
  return operacao === "interna" ? "1" : operacao === "interestadual" ? "2" : "3";
}

export function validarContextoOperacao(ctx: ContextoOperacaoFiscal) {
  const erros: string[] = [];
  if (!texto(ctx.empresaId)) erros.push("Empresa da operação não identificada.");
  if (![1, 2, 3, 4].includes(ctx.crt)) erros.push("CRT da empresa não configurado.");
  if (!UFS.has(texto(ctx.ufEmitente).toUpperCase())) erros.push("UF do emitente inválida ou não configurada.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(texto(ctx.dataEmissao))) erros.push("Data de emissão inválida.");
  const ufDest = texto(ctx.destinatario.uf).toUpperCase();
  if (ufDest && ufDest !== "EX" && !UFS.has(ufDest)) erros.push("UF do destinatário inválida.");
  if (ctx.modelo === "65") {
    if (operacaoDaOperacao(ctx) !== "interna") {
      erros.push("NFC-e só pode ser emitida em operação interna. Use NF-e para destinatário de outra UF ou do exterior.");
    }
    if (!ctx.destinatario.consumidorFinal) {
      erros.push("NFC-e é exclusiva para consumidor final. Use NF-e para contribuinte.");
    }
  }
  return erros;
}

function aplicarValores(
  base: TributacaoResolvida,
  valores: Partial<Record<CampoResultadoMatriz, string | number | boolean>>
): TributacaoResolvida {
  const resultado = { ...base } as Record<string, unknown>;
  for (const campo of CAMPOS_RESULTADO_MATRIZ) {
    if (campo === "cfop") continue; // tratado à parte (CFOP efetivo)
    if (valores[campo] !== undefined) resultado[campo] = valores[campo];
  }
  return resultado as TributacaoResolvida;
}

/**
 * Simples: entre 01/01/2027 e o início da obrigação, avisa o que ainda falta
 * configurar para o grupo IBS/CBS. Não muda o documento atual.
 */
function avisoPreparoSimples(ctx: ContextoOperacaoFiscal, tributacao: TributacaoResolvida): string | null {
  if (ctx.crt !== 1 && ctx.crt !== 2) return null;
  const inicio = vigenciaIbscbsDoCrt(ctx.crt, undefined, ctx.modelo).inicio;
  if (!inicio || ctx.dataEmissao < "2027-01-01" || ctx.dataEmissao >= inicio) return null;
  const previa = montarCamposReformaItem({
    crt: ctx.crt,
    incluirIbscbs: true,
    tpRegimeIbscbs: ctx.tpRegimeIbscbs,
    config: tributacao,
    dataEmissao: inicio,
  });
  if (previa.erros.length === 0) return null;
  return `a partir de ${inicio.split("-").reverse().join("/")} o IBS/CBS é obrigatório para o Simples e falta configurar: ${previa.erros.join(" ")}`;
}

function resolverItem(
  ctx: ContextoOperacaoFiscal,
  item: ItemOperacaoFiscal,
  regras: readonly RegraMatrizTributaria[],
  operacao: OperacaoDestino
): ResultadoItemTributacao {
  const erros: string[] = [];
  const avisos: string[] = [];
  const rotulo = `Item ${item.indice}${item.descricao ? ` (${item.descricao})` : ""}`;
  const vazio = {
    indice: item.indice,
    produtoId: item.produtoId ?? null,
    operacao,
    origemCampos: {},
    regrasAplicadas: [],
    calculo: null,
    reforma: null,
  };

  if (!item.base) {
    return {
      ...vazio,
      ok: false,
      cfop: null,
      tributacao: null,
      erros: [`${rotulo}: sem grupo fiscal nem snapshot tributário. A emissão não inventa tributos.`],
      avisos,
    };
  }

  const selecao = selecionarRegras(regras, ctx, {
    produtoId: item.produtoId ?? null,
    grupoFiscalId: item.base.grupo_fiscal_id,
    ncm: digitos(item.base.ncm),
    cest: digitos(item.base.cest),
    origemProduto: texto(item.base.origem_produto),
  });
  erros.push(...selecao.conflitos.map((c) => `${rotulo}: ${c}`));

  const tributacao = aplicarValores({ ...EXTRAS_VAZIOS, ...item.base }, selecao.valores);

  // Documento de 2027 em diante sai sem PIS/COFINS, mesmo que o cadastro ou o
  // snapshot da venda ainda os traga. O snapshot gravado não é alterado: a
  // mudança vale só para a tributação resolvida deste documento.
  const semPisCofins = pisCofinsExtintoNoDocumento(ctx);
  if (semPisCofins) {
    tributacao.pis_cst = null;
    tributacao.pis_aliquota = null;
    tributacao.cofins_cst = null;
    tributacao.cofins_aliquota = null;
  }

  let cfop = texto(selecao.valores.cfop);
  if (!cfop && operacao !== "exterior") {
    cfop = cfopDoSnapshotTributario(item.base, operacao as OperacaoFiscal);
  }

  // ---- validações (todas acumuladas, para mostrar tudo de uma vez)
  if (digitos(tributacao.ncm).length !== 8) erros.push(`${rotulo}: NCM ausente ou inválido (8 dígitos).`);
  const cest = digitos(tributacao.cest);
  if (cest && cest.length !== 7) erros.push(`${rotulo}: CEST inválido (7 dígitos).`);
  if (!/^[0-8]$/.test(texto(tributacao.origem_produto))) erros.push(`${rotulo}: origem da mercadoria ausente.`);

  if (!/^\d{4}$/.test(cfop)) {
    erros.push(
      operacao === "exterior"
        ? `${rotulo}: operação com o exterior exige uma regra da matriz com CFOP 7xxx.`
        : `${rotulo}: CFOP não configurado para operação ${operacao}.`
    );
  } else {
    const esperado = primeiroDigitoCfopEsperado(ctx.tipoNota, operacao);
    if (cfop[0] !== esperado) {
      erros.push(
        `${rotulo}: CFOP ${cfop} incompatível com operação ${operacao} de ${ctx.tipoNota === "1" ? "saída" : "entrada"} (esperado ${esperado}xxx).`
      );
    }
  }

  try {
    resolverCamposIcmsItemGeranet({
      codigoRegimeTributario: ctx.crt,
      codigoIcms: tributacao.icms_cst_csosn,
    });
  } catch (error) {
    erros.push(`${rotulo}: ${error instanceof Error ? error.message : "ICMS inválido."}`);
  }

  for (const [campo, nome] of [["pis_cst", "PIS"], ["cofins_cst", "COFINS"]] as const) {
    const cst = digitos(tributacao[campo]);
    if (!cst && pisCofinsOmissivelNaData(ctx.dataEmissao)) continue;
    if (!cst || !existeCodigo(CST_PIS_COFINS, cst)) erros.push(`${rotulo}: CST de ${nome} ausente ou inválido.`);
  }

  // ---- Reforma (Fase 4): vigência por regime/modelo; campos IBS/CBS ou gTribSN
  let reforma: ResultadoItemTributacao["reforma"] = null;
  let modalidadeReforma: ReturnType<typeof montarCamposReformaItem>["modalidade"] = "omitido";
  try {
    const politica = resolverPoliticaIbscbs({
      codigoRegimeTributario: ctx.crt,
      dataEmissao: ctx.dataEmissao,
      ambiente: ctx.ambiente,
      modelo: ctx.modelo,
    });
    if (politica.alerta) avisos.push(`${rotulo}: ${politica.alerta}`);
    const r = montarCamposReformaItem({
      crt: ctx.crt,
      incluirIbscbs: politica.incluirIbscbs,
      tpRegimeIbscbs: ctx.tpRegimeIbscbs,
      config: tributacao,
      dataEmissao: ctx.dataEmissao,
      finalidade: ctx.finalidade,
      dataReferencia: ctx.dataReferencia,
    });
    avisos.push(...r.avisos.map((a) => `${rotulo}: ${a}`));
    if (r.erros.length === 0 && r.aliquotas) {
      // A decisão fiscal registra a alíquota realmente usada nesta data.
      tributacao.aliquota_ibs_uf = r.aliquotas.ibs_uf;
      tributacao.aliquota_ibs_municipio = r.aliquotas.ibs_municipio;
      tributacao.aliquota_cbs = r.aliquotas.cbs;
    }
    const avisoPreparo = politica.incluirIbscbs ? null : avisoPreparoSimples(ctx, tributacao);
    if (avisoPreparo) avisos.push(`${rotulo}: ${avisoPreparo}`);
    const avisoIs = avisoImpostoSeletivo({ ncm: tributacao.ncm, data: ctx.dataEmissao, crt: ctx.crt });
    if (avisoIs) avisos.push(`${rotulo}: ${avisoIs}`);
    if (r.erros.length > 0) {
      erros.push(...r.erros.map((e) => `${rotulo}: ${politica.incluirIbscbs && /CST IBS\/CBS|cClassTrib/.test(e) ? "IBS/CBS obrigatório nesta data. " : ""}${e}`));
    }
    reforma = r.campos;
    modalidadeReforma = r.modalidade;
  } catch (error) {
    erros.push(`${rotulo}: ${error instanceof Error ? error.message : "Vigência do IBS/CBS inválida."}`);
  }

  // ---- cálculo (Fase 2): mesmo núcleo da emissão
  const ipiDestacado = Boolean(ctx.ipiIndustrial && ctx.modelo === "55" && tributacao.ipi_aplicavel);
  const calculo = calcularItem({
    crt: ctx.crt,
    modelo: ctx.modelo,
    operacao,
    consumidorFinal: ctx.destinatario.consumidorFinal,
    destinatarioContribuinte: ctx.destinatario.indicadorIe === "1",
    quantidade: item.quantidade ?? 1,
    valorUnitario: item.valorUnitario ?? 100,
    desconto: item.desconto,
    frete: item.frete,
    seguro: item.seguro,
    outro: item.outro,
    ipiDestacado,
    pisCofinsOmissivel: pisCofinsOmissivelNaData(ctx.dataEmissao),
    tributacao,
  });
  for (const e of calculo.erros) {
    const msg = `${rotulo}: ${e}`;
    if (!erros.includes(msg)) erros.push(msg);
  }

  if (calculo.ok && reforma) {
    reforma = completarValoresReforma({ campos: reforma, modalidade: modalidadeReforma }, calculo);
  }

  const beneficio = texto(tributacao.icms_codigo_beneficio);
  if (beneficio && !/^[A-Z]{2}[A-Z0-9]{6}$/.test(beneficio)) {
    erros.push(`${rotulo}: código de benefício fiscal (cBenef) inválido.`);
  }

  const naoTransmitidos = CAMPOS_AINDA_NAO_TRANSMITIDOS.filter((c) => selecao.valores[c] !== undefined);
  if (naoTransmitidos.length > 0) {
    avisos.push(
      `${rotulo}: a matriz define ${naoTransmitidos.join(", ")}, que ainda não são transmitidos à Geranet (previsto nas Fases 2 e 5).`
    );
  }

  const origemCampos: ResultadoItemTributacao["origemCampos"] = {};
  for (const campo of CAMPOS_RESULTADO_MATRIZ) {
    origemCampos[campo] = selecao.origem[campo] ?? "base";
  }

  return {
    ...vazio,
    ok: erros.length === 0,
    cfop: cfop || null,
    tributacao,
    origemCampos,
    regrasAplicadas: selecao.aplicadas.map((a) => ({
      id: a.regra.id,
      versao: a.regra.versao,
      nome: a.regra.nome,
      especificidade: a.especificidade,
      campos: a.campos,
    })),
    erros,
    avisos,
    calculo,
    reforma,
  };
}

export function resolverTributacaoOperacao(params: {
  contexto: ContextoOperacaoFiscal;
  itens: readonly ItemOperacaoFiscal[];
  regras?: readonly RegraMatrizTributaria[];
}): ResultadoTributacaoOperacao {
  const ctx = params.contexto;
  const regras = params.regras ?? [];
  const errosGerais = validarContextoOperacao(ctx);
  const operacao = operacaoDaOperacao(ctx);

  const estranhas = regras.filter((r) => r.empresa_id !== ctx.empresaId).length;
  if (estranhas > 0) {
    // Defesa em profundidade: o carregador já filtra por empresa.
    errosGerais.push("Foram recebidas regras tributárias de outra empresa. A operação foi bloqueada.");
  }

  if (params.itens.length === 0) errosGerais.push("Operação sem itens.");

  const itens = params.itens.map((item) => resolverItem(ctx, item, regras, operacao));

  return {
    ok: errosGerais.length === 0 && itens.every((i) => i.ok),
    operacao,
    itens,
    errosGerais,
    versaoMotor: VERSAO_MOTOR_TRIBUTARIO,
  };
}

/** Converte o resultado do motor na entrada atual do montador Geranet. */
export function grupoGeranetDoResultado(resultado: ResultadoItemTributacao): GrupoFiscalGeranetFonte {
  if (!resultado.tributacao || !resultado.cfop) {
    throw new Error("Tributação do item não resolvida.");
  }
  const grupo = grupoGeranetDoSnapshotTributario(resultado.tributacao, resultado.cfop);
  // A tributação resolvida (base + matriz) completa vai para o cálculo e a Reforma.
  const resolvida: NonNullable<GrupoFiscalGeranetFonte["tributacaoMotor"]> = resultado.tributacao;
  return { ...grupo, tributacaoMotor: { ...grupo.tributacaoMotor, ...resolvida } };
}

/** Resumo para gravar com a emissão (snapshot da decisão tributária). */
export function resumoDecisaoTributaria(resultado: ResultadoTributacaoOperacao) {
  return {
    versao_motor: resultado.versaoMotor,
    operacao: resultado.operacao,
    itens: resultado.itens.map((item) => ({
      indice: item.indice,
      cfop: item.cfop,
      regras: item.regrasAplicadas.map((r) => ({ id: r.id, versao: r.versao })),
      origem_campos: item.origemCampos,
    })),
  };
}

export function mensagensResultado(resultado: ResultadoTributacaoOperacao) {
  return [...resultado.errosGerais, ...resultado.itens.flatMap((i) => i.erros)];
}
