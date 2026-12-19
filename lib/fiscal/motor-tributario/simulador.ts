import { estimarDifal, type CalculoItem } from "./calculo/calcular-item";
import { fixo } from "./calculo/decimal";
import { resolverTributacaoOperacao } from "./resolver-tributacao";
import type {
  ContextoOperacaoFiscal,
  ItemOperacaoFiscal,
  RegraMatrizTributaria,
} from "./tipos";

/**
 * Simulador da tributação (tela da matriz). Função pura: mesmo núcleo da
 * emissão (resolverTributacaoOperacao + calcularItem), sem gravar nada e sem
 * chamar a Geranet. Mostra a regra escolhida, de onde veio cada campo, os
 * tributos calculados com a memória de cálculo e os motivos de bloqueio.
 *
 * DIFAL: a Geranet calcula quando nenhum campo de DIFAL é enviado. O valor
 * aqui é só ESTIMATIVA para conferência e nunca é transmitido.
 */

export type GrupoSimulado = { bc: string; aliquota: string; valor: string };

export type ResultadoSimulacao = {
  ok: boolean;
  erros: string[];
  avisos: string[];
  operacao: string;
  cfop: string | null;
  codigoIcms: string | null;
  regrasAplicadas: { id: string; nome: string; versao: number; campos: string[] }[];
  origemCampos: Record<string, string>;
  memoria: string[];
  valores: {
    vProd: string;
    valorOperacao: string;
    icms: GrupoSimulado | null;
    fcp: GrupoSimulado | null;
    st: GrupoSimulado | null;
    fcpSt: GrupoSimulado | null;
    ipi: GrupoSimulado | null;
    pis: GrupoSimulado | null;
    cofins: GrupoSimulado | null;
    creditoSn: string | null;
    desoneracao: string | null;
    diferido: string | null;
  } | null;
  reforma: Record<string, string | number> | null;
  difalEstimado: { base: string; difal: string; fcpDestino: string; observacao: string } | null;
};

function grupo(g: { bc: Parameters<typeof fixo>[0]; aliquota: Parameters<typeof fixo>[0]; valor: Parameters<typeof fixo>[0] } | null) {
  return g ? { bc: fixo(g.bc, 2), aliquota: fixo(g.aliquota, 4), valor: fixo(g.valor, 2) } : null;
}

function valoresDoCalculo(c: CalculoItem): NonNullable<ResultadoSimulacao["valores"]> {
  return {
    vProd: fixo(c.vProd, 2),
    valorOperacao: fixo(c.valorOperacao, 2),
    icms: grupo(c.icms),
    fcp: grupo(c.fcp),
    st: grupo(c.st),
    fcpSt: grupo(c.fcpSt),
    ipi: grupo(c.ipi),
    pis: grupo(c.pis),
    cofins: grupo(c.cofins),
    creditoSn: c.creditoSn ? fixo(c.creditoSn.valor, 2) : null,
    desoneracao: c.desoneracao ? fixo(c.desoneracao.valor, 2) : null,
    diferido: c.icms?.valorDiferido ? fixo(c.icms.valorDiferido, 2) : null,
  };
}

export function simularTributacao(params: {
  contexto: ContextoOperacaoFiscal;
  item: ItemOperacaoFiscal;
  regras: readonly RegraMatrizTributaria[];
  /** Para a estimativa de DIFAL (não transmitida); ambas informadas pelo usuário. */
  difal?: { aliquotaInterestadual: string; aliquotaInternaDestino: string; aliquotaFcpDestino?: string; metodo: "base_unica" | "base_dupla" } | null;
}): ResultadoSimulacao {
  const resultado = resolverTributacaoOperacao({
    contexto: params.contexto,
    itens: [params.item],
    regras: params.regras,
  });
  const item = resultado.itens[0];
  const erros = [...resultado.errosGerais, ...(item?.erros ?? [])];
  const calculo = item?.calculo ?? null;

  let difalEstimado: ResultadoSimulacao["difalEstimado"] = null;
  const naoContribuinte = params.contexto.destinatario.indicadorIe === "9" || !params.contexto.destinatario.indicadorIe;
  if (
    params.difal &&
    calculo?.ok &&
    resultado.operacao === "interestadual" &&
    params.contexto.destinatario.consumidorFinal &&
    naoContribuinte
  ) {
    const d = estimarDifal({
      valorOperacao: fixo(calculo.valorOperacao, 2),
      aliquotaInterestadual: params.difal.aliquotaInterestadual,
      aliquotaInternaDestino: params.difal.aliquotaInternaDestino,
      aliquotaFcpDestino: params.difal.aliquotaFcpDestino ?? "0",
      metodo: params.difal.metodo,
    });
    difalEstimado = {
      base: fixo(d.base, 2),
      difal: fixo(d.difal, 2),
      fcpDestino: fixo(d.fcpDestino, 2),
      observacao: "Estimativa para conferência. A Geranet calcula o DIFAL na emissão; este valor não é enviado.",
    };
  }

  return {
    ok: resultado.ok,
    erros,
    avisos: item?.avisos ?? [],
    operacao: resultado.operacao,
    cfop: item?.cfop ?? null,
    codigoIcms: item?.tributacao ? String(item.tributacao.icms_cst_csosn ?? "") || null : null,
    regrasAplicadas: (item?.regrasAplicadas ?? []).map((r) => ({
      id: r.id,
      nome: r.nome,
      versao: r.versao,
      campos: [...r.campos],
    })),
    origemCampos: Object.fromEntries(
      Object.entries(item?.origemCampos ?? {}).map(([campo, origem]) => [campo, String(origem)])
    ),
    memoria: calculo?.memoria ?? [],
    valores: calculo?.ok ? valoresDoCalculo(calculo) : null,
    reforma: item?.reforma && Object.keys(item.reforma).length > 0 ? ({ ...item.reforma } as Record<string, string | number>) : null,
    difalEstimado,
  };
}
