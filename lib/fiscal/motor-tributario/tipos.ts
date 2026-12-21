import type { SnapshotTributarioItemVenda } from "@/lib/fiscal/snapshot-tributario-venda";

export type Crt = 1 | 2 | 3 | 4;
export type ModeloFiscal = "55" | "65";
export type Finalidade = "1" | "2" | "3" | "4" | "5" | "6";
export type OperacaoDestino = "interna" | "interestadual" | "exterior";
export type TipoDestinatario = "contribuinte" | "isento" | "nao_contribuinte";

/** Contexto da operação: sempre de UMA empresa, resolvido no servidor. */
export type ContextoOperacaoFiscal = {
  empresaId: string;
  crt: Crt;
  ufEmitente: string;
  modelo: ModeloFiscal;
  /** 1 = saída, 0 = entrada. */
  tipoNota: "0" | "1";
  finalidade: Finalidade;
  naturezaOperacaoId?: string | null;
  /** AAAA-MM-DD (data local da emissão). */
  dataEmissao: string;
  /** Emissão da nota referenciada (devolução/complementar), quando conhecida. */
  dataReferencia?: string | null;
  ambiente: "1" | "2";
  /** emit/tpRegimeIBSCBS (NT 2026.005), quando a empresa o define. */
  tpRegimeIbscbs?: string | null;
  /** Perfil industrial/equiparado perante o IPI (NF-e destaca IPI do grupo). */
  ipiIndustrial?: boolean;
  destinatario: {
    uf?: string | null;
    codigoMunicipio?: string | null;
    /** indIEDest: 1 contribuinte, 2 isento, 9 não contribuinte. */
    indicadorIe?: "1" | "2" | "9" | null;
    consumidorFinal: boolean;
  };
};

/**
 * Item a tributar. `base` é a regra base: o snapshot congelado na venda
 * ou, sem snapshot, o grupo fiscal do produto convertido no mesmo formato.
 */
export type ItemOperacaoFiscal = {
  indice: number;
  produtoId?: string | null;
  descricao?: string | null;
  base: SnapshotTributarioItemVenda | null;
  /** Valores da operação; sem eles o cálculo usa 1 × R$ 100,00 só para validar parâmetros. */
  quantidade?: number | string | null;
  valorUnitario?: number | string | null;
  desconto?: number | string | null;
  frete?: number | string | null;
  seguro?: number | string | null;
  outro?: number | string | null;
};

/** Regra da matriz (espelho de public.fiscal_matriz_regras). */
export type RegraMatrizTributaria = {
  id: string;
  empresa_id: string;
  nome: string;
  ativo: boolean;
  versao: number;
  crt?: number | null;
  grupo_fiscal_id?: string | null;
  produto_id?: string | null;
  ncm_prefixo?: string | null;
  cest?: string | null;
  origem_produto?: string | null;
  natureza_operacao_id?: string | null;
  modelo?: string | null;
  finalidade?: string | null;
  operacao?: string | null;
  uf_destino?: string | null;
  codigo_municipio_destino?: string | null;
  tipo_destinatario?: string | null;
  consumidor_final?: boolean | null;
  vigencia_inicio: string;
  vigencia_fim?: string | null;
} & Partial<Record<CampoResultadoMatriz, string | number | boolean | null>>;

export const CAMPOS_RESULTADO_MATRIZ = [
  "cfop",
  "icms_cst_csosn",
  "icms_modalidade_bc",
  "icms_aliquota",
  "icms_percentual_reducao_bc",
  "icms_codigo_beneficio",
  "icms_percentual_diferimento",
  "icms_motivo_desoneracao",
  "fcp_aliquota",
  "icms_st_modalidade_bc",
  "icms_st_mva",
  "icms_st_aliquota",
  "icms_st_percentual_reducao_bc",
  "fcp_st_aliquota",
  "pis_cst",
  "pis_aliquota",
  "cofins_cst",
  "cofins_aliquota",
  "ipi_cst",
  "ipi_aliquota",
  "cst_ibscbs",
  "classificacao_ibscbs",
  "informacao_adicional",
  // Fase 2: parâmetros de cálculo
  "icms_desoneracao_metodo",
  "icms_deduz_desoneracao",
  "icms_st_ajustar_mva",
  "icms_st_valor_pauta",
  "credito_sn_aliquota",
  "icms_monofasico_ad_rem",
  "pis_cofins_excluir_icms_base",
  // Fase 4: Reforma Tributária
  "aliquota_ibs_uf",
  "aliquota_ibs_municipio",
  "aliquota_cbs",
  "percentual_reducao_ibs_uf",
  "percentual_reducao_ibs_municipio",
  "percentual_reducao_cbs",
  "c_ativ_sn",
  "ibs_sn_aliquota",
  "cbs_sn_aliquota",
  "imposto_seletivo_aplicavel",
  "ibscbs_percentual_diferimento",
  "ibscbs_credito_presumido_codigo",
] as const;

export type CampoResultadoMatriz = (typeof CAMPOS_RESULTADO_MATRIZ)[number];

/** Campos que a matriz acrescenta ao snapshot (ainda sem coluna no grupo fiscal). */
export type CamposTributariosExtras = {
  icms_codigo_beneficio: string | null;
  icms_percentual_diferimento: number | string | null;
  icms_motivo_desoneracao: string | null;
  icms_st_modalidade_bc: string | null;
  icms_st_mva: number | string | null;
  icms_st_aliquota: number | string | null;
  icms_st_percentual_reducao_bc: number | string | null;
  fcp_st_aliquota: number | string | null;
  informacao_adicional: string | null;
  icms_desoneracao_metodo: string | null;
  icms_deduz_desoneracao: boolean | null;
  icms_st_ajustar_mva: boolean | null;
  icms_st_valor_pauta: number | string | null;
  credito_sn_aliquota: number | string | null;
  icms_monofasico_ad_rem: number | string | null;
  pis_cofins_excluir_icms_base: boolean | null;
  c_ativ_sn: string | null;
  ibs_sn_aliquota: number | string | null;
  cbs_sn_aliquota: number | string | null;
  imposto_seletivo_aplicavel: boolean | null;
  ibscbs_percentual_diferimento: number | string | null;
  ibscbs_credito_presumido_codigo: string | null;
};

export type TributacaoResolvida = SnapshotTributarioItemVenda & CamposTributariosExtras;

export type RegraAplicada = {
  id: string;
  versao: number;
  nome: string;
  especificidade: number;
  campos: CampoResultadoMatriz[];
};

export type ResultadoItemTributacao = {
  indice: number;
  produtoId: string | null;
  ok: boolean;
  operacao: OperacaoDestino;
  cfop: string | null;
  tributacao: TributacaoResolvida | null;
  /** Origem de cada campo: grupo fiscal (base) ou id da regra. */
  origemCampos: Partial<Record<CampoResultadoMatriz, "base" | string>>;
  regrasAplicadas: RegraAplicada[];
  erros: string[];
  avisos: string[];
  /** Cálculo (decimal) do item; null quando a tributação não foi resolvida. */
  calculo: import("./calculo/calcular-item").CalculoItem | null;
  /** Campos da Reforma (IBS/CBS ou gTribSN) que seriam enviados. */
  reforma: import("@/lib/fiscal/reforma/campos-reforma-item").CamposReformaItem | null;
};

export type ResultadoTributacaoOperacao = {
  ok: boolean;
  operacao: OperacaoDestino;
  itens: ResultadoItemTributacao[];
  /** Erros que não pertencem a um item (contexto inválido, regras de outra empresa). */
  errosGerais: string[];
  /** Versão do algoritmo, gravada junto ao snapshot da emissão. */
  versaoMotor: number;
};
