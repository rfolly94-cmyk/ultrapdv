/**
 * Snapshot da decisão fiscal (Fase 2).
 *
 * Camadas de congelamento:
 * 1. Regra base do item: congelada na FINALIZAÇÃO da venda pelo trigger do
 *    banco (venda_itens.snapshot_fiscal). Alteração cadastral posterior não
 *    muda a venda.
 * 2. Decisão da operação (matriz + destinatário + natureza + cálculo): só é
 *    conhecida na emissão, porque destinatário e natureza podem ser
 *    definidos depois da venda. É congelada na PRIMEIRA tentativa de emissão
 *    do documento (por chave de idempotência), antes de reservar numeração.
 * 3. Reprocessamento, reconciliação e reimpressão usam o documento/payload já
 *    gerado e a decisão gravada; nunca recalculam a partir do cadastro atual.
 *
 * O hash cobre só parâmetros fiscais (códigos, alíquotas, regras e versões,
 * contexto da operação), não quantidades nem valores. Assim a pré-validação
 * do PDV, feita antes da cobrança, produz o mesmo hash que a emissão se nada
 * mudou no meio do caminho; se mudou, a divergência é detectada e registrada.
 */

import { createHash } from "node:crypto";

import { VERSAO_MOTOR_TRIBUTARIO } from "./resolver-tributacao";
import type { ContextoOperacaoFiscal, ResultadoItemTributacao } from "./tipos";

/** Campos da tributação resolvida que entram no hash (decisão, não metadados). */
const CAMPOS_DECISAO = [
  "ncm",
  "cest",
  "origem_produto",
  "icms_cst_csosn",
  "icms_modalidade_bc",
  "icms_aliquota",
  "icms_percentual_reducao_bc",
  "icms_codigo_beneficio",
  "icms_percentual_diferimento",
  "icms_motivo_desoneracao",
  "icms_desoneracao_metodo",
  "icms_deduz_desoneracao",
  "fcp_aliquota",
  "icms_st_modalidade_bc",
  "icms_st_mva",
  "icms_st_ajustar_mva",
  "icms_st_aliquota",
  "icms_st_percentual_reducao_bc",
  "icms_st_valor_pauta",
  "fcp_st_aliquota",
  "credito_sn_aliquota",
  "icms_monofasico_ad_rem",
  "pis_cst",
  "pis_aliquota",
  "cofins_cst",
  "cofins_aliquota",
  "pis_cofins_excluir_icms_base",
  "ipi_aplicavel",
  "ipi_cst",
  "ipi_aliquota",
  "ipi_enquadramento",
  "cst_ibscbs",
  "classificacao_ibscbs",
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
] as const;

function normalizarValor(v: unknown): string | boolean | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "boolean") return v;
  const t = String(v).trim();
  if (t === "") return null;
  // números equivalentes geram o mesmo texto ("18", "18.00", 18 → "18")
  const n = t.replace(",", ".");
  if (/^-?\d+(\.\d+)?$/.test(n)) {
    const [i, f = ""] = n.split(".");
    const frac = f.replace(/0+$/, "");
    return `${String(BigInt(i!))}${frac ? `.${frac}` : ""}`;
  }
  return t;
}

/** JSON canônico (chaves ordenadas), para hash estável. */
function canonico(valor: unknown): string {
  if (Array.isArray(valor)) return `[${valor.map(canonico).join(",")}]`;
  if (valor && typeof valor === "object") {
    const o = valor as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonico(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(valor ?? null);
}

export type DecisaoFiscal = {
  versao_motor: number;
  contexto: {
    crt: number;
    uf_emitente: string;
    modelo: string;
    tipo_nota: string;
    finalidade: string;
    natureza_operacao_id: string | null;
    uf_destino: string | null;
    indicador_ie: string | null;
    consumidor_final: boolean;
    tp_regime_ibscbs: string | null;
  };
  itens: Array<{
    indice: number;
    produto_id: string | null;
    cfop: string | null;
    tributacao: Record<string, string | boolean | null>;
    regras: Array<{ id: string; versao: number }>;
  }>;
  hash: string;
};

export function montarDecisaoFiscal(contexto: ContextoOperacaoFiscal, itens: readonly ResultadoItemTributacao[]): DecisaoFiscal {
  const corpo = {
    versao_motor: VERSAO_MOTOR_TRIBUTARIO,
    contexto: {
      crt: contexto.crt,
      uf_emitente: String(contexto.ufEmitente ?? "").toUpperCase(),
      modelo: contexto.modelo,
      tipo_nota: contexto.tipoNota,
      finalidade: contexto.finalidade,
      natureza_operacao_id: contexto.naturezaOperacaoId ?? null,
      uf_destino: String(contexto.destinatario.uf ?? "").toUpperCase() || null,
      indicador_ie: contexto.destinatario.indicadorIe ?? null,
      consumidor_final: Boolean(contexto.destinatario.consumidorFinal),
      tp_regime_ibscbs: contexto.tpRegimeIbscbs ?? null,
    },
    itens: [...itens]
      .sort((a, b) => a.indice - b.indice)
      .map((item) => {
        const trib: Record<string, string | boolean | null> = {};
        const fonte = (item.tributacao ?? {}) as Record<string, unknown>;
        for (const campo of CAMPOS_DECISAO) trib[campo] = normalizarValor(fonte[campo]);
        return {
          indice: item.indice,
          produto_id: item.produtoId ?? null,
          cfop: item.cfop,
          tributacao: trib,
          regras: item.regrasAplicadas.map((r) => ({ id: r.id, versao: r.versao })).sort((a, b) => a.id.localeCompare(b.id)),
        };
      }),
  };
  const hash = createHash("sha256").update(canonico(corpo)).digest("hex");
  return { ...corpo, hash };
}

/** Campos que mudaram entre duas decisões (para registrar a alteração). */
export function diferencasDecisao(anterior: DecisaoFiscal, atual: DecisaoFiscal): string[] {
  const dif: string[] = [];
  for (const k of Object.keys(atual.contexto) as Array<keyof DecisaoFiscal["contexto"]>) {
    if (canonico(anterior.contexto[k]) !== canonico(atual.contexto[k])) dif.push(`contexto.${k}`);
  }
  const porIndice = new Map(anterior.itens.map((i) => [i.indice, i]));
  for (const item of atual.itens) {
    const ant = porIndice.get(item.indice);
    if (!ant) {
      dif.push(`item ${item.indice}: novo`);
      continue;
    }
    if (ant.cfop !== item.cfop) dif.push(`item ${item.indice}: cfop`);
    for (const campo of Object.keys(item.tributacao)) {
      if (canonico(ant.tributacao[campo]) !== canonico(item.tributacao[campo])) dif.push(`item ${item.indice}: ${campo}`);
    }
    if (canonico(ant.regras) !== canonico(item.regras)) dif.push(`item ${item.indice}: regras da matriz`);
  }
  if (anterior.itens.length !== atual.itens.length) dif.push("quantidade de itens");
  if (anterior.versao_motor !== atual.versao_motor) dif.push("versão do motor");
  return dif;
}

export type VerificacaoDecisao =
  | { situacao: "nova" }
  | { situacao: "igual" }
  | { situacao: "alterada"; diferencas: string[] }
  | { situacao: "documento_autorizado" };

/**
 * Compara a decisão atual com a gravada para o mesmo documento.
 * Documento autorizado é imutável: nenhuma nova decisão é aceita.
 */
export function verificarDecisao(p: {
  gravada: DecisaoFiscal | null;
  atual: DecisaoFiscal;
  documentoAutorizado: boolean;
}): VerificacaoDecisao {
  if (p.documentoAutorizado) return { situacao: "documento_autorizado" };
  if (!p.gravada) return { situacao: "nova" };
  if (p.gravada.hash === p.atual.hash) return { situacao: "igual" };
  return { situacao: "alterada", diferencas: diferencasDecisao(p.gravada, p.atual) };
}
