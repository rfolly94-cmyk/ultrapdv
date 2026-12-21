import { formatarMoeda } from "@/lib/relatorios/formatacao";

import { montarHistoricoCiclos } from "./reabertura";
import type {
  CaixaCicloFechamento,
  CaixaReabertura,
  CaixaResumoAnterior,
} from "./tipos";

/**
 * Fase 4: histórico filtrado, resumo por caixa e visão consolidada.
 * Funções puras: o carregamento (empresa, sessão e permissão) fica no servidor.
 */

export const SITUACOES_FILTRO_CAIXA = [
  "todos",
  "aberto",
  "fechado",
  "divergencia",
  "reaberto",
] as const;
export type SituacaoFiltroCaixa = (typeof SITUACOES_FILTRO_CAIXA)[number];

export const ROTULO_SITUACAO_FILTRO_CAIXA: Record<SituacaoFiltroCaixa, string> = {
  todos: "Todas",
  aberto: "Abertos",
  fechado: "Fechados",
  divergencia: "Com divergência",
  reaberto: "Reabertos",
};

/** Período máximo de uma consulta, em dias, contando o primeiro e o último. */
export const DIAS_MAXIMOS_HISTORICO_CAIXA = 31;
/** Caixas lidos por consulta; acima disso a tela pede um período menor. */
export const LIMITE_CAIXAS_HISTORICO = 200;

export type FiltrosHistoricoCaixa = {
  /** Datas no fuso de Brasília, AAAA-MM-DD. */
  de: string;
  ate: string;
  terminalId: string | null;
  operadorId: string | null;
  situacao: SituacaoFiltroCaixa;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATA = /^\d{4}-\d{2}-\d{2}$/;
/** Brasília não tem horário de verão desde 2019. */
const FUSO = "-03:00";

function primeiro(valor: string | string[] | undefined) {
  return String((Array.isArray(valor) ? valor[0] : valor) ?? "").trim();
}

export function dataHojeBrasilia(agora: Date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(agora);
}

function dataValida(valor: string) {
  if (!DATA.test(valor)) {
    return false;
  }
  const data = new Date(`${valor}T12:00:00Z`);
  return !Number.isNaN(data.getTime()) && data.toISOString().slice(0, 10) === valor;
}

export function somarDias(data: string, dias: number) {
  const base = new Date(`${data}T12:00:00Z`);
  base.setUTCDate(base.getUTCDate() + dias);
  return base.toISOString().slice(0, 10);
}

function diasEntre(de: string, ate: string) {
  return Math.round(
    (Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${de}T12:00:00Z`)) / 86_400_000
  );
}

/** Lê os filtros da URL. Valor inválido volta ao padrão; nunca confia no formato. */
export function lerFiltrosHistoricoCaixa(
  params: Record<string, string | string[] | undefined>,
  agora: Date = new Date()
): FiltrosHistoricoCaixa {
  const hoje = dataHojeBrasilia(agora);
  let de = primeiro(params.de);
  let ate = primeiro(params.ate);
  if (!dataValida(ate)) {
    ate = hoje;
  }
  if (!dataValida(de)) {
    de = ate;
  }
  if (de > ate) {
    [de, ate] = [ate, de];
  }
  if (diasEntre(de, ate) >= DIAS_MAXIMOS_HISTORICO_CAIXA) {
    de = somarDias(ate, -(DIAS_MAXIMOS_HISTORICO_CAIXA - 1));
  }
  const terminal = primeiro(params.terminal);
  const operador = primeiro(params.operador);
  const situacao = primeiro(params.situacao) as SituacaoFiltroCaixa;
  return {
    de,
    ate,
    terminalId: UUID.test(terminal) ? terminal.toLowerCase() : null,
    operadorId: UUID.test(operador) ? operador.toLowerCase() : null,
    situacao: SITUACOES_FILTRO_CAIXA.includes(situacao) ? situacao : "todos",
  };
}

/** Início inclusivo e fim exclusivo do período, em ISO. */
export function intervaloHistoricoCaixa(filtros: Pick<FiltrosHistoricoCaixa, "de" | "ate">) {
  return {
    inicio: new Date(`${filtros.de}T00:00:00${FUSO}`).toISOString(),
    fim: new Date(`${somarDias(filtros.ate, 1)}T00:00:00${FUSO}`).toISOString(),
  };
}

export function parametrosFiltrosHistoricoCaixa(filtros: FiltrosHistoricoCaixa) {
  const params = new URLSearchParams();
  params.set("de", filtros.de);
  params.set("ate", filtros.ate);
  if (filtros.terminalId) {
    params.set("terminal", filtros.terminalId);
  }
  if (filtros.operadorId) {
    params.set("operador", filtros.operadorId);
  }
  if (filtros.situacao !== "todos") {
    params.set("situacao", filtros.situacao);
  }
  return params;
}

export function hrefHistoricoCaixa(
  aba: "anteriores" | "consolidado",
  filtros: FiltrosHistoricoCaixa
) {
  const params = parametrosFiltrosHistoricoCaixa(filtros);
  params.set("aba", aba);
  return `/caixa?${params.toString()}`;
}

export function urlPdfConsolidadoCaixas(
  filtros: FiltrosHistoricoCaixa,
  download = false,
  papel?: string
) {
  const params = parametrosFiltrosHistoricoCaixa(filtros);
  if (download) {
    params.set("download", "1");
  }
  if (papel === "58mm" || papel === "80mm" || papel === "a4") {
    params.set("papel", papel);
  }
  return `/api/impressao/caixa/consolidado?${params.toString()}`;
}

export function nomeArquivoConsolidadoCaixas(filtros: Pick<FiltrosHistoricoCaixa, "de" | "ate">) {
  const de = filtros.de.replace(/-/g, "");
  const ate = filtros.ate.replace(/-/g, "");
  return `caixas-consolidado-${de}${ate !== de ? `-${ate}` : ""}.pdf`;
}

/** Atalhos de período da tela. */
export function periodoRapidoHistoricoCaixa(
  dias: 1 | 7 | 30,
  agora: Date = new Date()
): Pick<FiltrosHistoricoCaixa, "de" | "ate"> {
  const ate = dataHojeBrasilia(agora);
  return { de: somarDias(ate, -(dias - 1)), ate };
}

// ---------------------------------------------------------------------------
// Visibilidade
// ---------------------------------------------------------------------------

/**
 * Quem não é administrador: no modo independente, só os caixas que abriu, até os
 * antigos do modo tradicional; no tradicional, o caixa compartilhado da empresa e
 * os próprios caixas por terminal. Mesma regra de `caixa_visivel_para_usuario`
 * no banco.
 */
export function caixaVisivelParaUsuario(input: {
  caixa: { por_terminal?: boolean | null; usuario_abertura_id: string };
  usuarioId: string;
  gestor: boolean;
  /** Opção "um caixa por terminal" da empresa, ligada agora. */
  modoIndependente: boolean;
}) {
  if (input.gestor || (!input.modoIndependente && input.caixa.por_terminal !== true)) {
    return true;
  }
  return Boolean(input.usuarioId) && input.caixa.usuario_abertura_id === input.usuarioId;
}

// ---------------------------------------------------------------------------
// Fiado calculado pelo período
// ---------------------------------------------------------------------------

export type JanelaFiadoCaixa = {
  id: string;
  porTerminal: boolean;
  operadorId: string;
  abertoEm: string;
  fechadoEm: string | null;
};

export type PagamentoFiado = {
  vendaId: string;
  usuarioId: string | null;
  finalizadaEm: string;
  valor: number;
};

const centavos = (valor: number) => Math.round(valor * 100);

/**
 * A venda no fiado não entra no livro do caixa nem guarda o caixa. Ela é
 * atribuída ao caixa aberto no horário da venda: no modo tradicional, o caixa
 * da empresa; por terminal, o caixa do operador que vendeu. Se dois caixas do
 * mesmo operador estavam abertos, vai para o aberto há menos tempo.
 */
export function atribuirFiadoAosCaixas(
  caixas: JanelaFiadoCaixa[],
  pagamentos: PagamentoFiado[],
  agora: Date = new Date()
) {
  const totais = new Map<string, number>();
  const janelas = caixas
    .map((caixa) => ({
      ...caixa,
      inicio: Date.parse(caixa.abertoEm),
      fim: caixa.fechadoEm ? Date.parse(caixa.fechadoEm) : agora.getTime(),
    }))
    .filter((caixa) => Number.isFinite(caixa.inicio) && Number.isFinite(caixa.fim))
    .sort((a, b) => b.inicio - a.inicio);

  for (const pagamento of pagamentos) {
    const em = Date.parse(pagamento.finalizadaEm);
    if (!Number.isFinite(em) || !(pagamento.valor > 0)) {
      continue;
    }
    const caixa = janelas.find(
      (janela) =>
        em >= janela.inicio &&
        em <= janela.fim &&
        (!janela.porTerminal || janela.operadorId === pagamento.usuarioId)
    );
    if (!caixa) {
      continue;
    }
    totais.set(caixa.id, (totais.get(caixa.id) ?? 0) + centavos(pagamento.valor));
  }

  return new Map([...totais].map(([id, total]) => [id, total / 100]));
}

// ---------------------------------------------------------------------------
// Resumo e consolidado
// ---------------------------------------------------------------------------

/** Retrato gravado no encerramento administrativo. Valores nulos: ocultos. */
export type RetratoEncerramento = {
  operadorNome: string | null;
  terminalNome: string | null;
  esperado: number | null;
  contado: number | null;
  diferenca: number | null;
};

export type CaixaIntervencao = {
  id: string;
  tipo: "intervencao" | "fechamento_excepcional" | "encerramento_administrativo";
  em: string;
  porNome: string | null;
  motivo: string;
  encerramento?: RetratoEncerramento | null;
};

export function retratoEncerramento(detalhes: unknown): RetratoEncerramento | null {
  if (!detalhes || typeof detalhes !== "object") {
    return null;
  }
  const bruto = detalhes as Record<string, unknown>;
  const nome = (valor: unknown) => String(valor ?? "").trim() || null;
  const valor = (item: unknown) =>
    item == null || !Number.isFinite(Number(item)) ? null : Number(item);
  return {
    operadorNome: nome(bruto.operador_nome),
    terminalNome: nome(bruto.terminal_nome),
    esperado: valor(bruto.dinheiro_fisico_esperado),
    contado: valor(bruto.dinheiro_contado),
    diferenca: valor(bruto.diferenca),
  };
}

/** Caixa reaberto com fechamento cego: o retrato não pode revelar o esperado. */
export function semValoresDoEncerramento(intervencoes: CaixaIntervencao[]) {
  return intervencoes.map((item) =>
    item.encerramento
      ? {
          ...item,
          encerramento: {
            ...item.encerramento,
            esperado: null,
            contado: null,
            diferenca: null,
          },
        }
      : item
  );
}

export type CaixaHistoricoItem = CaixaResumoAnterior & {
  por_terminal: boolean;
  terminal_id: string | null;
  /** Nulo quando o fechamento cego oculta o caixa aberto. */
  fiado: number | null;
  intervencoes: CaixaIntervencao[];
  /** Diferença do dinheiro ou de algum meio no último fechamento. */
  divergente: boolean;
};

export type ValoresResumoCaixa = {
  saldoInicial: number;
  dinheiro: number | null;
  pix: number | null;
  credito: number | null;
  debito: number | null;
  outros: number | null;
  fiado: number | null;
  recebimentosCarteira: number | null;
  suprimentos: number;
  sangrias: number;
  devolucoes: number | null;
  dinheiroEsperado: number | null;
  dinheiroContado: number | null;
  diferenca: number | null;
};

export function valoresResumoCaixa(
  caixa: Pick<
    CaixaHistoricoItem,
    | "saldoInicial"
    | "vendasDinheiro"
    | "vendasPix"
    | "vendasCredito"
    | "vendasDebito"
    | "vendasOutros"
    | "fiado"
    | "recebimentosCarteira"
    | "suprimentos"
    | "sangrias"
    | "estornos"
    | "saldoAtual"
    | "dinheiro_contado"
    | "diferenca"
    | "status"
  >
): ValoresResumoCaixa {
  const fechado = caixa.status === "fechado";
  return {
    saldoInicial: caixa.saldoInicial,
    dinheiro: caixa.vendasDinheiro,
    pix: caixa.vendasPix,
    credito: caixa.vendasCredito,
    debito: caixa.vendasDebito,
    outros: caixa.vendasOutros,
    fiado: caixa.fiado,
    recebimentosCarteira: caixa.recebimentosCarteira,
    suprimentos: caixa.suprimentos,
    sangrias: caixa.sangrias,
    devolucoes: caixa.estornos,
    dinheiroEsperado: caixa.saldoAtual,
    dinheiroContado: fechado ? caixa.dinheiro_contado : null,
    diferenca: fechado ? caixa.diferenca : null,
  };
}

export function caixaTemDivergencia(input: {
  status: string;
  diferenca: number | null;
  ciclos_fechamento: CaixaCicloFechamento[];
}) {
  if (input.status !== "fechado") {
    return false;
  }
  if (input.diferenca != null && centavos(input.diferenca) !== 0) {
    return true;
  }
  const meios = input.ciclos_fechamento.at(-1)?.meios ?? [];
  return meios.some((meio) => centavos(meio.diferenca) !== 0);
}

export function caixaAtendeSituacao(
  caixa: Pick<CaixaHistoricoItem, "status" | "reaberto" | "divergente">,
  situacao: SituacaoFiltroCaixa
) {
  switch (situacao) {
    case "aberto":
      return caixa.status === "aberto";
    case "fechado":
      return caixa.status === "fechado";
    case "divergencia":
      return caixa.divergente;
    case "reaberto":
      return caixa.reaberto;
    default:
      return true;
  }
}

type CampoSomavel = Exclude<keyof ValoresResumoCaixa, never>;
const CAMPOS_SOMA: CampoSomavel[] = [
  "saldoInicial",
  "dinheiro",
  "pix",
  "credito",
  "debito",
  "outros",
  "fiado",
  "recebimentosCarteira",
  "suprimentos",
  "sangrias",
  "devolucoes",
  "dinheiroEsperado",
  "dinheiroContado",
  "diferenca",
];

function valoresZerados(): ValoresResumoCaixa {
  return {
    saldoInicial: 0,
    dinheiro: 0,
    pix: 0,
    credito: 0,
    debito: 0,
    outros: 0,
    fiado: 0,
    recebimentosCarteira: 0,
    suprimentos: 0,
    sangrias: 0,
    devolucoes: 0,
    dinheiroEsperado: 0,
    dinheiroContado: 0,
    diferenca: 0,
  };
}

/** Soma em centavos. Valor oculto (nulo) torna o total oculto. */
function somarValores(alvo: ValoresResumoCaixa, origem: ValoresResumoCaixa) {
  for (const campo of CAMPOS_SOMA) {
    const atual = alvo[campo];
    const valor = origem[campo];
    if (campo === "dinheiroContado" || campo === "diferenca") {
      // Caixa aberto ainda não tem contagem: não oculta o total dos fechados.
      if (valor == null || atual == null) {
        continue;
      }
    } else if (atual == null || valor == null) {
      (alvo as Record<string, number | null>)[campo] = null;
      continue;
    }
    (alvo as Record<string, number | null>)[campo] =
      (centavos(atual) + centavos(valor)) / 100;
  }
}

export type GrupoConsolidadoCaixa = {
  chave: string;
  nome: string;
  caixas: number;
  abertos: number;
  divergentes: number;
  valores: ValoresResumoCaixa;
};

export type ConsolidadoCaixas = {
  caixas: number;
  abertos: number;
  fechados: number;
  reabertos: number;
  divergentes: number;
  valores: ValoresResumoCaixa;
  porTerminal: GrupoConsolidadoCaixa[];
  porOperador: GrupoConsolidadoCaixa[];
  comDivergencia: Array<{
    id: string;
    numero: number;
    operadorNome: string | null;
    terminalNome: string | null;
    fechadoEm: string | null;
    diferenca: number | null;
  }>;
};

function agrupar(
  caixas: CaixaHistoricoItem[],
  chave: (caixa: CaixaHistoricoItem) => { chave: string; nome: string }
) {
  const grupos = new Map<string, GrupoConsolidadoCaixa>();
  for (const caixa of caixas) {
    const { chave: id, nome } = chave(caixa);
    const grupo =
      grupos.get(id) ??
      ({
        chave: id,
        nome,
        caixas: 0,
        abertos: 0,
        divergentes: 0,
        valores: valoresZerados(),
      } satisfies GrupoConsolidadoCaixa);
    grupo.caixas += 1;
    grupo.abertos += caixa.status === "aberto" ? 1 : 0;
    grupo.divergentes += caixa.divergente ? 1 : 0;
    somarValores(grupo.valores, valoresResumoCaixa(caixa));
    grupos.set(id, grupo);
  }
  return [...grupos.values()].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
}

export function consolidarCaixas(caixas: CaixaHistoricoItem[]): ConsolidadoCaixas {
  const valores = valoresZerados();
  for (const caixa of caixas) {
    somarValores(valores, valoresResumoCaixa(caixa));
  }
  return {
    caixas: caixas.length,
    abertos: caixas.filter((caixa) => caixa.status === "aberto").length,
    fechados: caixas.filter((caixa) => caixa.status === "fechado").length,
    reabertos: caixas.filter((caixa) => caixa.reaberto).length,
    divergentes: caixas.filter((caixa) => caixa.divergente).length,
    valores,
    porTerminal: agrupar(caixas, (caixa) =>
      caixa.terminal_id
        ? { chave: caixa.terminal_id, nome: caixa.terminal_nome || "Terminal" }
        : { chave: "sem-terminal", nome: "Sem terminal" }
    ),
    porOperador: agrupar(caixas, (caixa) => ({
      chave: caixa.usuario_abertura_id,
      nome: caixa.usuario_abertura_nome || "Operador",
    })),
    comDivergencia: caixas
      .filter((caixa) => caixa.divergente)
      .map((caixa) => ({
        id: caixa.id,
        numero: caixa.numero,
        operadorNome: caixa.usuario_abertura_nome,
        terminalNome: caixa.terminal_nome,
        fechadoEm: caixa.fechado_em,
        diferenca: caixa.diferenca,
      })),
  };
}

// ---------------------------------------------------------------------------
// Linha do tempo
// ---------------------------------------------------------------------------

export type EventoLinhaDoTempoCaixa = {
  tipo: "abertura" | "fechamento" | "reabertura" | "intervencao" | "encerramento";
  em: string;
  porNome: string | null;
  detalhe: string | null;
  diferenca?: number;
};

const ROTULO_INTERVENCAO: Record<CaixaIntervencao["tipo"], string> = {
  intervencao: "Intervenção do administrador",
  fechamento_excepcional: "Fechamento excepcional",
  encerramento_administrativo: "Encerramento administrativo",
};

function detalheIntervencao(item: CaixaIntervencao) {
  const partes = [`${ROTULO_INTERVENCAO[item.tipo]}: ${item.motivo}`];
  const retrato = item.encerramento;
  if (retrato) {
    partes.push(`Operador do caixa: ${retrato.operadorNome ?? "—"}`);
    partes.push(`Terminal: ${retrato.terminalNome ?? "—"}`);
    if (retrato.esperado != null && retrato.contado != null) {
      partes.push(
        `Esperado ${formatarMoeda(retrato.esperado)}, contado ${formatarMoeda(retrato.contado)}`
      );
    }
  }
  return partes.join(" · ");
}

export function linhaDoTempoCaixa(input: {
  aberto_em: string;
  usuario_abertura_nome: string | null;
  terminal_nome: string | null;
  ciclos_fechamento: CaixaCicloFechamento[];
  reaberturas: CaixaReabertura[];
  intervencoes: CaixaIntervencao[];
}): EventoLinhaDoTempoCaixa[] {
  const eventos: EventoLinhaDoTempoCaixa[] = [
    {
      tipo: "abertura",
      em: input.aberto_em,
      porNome: input.usuario_abertura_nome,
      detalhe: input.terminal_nome ? `No ${input.terminal_nome}` : null,
    },
  ];
  for (const evento of montarHistoricoCiclos({
    ciclos: input.ciclos_fechamento,
    reaberturas: input.reaberturas,
  })) {
    if (evento.tipo === "fechamento") {
      eventos.push({
        tipo: "fechamento",
        em: evento.em,
        porNome: evento.porNome,
        detalhe: null,
        diferenca: evento.diferenca,
      });
    } else {
      eventos.push({
        tipo: "reabertura",
        em: evento.em,
        porNome: evento.porNome,
        detalhe: evento.motivo || null,
      });
    }
  }
  for (const intervencao of input.intervencoes) {
    eventos.push({
      tipo:
        intervencao.tipo === "encerramento_administrativo" ? "encerramento" : "intervencao",
      em: intervencao.em,
      porNome: intervencao.porNome,
      detalhe: detalheIntervencao(intervencao),
      ...(intervencao.encerramento?.diferenca != null
        ? { diferenca: intervencao.encerramento.diferenca }
        : {}),
    });
  }
  return eventos
    .map((evento, indice) => ({ evento, indice, ordem: Date.parse(evento.em) || 0 }))
    .sort((a, b) => a.ordem - b.ordem || a.indice - b.indice)
    .map(({ evento }) => evento);
}

export type HistoricoCaixas = {
  filtros: FiltrosHistoricoCaixa;
  caixas: CaixaHistoricoItem[];
  /** Há mais caixas no período do que o limite lido. */
  limiteAtingido: boolean;
  terminais: Array<{ id: string; nome: string }>;
  operadores: Array<{ id: string; nome: string }>;
  fechamentoCego: boolean;
  porTerminal: boolean;
};
