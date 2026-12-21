import { classificarFormaCaixa } from "./formas";
import { montarHistoricoCiclos } from "./reabertura";
import { rotuloStatusDiferencaCaixa, statusDiferencaCaixa } from "./conferencia";
import type {
  CaixaCicloFechamento,
  CaixaFechamentoMeio,
  CaixaMovimento,
  CaixaReabertura,
  CaixaSessao,
  CaixaTotais,
} from "./tipos";
import { formatarData, formatarDataHora, formatarMoeda } from "@/lib/relatorios/formatacao";
import {
  ROTULO_SITUACAO_FILTRO_CAIXA,
  linhaDoTempoCaixa,
  valoresResumoCaixa,
  type CaixaIntervencao,
  type ConsolidadoCaixas,
  type FiltrosHistoricoCaixa,
  type GrupoConsolidadoCaixa,
  type ValoresResumoCaixa,
} from "./historico";

const ROTULO_TIPO: Record<string, string> = {
  abertura: "Abertura",
  suprimento: "Suprimento",
  sangria: "Sangria",
  ajuste: "Ajuste",
  venda: "Venda",
  recebimento_carteira: "Recebimento Carteira",
  estorno_recebimento: "Estorno de recebimento",
  ajuste_venda: "Edicao de venda",
  estorno_venda: "Devolucao de venda",
};

export type RelatorioCaixaEmpresa = {
  razaoSocial: string;
  nomeFantasia: string | null;
  cnpj: string;
  logoUrl: string | null;
  filialNome: string | null;
};

export type RelatorioCaixaDados = CaixaSessao &
  CaixaTotais & {
    movimentos: CaixaMovimento[];
    conferencia: CaixaFechamentoMeio[];
  };

function moeda(valor: number | null | undefined) {
  if (valor === null || valor === undefined) {
    return "—";
  }
  return formatarMoeda(valor);
}

function texto(valor: string | null | undefined) {
  const saida = String(valor ?? "").trim();
  return saida || "—";
}

function referenciaMovimento(movimento: CaixaMovimento) {
  if (movimento.venda_numero != null) {
    return `Venda #${movimento.venda_numero}`;
  }
  if (movimento.venda_id) {
    return "Venda";
  }
  return texto(movimento.descricao);
}

function agruparMeiosRelatorio(meios: CaixaFechamentoMeio[]) {
  const grupos: Record<
    "dinheiro" | "pix" | "debito" | "credito" | "outros",
    { esperado: number; informado: number; diferenca: number }
  > = {
    dinheiro: { esperado: 0, informado: 0, diferenca: 0 },
    pix: { esperado: 0, informado: 0, diferenca: 0 },
    debito: { esperado: 0, informado: 0, diferenca: 0 },
    credito: { esperado: 0, informado: 0, diferenca: 0 },
    outros: { esperado: 0, informado: 0, diferenca: 0 },
  };

  for (const meio of meios) {
    const classe = classificarFormaCaixa({
      tipo: meio.forma_tipo_snapshot,
      codigo: meio.forma_codigo_snapshot,
      nome: meio.forma_nome_snapshot,
    });
    const chave =
      classe === "dinheiro" ||
      classe === "pix" ||
      classe === "debito" ||
      classe === "credito"
        ? classe
        : "outros";
    grupos[chave].esperado += meio.valor_esperado;
    grupos[chave].informado += meio.valor_informado;
    grupos[chave].diferenca += meio.diferenca;
  }

  return grupos;
}

function linhasMeios(meios: CaixaFechamentoMeio[], fechado: boolean) {
  const grupos = agruparMeiosRelatorio(meios);
  const rotulos: Array<[keyof typeof grupos, string]> = [
    ["dinheiro", "Dinheiro"],
    ["pix", "PIX"],
    ["debito", "Debito"],
    ["credito", "Credito"],
    ["outros", "Outros"],
  ];
  const linhas: string[] = [];
  for (const [chave, rotulo] of rotulos) {
    const grupo = grupos[chave];
    if (
      grupo.esperado === 0 &&
      grupo.informado === 0 &&
      chave === "outros"
    ) {
      continue;
    }
    if (fechado) {
      linhas.push(
        `${rotulo}: esperado ${moeda(grupo.esperado)} | informado ${moeda(grupo.informado)} | diferenca ${moeda(grupo.diferenca)}`
      );
    } else {
      linhas.push(`${rotulo}: esperado ${moeda(grupo.esperado)}`);
    }
  }
  return linhas;
}

export function nomeArquivoRelatorioCaixa(input: {
  numero: number;
  aberto_em: string;
}) {
  const data = String(input.aberto_em ?? "").slice(0, 10).replace(/-/g, "");
  return `caixa-${input.numero}${data ? `-${data}` : ""}.pdf`;
}

export function urlPdfRelatorioCaixa(
  caixaId: string,
  download = false,
  papel?: string
) {
  const params = new URLSearchParams();
  if (download) {
    params.set("download", "1");
  }
  if (papel === "58mm" || papel === "80mm" || papel === "a4") {
    params.set("papel", papel);
  }
  const qs = params.toString();
  return `/api/impressao/caixa/${caixaId}${qs ? `?${qs}` : ""}`;
}

export function linhasRelatorioCaixaPdf(input: {
  empresa: RelatorioCaixaEmpresa;
  caixa: RelatorioCaixaDados;
  ocultarEsperado?: boolean;
}): string[] {
  const { empresa, caixa } = input;
  const fechado = caixa.status === "fechado";
  const meios =
    caixa.ciclos_fechamento.at(-1)?.meios ??
    caixa.conferencia ??
    [];
  const diferenca = caixa.diferenca;
  const statusDif =
    fechado && diferenca != null ? rotuloStatusDiferencaCaixa(statusDiferencaCaixa(diferenca)) : null;
  const linhas: string[] = [
    empresa.razaoSocial || empresa.nomeFantasia || "Empresa",
    empresa.cnpj ? `CNPJ: ${empresa.cnpj}` : "CNPJ: —",
  ];

  if (empresa.filialNome) {
    linhas.push(`Filial: ${empresa.filialNome}`);
  }

  linhas.push(
    "",
    `Caixa #${caixa.numero}`,
    `Status: ${caixa.status}${caixa.reaberto ? " · REABERTO" : ""}`,
    `Abertura: ${formatarDataHora(caixa.aberto_em)} por ${texto(caixa.usuario_abertura_nome)}`
  );

  if (fechado) {
    linhas.push(
      `Fechamento: ${formatarDataHora(caixa.fechado_em)} por ${texto(caixa.usuario_fechamento_nome)}`
    );
  }

  if (caixa.reaberto) {
    const ultima = caixa.reaberturas.at(-1);
    linhas.push("SESSAO REABERTA");
    if (ultima) {
      linhas.push(
        `Reaberto em ${formatarDataHora(ultima.reaberto_em)} por ${texto(ultima.reaberto_por_nome)}`
      );
      linhas.push(`Motivo: ${ultima.motivo}`);
    }
  }

  linhas.push("", "Resumo financeiro");
  linhas.push(`Saldo inicial: ${moeda(caixa.saldoInicial)}`);
  linhas.push(`Total de vendas: ${moeda(caixa.vendasTotal)}`);
  linhas.push(`Total recebido em Carteira: ${moeda(caixa.recebimentosCarteira)}`);
  linhas.push(`Suprimentos: ${moeda(caixa.suprimentos)}`);
  linhas.push(`Sangrias: ${moeda(caixa.sangrias)}`);
  linhas.push(`Estornos: ${moeda(caixa.estornos)}`);
  if (input.ocultarEsperado) {
    linhas.push("Dinheiro fisico esperado: —");
  } else {
    linhas.push(`Dinheiro fisico esperado: ${moeda(caixa.saldoAtual)}`);
  }
  if (fechado) {
    linhas.push(`Dinheiro contado: ${moeda(caixa.dinheiro_contado)}`);
    linhas.push(`Diferenca: ${moeda(caixa.diferenca)}`);
    if (statusDif) {
      linhas.push(`Resultado: ${statusDif}`);
    }
  }

  linhas.push("", "Por meio de pagamento");
  if (meios.length === 0) {
    linhas.push("Sem snapshot de meios neste ciclo.");
  } else {
    linhas.push(
      ...linhasMeios(meios, fechado && input.ocultarEsperado !== true)
    );
  }

  const historico = montarHistoricoCiclos({
    ciclos: caixa.ciclos_fechamento,
    reaberturas: caixa.reaberturas,
  });
  if (historico.length > 0) {
    linhas.push("", "Historico de fechamentos e reaberturas");
    for (const evento of historico) {
      if (evento.tipo === "fechamento") {
        linhas.push(
          `Fechado em ${formatarDataHora(evento.em)} por ${texto(evento.porNome)} · Diferenca: ${moeda(evento.diferenca)}`
        );
      } else {
        linhas.push(
          `Reaberto em ${formatarDataHora(evento.em)} por ${texto(evento.porNome)}`
        );
        linhas.push(`Motivo: ${evento.motivo}`);
      }
    }
  }

  linhas.push("", "Movimentacoes");
  linhas.push(
    "Horario | Tipo | Ref | Cliente | Forma | Recebido | Troco | Liquido | Entrada | Saida | Operador"
  );
  if (caixa.movimentos.length === 0) {
    linhas.push("Nenhuma movimentacao.");
  } else {
    for (const movimento of caixa.movimentos) {
      const oculto = movimento.valores_ocultos === true;
      const troco =
        movimento.tipo === "venda" || movimento.tipo === "recebimento_carteira"
          ? movimento.saida
          : 0;
      linhas.push(
        [
          formatarDataHora(movimento.created_at),
          ROTULO_TIPO[movimento.tipo] ?? movimento.tipo,
          referenciaMovimento(movimento),
          texto(movimento.cliente_nome),
          texto(movimento.forma_nome),
          oculto ? "—" : moeda(movimento.entrada),
          oculto ? "—" : moeda(troco),
          oculto ? "—" : moeda(movimento.valor_liquido),
          oculto ? "—" : moeda(movimento.entrada),
          oculto ? "—" : moeda(movimento.saida),
          texto(movimento.usuario_nome),
        ].join(" | ")
      );
    }
  }

  linhas.push("", "UltraPDV");
  return linhas;
}

// ---------------------------------------------------------------------------
// Fase 4: papel térmico (58 e 80 mm) e consolidado
// ---------------------------------------------------------------------------

export type RelatorioCaixaTermicoDados = RelatorioCaixaDados & {
  fiado?: number | null;
  intervencoes?: CaixaIntervencao[];
};

function separador(colunas: number) {
  return "-".repeat(Math.max(16, colunas));
}

function titulo(textoTitulo: string, colunas: number) {
  const t = textoTitulo.toUpperCase();
  const sobra = Math.max(0, colunas - t.length);
  return " ".repeat(Math.floor(sobra / 2)) + t;
}

const ROTULO_EVENTO: Record<string, string> = {
  abertura: "Aberto",
  fechamento: "Fechado",
  reabertura: "Reaberto",
  intervencao: "Intervencao",
  encerramento: "Encerrado pela administracao",
};

function blocoValores(
  valores: ValoresResumoCaixa,
  opcoes: { ocultarEsperado: boolean; colunas: number }
) {
  const linhas = [separador(opcoes.colunas), "VENDAS"];
  linhas.push(`Dinheiro: ${moeda(valores.dinheiro)}`);
  linhas.push(`PIX: ${moeda(valores.pix)}`);
  linhas.push(`Credito: ${moeda(valores.credito)}`);
  linhas.push(`Debito: ${moeda(valores.debito)}`);
  if (valores.outros) {
    linhas.push(`Outros: ${moeda(valores.outros)}`);
  }
  linhas.push(`Fiado*: ${moeda(valores.fiado)}`);
  linhas.push(`Receb. de fiado: ${moeda(valores.recebimentosCarteira)}`);
  linhas.push(separador(opcoes.colunas), "DINHEIRO NA GAVETA");
  linhas.push(`Saldo inicial: ${moeda(valores.saldoInicial)}`);
  linhas.push(`Suprimentos: + ${moeda(valores.suprimentos)}`);
  linhas.push(`Sangrias: - ${moeda(valores.sangrias)}`);
  linhas.push(`Devolucoes: - ${moeda(valores.devolucoes)}`);
  linhas.push(
    `Esperado: ${opcoes.ocultarEsperado ? "—" : moeda(valores.dinheiroEsperado)}`
  );
  if (valores.dinheiroContado != null) {
    linhas.push(`Contado: ${moeda(valores.dinheiroContado)}`);
    const diferenca = valores.diferenca;
    const resultado =
      diferenca == null ? "" : ` (${rotuloStatusDiferencaCaixa(statusDiferencaCaixa(diferenca))})`;
    linhas.push(`Divergencia: ${moeda(diferenca)}${resultado}`);
  }
  return linhas;
}

/**
 * Fechamento individual para impressora térmica: linhas curtas, sem a tabela
 * larga de movimentos do A4. `colunas` vem da largura útil do papel.
 */
export function linhasRelatorioCaixaTermica(input: {
  empresa: RelatorioCaixaEmpresa;
  caixa: RelatorioCaixaTermicoDados;
  colunas: number;
  ocultarEsperado?: boolean;
  impressoEm?: Date;
}): string[] {
  const { empresa, caixa, colunas } = input;
  const fechado = caixa.status === "fechado";
  const ocultar = input.ocultarEsperado === true;
  const linhas: string[] = [
    titulo(empresa.nomeFantasia || empresa.razaoSocial || "Empresa", colunas),
    empresa.cnpj ? `CNPJ: ${empresa.cnpj}` : "CNPJ: —",
    separador(colunas),
    titulo(fechado ? `Fechamento do caixa #${caixa.numero}` : `Caixa #${caixa.numero} aberto`, colunas),
    `Operador: ${texto(caixa.usuario_abertura_nome)}`,
  ];
  if (caixa.terminal_nome) {
    linhas.push(`Terminal: ${caixa.terminal_nome}`);
  }
  linhas.push(`Abertura: ${formatarDataHora(caixa.aberto_em)}`);
  if (fechado) {
    linhas.push(`Fechamento: ${formatarDataHora(caixa.fechado_em)}`);
    linhas.push(`Fechado por: ${texto(caixa.usuario_fechamento_nome)}`);
  }
  if (caixa.reaberto) {
    linhas.push("SESSAO REABERTA");
  }

  const valores = valoresResumoCaixa({
    ...caixa,
    fiado: caixa.fiado ?? null,
  });
  linhas.push(...blocoValores(valores, { ocultarEsperado: ocultar, colunas }));

  const meios = caixa.ciclos_fechamento.at(-1)?.meios ?? caixa.conferencia ?? [];
  if (fechado && !ocultar && meios.length > 0) {
    linhas.push(separador(colunas), "CONFERENCIA POR MEIO");
    for (const meio of meios) {
      linhas.push(`${meio.forma_nome_snapshot}:`);
      linhas.push(
        `  inf. ${moeda(meio.valor_informado)} / esp. ${moeda(meio.valor_esperado)} / dif. ${moeda(meio.diferenca)}`
      );
    }
  }

  const eventos = linhaDoTempoCaixa({
    aberto_em: caixa.aberto_em,
    usuario_abertura_nome: caixa.usuario_abertura_nome,
    terminal_nome: null,
    ciclos_fechamento: caixa.ciclos_fechamento,
    reaberturas: caixa.reaberturas,
    intervencoes: caixa.intervencoes ?? [],
  });
  if (eventos.length > 1) {
    linhas.push(separador(colunas), "HISTORICO");
    for (const evento of eventos) {
      linhas.push(
        `${ROTULO_EVENTO[evento.tipo]} ${formatarDataHora(evento.em)} - ${texto(evento.porNome)}`
      );
      if (evento.detalhe) {
        linhas.push(`  ${evento.detalhe}`);
      }
    }
  }

  linhas.push(
    separador(colunas),
    "* Fiado calculado pelo periodo do caixa e pelo operador da venda.",
    "",
    "Operador: ______________________",
    "",
    "Conferente: ____________________",
    "",
    `Impresso em ${formatarDataHora(input.impressoEm ?? new Date())}`,
    "UltraPDV"
  );
  return linhas;
}

function textoPeriodo(filtros: FiltrosHistoricoCaixa) {
  if (filtros.situacao === "aberto") {
    return "Caixas abertos agora";
  }
  const de = formatarData(`${filtros.de}T12:00:00-03:00`);
  const ate = formatarData(`${filtros.ate}T12:00:00-03:00`);
  return de === ate ? `Periodo: ${de}` : `Periodo: ${de} a ${ate}`;
}

function linhasGrupo(grupo: GrupoConsolidadoCaixa) {
  const v = grupo.valores;
  return [
    `${grupo.nome} (${grupo.caixas} caixa${grupo.caixas === 1 ? "" : "s"})`,
    `  Dinheiro ${moeda(v.dinheiro)} | PIX ${moeda(v.pix)}`,
    `  Credito ${moeda(v.credito)} | Debito ${moeda(v.debito)}`,
    `  Fiado ${moeda(v.fiado)} | Divergencia ${moeda(v.diferenca)}`,
  ];
}

/** Consolidado do período, para 58 mm, 80 mm ou A4. Só para o administrador. */
export function linhasRelatorioConsolidadoCaixas(input: {
  empresa: RelatorioCaixaEmpresa;
  filtros: FiltrosHistoricoCaixa;
  consolidado: ConsolidadoCaixas;
  caixas: Array<{
    numero: number;
    status: string;
    usuario_abertura_nome: string | null;
    terminal_nome: string | null;
    aberto_em: string;
    diferenca: number | null;
  }>;
  filtroTerminal?: string | null;
  filtroOperador?: string | null;
  colunas: number;
  limiteAtingido?: boolean;
  impressoEm?: Date;
}): string[] {
  const { empresa, filtros, consolidado, colunas } = input;
  const linhas: string[] = [
    titulo(empresa.nomeFantasia || empresa.razaoSocial || "Empresa", colunas),
    empresa.cnpj ? `CNPJ: ${empresa.cnpj}` : "CNPJ: —",
    separador(colunas),
    titulo("Consolidado de caixas", colunas),
    textoPeriodo(filtros),
  ];
  if (input.filtroTerminal) {
    linhas.push(`Terminal: ${input.filtroTerminal}`);
  }
  if (input.filtroOperador) {
    linhas.push(`Operador: ${input.filtroOperador}`);
  }
  if (filtros.situacao !== "todos") {
    linhas.push(`Situacao: ${ROTULO_SITUACAO_FILTRO_CAIXA[filtros.situacao]}`);
  }
  linhas.push(
    `Caixas: ${consolidado.caixas} (abertos ${consolidado.abertos}, fechados ${consolidado.fechados})`
  );
  if (consolidado.reabertos) {
    linhas.push(`Reabertos: ${consolidado.reabertos}`);
  }
  if (input.limiteAtingido) {
    linhas.push("ATENCAO: periodo com mais caixas do que o limite somado.");
  }

  linhas.push(...blocoValores(consolidado.valores, { ocultarEsperado: false, colunas }));

  if (consolidado.porTerminal.some((grupo) => grupo.chave !== "sem-terminal")) {
    linhas.push(separador(colunas), "POR TERMINAL");
    for (const grupo of consolidado.porTerminal) {
      linhas.push(...linhasGrupo(grupo));
    }
  }
  linhas.push(separador(colunas), "POR OPERADOR");
  for (const grupo of consolidado.porOperador) {
    linhas.push(...linhasGrupo(grupo));
  }

  linhas.push(separador(colunas), "CAIXAS");
  if (input.caixas.length === 0) {
    linhas.push("Nenhum caixa no periodo.");
  }
  for (const caixa of input.caixas) {
    const situacao = caixa.status === "fechado" ? `dif. ${moeda(caixa.diferenca)}` : caixa.status;
    linhas.push(
      `#${caixa.numero} ${formatarDataHora(caixa.aberto_em)} ${texto(caixa.usuario_abertura_nome)}${
        caixa.terminal_nome ? ` - ${caixa.terminal_nome}` : ""
      } - ${situacao}`
    );
  }

  if (consolidado.comDivergencia.length > 0) {
    linhas.push(separador(colunas), "CAIXAS COM DIVERGENCIA");
    for (const linha of consolidado.comDivergencia) {
      linhas.push(`#${linha.numero} ${texto(linha.operadorNome)}: ${moeda(linha.diferenca)}`);
    }
  }

  linhas.push(
    separador(colunas),
    "* Fiado calculado pelo periodo do caixa e pelo operador da venda.",
    "",
    "Responsavel: ___________________",
    "",
    `Impresso em ${formatarDataHora(input.impressoEm ?? new Date())}`,
    "UltraPDV"
  );
  return linhas;
}
