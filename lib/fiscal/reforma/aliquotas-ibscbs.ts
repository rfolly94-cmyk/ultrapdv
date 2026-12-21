/**
 * Alíquotas legais de IBS e CBS por data de emissão (regime regular).
 *
 * Só entra aqui valor lido em norma ou documento técnico oficial. Período sem
 * valor oficial fica com `aliquota: null`: o motor NÃO presume um número; usa
 * o que a empresa configurou (grupo fiscal ou regra da matriz com vigência) e,
 * se o cadastro ainda traz a alíquota de outro período, bloqueia com a
 * orientação do que cadastrar.
 *
 * Para confirmar a CBS de 2027: ler a norma/tabela oficial (Portal da NF-e,
 * "Tabela de Alíquotas da CBS"), preencher `aliquota` e a fonte na linha
 * `cbs-2027` e mudar o grau para "oficial".
 */

import { dec } from "@/lib/fiscal/motor-tributario/calculo/decimal";

export type TributoIbscbs = "ibs_uf" | "ibs_municipio" | "cbs";

export type AliquotaLegal = {
  id: string;
  tributo: TributoIbscbs;
  inicio: string;
  fim: string | null;
  /** Percentual em texto (sem ponto flutuante); null enquanto não houver valor oficial. */
  aliquota: string | null;
  grau: "oficial" | "pendente_norma_oficial";
  fonte: string;
};

const NT = "NT 2025.002-RTC v1.61";

export const ALIQUOTAS_LEGAIS_IBSCBS: readonly AliquotaLegal[] = [
  { id: "ibs-uf-2026", tributo: "ibs_uf", inicio: "2026-01-01", fim: "2026-12-31", aliquota: "0.1", grau: "oficial", fonte: `LC 214/2025, art. 343; ${NT}, UB18-10 (rejeição 1026).` },
  { id: "ibs-uf-2027-2028", tributo: "ibs_uf", inicio: "2027-01-01", fim: "2028-12-31", aliquota: "0.05", grau: "oficial", fonte: `LC 214/2025, art. 344; ${NT}, UB18-10 (rejeição 1026).` },
  { id: "ibs-uf-2029", tributo: "ibs_uf", inicio: "2029-01-01", fim: null, aliquota: null, grau: "pendente_norma_oficial", fonte: `${NT}, UB18-10: alíquota de referência ou específica a ser publicada.` },
  { id: "ibs-mun-2026", tributo: "ibs_municipio", inicio: "2026-01-01", fim: "2026-12-31", aliquota: "0", grau: "oficial", fonte: `LC 214/2025, art. 343; ${NT}, UB37-10 (rejeição 1036).` },
  { id: "ibs-mun-2027-2028", tributo: "ibs_municipio", inicio: "2027-01-01", fim: "2028-12-31", aliquota: "0.05", grau: "oficial", fonte: `LC 214/2025, art. 344; ${NT}, UB37-10 (rejeição 1036).` },
  { id: "ibs-mun-2029", tributo: "ibs_municipio", inicio: "2029-01-01", fim: null, aliquota: null, grau: "pendente_norma_oficial", fonte: `${NT}, UB37-10: alíquota de referência ou específica a ser publicada.` },
  { id: "cbs-2026", tributo: "cbs", inicio: "2026-01-01", fim: "2026-12-31", aliquota: "0.9", grau: "oficial", fonte: `LC 214/2025, art. 346; ${NT}, UB56-10 (rejeição 1037).` },
  { id: "cbs-2027", tributo: "cbs", inicio: "2027-01-01", fim: null, aliquota: null, grau: "pendente_norma_oficial", fonte: `${NT}, UB56-20 (rejeição 1037), remete à Tabela de Alíquotas da CBS, que em 21/12/2026 ainda indicava "aguarda legislação" para 2027.` },
];

export const ROTULO_TRIBUTO: Record<TributoIbscbs, string> = {
  ibs_uf: "IBS da UF",
  ibs_municipio: "IBS do município",
  cbs: "CBS",
};

const REJEICAO: Record<TributoIbscbs, string> = { ibs_uf: "1026", ibs_municipio: "1036", cbs: "1037" };

/**
 * CST em que a SEFAZ confere a alíquota-padrão: integral, reduções sobre a
 * padrão e diferimento. Ficam de fora alíquotas uniformes/fixas (010, 220,
 * 221), sem gIBSCBS (400, 410), suspensão (550) e monofásico (620).
 */
const CST_COM_ALIQUOTA_PADRAO = new Set(["000", "011", "200", "222", "510", "515"]);

/**
 * cClassTrib desses CST com tributação regular suspensa (ind_gTribRegular = 1
 * na Tabela cClassTrib do Portal da NF-e): as três alíquotas são zero.
 */
export const CCLASSTRIB_ALIQUOTA_ZERO: ReadonlySet<string> = new Set(["200022", "200024"]);

export function aliquotaLegalNaData(
  tributo: TributoIbscbs,
  data: string,
  tabela: readonly AliquotaLegal[] = ALIQUOTAS_LEGAIS_IBSCBS
): AliquotaLegal | null {
  const linhas = tabela.filter((l) => l.tributo === tributo && data >= l.inicio && (!l.fim || data <= l.fim));
  if (linhas.length > 1) throw new Error(`Alíquota legal de ${ROTULO_TRIBUTO[tributo]} ambígua em ${data}.`);
  return linhas[0] ?? null;
}

/** Problemas da tabela: sobreposição, buraco, fonte ausente ou valor sem grau oficial. */
export function validarTabelaAliquotas(tabela: readonly AliquotaLegal[] = ALIQUOTAS_LEGAIS_IBSCBS) {
  const problemas: string[] = [];
  for (const l of tabela) {
    if ((l.aliquota === null) === (l.grau === "oficial")) problemas.push(`${l.id}: valor e grau incoerentes`);
    if (l.fonte.trim().length < 20) problemas.push(`${l.id}: sem fonte`);
  }
  for (const t of ["ibs_uf", "ibs_municipio", "cbs"] as const) {
    const linhas = tabela.filter((l) => l.tributo === t).sort((a, b) => a.inicio.localeCompare(b.inicio));
    linhas.forEach((l, i) => {
      const proxima = linhas[i + 1];
      if (!proxima) {
        if (l.fim !== null) problemas.push(`${t}: sem linha aberta no fim`);
        return;
      }
      const seguinte = l.fim ? new Date(Date.parse(`${l.fim}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10) : null;
      if (seguinte !== proxima.inicio) problemas.push(`${t}: vigências ${l.id} e ${proxima.id} não são contínuas`);
    });
  }
  return problemas;
}

function normalizar(valor: unknown): string | null {
  const t = String(valor ?? "").trim();
  return t === "" ? null : t;
}

const iguais = (a: string, b: string) => {
  try {
    return dec(a).v === dec(b).v;
  } catch {
    return false;
  }
};

export type AliquotasConfiguradas = Record<TributoIbscbs, number | string | null | undefined>;

export type ResultadoAliquotas = {
  aliquotas: Record<TributoIbscbs, string | null>;
  erros: string[];
  avisos: string[];
};

const dataBr = (d: string) => d.split("-").reverse().join("/");

/**
 * Alíquotas regulares a usar no documento.
 *
 * - cadastro vazio ou com a alíquota oficial de OUTRO período → usa a oficial
 *   da data (é assim que o cadastro de 2026 atravessa a virada para 2027);
 * - cadastro com outro valor → respeita a empresa e avisa (há exceções legais);
 * - data sem alíquota oficial → usa a configurada; se ela for a de outro
 *   período ou estiver vazia, é erro: nada é presumido;
 * - zero em IBS da UF ou CBS conta como não preenchido (as colunas do grupo
 *   fiscal são NOT NULL, então vazio vira zero), salvo nas classificações com
 *   tributação regular suspensa, em que zero é o valor correto.
 */
export function resolverAliquotasRegulares(p: {
  cst: string | null | undefined;
  cClassTrib?: string | null;
  /** Data que define a alíquota: emissão, ou a nota referenciada em devolução/complementar. */
  data: string;
  config: AliquotasConfiguradas;
  /** CRT 2 sem regime regular: a CBS vai zerada (está no DAS). */
  cbsZerada?: boolean;
  tabela?: readonly AliquotaLegal[];
}): ResultadoAliquotas {
  const tabela = p.tabela ?? ALIQUOTAS_LEGAIS_IBSCBS;
  const cfg = {
    ibs_uf: normalizar(p.config.ibs_uf),
    ibs_municipio: normalizar(p.config.ibs_municipio),
    cbs: p.cbsZerada ? "0" : normalizar(p.config.cbs),
  };
  const r: ResultadoAliquotas = { aliquotas: { ...cfg }, erros: [], avisos: [] };
  if (!CST_COM_ALIQUOTA_PADRAO.has(String(p.cst ?? "").trim())) return r;
  if (CCLASSTRIB_ALIQUOTA_ZERO.has(String(p.cClassTrib ?? "").trim())) return r;

  for (const t of ["ibs_uf", "ibs_municipio", "cbs"] as const) {
    if (t === "cbs" && p.cbsZerada) continue;
    const legal = aliquotaLegalNaData(t, p.data, tabela);
    if (!legal) continue; // antes de 2026
    const informada = cfg[t];
    const atual = t !== "ibs_municipio" && informada !== null && iguais(informada, "0") ? null : informada;
    const deOutroPeriodo =
      atual !== null &&
      tabela.some((l) => l.tributo === t && l.id !== legal.id && l.aliquota !== null && iguais(l.aliquota, atual));
    if (legal.aliquota !== null) {
      if (atual !== null && iguais(atual, legal.aliquota)) continue;
      if (atual === null || deOutroPeriodo) {
        r.aliquotas[t] = legal.aliquota;
        r.avisos.push(
          `Alíquota de ${ROTULO_TRIBUTO[t]}: usada a oficial de ${dataBr(p.data)} (${legal.aliquota.replace(".", ",")}%)${atual === null ? "" : ` no lugar da cadastrada (${atual.replace(".", ",")}%)`}.`
        );
      } else {
        r.avisos.push(
          `Alíquota de ${ROTULO_TRIBUTO[t]} cadastrada (${atual.replace(".", ",")}%) difere da oficial em ${dataBr(p.data)} (${legal.aliquota.replace(".", ",")}%). A SEFAZ pode rejeitar (${REJEICAO[t]}).`
        );
      }
      continue;
    }
    if (atual === null || deOutroPeriodo) {
      r.erros.push(
        `A alíquota de ${ROTULO_TRIBUTO[t]} válida em ${dataBr(p.data)} não está configurada${atual === null ? "" : ` (o cadastro ainda traz ${atual.replace(".", ",")}%, de outro período)`}. Confirme o valor com a contabilidade e cadastre uma regra na matriz tributária com início de vigência em ${dataBr(legal.inicio)}.`
      );
    } else {
      r.avisos.push(
        `Alíquota de ${ROTULO_TRIBUTO[t]} (${atual.replace(".", ",")}%) informada pela empresa: o UltraPDV ainda não tem o valor oficial desta data para conferir.`
      );
    }
  }
  return r;
}

/** Mês da emissão contido na chave de acesso (posições 3 a 6 = AAMM), como AAAA-MM-01. */
export function dataDaChaveAcesso(chave: unknown): string | null {
  const c = String(chave ?? "").trim().toUpperCase().replace(/[^0-9A-Z]/g, "");
  if (c.length !== 44) return null;
  const m = /^\d{2}(\d{2})(0[1-9]|1[0-2])/.exec(c);
  return m ? `20${m[1]}-${m[2]}-01` : null;
}
