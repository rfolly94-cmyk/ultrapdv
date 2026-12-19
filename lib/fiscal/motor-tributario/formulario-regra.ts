import { CODIGOS_ST_RETENCAO } from "./calculo/calcular-item";
import { CAMPOS_RESULTADO_MATRIZ, type CampoResultadoMatriz } from "./tipos";

/**
 * Formulário da regra da matriz tributária (tela por empresa).
 *
 * Função pura, usada pela tela (campos condicionais) e pela server action
 * (validação). Valida o mesmo que as constraints do banco, mais coerência
 * entre regime e código: o banco é a última barreira, não a única.
 * Nenhum valor é preenchido por padrão: campo vazio = mantém a regra base.
 */

export type TipoCampo = "codigo" | "percentual" | "valor" | "booleano" | "opcao" | "texto";

export type SecaoCampo = "resultado" | "icms" | "st" | "fcp" | "beneficio" | "pis_cofins" | "ipi" | "reforma";

export type DefinicaoCampo = {
  campo: CampoResultadoMatriz;
  rotulo: string;
  secao: SecaoCampo;
  tipo: TipoCampo;
  formato?: RegExp;
  opcoes?: readonly { valor: string; rotulo: string }[];
  ajuda?: string;
};

export type ContextoVisibilidade = {
  /** CRT do critério da regra; nulo = vale para qualquer regime. */
  crt: number | null;
  /** CST/CSOSN do resultado da regra (vazio = da regra base). */
  codigoIcms: string;
  pisCst: string;
};

const SIM_NAO = [
  { valor: "true", rotulo: "Sim" },
  { valor: "false", rotulo: "Não" },
] as const;

export const DEFINICOES_CAMPOS_REGRA: readonly DefinicaoCampo[] = [
  { campo: "cfop", rotulo: "CFOP", secao: "resultado", tipo: "codigo", formato: /^[1-7]\d{3}$/ },
  {
    campo: "icms_cst_csosn",
    rotulo: "CST / CSOSN do ICMS",
    secao: "icms",
    tipo: "codigo",
    formato: /^\d{2,3}$/,
    ajuda: "CST (2 dígitos) no Regime Normal; CSOSN (3 dígitos) no Simples e no MEI.",
  },
  {
    campo: "icms_modalidade_bc",
    rotulo: "Modalidade da BC do ICMS",
    secao: "icms",
    tipo: "opcao",
    opcoes: [{ valor: "3", rotulo: "3 - Valor da operação" }],
    ajuda: "Só a modalidade 3 é calculada pelo motor; as demais são recusadas.",
  },
  { campo: "icms_aliquota", rotulo: "Alíquota do ICMS (%)", secao: "icms", tipo: "percentual" },
  { campo: "icms_percentual_reducao_bc", rotulo: "Redução da BC do ICMS (%)", secao: "icms", tipo: "percentual" },
  { campo: "icms_percentual_diferimento", rotulo: "Diferimento (%)", secao: "icms", tipo: "percentual" },
  { campo: "icms_motivo_desoneracao", rotulo: "Motivo da desoneração", secao: "beneficio", tipo: "codigo", formato: /^\d{1,2}$/ },
  {
    campo: "icms_desoneracao_metodo",
    rotulo: "Cálculo da desoneração",
    secao: "beneficio",
    tipo: "opcao",
    opcoes: [
      { valor: "por_fora", rotulo: "Por fora (BC × alíquota − ICMS destacado)" },
      { valor: "por_dentro", rotulo: "Por dentro (gross-up)" },
    ],
    ajuda: "O método é definido pela legislação da UF; confirme com a contabilidade.",
  },
  { campo: "icms_deduz_desoneracao", rotulo: "Deduz a desoneração do total da nota", secao: "beneficio", tipo: "booleano", opcoes: SIM_NAO },
  {
    campo: "icms_codigo_beneficio",
    rotulo: "Código de benefício fiscal (cBenef)",
    secao: "beneficio",
    tipo: "codigo",
    formato: /^[A-Z]{2}[A-Z0-9]{6}$/,
  },
  { campo: "fcp_aliquota", rotulo: "FCP (%)", secao: "fcp", tipo: "percentual" },
  {
    campo: "icms_st_modalidade_bc",
    rotulo: "Modalidade da BC do ICMS-ST",
    secao: "st",
    tipo: "opcao",
    opcoes: [
      { valor: "4", rotulo: "4 - Margem de valor agregado (MVA)" },
      { valor: "5", rotulo: "5 - Pauta" },
      { valor: "6", rotulo: "6 - Valor da operação" },
    ],
  },
  { campo: "icms_st_mva", rotulo: "MVA original (%)", secao: "st", tipo: "valor" },
  { campo: "icms_st_ajustar_mva", rotulo: "Ajustar MVA na operação interestadual", secao: "st", tipo: "booleano", opcoes: SIM_NAO },
  { campo: "icms_st_valor_pauta", rotulo: "Valor de pauta por unidade (R$)", secao: "st", tipo: "valor" },
  { campo: "icms_st_aliquota", rotulo: "Alíquota interna do ICMS-ST (%)", secao: "st", tipo: "percentual" },
  { campo: "icms_st_percentual_reducao_bc", rotulo: "Redução da BC do ICMS-ST (%)", secao: "st", tipo: "percentual" },
  { campo: "fcp_st_aliquota", rotulo: "FCP-ST (%)", secao: "st", tipo: "percentual" },
  { campo: "credito_sn_aliquota", rotulo: "Alíquota do crédito do Simples (pCredSN %)", secao: "icms", tipo: "percentual" },
  { campo: "icms_monofasico_ad_rem", rotulo: "Alíquota ad rem do ICMS monofásico (R$/unid.)", secao: "icms", tipo: "valor" },
  { campo: "pis_cst", rotulo: "CST do PIS", secao: "pis_cofins", tipo: "codigo", formato: /^\d{2}$/ },
  { campo: "pis_aliquota", rotulo: "Alíquota do PIS (%)", secao: "pis_cofins", tipo: "percentual" },
  { campo: "cofins_cst", rotulo: "CST da COFINS", secao: "pis_cofins", tipo: "codigo", formato: /^\d{2}$/ },
  { campo: "cofins_aliquota", rotulo: "Alíquota da COFINS (%)", secao: "pis_cofins", tipo: "percentual" },
  {
    campo: "pis_cofins_excluir_icms_base",
    rotulo: "Excluir o ICMS da base de PIS/COFINS",
    secao: "pis_cofins",
    tipo: "booleano",
    opcoes: SIM_NAO,
  },
  { campo: "ipi_cst", rotulo: "CST do IPI", secao: "ipi", tipo: "codigo", formato: /^\d{2}$/ },
  { campo: "ipi_aliquota", rotulo: "Alíquota do IPI (%)", secao: "ipi", tipo: "percentual" },
  { campo: "cst_ibscbs", rotulo: "CST de IBS/CBS", secao: "reforma", tipo: "codigo", formato: /^\d{3}$/ },
  { campo: "classificacao_ibscbs", rotulo: "cClassTrib", secao: "reforma", tipo: "codigo", formato: /^\d{6}$/ },
  { campo: "aliquota_ibs_uf", rotulo: "Alíquota do IBS UF (%)", secao: "reforma", tipo: "percentual" },
  { campo: "aliquota_ibs_municipio", rotulo: "Alíquota do IBS municipal (%)", secao: "reforma", tipo: "percentual" },
  { campo: "aliquota_cbs", rotulo: "Alíquota da CBS (%)", secao: "reforma", tipo: "percentual" },
  { campo: "percentual_reducao_ibs_uf", rotulo: "Redução do IBS UF (%)", secao: "reforma", tipo: "percentual" },
  { campo: "percentual_reducao_ibs_municipio", rotulo: "Redução do IBS municipal (%)", secao: "reforma", tipo: "percentual" },
  { campo: "percentual_reducao_cbs", rotulo: "Redução da CBS (%)", secao: "reforma", tipo: "percentual" },
  {
    campo: "c_ativ_sn",
    rotulo: "Atividade no Simples (cAtivSN)",
    secao: "reforma",
    tipo: "opcao",
    opcoes: [
      { valor: "01", rotulo: "01" },
      { valor: "02", rotulo: "02" },
      { valor: "03", rotulo: "03" },
      { valor: "04", rotulo: "04" },
      { valor: "90", rotulo: "90" },
    ],
    ajuda: "Enum da OpenAPI Geranet. Confirme o código da atividade com a contabilidade.",
  },
  { campo: "ibs_sn_aliquota", rotulo: "Alíquota do IBS no Simples (pIBSSN %)", secao: "reforma", tipo: "percentual" },
  { campo: "cbs_sn_aliquota", rotulo: "Alíquota da CBS no Simples (pCBSSN %)", secao: "reforma", tipo: "percentual" },
  {
    campo: "imposto_seletivo_aplicavel",
    rotulo: "Sujeito ao Imposto Seletivo",
    secao: "reforma",
    tipo: "booleano",
    opcoes: SIM_NAO,
    ajuda: "A API da Geranet ainda não tem o grupo IS: marcar Sim bloqueia a emissão.",
  },
  {
    campo: "ibscbs_percentual_diferimento",
    rotulo: "Diferimento de IBS/CBS (%)",
    secao: "reforma",
    tipo: "percentual",
    ajuda: "Ainda não homologado no motor: preencher bloqueia a emissão.",
  },
  {
    campo: "ibscbs_credito_presumido_codigo",
    rotulo: "Crédito presumido de IBS/CBS (código)",
    secao: "reforma",
    tipo: "codigo",
    formato: /^\d{1,3}$/,
    ajuda: "Ainda não homologado no motor: preencher bloqueia a emissão.",
  },
  { campo: "informacao_adicional", rotulo: "Informação adicional do item", secao: "resultado", tipo: "texto" },
];

const CODIGOS_ST = new Set([...CODIGOS_ST_RETENCAO, "90", "900"]);
const CODIGOS_REDUCAO = new Set(["20", "70", "90", "900"]);
const SIMPLES = new Set([1, 2, 4]);

/** O campo faz sentido para o regime e o código escolhidos? */
export function campoVisivel(campo: CampoResultadoMatriz, ctx: ContextoVisibilidade): boolean {
  const codigo = ctx.codigoIcms.trim();
  const crt = ctx.crt;
  const simples = crt !== null && SIMPLES.has(crt);
  const normal = crt === 3;
  switch (campo) {
    case "credito_sn_aliquota":
      return !normal && (codigo === "" || ["101", "201", "900"].includes(codigo));
    case "icms_percentual_reducao_bc":
      return codigo === "" || CODIGOS_REDUCAO.has(codigo);
    case "icms_percentual_diferimento":
      return !simples && (codigo === "" || codigo === "51");
    case "icms_monofasico_ad_rem":
      return !simples && (codigo === "" || codigo === "61");
    case "icms_motivo_desoneracao":
    case "icms_desoneracao_metodo":
    case "icms_deduz_desoneracao":
      return !simples && (codigo === "" || ["20", "30", "40", "41", "50", "70", "90"].includes(codigo));
    case "icms_st_modalidade_bc":
    case "icms_st_mva":
    case "icms_st_ajustar_mva":
    case "icms_st_valor_pauta":
    case "icms_st_aliquota":
    case "icms_st_percentual_reducao_bc":
    case "fcp_st_aliquota":
      return codigo === "" || CODIGOS_ST.has(codigo);
    case "pis_aliquota":
    case "cofins_aliquota":
      return !["04", "05", "06", "07", "08", "09"].includes(ctx.pisCst.trim());
    case "c_ativ_sn":
    case "ibs_sn_aliquota":
    case "cbs_sn_aliquota":
      return !normal;
    default:
      return true;
  }
}

export const CAMPOS_CRITERIO_REGRA = [
  "crt",
  "grupo_fiscal_id",
  "produto_id",
  "ncm_prefixo",
  "cest",
  "origem_produto",
  "natureza_operacao_id",
  "modelo",
  "finalidade",
  "operacao",
  "uf_destino",
  "codigo_municipio_destino",
  "tipo_destinatario",
  "consumidor_final",
] as const;

const UFS = new Set(
  "AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO".split(" ")
);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATA = /^\d{4}-\d{2}-\d{2}$/;

export type RegraFormularioValidada = Record<string, string | number | boolean | null>;

function numero(texto: string): number | null {
  const limpo = texto.trim().replace(/\s/g, "");
  if (!limpo) return null;
  const normalizado = limpo.includes(",") ? limpo.replace(/\./g, "").replace(",", ".") : limpo;
  if (!/^-?\d+(\.\d+)?$/.test(normalizado)) return Number.NaN;
  return Number(normalizado);
}

function dataValida(valor: string) {
  if (!DATA.test(valor)) return false;
  const d = new Date(`${valor}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === valor;
}

/**
 * Valida o formulário e devolve a linha para gravar (sem empresa_id: o
 * servidor acrescenta o da sessão). Campos ocultos para o regime/código são
 * descartados, para não gravar parâmetro que o cálculo ignoraria.
 */
export function validarFormularioRegra(
  entrada: Record<string, string | undefined>
): { ok: true; dados: RegraFormularioValidada; avisos: string[] } | { ok: false; erros: string[] } {
  const erros: string[] = [];
  const avisos: string[] = [];
  const v = (nome: string) => String(entrada[nome] ?? "").trim();
  const dados: RegraFormularioValidada = {};

  const nome = v("nome");
  if (nome.length < 1 || nome.length > 120) erros.push("Informe o nome da regra (até 120 caracteres).");
  dados.nome = nome;
  dados.descricao = v("descricao").slice(0, 500) || null;

  // Critérios
  const crtTexto = v("crt");
  const crt = crtTexto ? Number(crtTexto) : null;
  if (crt !== null && ![1, 2, 3, 4].includes(crt)) erros.push("CRT inválido.");
  dados.crt = crt;
  for (const campo of ["grupo_fiscal_id", "produto_id", "natureza_operacao_id"] as const) {
    const valor = v(campo);
    if (valor && !UUID.test(valor)) erros.push(`Seleção inválida em ${campo.replace(/_/g, " ")}.`);
    dados[campo] = valor || null;
  }
  const ncm = v("ncm_prefixo").replace(/\./g, "");
  if (ncm && !/^\d{2,8}$/.test(ncm)) erros.push("Prefixo de NCM deve ter de 2 a 8 dígitos.");
  dados.ncm_prefixo = ncm || null;
  const cest = v("cest").replace(/\./g, "");
  if (cest && !/^\d{7}$/.test(cest)) erros.push("CEST deve ter 7 dígitos.");
  dados.cest = cest || null;
  const origem = v("origem_produto");
  if (origem && !/^[0-8]$/.test(origem)) erros.push("Origem do produto inválida (0 a 8).");
  dados.origem_produto = origem || null;
  const modelo = v("modelo");
  if (modelo && !["55", "65"].includes(modelo)) erros.push("Modelo inválido.");
  dados.modelo = modelo || null;
  const finalidade = v("finalidade");
  if (finalidade && !["1", "2", "3", "4", "5", "6"].includes(finalidade)) erros.push("Finalidade inválida.");
  dados.finalidade = finalidade || null;
  const operacao = v("operacao");
  if (operacao && !["interna", "interestadual", "exterior"].includes(operacao)) erros.push("Operação inválida.");
  dados.operacao = operacao || null;
  const uf = v("uf_destino").toUpperCase();
  if (uf && !UFS.has(uf)) erros.push("UF de destino inválida.");
  dados.uf_destino = uf || null;
  const municipio = v("codigo_municipio_destino");
  if (municipio && !/^\d{7}$/.test(municipio)) erros.push("Código IBGE do município deve ter 7 dígitos.");
  dados.codigo_municipio_destino = municipio || null;
  const tipoDest = v("tipo_destinatario");
  if (tipoDest && !["contribuinte", "isento", "nao_contribuinte"].includes(tipoDest)) {
    erros.push("Tipo de destinatário inválido.");
  }
  dados.tipo_destinatario = tipoDest || null;
  const consumidor = v("consumidor_final");
  dados.consumidor_final = consumidor === "true" ? true : consumidor === "false" ? false : null;

  const inicio = v("vigencia_inicio");
  const fim = v("vigencia_fim");
  if (!dataValida(inicio)) erros.push("Início de vigência obrigatório (AAAA-MM-DD).");
  if (fim && (!dataValida(fim) || fim < inicio)) erros.push("Fim de vigência inválido ou anterior ao início.");
  dados.vigencia_inicio = inicio;
  dados.vigencia_fim = fim || null;

  // Resultado
  const codigoIcms = v("icms_cst_csosn");
  if (codigoIcms) {
    if (crt === 3 && codigoIcms.length !== 2) erros.push("No Regime Normal (CRT 3) use CST de 2 dígitos.");
    if (crt !== null && crt !== 3 && codigoIcms.length !== 3) erros.push("No Simples/MEI use CSOSN de 3 dígitos.");
  }
  const ctx: ContextoVisibilidade = { crt, codigoIcms, pisCst: v("pis_cst") };

  let resultados = 0;
  for (const def of DEFINICOES_CAMPOS_REGRA) {
    const bruto = v(def.campo);
    if (!bruto) {
      dados[def.campo] = null;
      continue;
    }
    if (!campoVisivel(def.campo, ctx)) {
      avisos.push(`"${def.rotulo}" não se aplica a este regime/código e foi descartado.`);
      dados[def.campo] = null;
      continue;
    }
    let valor: string | number | boolean | null = null;
    if (def.tipo === "percentual" || def.tipo === "valor") {
      const n = numero(bruto);
      if (n === null || Number.isNaN(n)) {
        erros.push(`${def.rotulo}: número inválido.`);
        continue;
      }
      if (n < 0 || (def.tipo === "percentual" && n > 100)) {
        erros.push(`${def.rotulo}: fora do intervalo permitido.`);
        continue;
      }
      valor = n;
    } else if (def.tipo === "booleano") {
      if (bruto !== "true" && bruto !== "false") {
        erros.push(`${def.rotulo}: escolha Sim ou Não.`);
        continue;
      }
      valor = bruto === "true";
    } else if (def.tipo === "opcao") {
      if (!def.opcoes?.some((o) => o.valor === bruto)) {
        erros.push(`${def.rotulo}: opção inválida.`);
        continue;
      }
      valor = bruto;
    } else if (def.tipo === "codigo") {
      const codigo = def.campo === "icms_codigo_beneficio" ? bruto.toUpperCase() : bruto;
      if (def.formato && !def.formato.test(codigo)) {
        erros.push(`${def.rotulo}: formato inválido.`);
        continue;
      }
      valor = codigo;
    } else {
      valor = bruto.slice(0, 500);
    }
    dados[def.campo] = valor;
    resultados++;
  }

  if (resultados === 0) erros.push("Defina ao menos um resultado (código, alíquota ou parâmetro).");
  if ((dados.icms_motivo_desoneracao === null) !== (dados.icms_desoneracao_metodo === null)) {
    erros.push("Desoneração exige motivo e método de cálculo juntos.");
  }
  if (dados.icms_st_modalidade_bc === "4" && dados.icms_st_mva === null) {
    erros.push("ST por MVA (modalidade 4) exige a MVA.");
  }
  if (dados.icms_st_modalidade_bc === "5" && dados.icms_st_valor_pauta === null) {
    erros.push("ST por pauta (modalidade 5) exige o valor de pauta.");
  }
  if (dados.imposto_seletivo_aplicavel === true) {
    avisos.push("Imposto Seletivo marcado: a emissão dos itens desta regra ficará bloqueada até a Geranet oferecer o grupo IS.");
  }

  // Garantia: nenhuma chave fora das colunas conhecidas.
  const permitidas = new Set<string>([
    "nome",
    "descricao",
    "vigencia_inicio",
    "vigencia_fim",
    ...CAMPOS_CRITERIO_REGRA,
    ...CAMPOS_RESULTADO_MATRIZ,
  ]);
  for (const chave of Object.keys(dados)) if (!permitidas.has(chave)) delete dados[chave];

  return erros.length > 0 ? { ok: false, erros } : { ok: true, dados, avisos };
}
