/**
 * Vigências da Reforma Tributária (IBS/CBS) na NF-e e na NFC-e.
 *
 * Fonte única para "a partir de quando o grupo IBS/CBS passa a ser
 * enviado", por regime (CRT) e modelo. Não há data global: cada linha tem
 * regimes, modelos, início, fonte normativa e grau de confirmação.
 *
 * Regra de segurança: só uma linha com grau "oficial" (texto normativo
 * oficial lido) ativa o grupo automaticamente. Linha "pendente_norma_oficial"
 * não ativa nada: gera alerta para que a data seja confirmada e cadastrada.
 * Linha "nao_se_aplica" registra dispensa oficial (MEI).
 * Nenhuma alíquota vem daqui; valores continuam na configuração da empresa.
 */

export type CrtVigencia = 1 | 2 | 3 | 4;
export type ModeloVigencia = "55" | "65";

export type GrauConfirmacaoFonte =
  /** Texto normativo oficial lido e conferido. Ativa automaticamente. */
  | "oficial"
  /** Obrigação conhecida, mas a data exata não foi conferida em norma oficial. Não ativa. */
  | "pendente_norma_oficial"
  /** Norma oficial dispensa o regime de informar o grupo. Nunca ativa nem alerta. */
  | "nao_se_aplica";

export type VigenciaIbscbs = {
  id: string;
  descricao: string;
  crts: readonly CrtVigencia[];
  modelos: readonly ModeloVigencia[];
  /** AAAA-MM-DD (data de emissão local). `null` enquanto a data não for oficial. */
  inicio: string | null;
  /** Início conhecido só por referência (ex.: ano da LC), para alertas. */
  referenciaAlerta?: string | null;
  fonte: string;
  grauConfirmacao: GrauConfirmacaoFonte;
};

export const VIGENCIAS_IBSCBS: readonly VigenciaIbscbs[] = [
  {
    id: "ibscbs-regime-normal",
    descricao:
      "Regime normal (CRT 3): grupo IBS/CBS enviado desde 2026 (ano de teste, recolhimento dispensado).",
    crts: [3],
    modelos: ["55", "65"],
    inicio: "2026-01-01",
    fonte:
      "LC 214/2025; NT 2025.002-RTC v1.61, “Detalhamento do Cronograma” (CRT 3: valor jurídico a partir de 01/01/2026).",
    grauConfirmacao: "oficial",
  },
  {
    id: "ibscbs-simples-nacional-nfe-nfce",
    descricao:
      "Simples Nacional e excesso de sublimite (CRT 1 e 2): IBS/CBS na NF-e e na NFC-e a partir de 01/03/2027.",
    crts: [1, 2],
    modelos: ["55", "65"],
    inicio: "2027-03-01",
    fonte:
      "Ato Conjunto RFB/CGIBS nº 7/2026 (DOU de 13/11/2026), art. 1º, que deu nova redação ao § 1º, II, do art. 1º do Ato Conjunto RFB/CGIBS nº 4/2026; preenchimento conforme a NT 2026.005 v1.01, item 2.3.",
    grauConfirmacao: "oficial",
  },
  {
    id: "ibscbs-mei-nfe-nfce",
    descricao: "MEI (CRT 4): não informa o grupo IBSCBS.",
    crts: [4],
    modelos: ["55", "65"],
    inicio: null,
    fonte: "NT 2026.005 v1.01, item 2.3: o MEI (CRT = 4) não deve informar o grupo IBSCBS.",
    grauConfirmacao: "nao_se_aplica",
  },
];

function dataValida(valor: string | null | undefined) {
  return typeof valor === "string" && /^\d{4}-\d{2}-\d{2}$/.test(valor);
}

export function vigenciaIbscbsDoCrt(
  crt: CrtVigencia,
  tabela: readonly VigenciaIbscbs[] = VIGENCIAS_IBSCBS,
  modelo: ModeloVigencia = "55"
): VigenciaIbscbs {
  const regras = tabela.filter((regra) => regra.crts.includes(crt) && regra.modelos.includes(modelo));
  if (regras.length !== 1) {
    throw new Error(
      regras.length === 0
        ? `Vigência do IBS/CBS não configurada para o CRT ${crt} (modelo ${modelo}).`
        : `Vigência do IBS/CBS ambígua para o CRT ${crt} (modelo ${modelo}).`
    );
  }
  const regra = regras[0]!;
  if (regra.grauConfirmacao === "oficial" && !dataValida(regra.inicio)) {
    throw new Error(`Vigência oficial do IBS/CBS sem data válida (${regra.id}).`);
  }
  return regra;
}

/** A vigência está ativa na data? Só linhas oficiais ativam. */
export function vigenciaAtiva(regra: VigenciaIbscbs, data: string) {
  return regra.grauConfirmacao === "oficial" && dataValida(regra.inicio) && data >= (regra.inicio as string);
}

/** Alerta quando a obrigação provavelmente já começou, mas a data oficial não foi cadastrada. */
export function alertaVigenciaPendente(regra: VigenciaIbscbs, data: string): string | null {
  if (regra.grauConfirmacao !== "pendente_norma_oficial") return null;
  if (!dataValida(regra.referenciaAlerta) || data < (regra.referenciaAlerta as string)) return null;
  return `O IBS/CBS do CRT ${regra.crts.join("/")} é exigido a partir de 2027 (LC 214/2025, art. 348), mas a data oficial de início ainda não foi conferida e cadastrada no UltraPDV. O grupo IBS/CBS não está sendo enviado; confirme a norma com o contador.`;
}

/** Verifica conflitos: todo CRT e modelo com exatamente uma regra; oficial exige data. */
export function validarTabelaVigenciasIbscbs(tabela: readonly VigenciaIbscbs[] = VIGENCIAS_IBSCBS) {
  const problemas: string[] = [];
  const ids = new Set<string>();
  for (const regra of tabela) {
    if (ids.has(regra.id)) problemas.push(`id repetido: ${regra.id}`);
    ids.add(regra.id);
    if (regra.grauConfirmacao === "oficial" && !dataValida(regra.inicio)) problemas.push(`data inválida: ${regra.id}`);
    if (regra.grauConfirmacao !== "oficial" && regra.inicio !== null) {
      problemas.push(`regra não oficial com data de ativação: ${regra.id}`);
    }
    if (!regra.fonte.trim()) problemas.push(`sem fonte: ${regra.id}`);
  }
  for (const crt of [1, 2, 3, 4] as const) {
    for (const modelo of ["55", "65"] as const) {
      const total = tabela.filter((r) => r.crts.includes(crt) && r.modelos.includes(modelo)).length;
      if (total !== 1) problemas.push(`CRT ${crt}/modelo ${modelo} com ${total} regras`);
    }
  }
  return problemas;
}
