import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

import { totaisDoLivro } from "./saldo";
import { carregarFiadoPorCaixa } from "./fiado-periodo";
import {
  LIMITE_CAIXAS_HISTORICO,
  caixaAtendeSituacao,
  caixaTemDivergencia,
  caixaVisivelParaUsuario,
  intervaloHistoricoCaixa,
  type CaixaHistoricoItem,
  type CaixaIntervencao,
  type FiltrosHistoricoCaixa,
  type HistoricoCaixas,
} from "./historico";
import {
  deveOcultarEsperadoCaixaAberto,
  sanitizarSessaoCaixaAbertoCego,
} from "./conferencia";
import {
  idCaixaReabrirElegivel,
  sanitizarCiclosFechamentoCego,
} from "./reabertura";
import { credencialDoComputador } from "@/lib/terminais/cabecalho";
import { controleCaixaAtivoDoRegistro } from "./controle";
import { caixaDaOperacao } from "./por-terminal";
import {
  abrirGavetaAposVendaDinheiroDoRegistro,
  origemAberturaGaveta,
} from "./gaveta";
import type {
  CaixaCicloFechamento,
  CaixaEventoGaveta,
  CaixaFechamentoMeio,
  CaixaMovimento,
  CaixaReabertura,
  CaixaResumoAnterior,
  CaixaSessao,
  DevolucaoPendente,
  PainelCaixa,
  StatusCaixa,
  TipoMovimentoCaixa,
} from "./tipos";

function numero(valor: unknown) {
  const n = Number(valor ?? 0);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function texto(valor: unknown) {
  const saida = String(valor ?? "").trim();
  return saida || null;
}

function statusCaixa(valor: unknown): StatusCaixa {
  const bruto = String(valor ?? "");
  if (bruto === "aberto" || bruto === "fechado" || bruto === "cancelado") {
    return bruto;
  }
  return "fechado";
}

function tipoMovimento(valor: unknown): TipoMovimentoCaixa {
  const bruto = String(valor ?? "");
  if (
    bruto === "abertura" ||
    bruto === "suprimento" ||
    bruto === "sangria" ||
    bruto === "ajuste" ||
    bruto === "venda" ||
    bruto === "recebimento_carteira" ||
    bruto === "estorno_recebimento" ||
    bruto === "ajuste_venda" ||
    bruto === "estorno_venda"
  ) {
    return bruto;
  }
  return "ajuste";
}

type ClienteCaixa =
  | Awaited<ReturnType<typeof createClient>>
  | ReturnType<typeof createAdminClient>;

type LinhaCaixa = {
  id: string;
  empresa_id: string;
  filial_id: string | null;
  numero: number;
  usuario_abertura_id: string;
  usuario_fechamento_id: string | null;
  saldo_inicial: number | string;
  dinheiro_contado: number | string | null;
  diferenca: number | string | null;
  aberto_em: string;
  fechado_em: string | null;
  status: string;
  observacao_abertura: string | null;
  observacao_fechamento: string | null;
  reaberto?: boolean | null;
  terminal_id?: string | null;
  por_terminal?: boolean | null;
};

// "*" também funciona enquanto o banco não tiver a coluna por_terminal.
const COLUNAS_CAIXA = "*";

const COLUNAS_MOVIMENTO =
  "id, caixa_id, tipo, origem_tipo, origem_id, forma_pagamento_id, forma_tipo, forma_codigo, forma_nome, permite_troco_snapshot, afeta_caixa_fisico_snapshot, venda_id, venda_numero, cliente_nome, entrada, saida, valor_liquido, descricao, usuario_id, estorno_de_id, created_at";

type LinhaMovimento = {
  id: string;
  caixa_id: string;
  tipo: string;
  origem_tipo: string | null;
  origem_id: string | null;
  forma_pagamento_id: string | null;
  forma_tipo: string | null;
  forma_codigo: string | null;
  forma_nome: string | null;
  permite_troco_snapshot: boolean | null;
  afeta_caixa_fisico_snapshot: boolean | null;
  venda_id: string | null;
  venda_numero: number | string | null;
  cliente_nome: string | null;
  entrada: number | string;
  saida: number | string;
  valor_liquido: number | string | null;
  descricao: string | null;
  usuario_id: string;
  estorno_de_id: string | null;
  created_at: string;
};

function mapearSessao(
  linha: LinhaCaixa,
  nomes: Map<string, string>,
  ciclos: CaixaCicloFechamento[],
  reaberturas: CaixaReabertura[],
  eventosGaveta: CaixaEventoGaveta[] = [],
  terminais: Map<string, string> = new Map()
): CaixaSessao {
  return {
    id: String(linha.id),
    empresa_id: String(linha.empresa_id),
    filial_id: linha.filial_id ? String(linha.filial_id) : null,
    numero: Number(linha.numero) || 0,
    usuario_abertura_id: String(linha.usuario_abertura_id),
    usuario_abertura_nome: nomes.get(String(linha.usuario_abertura_id)) ?? null,
    usuario_fechamento_id: linha.usuario_fechamento_id
      ? String(linha.usuario_fechamento_id)
      : null,
    usuario_fechamento_nome: linha.usuario_fechamento_id
      ? nomes.get(String(linha.usuario_fechamento_id)) ?? null
      : null,
    saldo_inicial: numero(linha.saldo_inicial),
    dinheiro_contado:
      linha.dinheiro_contado === null || linha.dinheiro_contado === undefined
        ? null
        : numero(linha.dinheiro_contado),
    diferenca:
      linha.diferenca === null || linha.diferenca === undefined
        ? null
        : numero(linha.diferenca),
    aberto_em: String(linha.aberto_em),
    fechado_em: linha.fechado_em ? String(linha.fechado_em) : null,
    status: statusCaixa(linha.status),
    observacao_abertura: texto(linha.observacao_abertura),
    observacao_fechamento: texto(linha.observacao_fechamento),
    reaberto: linha.reaberto === true,
    reaberturas,
    ciclos_fechamento: ciclos,
    eventos_gaveta: eventosGaveta,
    terminal_nome: terminais.get(String(linha.terminal_id)) ?? null,
    por_terminal: linha.por_terminal === true,
    terminal_id: linha.terminal_id ? String(linha.terminal_id) : null,
  };
}

function mapearMovimento(
  linha: LinhaMovimento,
  nomes: Map<string, string>
): CaixaMovimento {
  const vendaId = linha.venda_id ? String(linha.venda_id) : null;
  const numeroVenda = Number(linha.venda_numero);
  return {
    id: String(linha.id),
    caixa_id: String(linha.caixa_id),
    tipo: tipoMovimento(linha.tipo),
    origem_tipo: texto(linha.origem_tipo),
    origem_id: linha.origem_id ? String(linha.origem_id) : null,
    forma_pagamento_id: linha.forma_pagamento_id
      ? String(linha.forma_pagamento_id)
      : null,
    forma_nome: texto(linha.forma_nome),
    forma_tipo: texto(linha.forma_tipo),
    forma_codigo: texto(linha.forma_codigo),
    permite_troco_snapshot: linha.permite_troco_snapshot === true,
    afeta_caixa_fisico_snapshot: linha.afeta_caixa_fisico_snapshot === true,
    venda_id: vendaId,
    venda_numero: Number.isFinite(numeroVenda) ? numeroVenda : null,
    cliente_nome: texto(linha.cliente_nome),
    entrada: numero(linha.entrada),
    saida: numero(linha.saida),
    valor_liquido: numero(
      linha.valor_liquido ?? Number(linha.entrada ?? 0) - Number(linha.saida ?? 0)
    ),
    descricao: texto(linha.descricao),
    usuario_id: String(linha.usuario_id),
    usuario_nome: nomes.get(String(linha.usuario_id)) ?? null,
    estorno_de_id: linha.estorno_de_id ? String(linha.estorno_de_id) : null,
    created_at: String(linha.created_at),
  };
}

async function nomesUsuarios(
  supabase: ClienteCaixa,
  ids: string[]
) {
  const unicos = [...new Set(ids.filter(Boolean))];
  const mapa = new Map<string, string>();
  if (unicos.length === 0) {
    return mapa;
  }

  const { data } = await supabase
    .from("usuarios")
    .select("id, nome")
    .in("id", unicos);

  for (const usuario of data ?? []) {
    const id = String((usuario as { id?: unknown }).id ?? "");
    const nome = texto((usuario as { nome?: unknown }).nome);
    if (id && nome) {
      mapa.set(id, nome);
    }
  }

  return mapa;
}

function mapearFechamentoMeio(linha: {
  chave?: string | null;
  forma_pagamento_id?: string | null;
  forma_nome_snapshot?: string | null;
  forma_tipo_snapshot?: string | null;
  forma_codigo_snapshot?: string | null;
  afeta_caixa_fisico_snapshot?: boolean | null;
  valor_esperado?: number | string | null;
  valor_informado?: number | string | null;
  diferenca?: number | string | null;
}): CaixaFechamentoMeio {
  const esperado = numero(linha.valor_esperado);
  const informado = numero(linha.valor_informado);
  return {
    chave: String(linha.chave ?? ""),
    forma_pagamento_id: linha.forma_pagamento_id
      ? String(linha.forma_pagamento_id)
      : null,
    forma_nome_snapshot: texto(linha.forma_nome_snapshot) || "Sem forma",
    forma_tipo_snapshot: texto(linha.forma_tipo_snapshot),
    forma_codigo_snapshot: texto(linha.forma_codigo_snapshot),
    afeta_caixa_fisico_snapshot: linha.afeta_caixa_fisico_snapshot === true,
    valor_esperado: esperado,
    valor_informado: informado,
    diferenca: numero(linha.diferenca ?? informado - esperado),
  };
}

async function carregarHistoricoFechamentos(
  supabase: ClienteCaixa,
  empresaId: string,
  idsCaixa: string[]
) {
  const ciclosPorCaixa = new Map<string, CaixaCicloFechamento[]>();
  const reaberturasPorCaixa = new Map<string, CaixaReabertura[]>();
  const conferencias = new Map<string, CaixaFechamentoMeio[]>();
  if (idsCaixa.length === 0) {
    return { ciclosPorCaixa, reaberturasPorCaixa, conferencias };
  }

  const permitidos = new Set(idsCaixa);
  const [
    { data: ciclosBrutos },
    { data: meiosBrutos },
    { data: reaberturasBrutas },
  ] = await Promise.all([
    supabase
      .from("caixa_fechamentos")
      .select(
        "id, caixa_id, versao, fechado_em, fechado_por, dinheiro_contado, dinheiro_fisico_esperado, diferenca, observacao, fechamento_cego"
      )
      .eq("empresa_id", empresaId)
      .in("caixa_id", idsCaixa)
      .order("versao", { ascending: true }),
    supabase
      .from("caixa_fechamentos_meios")
      .select(
        "caixa_id, caixa_fechamento_id, chave, forma_pagamento_id, forma_nome_snapshot, forma_tipo_snapshot, forma_codigo_snapshot, afeta_caixa_fisico_snapshot, valor_esperado, valor_informado, diferenca"
      )
      .eq("empresa_id", empresaId)
      .in("caixa_id", idsCaixa)
      .order("created_at", { ascending: true }),
    supabase
      .from("caixa_reaberturas")
      .select(
        "id, caixa_id, fechamento_id, reaberto_em, reaberto_por, motivo"
      )
      .eq("empresa_id", empresaId)
      .in("caixa_id", idsCaixa)
      .order("reaberto_em", { ascending: true }),
  ]);

  const idsUsuarios = [
    ...((ciclosBrutos ?? []) as Array<{ fechado_por?: unknown }>).map((item) =>
      String(item.fechado_por ?? "")
    ),
    ...((reaberturasBrutas ?? []) as Array<{ reaberto_por?: unknown }>).map(
      (item) => String(item.reaberto_por ?? "")
    ),
  ];
  const nomes = await nomesUsuarios(supabase, idsUsuarios);

  const meiosPorCiclo = new Map<string, CaixaFechamentoMeio[]>();
  for (const bruto of meiosBrutos ?? []) {
    const caixaId = String((bruto as { caixa_id?: unknown }).caixa_id ?? "");
    const cicloId = String(
      (bruto as { caixa_fechamento_id?: unknown }).caixa_fechamento_id ?? ""
    );
    if (!permitidos.has(caixaId) || !cicloId) {
      continue;
    }
    const lista = meiosPorCiclo.get(cicloId) ?? [];
    lista.push(
      mapearFechamentoMeio(bruto as Parameters<typeof mapearFechamentoMeio>[0])
    );
    meiosPorCiclo.set(cicloId, lista);
  }

  for (const bruto of ciclosBrutos ?? []) {
    const caixaId = String((bruto as { caixa_id?: unknown }).caixa_id ?? "");
    const cicloId = String((bruto as { id?: unknown }).id ?? "");
    if (!permitidos.has(caixaId) || !cicloId) {
      continue;
    }
    const fechadoPor = String((bruto as { fechado_por?: unknown }).fechado_por ?? "");
    const ciclo: CaixaCicloFechamento = {
      id: cicloId,
      versao: Number((bruto as { versao?: unknown }).versao ?? 0) || 0,
      fechado_em: String((bruto as { fechado_em?: unknown }).fechado_em ?? ""),
      fechado_por_id: fechadoPor,
      fechado_por_nome: nomes.get(fechadoPor) ?? null,
      dinheiro_contado: numero((bruto as { dinheiro_contado?: unknown }).dinheiro_contado),
      dinheiro_fisico_esperado: numero(
        (bruto as { dinheiro_fisico_esperado?: unknown }).dinheiro_fisico_esperado
      ),
      diferenca: numero((bruto as { diferenca?: unknown }).diferenca),
      observacao: texto((bruto as { observacao?: unknown }).observacao),
      fechamento_cego:
        (bruto as { fechamento_cego?: unknown }).fechamento_cego === true,
      meios: meiosPorCiclo.get(cicloId) ?? [],
    };
    const lista = ciclosPorCaixa.get(caixaId) ?? [];
    lista.push(ciclo);
    ciclosPorCaixa.set(caixaId, lista);
  }

  for (const [caixaId, ciclos] of ciclosPorCaixa) {
    const ultimo = ciclos[ciclos.length - 1];
    conferencias.set(caixaId, ultimo?.meios ?? []);
  }

  for (const bruto of reaberturasBrutas ?? []) {
    const caixaId = String((bruto as { caixa_id?: unknown }).caixa_id ?? "");
    if (!permitidos.has(caixaId)) {
      continue;
    }
    const porId = String((bruto as { reaberto_por?: unknown }).reaberto_por ?? "");
    const lista = reaberturasPorCaixa.get(caixaId) ?? [];
    lista.push({
      id: String((bruto as { id?: unknown }).id ?? ""),
      fechamento_id: String((bruto as { fechamento_id?: unknown }).fechamento_id ?? ""),
      reaberto_em: String((bruto as { reaberto_em?: unknown }).reaberto_em ?? ""),
      reaberto_por_id: porId,
      reaberto_por_nome: nomes.get(porId) ?? null,
      motivo: texto((bruto as { motivo?: unknown }).motivo) || "",
    });
    reaberturasPorCaixa.set(caixaId, lista);
  }

  return { ciclosPorCaixa, reaberturasPorCaixa, conferencias };
}

async function carregarEventosGaveta(
  supabase: ClienteCaixa,
  empresaId: string,
  idsCaixa: string[],
  nomes: Map<string, string>
) {
  const porCaixa = new Map<string, CaixaEventoGaveta[]>();
  if (idsCaixa.length === 0) {
    return porCaixa;
  }

  const { data } = await supabase
    .from("caixa_eventos")
    .select("id, caixa_id, tipo, origem, venda_id, usuario_id, created_at")
    .eq("empresa_id", empresaId)
    .eq("tipo", "abertura_gaveta")
    .in("caixa_id", idsCaixa)
    .order("created_at", { ascending: false });

  const permitidos = new Set(idsCaixa);
  for (const bruto of data ?? []) {
    const caixaId = String((bruto as { caixa_id?: unknown }).caixa_id ?? "");
    if (!permitidos.has(caixaId)) {
      continue;
    }
    const origem = origemAberturaGaveta((bruto as { origem?: unknown }).origem);
    if (!origem) {
      continue;
    }
    const usuarioId = String((bruto as { usuario_id?: unknown }).usuario_id ?? "");
    const lista = porCaixa.get(caixaId) ?? [];
    lista.push({
      id: String((bruto as { id?: unknown }).id ?? ""),
      caixa_id: caixaId,
      tipo: "abertura_gaveta",
      origem,
      venda_id: (bruto as { venda_id?: unknown }).venda_id
        ? String((bruto as { venda_id?: unknown }).venda_id)
        : null,
      usuario_id: usuarioId,
      usuario_nome: nomes.get(usuarioId) ?? null,
      created_at: String((bruto as { created_at?: unknown }).created_at ?? ""),
    });
    porCaixa.set(caixaId, lista);
  }

  return porCaixa;
}

export async function carregarConfiguracaoCaixaEmpresa(
  supabase: ClienteCaixa,
  empresaId: string
) {
  const { data } = await supabase
    .from("caixa_configuracoes")
    .select("*")
    .eq("empresa_id", empresaId)
    .maybeSingle();

  if (!data || String((data as { empresa_id?: unknown }).empresa_id) !== empresaId) {
    return {
      fechamentoCego: false,
      porTerminal: false,
      somentePareado: false,
      controleAtivo: controleCaixaAtivoDoRegistro(undefined),
      abrirGavetaAposVendaDinheiro: abrirGavetaAposVendaDinheiroDoRegistro(undefined),
    };
  }

  return {
    fechamentoCego:
      (data as { fechamento_caixa_cego?: unknown }).fechamento_caixa_cego === true,
    porTerminal:
      (data as { caixa_por_terminal?: unknown }).caixa_por_terminal === true,
    somentePareado:
      (data as { vender_somente_pareado?: unknown }).vender_somente_pareado ===
      true,
    controleAtivo: controleCaixaAtivoDoRegistro(
      (data as { controle_caixa_ativo?: unknown }).controle_caixa_ativo
    ),
    abrirGavetaAposVendaDinheiro: abrirGavetaAposVendaDinheiroDoRegistro(
      (data as { abrir_gaveta_apos_venda_dinheiro?: unknown })
        .abrir_gaveta_apos_venda_dinheiro
    ),
  };
}

export async function carregarFechamentoCego(
  supabase: ClienteCaixa,
  empresaId: string
) {
  const cfg = await carregarConfiguracaoCaixaEmpresa(supabase, empresaId);
  return cfg.fechamentoCego;
}

async function mapearLivro(
  supabase: ClienteCaixa,
  movimentos: LinhaMovimento[],
  idsUsuarios: string[]
) {
  const nomes = await nomesUsuarios(supabase, idsUsuarios);
  return {
    nomes,
    livro: movimentos.map((item) => mapearMovimento(item, nomes)),
  };
}

async function carregarDevolucoesPendentes(
  supabase: ClienteCaixa,
  empresaId: string
): Promise<DevolucaoPendente[]> {
  const { data } = await supabase
    .from("vendas_devolucoes")
    .select(
      "id, venda_id, venda_numero, cliente_nome, forma_nome, afeta_caixa_fisico, valor, created_at"
    )
    .eq("empresa_id", empresaId)
    .eq("status", "pendente")
    .order("created_at", { ascending: true })
    .limit(100);

  return (data ?? []).map((linha) => ({
    id: String(linha.id),
    venda_id: String(linha.venda_id),
    venda_numero: linha.venda_numero == null ? null : Number(linha.venda_numero),
    cliente_nome: texto(linha.cliente_nome),
    forma_nome: texto(linha.forma_nome),
    afeta_caixa_fisico: linha.afeta_caixa_fisico === true,
    valor: numero(linha.valor),
    created_at: String(linha.created_at),
  }));
}

async function nomesTerminais(supabase: ClienteCaixa, empresaId: string) {
  const { data } = await supabase
    .from("terminais")
    .select("id, nome")
    .eq("empresa_id", empresaId);
  return new Map((data ?? []).map((item) => [String(item.id), String(item.nome)]));
}

/** Nome do terminal, só se for desta empresa. Para identificar o caixa no PDV. */
export async function nomeTerminalDaEmpresa(empresaId: string, terminalId: string | null) {
  const empresa = String(empresaId ?? "").trim();
  const terminal = String(terminalId ?? "").trim();
  if (!empresa || !terminal) {
    return null;
  }
  const { data } = await createAdminClient()
    .from("terminais")
    .select("id, empresa_id, nome")
    .eq("empresa_id", empresa)
    .eq("id", terminal)
    .maybeSingle();
  if (!data || String(data.empresa_id) !== empresa) {
    return null;
  }
  return texto(data.nome);
}

/** O caixa pedido só aparece para quem registrou a intervenção há até 30 minutos. */
async function intervencaoVigente(
  supabase: ClienteCaixa,
  empresaId: string,
  caixaId: string,
  usuarioId: string
) {
  const { data } = await supabase
    .from("caixa_eventos")
    .select("id")
    .eq("empresa_id", empresaId)
    .eq("caixa_id", caixaId)
    .eq("usuario_id", usuarioId)
    .eq("tipo", "intervencao")
    .gt("created_at", new Date(Date.now() - 30 * 60 * 1000).toISOString())
    .limit(1);
  return Boolean(data?.length);
}

/**
 * Livro, nomes, fechamentos, reaberturas, gaveta e terminais de um conjunto de
 * caixas já filtrado pela empresa. Base comum da tela do caixa e do histórico.
 */
async function carregarBaseCaixas(
  supabase: ClienteCaixa,
  empresaId: string,
  caixas: LinhaCaixa[]
) {
  const idsCaixa = caixas.map((caixa) => caixa.id);
  let movimentos: LinhaMovimento[] = [];

  if (idsCaixa.length > 0) {
    const { data: movimentosBrutos } = await supabase
      .from("caixa_movimentacoes")
      .select(COLUNAS_MOVIMENTO)
      .eq("empresa_id", empresaId)
      .in("caixa_id", idsCaixa)
      .order("created_at", { ascending: true });

    const permitidos = new Set(idsCaixa);
    movimentos = ((movimentosBrutos ?? []) as LinhaMovimento[]).filter((linha) =>
      permitidos.has(String(linha.caixa_id))
    );
  }

  const { nomes, livro } = await mapearLivro(supabase, movimentos, [
    ...caixas.map((caixa) => caixa.usuario_abertura_id),
    ...caixas.map((caixa) => caixa.usuario_fechamento_id ?? ""),
    ...movimentos.map((movimento) => movimento.usuario_id),
  ]);
  const [historico, eventosPorCaixa] = await Promise.all([
    carregarHistoricoFechamentos(supabase, empresaId, idsCaixa),
    carregarEventosGaveta(supabase, empresaId, idsCaixa, nomes),
  ]);
  const idsUsuariosEventos = [...eventosPorCaixa.values()].flatMap((lista) =>
    lista.map((evento) => evento.usuario_id)
  );
  const nomesEventos = await nomesUsuarios(supabase, idsUsuariosEventos);
  for (const [chave, nome] of nomesEventos) {
    nomes.set(chave, nome);
  }
  for (const lista of eventosPorCaixa.values()) {
    for (const evento of lista) {
      evento.usuario_nome = nomes.get(evento.usuario_id) ?? null;
    }
  }

  const porCaixa = new Map<string, CaixaMovimento[]>();
  for (const mapeado of livro) {
    const lista = porCaixa.get(mapeado.caixa_id) ?? [];
    lista.push(mapeado);
    porCaixa.set(mapeado.caixa_id, lista);
  }

  const terminais = caixas.some((caixa) => caixa.terminal_id)
    ? await nomesTerminais(supabase, empresaId)
    : new Map<string, string>();

  return { porCaixa, nomes, historico, eventosPorCaixa, terminais };
}

function resumoAnterior(
  linha: LinhaCaixa,
  base: Awaited<ReturnType<typeof carregarBaseCaixas>>
): CaixaResumoAnterior {
  const { historico } = base;
  const sessao = mapearSessao(
    linha,
    base.nomes,
    historico.ciclosPorCaixa.get(linha.id) ?? [],
    historico.reaberturasPorCaixa.get(linha.id) ?? [],
    base.eventosPorCaixa.get(linha.id) ?? [],
    base.terminais
  );
  const movimentosCaixa = base.porCaixa.get(sessao.id) ?? [];
  return {
    ...sessao,
    ...totaisDoLivro(movimentosCaixa),
    movimentos: movimentosCaixa,
    conferencia: historico.conferencias.get(sessao.id) ?? [],
  };
}

/** Intervenções e fechamentos excepcionais do administrador, com o motivo. */
async function carregarIntervencoes(
  supabase: ClienteCaixa,
  empresaId: string,
  idsCaixa: string[]
) {
  const porCaixa = new Map<string, CaixaIntervencao[]>();
  if (idsCaixa.length === 0) {
    return porCaixa;
  }
  const { data } = await supabase
    .from("caixa_eventos")
    .select("id, caixa_id, tipo, usuario_id, motivo, created_at")
    .eq("empresa_id", empresaId)
    .in("tipo", ["intervencao", "fechamento_excepcional"])
    .in("caixa_id", idsCaixa)
    .order("created_at", { ascending: true });

  const linhas = (data ?? []) as Array<{
    id: unknown;
    caixa_id: unknown;
    tipo: unknown;
    usuario_id: unknown;
    motivo: unknown;
    created_at: unknown;
  }>;
  const permitidos = new Set(idsCaixa);
  const nomes = await nomesUsuarios(
    supabase,
    linhas.map((linha) => String(linha.usuario_id ?? ""))
  );
  for (const linha of linhas) {
    const caixaId = String(linha.caixa_id ?? "");
    if (!permitidos.has(caixaId)) {
      continue;
    }
    const lista = porCaixa.get(caixaId) ?? [];
    lista.push({
      id: String(linha.id ?? ""),
      tipo: linha.tipo === "fechamento_excepcional" ? "fechamento_excepcional" : "intervencao",
      em: String(linha.created_at ?? ""),
      porNome: nomes.get(String(linha.usuario_id ?? "")) ?? null,
      motivo: texto(linha.motivo) || "",
    });
    porCaixa.set(caixaId, lista);
  }
  return porCaixa;
}

/**
 * Histórico filtrado da Fase 4. Quem chama valida sessão, permissão do caixa
 * e empresa; `gestor` é a permissão de administrador já conferida.
 * Sem `gestor`, vale `caixaVisivelParaUsuario`.
 */
export async function carregarHistoricoCaixas(
  empresaId: string,
  filtros: FiltrosHistoricoCaixa,
  opcoes: {
    usuarioId: string;
    gestor: boolean;
    podeRevelarEsperadoCego: boolean;
  }
): Promise<HistoricoCaixas> {
  const supabase = createAdminClient();
  const id = String(empresaId ?? "").trim();
  const configuracao = await carregarConfiguracaoCaixaEmpresa(supabase, id);

  let consulta = supabase.from("caixas").select(COLUNAS_CAIXA).eq("empresa_id", id);
  if (filtros.situacao === "aberto") {
    consulta = consulta.eq("status", "aberto");
  } else {
    const { inicio, fim } = intervaloHistoricoCaixa(filtros);
    consulta = consulta.gte("aberto_em", inicio).lt("aberto_em", fim);
  }
  if (filtros.terminalId) {
    consulta = consulta.eq("terminal_id", filtros.terminalId);
  }
  if (filtros.operadorId) {
    consulta = consulta.eq("usuario_abertura_id", filtros.operadorId);
  }
  if (!opcoes.gestor && configuracao.porTerminal) {
    // Antes do limite, para os caixas dos outros não ocuparem as vagas.
    consulta = consulta.eq("usuario_abertura_id", opcoes.usuarioId);
  }
  const { data: brutas } = await consulta
    .order("aberto_em", { ascending: false })
    .limit(LIMITE_CAIXAS_HISTORICO + 1);

  const visiveis = ((brutas ?? []) as LinhaCaixa[]).filter(
    (linha) =>
      String(linha.empresa_id) === id &&
      caixaVisivelParaUsuario({
        caixa: {
          por_terminal: linha.por_terminal,
          usuario_abertura_id: String(linha.usuario_abertura_id),
        },
        usuarioId: opcoes.usuarioId,
        gestor: opcoes.gestor,
        modoIndependente: configuracao.porTerminal,
      })
  );
  const limiteAtingido = visiveis.length > LIMITE_CAIXAS_HISTORICO;
  const linhas = visiveis.slice(0, LIMITE_CAIXAS_HISTORICO);

  const [base, intervencoes, fiado, terminaisEmpresa] = await Promise.all([
    carregarBaseCaixas(supabase, id, linhas),
    carregarIntervencoes(
      supabase,
      id,
      linhas.map((linha) => linha.id)
    ),
    carregarFiadoPorCaixa(supabase, id, linhas),
    nomesTerminais(supabase, id),
  ]);
  for (const [chave, nome] of terminaisEmpresa) {
    base.terminais.set(chave, nome);
  }

  const caixas: CaixaHistoricoItem[] = [];
  for (const linha of linhas) {
    const resumo = resumoAnterior(linha, base);
    const item: CaixaHistoricoItem = {
      ...resumo,
      terminal_nome: base.terminais.get(String(linha.terminal_id)) ?? null,
      por_terminal: linha.por_terminal === true,
      terminal_id: linha.terminal_id ? String(linha.terminal_id) : null,
      fiado: fiado.get(linha.id) ?? 0,
      intervencoes: intervencoes.get(linha.id) ?? [],
      divergente: caixaTemDivergencia(resumo),
    };
    const ocultar = deveOcultarEsperadoCaixaAberto({
      fechamentoCego: configuracao.fechamentoCego,
      caixaAberto: item.status === "aberto",
      podeRevelarEsperado: opcoes.podeRevelarEsperadoCego,
    });
    const final: CaixaHistoricoItem = ocultar
      ? {
          ...sanitizarSessaoCaixaAbertoCego(item),
          ciclos_fechamento: sanitizarCiclosFechamentoCego(item.ciclos_fechamento),
          fiado: null,
        }
      : item;
    if (caixaAtendeSituacao(final, filtros.situacao)) {
      caixas.push(final);
    }
  }

  const operadores = new Map<string, string>();
  for (const linha of visiveis) {
    const operadorId = String(linha.usuario_abertura_id);
    operadores.set(operadorId, base.nomes.get(operadorId) ?? "Operador");
  }
  if (filtros.operadorId && !operadores.has(filtros.operadorId)) {
    const nomes = await nomesUsuarios(supabase, [filtros.operadorId]);
    const nome = nomes.get(filtros.operadorId);
    if (nome && opcoes.gestor) {
      operadores.set(filtros.operadorId, nome);
    }
  }
  if (!opcoes.gestor && opcoes.usuarioId && !operadores.has(opcoes.usuarioId)) {
    const nomes = await nomesUsuarios(supabase, [opcoes.usuarioId]);
    operadores.set(opcoes.usuarioId, nomes.get(opcoes.usuarioId) ?? "Você");
  }

  return {
    filtros,
    caixas,
    limiteAtingido,
    terminais: [...terminaisEmpresa]
      .map(([chave, nome]) => ({ id: chave, nome }))
      .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")),
    operadores: [...operadores]
      .map(([chave, nome]) => ({ id: chave, nome }))
      .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")),
    fechamentoCego: configuracao.fechamentoCego,
    porTerminal: configuracao.porTerminal,
  };
}

/**
 * Lê o livro com o cliente do servidor: no fechamento cego, o banco esconde o
 * caixa aberto de quem consulta direto. Quem chama valida sessão, permissão e
 * empresa antes; toda consulta filtra por empresa.
 */
export async function carregarPainelCaixa(
  empresaId: string,
  opcoes?: {
    podeRevelarEsperadoCego?: boolean;
    /** Da sessão. Sem ele, o caixa por terminal não tem caixa atual. */
    usuarioId?: string;
    /** Permissão de administrador conferida por quem chama. */
    gestor?: boolean;
    /** Caixa de outro operador, sob intervenção. */
    caixaId?: string;
  }
): Promise<PainelCaixa> {
  const supabase = createAdminClient();
  const id = String(empresaId ?? "").trim();

  const { data: caixasBrutas } = await supabase
    .from("caixas")
    .select(COLUNAS_CAIXA)
    .eq("empresa_id", id)
    .order("aberto_em", { ascending: false })
    .limit(120);

  const caixas = ((caixasBrutas ?? []) as LinhaCaixa[]).filter(
    (linha) => String(linha.empresa_id) === id
  );
  const [base, devolucoesPendentes, configuracao] = await Promise.all([
    carregarBaseCaixas(supabase, id, caixas),
    carregarDevolucoesPendentes(supabase, id),
    carregarConfiguracaoCaixaEmpresa(supabase, id),
  ]);
  const { nomes, historico, eventosPorCaixa, porCaixa, terminais } = base;
  const fechamentoCego = configuracao.fechamentoCego;
  const terminalId = configuracao.porTerminal
    ? (await credencialDoComputador(id))?.terminalId ?? null
    : null;
  const usuarioId = opcoes?.usuarioId ?? "";
  const abertos = caixas.filter((caixa) => caixa.status === "aberto");
  const pedido =
    (opcoes?.gestor &&
      usuarioId &&
      abertos.find((caixa) => caixa.por_terminal && caixa.id === opcoes.caixaId)) ||
    null;
  const emIntervencao =
    pedido && (await intervencaoVigente(supabase, id, pedido.id, usuarioId))
      ? pedido
      : null;
  const aberto =
    emIntervencao ?? caixaDaOperacao(abertos, { terminalId, usuarioId });
  const atuaisMovimentos = aberto ? porCaixa.get(aberto.id) ?? [] : [];
  const totaisAtual = totaisDoLivro(atuaisMovimentos);
  const atualBruto = aberto
    ? {
        ...mapearSessao(
          aberto,
          nomes,
          historico.ciclosPorCaixa.get(aberto.id) ?? [],
          historico.reaberturasPorCaixa.get(aberto.id) ?? [],
          eventosPorCaixa.get(aberto.id) ?? [],
          terminais
        ),
        ...totaisAtual,
        movimentos: atuaisMovimentos,
      }
    : null;
  const ocultarAberto = deveOcultarEsperadoCaixaAberto({
    fechamentoCego,
    caixaAberto: Boolean(aberto),
    podeRevelarEsperado: opcoes?.podeRevelarEsperadoCego === true,
  });

  const anteriores: CaixaResumoAnterior[] = caixas
    .filter(
      (caixa) =>
        caixa.status !== "aberto" &&
        caixaVisivelParaUsuario({
          caixa: {
            por_terminal: caixa.por_terminal,
            usuario_abertura_id: String(caixa.usuario_abertura_id),
          },
          usuarioId,
          gestor: opcoes?.gestor === true,
          modoIndependente: configuracao.porTerminal,
        })
    )
    .map((linha) => resumoAnterior(linha, base));

  const atualSanitizado =
    atualBruto && ocultarAberto
      ? {
          ...sanitizarSessaoCaixaAbertoCego(atualBruto),
          ciclos_fechamento: sanitizarCiclosFechamentoCego(
            atualBruto.ciclos_fechamento
          ),
        }
      : atualBruto;

  const doMesmoModo = caixas.filter(
    (caixa) =>
      (caixa.por_terminal === true) === configuracao.porTerminal &&
      (!configuracao.porTerminal ||
        (terminalId !== null && caixa.terminal_id === terminalId))
  );
  const reabrirId = idCaixaReabrirElegivel(
    doMesmoModo.map((caixa) => ({
      id: caixa.id,
      status: statusCaixa(caixa.status),
      aberto_em: String(caixa.aberto_em),
      numero: Number(caixa.numero) || 0,
      filial_id: caixa.filial_id ? String(caixa.filial_id) : null,
    }))
  );
  const podeReabrir =
    !configuracao.porTerminal ||
    opcoes?.gestor === true ||
    doMesmoModo.some(
      (caixa) => caixa.id === reabrirId && caixa.usuario_abertura_id === usuarioId
    );

  return {
    porTerminal: configuracao.porTerminal,
    intervencao: emIntervencao !== null,
    totalAbertos: abertos.length,
    outrosAbertos: abertos
      .filter(
        (caixa) =>
          caixa.id !== aberto?.id &&
          (opcoes?.gestor === true ||
            (terminalId !== null && caixa.terminal_id === terminalId))
      )
      .map((caixa) => ({
        id: caixa.id,
        numero: Number(caixa.numero) || 0,
        operadorNome: nomes.get(String(caixa.usuario_abertura_id)) ?? null,
        terminalNome: terminais.get(String(caixa.terminal_id)) ?? null,
        abertoEm: String(caixa.aberto_em),
        nesteTerminal: terminalId !== null && caixa.terminal_id === terminalId,
      })),
    atual: atualSanitizado,
    anteriores,
    devolucoesPendentes,
    fechamentoCego,
    controleAtivo: configuracao.controleAtivo,
    caixaReabrirElegivelId: podeReabrir ? reabrirId : null,
  };
}

/** Nulo quando o caixa não existe na empresa ou este usuário não pode vê-lo. */
export async function carregarDetalheCaixa(input: {
  empresaId: string;
  caixaId: string;
  /** Da sessão. */
  usuarioId: string;
  /** Permissão de administrador conferida por quem chama. */
  gestor: boolean;
  podeRevelarEsperadoCego?: boolean;
}) {
  const supabase = createAdminClient();
  const empresaId = String(input.empresaId ?? "").trim();
  const caixaId = String(input.caixaId ?? "").trim();

  const { data: linha, error } = await supabase
    .from("caixas")
    .select(COLUNAS_CAIXA)
    .eq("empresa_id", empresaId)
    .eq("id", caixaId)
    .maybeSingle();

  if (error || !linha || String((linha as LinhaCaixa).empresa_id) !== empresaId) {
    return null;
  }

  const configuracao = await carregarConfiguracaoCaixaEmpresa(supabase, empresaId);
  if (
    !caixaVisivelParaUsuario({
      caixa: {
        por_terminal: (linha as LinhaCaixa).por_terminal,
        usuario_abertura_id: String((linha as LinhaCaixa).usuario_abertura_id),
      },
      usuarioId: input.usuarioId,
      gestor: input.gestor,
      modoIndependente: configuracao.porTerminal,
    })
  ) {
    return null;
  }

  const { data: movimentos } = await supabase
    .from("caixa_movimentacoes")
    .select(COLUNAS_MOVIMENTO)
    .eq("empresa_id", empresaId)
    .eq("caixa_id", caixaId)
    .order("created_at", { ascending: true });

  const linhas = ((movimentos ?? []) as LinhaMovimento[]).filter(
    (item) => String(item.caixa_id) === caixaId
  );
  const { nomes, livro } = await mapearLivro(supabase, linhas, [
    (linha as LinhaCaixa).usuario_abertura_id,
    (linha as LinhaCaixa).usuario_fechamento_id ?? "",
    ...linhas.map((item) => item.usuario_id),
  ]);
  const conferencias = await carregarHistoricoFechamentos(
    supabase,
    empresaId,
    [caixaId]
  );
  const eventosPorCaixa = await carregarEventosGaveta(
    supabase,
    empresaId,
    [caixaId],
    nomes
  );
  const idsUsuariosEventos = (eventosPorCaixa.get(caixaId) ?? []).map(
    (evento) => evento.usuario_id
  );
  const nomesEventos = await nomesUsuarios(supabase, idsUsuariosEventos);
  for (const [chave, nome] of nomesEventos) {
    nomes.set(chave, nome);
  }
  const eventos = (eventosPorCaixa.get(caixaId) ?? []).map((evento) => ({
    ...evento,
    usuario_nome: nomes.get(evento.usuario_id) ?? null,
  }));
  const fechamentoCego = configuracao.fechamentoCego;
  const [fiadoPorCaixa, intervencoesPorCaixa, terminais] =
    await Promise.all([
      carregarFiadoPorCaixa(supabase, empresaId, [linha as LinhaCaixa]),
      carregarIntervencoes(supabase, empresaId, [caixaId]),
      (linha as LinhaCaixa).terminal_id
        ? nomesTerminais(supabase, empresaId)
        : Promise.resolve(new Map<string, string>()),
    ]);
  const detalhe = {
    ...mapearSessao(
      linha as LinhaCaixa,
      nomes,
      conferencias.ciclosPorCaixa.get(caixaId) ?? [],
      conferencias.reaberturasPorCaixa.get(caixaId) ?? [],
      eventos,
      terminais
    ),
    ...totaisDoLivro(livro),
    movimentos: livro,
    conferencia: conferencias.conferencias.get(caixaId) ?? [],
    fiado: fiadoPorCaixa.get(caixaId) ?? 0,
    intervencoes: intervencoesPorCaixa.get(caixaId) ?? [],
  };
  const ocultar = deveOcultarEsperadoCaixaAberto({
    fechamentoCego,
    caixaAberto: detalhe.status === "aberto",
    podeRevelarEsperado: input.podeRevelarEsperadoCego === true,
  });

  if (!ocultar) {
    return detalhe;
  }

  return {
    ...sanitizarSessaoCaixaAbertoCego(detalhe),
    ciclos_fechamento: sanitizarCiclosFechamentoCego(detalhe.ciclos_fechamento),
    fiado: null,
  };
}
