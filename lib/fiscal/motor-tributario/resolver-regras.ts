import type {
  CampoResultadoMatriz,
  ContextoOperacaoFiscal,
  OperacaoDestino,
  RegraMatrizTributaria,
  TipoDestinatario,
} from "./tipos";
import { CAMPOS_RESULTADO_MATRIZ } from "./tipos";

/**
 * Seleção determinística de regras da matriz tributária.
 *
 * - Critério nulo = qualquer valor. Todos os critérios preenchidos precisam casar.
 * - Especificidade = soma de pesos dos critérios preenchidos. Os pesos são
 *   potências de 2 distintas por critério (NCM soma o tamanho do prefixo),
 *   então critérios mais fortes sempre vencem combinações de critérios fracos.
 * - As regras que casam são aplicadas da menos para a mais específica; cada
 *   campo preenchido sobrescreve o anterior. Campos nulos mantêm a regra base.
 * - Duas regras com a MESMA especificidade que preenchem o mesmo campo com
 *   valores diferentes são um conflito: nada é escolhido e a emissão bloqueia.
 */

export const PESOS_CRITERIOS = {
  produto_id: 4096,
  cest: 2048,
  ncm_prefixo: 1024, // + tamanho do prefixo (2..8)
  grupo_fiscal_id: 512,
  natureza_operacao_id: 256,
  codigo_municipio_destino: 128,
  uf_destino: 64,
  tipo_destinatario: 32,
  consumidor_final: 16,
  finalidade: 8,
  modelo: 4,
  operacao: 2,
  origem_produto: 1,
  // crt não pesa: só restringe (a empresa tem um único CRT por vez).
} as const;

export type CriteriosItem = {
  produtoId: string | null;
  grupoFiscalId: string | null;
  ncm: string | null;
  cest: string | null;
  origemProduto: string | null;
};

function texto(valor: unknown) {
  return String(valor ?? "").trim();
}

function preenchido(valor: unknown) {
  return valor !== null && valor !== undefined && texto(valor) !== "";
}

export function tipoDestinatarioDoIndicador(
  indicador: "1" | "2" | "9" | null | undefined
): TipoDestinatario | null {
  if (indicador === "1") return "contribuinte";
  if (indicador === "2") return "isento";
  if (indicador === "9") return "nao_contribuinte";
  return null;
}

export function operacaoDaOperacao(ctx: ContextoOperacaoFiscal): OperacaoDestino {
  const ufDestino = texto(ctx.destinatario.uf).toUpperCase();
  if (!ufDestino) return "interna";
  if (ufDestino === "EX") return "exterior";
  return ufDestino === texto(ctx.ufEmitente).toUpperCase() ? "interna" : "interestadual";
}

export function regraVigente(regra: RegraMatrizTributaria, data: string) {
  if (!regra.ativo) return false;
  if (texto(regra.vigencia_inicio) > data) return false;
  if (preenchido(regra.vigencia_fim) && texto(regra.vigencia_fim) < data) return false;
  return true;
}

export function especificidadeRegra(regra: RegraMatrizTributaria) {
  let total = 0;
  for (const [campo, peso] of Object.entries(PESOS_CRITERIOS)) {
    const valor = regra[campo as keyof RegraMatrizTributaria];
    if (!preenchido(valor)) continue;
    total += peso;
    if (campo === "ncm_prefixo") total += texto(valor).length;
  }
  return total;
}

export function regraCasa(
  regra: RegraMatrizTributaria,
  ctx: ContextoOperacaoFiscal,
  item: CriteriosItem
) {
  const operacao = operacaoDaOperacao(ctx);
  const tipoDest = tipoDestinatarioDoIndicador(ctx.destinatario.indicadorIe);
  const iguais = (criterio: unknown, valor: unknown) =>
    !preenchido(criterio) || texto(criterio).toUpperCase() === texto(valor).toUpperCase();

  if (preenchido(regra.crt) && Number(regra.crt) !== ctx.crt) return false;
  if (!iguais(regra.produto_id, item.produtoId)) return false;
  if (!iguais(regra.grupo_fiscal_id, item.grupoFiscalId)) return false;
  if (preenchido(regra.ncm_prefixo) && !texto(item.ncm).startsWith(texto(regra.ncm_prefixo))) {
    return false;
  }
  if (!iguais(regra.cest, item.cest)) return false;
  if (!iguais(regra.origem_produto, item.origemProduto)) return false;
  if (!iguais(regra.natureza_operacao_id, ctx.naturezaOperacaoId)) return false;
  if (!iguais(regra.modelo, ctx.modelo)) return false;
  if (!iguais(regra.finalidade, ctx.finalidade)) return false;
  if (!iguais(regra.operacao, operacao)) return false;
  if (!iguais(regra.uf_destino, ctx.destinatario.uf || ctx.ufEmitente)) return false;
  if (!iguais(regra.codigo_municipio_destino, ctx.destinatario.codigoMunicipio)) return false;
  if (!iguais(regra.tipo_destinatario, tipoDest)) return false;
  if (
    regra.consumidor_final !== null &&
    regra.consumidor_final !== undefined &&
    regra.consumidor_final !== ctx.destinatario.consumidorFinal
  ) {
    return false;
  }
  return true;
}

export function camposPreenchidosRegra(regra: RegraMatrizTributaria) {
  return CAMPOS_RESULTADO_MATRIZ.filter((campo) => preenchido(regra[campo]));
}

export type SelecaoRegras = {
  /** Valores finais vindos das regras (campo → valor). */
  valores: Partial<Record<CampoResultadoMatriz, string | number | boolean>>;
  origem: Partial<Record<CampoResultadoMatriz, string>>;
  aplicadas: Array<{ regra: RegraMatrizTributaria; especificidade: number; campos: CampoResultadoMatriz[] }>;
  conflitos: string[];
};

function valorComparavel(valor: unknown) {
  const t = texto(valor);
  const n = Number(t.replace(",", "."));
  return t !== "" && Number.isFinite(n) && /^-?\d+([.,]\d+)?$/.test(t) ? String(n) : t;
}

export function selecionarRegras(
  regras: readonly RegraMatrizTributaria[],
  ctx: ContextoOperacaoFiscal,
  item: CriteriosItem
): SelecaoRegras {
  const candidatas = regras
    .filter((regra) => regra.empresa_id === ctx.empresaId)
    .filter((regra) => regraVigente(regra, ctx.dataEmissao))
    .filter((regra) => regraCasa(regra, ctx, item))
    .map((regra) => ({
      regra,
      especificidade: especificidadeRegra(regra),
      campos: camposPreenchidosRegra(regra),
    }))
    // Ordem total: especificidade e, no empate, id (só para relatório estável).
    .sort((a, b) => a.especificidade - b.especificidade || a.regra.id.localeCompare(b.regra.id));

  const valores: SelecaoRegras["valores"] = {};
  const origem: SelecaoRegras["origem"] = {};
  const conflitos: string[] = [];

  let i = 0;
  while (i < candidatas.length) {
    const nivel = candidatas[i]!.especificidade;
    const mesmoNivel = candidatas.filter((c) => c.especificidade === nivel);
    i += mesmoNivel.length;

    for (const campo of CAMPOS_RESULTADO_MATRIZ) {
      const definem = mesmoNivel.filter((c) => preenchido(c.regra[campo]));
      if (definem.length === 0) continue;
      const distintos = new Set(definem.map((c) => valorComparavel(c.regra[campo])));
      if (distintos.size > 1) {
        conflitos.push(
          `Conflito na matriz tributária: as regras ${definem
            .map((c) => `"${c.regra.nome}"`)
            .join(", ")} têm a mesma prioridade e definem "${campo}" com valores diferentes.`
        );
        continue;
      }
      valores[campo] = definem[0]!.regra[campo] as string | number;
      origem[campo] = definem.map((c) => c.regra.id).join("+");
    }
  }

  return { valores, origem, aplicadas: candidatas, conflitos };
}

/**
 * Análise estática da matriz de uma empresa (para a tela de configuração):
 * pares de regras com os mesmos critérios, vigência sobreposta e resultados
 * divergentes. Não depende de operação concreta.
 */
export function detectarConflitosMatriz(regras: readonly RegraMatrizTributaria[]) {
  const criterios = Object.keys(PESOS_CRITERIOS).concat("crt") as Array<keyof RegraMatrizTributaria>;
  const assinatura = (r: RegraMatrizTributaria) =>
    criterios.map((c) => texto(r[c]).toUpperCase()).join("|");
  const sobrepoe = (a: RegraMatrizTributaria, b: RegraMatrizTributaria) => {
    const fimA = texto(a.vigencia_fim) || "9999-12-31";
    const fimB = texto(b.vigencia_fim) || "9999-12-31";
    return texto(a.vigencia_inicio) <= fimB && texto(b.vigencia_inicio) <= fimA;
  };
  const ativas = regras.filter((r) => r.ativo);
  const conflitos: Array<{ regras: [string, string]; campo: CampoResultadoMatriz }> = [];
  for (let x = 0; x < ativas.length; x += 1) {
    for (let y = x + 1; y < ativas.length; y += 1) {
      const a = ativas[x]!;
      const b = ativas[y]!;
      if (a.empresa_id !== b.empresa_id) continue;
      if (assinatura(a) !== assinatura(b) || !sobrepoe(a, b)) continue;
      for (const campo of CAMPOS_RESULTADO_MATRIZ) {
        if (preenchido(a[campo]) && preenchido(b[campo]) && valorComparavel(a[campo]) !== valorComparavel(b[campo])) {
          conflitos.push({ regras: [a.id, b.id], campo });
        }
      }
    }
  }
  return conflitos;
}
