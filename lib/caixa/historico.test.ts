import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  DIAS_MAXIMOS_HISTORICO_CAIXA,
  atribuirFiadoAosCaixas,
  caixaAtendeSituacao,
  caixaTemDivergencia,
  caixaVisivelParaUsuario,
  consolidarCaixas,
  hrefHistoricoCaixa,
  intervaloHistoricoCaixa,
  lerFiltrosHistoricoCaixa,
  linhaDoTempoCaixa,
  retratoEncerramento,
  semValoresDoEncerramento,
  nomeArquivoConsolidadoCaixas,
  urlPdfConsolidadoCaixas,
  valoresResumoCaixa,
  type CaixaHistoricoItem,
} from "./historico";
import {
  linhasRelatorioCaixaTermica,
  linhasRelatorioConsolidadoCaixas,
  type RelatorioCaixaEmpresa,
} from "./relatorio";
import { totaisDoLivro } from "./saldo";
import { sanitizarSessaoCaixaAbertoCego } from "./conferencia";
import type { CaixaMovimento } from "./tipos";
import { colunasPapel, linhasNoPapel, textoDesenhadoNoPdf } from "@/lib/impressao/dimensoes-papel";

const fonte = (caminho: string) => readFileSync(caminho, "utf8");

const AGORA = new Date("2026-12-20T15:00:00Z"); // 12:00 em Brasília
const U_LUCAS = "9dbc143d-0000-4000-8000-000000000001";
const U_RAFAEL = "3a4774cd-0000-4000-8000-000000000002";
const T1 = "11111111-1111-4111-8111-111111111111";
const T3 = "33333333-3333-4333-8333-333333333333";

function mov(parcial: Partial<CaixaMovimento>): CaixaMovimento {
  return {
    id: crypto.randomUUID(),
    caixa_id: "c",
    tipo: "venda",
    origem_tipo: null,
    origem_id: null,
    forma_pagamento_id: null,
    forma_nome: null,
    forma_tipo: null,
    forma_codigo: null,
    permite_troco_snapshot: false,
    afeta_caixa_fisico_snapshot: false,
    venda_id: null,
    venda_numero: null,
    cliente_nome: null,
    entrada: 0,
    saida: 0,
    valor_liquido: 0,
    descricao: null,
    usuario_id: U_LUCAS,
    usuario_nome: "Lucas",
    estorno_de_id: null,
    created_at: "2026-12-20T21:06:00Z",
    ...parcial,
  };
}

function item(parcial: Partial<CaixaHistoricoItem> & { movimentos?: CaixaMovimento[] }): CaixaHistoricoItem {
  const movimentos = parcial.movimentos ?? [];
  const base: CaixaHistoricoItem = {
    id: crypto.randomUUID(),
    empresa_id: "e",
    filial_id: null,
    numero: 1,
    usuario_abertura_id: U_LUCAS,
    usuario_abertura_nome: "Lucas",
    usuario_fechamento_id: U_LUCAS,
    usuario_fechamento_nome: "Lucas",
    saldo_inicial: 0,
    dinheiro_contado: null,
    diferenca: null,
    aberto_em: "2026-12-20T21:05:00Z",
    fechado_em: null,
    status: "fechado",
    observacao_abertura: null,
    observacao_fechamento: null,
    reaberto: false,
    reaberturas: [],
    ciclos_fechamento: [],
    eventos_gaveta: [],
    terminal_nome: null,
    ...totaisDoLivro(movimentos),
    movimentos,
    conferencia: [],
    por_terminal: false,
    terminal_id: null,
    fiado: 0,
    intervencoes: [],
    divergente: false,
  };
  return { ...base, ...parcial, ...totaisDoLivro(movimentos), movimentos };
}

/** Os dois caixas do teste simultâneo de 20/12/2026. */
function caixasDoTeste() {
  const c12 = item({
    numero: 12,
    por_terminal: true,
    terminal_id: T3,
    terminal_nome: "Terminal 3",
    dinheiro_contado: 50,
    diferenca: 0,
    fechado_em: "2026-12-20T23:15:02Z",
    movimentos: [
      mov({ tipo: "abertura", entrada: 80, valor_liquido: 80 }),
      mov({ tipo: "sangria", saida: 30, valor_liquido: -30 }),
    ],
  });
  const c13 = item({
    numero: 13,
    usuario_abertura_id: U_RAFAEL,
    usuario_abertura_nome: "Rafael",
    usuario_fechamento_id: U_RAFAEL,
    usuario_fechamento_nome: "Rafael",
    por_terminal: true,
    terminal_id: T1,
    terminal_nome: "Terminal 1",
    aberto_em: "2026-12-20T21:07:02Z",
    dinheiro_contado: 70,
    diferenca: 0,
    fechado_em: "2026-12-21T00:00:04Z",
    movimentos: [
      mov({ tipo: "abertura", entrada: 50, valor_liquido: 50, usuario_id: U_RAFAEL }),
      mov({ tipo: "suprimento", entrada: 20, valor_liquido: 20, usuario_id: U_RAFAEL }),
    ],
  });
  return { c12, c13 };
}

const empresa: RelatorioCaixaEmpresa = {
  razaoSocial: "Empresa A Ltda",
  nomeFantasia: "Loja A",
  cnpj: "12345678000199",
  logoUrl: null,
  filialNome: null,
};

// ---------------------------------------------------------------------------
// Filtros
// ---------------------------------------------------------------------------

test("filtros: padrão é hoje em Brasília, todos e sem terminal/operador", () => {
  const f = lerFiltrosHistoricoCaixa({}, new Date("2026-12-21T01:30:00Z"));
  // 01:30 UTC ainda é 20/12 em Brasília.
  assert.deepEqual(f, {
    de: "2026-12-20",
    ate: "2026-12-20",
    terminalId: null,
    operadorId: null,
    situacao: "todos",
  });
});

test("filtros: valores inválidos voltam ao padrão e nunca passam adiante", () => {
  const f = lerFiltrosHistoricoCaixa(
    {
      de: "2026-02-30",
      ate: "x'; drop table caixas",
      terminal: "não-é-uuid",
      operador: `${U_LUCAS},usuario_abertura_id.neq.x`,
      situacao: "qualquer",
      empresa_id: "outra",
    },
    AGORA
  );
  assert.equal(f.de, "2026-12-20");
  assert.equal(f.ate, "2026-12-20");
  assert.equal(f.terminalId, null);
  assert.equal(f.operadorId, null);
  assert.equal(f.situacao, "todos");
  assert.equal("empresa_id" in f, false);
});

test("filtros: período invertido é trocado e limitado a 31 dias", () => {
  const f = lerFiltrosHistoricoCaixa({ de: "2026-12-20", ate: "2026-01-01" }, AGORA);
  assert.equal(f.ate, "2026-12-20");
  assert.equal(f.de, "2026-11-20");
  const { inicio, fim } = intervaloHistoricoCaixa(f);
  assert.equal(
    Math.round((Date.parse(fim) - Date.parse(inicio)) / 86_400_000),
    DIAS_MAXIMOS_HISTORICO_CAIXA
  );
});

test("filtros: intervalo vai da meia-noite de Brasília ao dia seguinte", () => {
  const { inicio, fim } = intervaloHistoricoCaixa({ de: "2026-12-20", ate: "2026-12-20" });
  assert.equal(inicio, "2026-12-20T03:00:00.000Z");
  assert.equal(fim, "2026-12-21T03:00:00.000Z");
});

test("filtros: terminal, operador e situação válidos são mantidos e vão para a URL", () => {
  const f = lerFiltrosHistoricoCaixa(
    { de: "2026-12-01", ate: "2026-12-20", terminal: T3.toUpperCase(), operador: U_LUCAS, situacao: "divergencia" },
    AGORA
  );
  assert.equal(f.terminalId, T3);
  assert.equal(f.operadorId, U_LUCAS);
  assert.equal(f.situacao, "divergencia");
  const href = hrefHistoricoCaixa("consolidado", f);
  assert.match(href, /^\/caixa\?/);
  assert.match(href, /aba=consolidado/);
  assert.match(href, new RegExp(`terminal=${T3}`));
  const pdf = urlPdfConsolidadoCaixas(f, true, "58mm");
  assert.match(pdf, /^\/api\/impressao\/caixa\/consolidado\?/);
  assert.match(pdf, /download=1/);
  assert.match(pdf, /papel=58mm/);
  assert.doesNotMatch(pdf, /empresa/);
  assert.equal(nomeArquivoConsolidadoCaixas(f), "caixas-consolidado-20261201-20261220.pdf");
});

// ---------------------------------------------------------------------------
// Visibilidade
// ---------------------------------------------------------------------------

test("visibilidade: administrador vê todos; operador vê o que é dele, conforme o modo", () => {
  const deLucas = { por_terminal: true, usuario_abertura_id: U_LUCAS };
  const deRafael = { por_terminal: true, usuario_abertura_id: U_RAFAEL };
  const tradicional = { por_terminal: false, usuario_abertura_id: U_RAFAEL };
  const ve = (
    caixa: typeof deLucas,
    usuarioId: string,
    modoIndependente: boolean,
    gestor = false
  ) => caixaVisivelParaUsuario({ caixa, usuarioId, gestor, modoIndependente });

  for (const modo of [true, false]) {
    for (const caixa of [deLucas, deRafael, tradicional]) {
      assert.equal(ve(caixa, "outro-gestor", modo, true), true);
    }
    assert.equal(ve(deLucas, U_LUCAS, modo), true);
    assert.equal(ve(deRafael, U_LUCAS, modo), false);
    assert.equal(ve(deRafael, "", modo), false);
  }
  // Modo tradicional: o caixa é da empresa, todos continuam vendo.
  assert.equal(ve(tradicional, U_LUCAS, false), true);
  // Modo independente: nem o caixa tradicional antigo de outra pessoa aparece.
  assert.equal(ve(tradicional, U_LUCAS, true), false);
  assert.equal(ve(tradicional, U_RAFAEL, true), true);
});

test("visibilidade: tela, resumo, impressão e assistente usam a mesma regra no servidor", () => {
  const carregar = fonte("lib/caixa/carregar.ts").replace(/\r\n/g, "\n");
  const painel = carregar.slice(
    carregar.indexOf("export async function carregarPainelCaixa"),
    carregar.indexOf("export async function carregarDetalheCaixa")
  );
  const detalhe = carregar.slice(carregar.indexOf("export async function carregarDetalheCaixa"));
  // A lista enviada ao navegador já sai filtrada, não só escondida na tela.
  assert.match(painel, /const anteriores:[\s\S]*?caixaVisivelParaUsuario\([\s\S]*?resumoAnterior/);
  assert.ok(
    detalhe.indexOf("caixaVisivelParaUsuario(") > 0 &&
      detalhe.indexOf("caixaVisivelParaUsuario(") < detalhe.indexOf('.from("caixa_movimentacoes")'),
    "a visibilidade vem antes de ler o livro"
  );
  assert.match(detalhe, /usuarioId: string;/);
  assert.match(detalhe, /gestor: boolean;/);
  const ia = fonte("lib/ia/consulta/consultar.ts");
  assert.match(ia, /idsCaixasVisiveis\(ctx\.empresaId, ctx\.usuarioId\)/);
  assert.match(fonte("lib/caixa/visibilidade-servidor.ts"), /\.eq\("empresa_id", empresaId\)/);
});

test("banco: leitura por operador e intervenção só de administrador", () => {
  const sql = fonte("supabase/migrations/20261225100000_caixa_leitura_por_operador.sql");
  for (const politica of ["caixas", "caixa_reaberturas", "caixa_eventos"]) {
    assert.match(sql, new RegExp("ALTER POLICY usuario_visualiza_" + politica + " ON"));
  }
  assert.match(sql, /srv_intervir_caixa[\s\S]*IF NOT public\.caixa_gestor_interno\(v_empresa\)/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.caixa_gestor_interno\(uuid\) FROM PUBLIC, anon, authenticated/);
  assert.doesNotMatch(sql, /\b(UPDATE|DELETE FROM|TRUNCATE) public\./);
});

// ---------------------------------------------------------------------------
// Fiado
// ---------------------------------------------------------------------------

test("fiado: modo tradicional atribui pelo horário, qualquer operador", () => {
  const totais = atribuirFiadoAosCaixas(
    [
      { id: "a", porTerminal: false, operadorId: U_RAFAEL, abertoEm: "2026-12-20T10:00:00Z", fechadoEm: "2026-12-20T18:00:00Z" },
      { id: "b", porTerminal: false, operadorId: U_RAFAEL, abertoEm: "2026-12-20T19:00:00Z", fechadoEm: null },
    ],
    [
      { vendaId: "v1", usuarioId: U_LUCAS, finalizadaEm: "2026-12-20T12:00:00Z", valor: 10.1 },
      { vendaId: "v2", usuarioId: U_RAFAEL, finalizadaEm: "2026-12-20T12:30:00Z", valor: 0.2 },
      { vendaId: "v3", usuarioId: U_LUCAS, finalizadaEm: "2026-12-20T18:30:00Z", valor: 99 },
      { vendaId: "v4", usuarioId: U_LUCAS, finalizadaEm: "2026-12-20T20:00:00Z", valor: 5 },
    ],
    new Date("2026-12-20T21:00:00Z")
  );
  assert.equal(totais.get("a"), 10.3);
  assert.equal(totais.get("b"), 5);
  // Venda entre caixas não é atribuída a nenhum.
  assert.equal([...totais.values()].includes(99), false);
});

test("fiado: caixas por terminal atribuem ao caixa do operador que vendeu", () => {
  const totais = atribuirFiadoAosCaixas(
    [
      { id: "c12", porTerminal: true, operadorId: U_LUCAS, abertoEm: "2026-12-20T21:05:00Z", fechadoEm: "2026-12-20T23:15:00Z" },
      { id: "c13", porTerminal: true, operadorId: U_RAFAEL, abertoEm: "2026-12-20T21:07:00Z", fechadoEm: "2026-12-21T00:00:00Z" },
    ],
    [
      { vendaId: "v1", usuarioId: U_LUCAS, finalizadaEm: "2026-12-20T22:00:00Z", valor: 40 },
      { vendaId: "v2", usuarioId: U_RAFAEL, finalizadaEm: "2026-12-20T22:00:00Z", valor: 15 },
      { vendaId: "v3", usuarioId: "outro", finalizadaEm: "2026-12-20T22:00:00Z", valor: 7 },
    ],
    AGORA
  );
  assert.equal(totais.get("c12"), 40);
  assert.equal(totais.get("c13"), 15);
});

// ---------------------------------------------------------------------------
// Resumo, divergência e consolidado
// ---------------------------------------------------------------------------

test("resumo: caixas 12 e 13 do teste simultâneo batem R$ 50 e R$ 70", () => {
  const { c12, c13 } = caixasDoTeste();
  const v12 = valoresResumoCaixa(c12);
  const v13 = valoresResumoCaixa(c13);
  assert.equal(v12.dinheiroEsperado, 50);
  assert.equal(v12.sangrias, 30);
  assert.equal(v12.diferenca, 0);
  assert.equal(v13.dinheiroEsperado, 70);
  assert.equal(v13.suprimentos, 20);
  assert.equal(caixaTemDivergencia(c12), false);
});

test("resumo: detalha dinheiro, PIX, crédito, débito, fiado e devoluções", () => {
  const caixa = item({
    fiado: 25,
    movimentos: [
      mov({ tipo: "abertura", entrada: 100, valor_liquido: 100 }),
      mov({ tipo: "venda", entrada: 30, valor_liquido: 30, forma_tipo: "DINHEIRO", forma_codigo: "DINHEIRO", afeta_caixa_fisico_snapshot: true }),
      mov({ tipo: "venda", entrada: 12, valor_liquido: 12, forma_tipo: "PIX", forma_codigo: "PIX" }),
      mov({ tipo: "venda", entrada: 40, valor_liquido: 40, forma_tipo: "CARTAO_CREDITO", forma_codigo: "CARTAO_CREDITO" }),
      mov({ tipo: "venda", entrada: 8, valor_liquido: 8, forma_tipo: "CARTAO_DEBITO", forma_codigo: "CARTAO_DEBITO" }),
      mov({ tipo: "estorno_venda", saida: 10, valor_liquido: -10, forma_tipo: "DINHEIRO", forma_codigo: "DINHEIRO", afeta_caixa_fisico_snapshot: true }),
    ],
  });
  const v = valoresResumoCaixa(caixa);
  assert.equal(v.dinheiro, 30);
  assert.equal(v.pix, 12);
  assert.equal(v.credito, 40);
  assert.equal(v.debito, 8);
  assert.equal(v.fiado, 25);
  assert.equal(v.devolucoes, 10);
  assert.equal(v.dinheiroEsperado, 120);
});

test("divergência: diferença no dinheiro ou em algum meio; caixa aberto nunca", () => {
  assert.equal(caixaTemDivergencia({ status: "fechado", diferenca: -0.5, ciclos_fechamento: [] }), true);
  assert.equal(caixaTemDivergencia({ status: "aberto", diferenca: -0.5, ciclos_fechamento: [] }), false);
  assert.equal(
    caixaTemDivergencia({
      status: "fechado",
      diferenca: 0,
      ciclos_fechamento: [
        {
          id: "f",
          versao: 1,
          fechado_em: "2026-12-20T23:00:00Z",
          fechado_por_id: U_LUCAS,
          fechado_por_nome: "Lucas",
          dinheiro_contado: 50,
          dinheiro_fisico_esperado: 50,
          diferenca: 0,
          observacao: null,
          fechamento_cego: false,
          meios: [
            {
              chave: "pix",
              forma_pagamento_id: null,
              forma_nome_snapshot: "PIX",
              forma_tipo_snapshot: "PIX",
              forma_codigo_snapshot: "PIX",
              afeta_caixa_fisico_snapshot: false,
              valor_esperado: 12,
              valor_informado: 10,
              diferenca: -2,
            },
          ],
        },
      ],
    }),
    true
  );
  assert.equal(caixaAtendeSituacao({ status: "fechado", reaberto: false, divergente: true }, "divergencia"), true);
  assert.equal(caixaAtendeSituacao({ status: "fechado", reaberto: false, divergente: false }, "aberto"), false);
  assert.equal(caixaAtendeSituacao({ status: "aberto", reaberto: true, divergente: false }, "reaberto"), true);
});

test("consolidado: soma por terminal e por operador em centavos", () => {
  const { c12, c13 } = caixasDoTeste();
  const divergente = item({
    numero: 14,
    dinheiro_contado: 9.9,
    diferenca: -0.1,
    divergente: true,
    fechado_em: "2026-12-20T23:59:00Z",
    movimentos: [mov({ tipo: "abertura", entrada: 10, valor_liquido: 10 })],
  });
  const consolidado = consolidarCaixas([c12, c13, divergente]);
  assert.equal(consolidado.caixas, 3);
  assert.equal(consolidado.valores.dinheiroEsperado, 130);
  assert.equal(consolidado.valores.dinheiroContado, 129.9);
  assert.equal(consolidado.valores.diferenca, -0.1);
  assert.equal(consolidado.divergentes, 1);
  assert.deepEqual(
    consolidado.porTerminal.map((g) => [g.nome, g.caixas, g.valores.dinheiroEsperado]),
    [
      ["Sem terminal", 1, 10],
      ["Terminal 1", 1, 70],
      ["Terminal 3", 1, 50],
    ]
  );
  assert.deepEqual(
    consolidado.porOperador.map((g) => [g.nome, g.caixas]),
    [
      ["Lucas", 2],
      ["Rafael", 1],
    ]
  );
  assert.deepEqual(consolidado.comDivergencia.map((c) => c.numero), [14]);
});

test("consolidado: caixa aberto oculto pelo cego deixa o total oculto, não somado pela metade", () => {
  const { c12 } = caixasDoTeste();
  const aberto = item({
    status: "aberto",
    fiado: null,
    movimentos: [mov({ tipo: "abertura", entrada: 80, valor_liquido: 80 })],
  });
  const oculto = { ...aberto, ...sanitizarSessaoCaixaAbertoCego(aberto) };
  const consolidado = consolidarCaixas([c12, oculto]);
  assert.equal(consolidado.valores.dinheiroEsperado, null);
  assert.equal(consolidado.valores.fiado, null);
  // Contagem e diferença continuam sendo as dos caixas fechados.
  assert.equal(consolidado.valores.dinheiroContado, 50);
  // Saldo inicial não é oculto pelo cego: 80 (nº 12) + 80 (aberto).
  assert.equal(consolidado.valores.saldoInicial, 160);
});

// ---------------------------------------------------------------------------
// Linha do tempo
// ---------------------------------------------------------------------------

test("linha do tempo: abertura, fechamento, reabertura e intervenção em ordem", () => {
  const eventos = linhaDoTempoCaixa({
    aberto_em: "2026-12-20T10:00:00Z",
    usuario_abertura_nome: "Lucas",
    terminal_nome: "Terminal 3",
    ciclos_fechamento: [
      {
        id: "f1",
        versao: 1,
        fechado_em: "2026-12-20T12:00:00Z",
        fechado_por_id: U_LUCAS,
        fechado_por_nome: "Lucas",
        dinheiro_contado: 1,
        dinheiro_fisico_esperado: 1,
        diferenca: 0,
        observacao: null,
        fechamento_cego: false,
        meios: [],
      },
    ],
    reaberturas: [
      {
        id: "r1",
        fechamento_id: "f1",
        reaberto_em: "2026-12-20T13:00:00Z",
        reaberto_por_id: U_RAFAEL,
        reaberto_por_nome: "Rafael",
        motivo: "Venda lançada depois",
      },
    ],
    intervencoes: [
      {
        id: "i1",
        tipo: "intervencao",
        em: "2026-12-20T12:55:00Z",
        porNome: "Rafael",
        motivo: "Operador ausente",
      },
    ],
  });
  assert.deepEqual(
    eventos.map((e) => e.tipo),
    ["abertura", "fechamento", "intervencao", "reabertura"]
  );
  assert.equal(eventos[0].detalhe, "No Terminal 3");
  assert.match(String(eventos[2].detalhe), /Intervenção do administrador: Operador ausente/);
  assert.equal(eventos[3].detalhe, "Venda lançada depois");
});

test("linha do tempo: encerramento administrativo com o retrato gravado", () => {
  const item = {
    id: "e1",
    tipo: "encerramento_administrativo" as const,
    em: "2026-12-20T12:00:00Z",
    porNome: "Rafael",
    motivo: "Operador saiu sem fechar",
    encerramento: retratoEncerramento({
      operador_nome: "Lucas",
      terminal_nome: "Terminal 3",
      dinheiro_fisico_esperado: 77,
      dinheiro_contado: 74,
      diferenca: -3,
    }),
  };
  const linha = (intervencoes: Array<typeof item>) =>
    linhaDoTempoCaixa({
      aberto_em: "2026-12-20T10:00:00Z",
      usuario_abertura_nome: "Lucas",
      terminal_nome: "Terminal 3",
      ciclos_fechamento: [],
      reaberturas: [],
      intervencoes,
    })[1];
  const evento = linha([item]);
  assert.equal(evento.tipo, "encerramento");
  assert.equal(evento.porNome, "Rafael");
  assert.equal(evento.diferenca, -3);
  assert.match(
    String(evento.detalhe),
    /Operador saiu sem fechar · Operador do caixa: Lucas · Terminal: Terminal 3 · Esperado .*77,00, contado .*74,00/
  );
  // Fechamento cego com o caixa reaberto: sem valores.
  const oculto = linha(semValoresDoEncerramento([item]) as Array<typeof item>);
  assert.equal(oculto.diferenca, undefined);
  assert.doesNotMatch(String(oculto.detalhe), /Esperado|77|74/);
  assert.equal(retratoEncerramento(null), null);
});

// ---------------------------------------------------------------------------
// Impressão
// ---------------------------------------------------------------------------

test("impressão térmica individual: sem tabela larga, com operador, terminal e assinaturas", () => {
  const { c12 } = caixasDoTeste();
  for (const papel of ["58mm", "80mm"] as const) {
    const linhas = linhasRelatorioCaixaTermica({
      empresa,
      caixa: c12,
      colunas: colunasPapel(papel),
      impressoEm: AGORA,
    });
    const texto = linhas.join("\n");
    assert.match(texto, /FECHAMENTO DO CAIXA #12/);
    assert.match(texto, /Operador: Lucas/);
    assert.match(texto, /Terminal: Terminal 3/);
    assert.match(texto, /Sangrias: - R\$\s30,00/);
    assert.match(texto, /Esperado: R\$\s50,00/);
    assert.match(texto, /Divergencia: R\$\s0,00 \(Conferido\)/i);
    assert.match(texto, /Fiado\*/);
    assert.match(texto, /Conferente: _+/);
    assert.doesNotMatch(texto, /Horario \| Tipo \| Ref/);
    // Cada linha cabe no papel sem perder texto e sai sem "?" no PDF.
    for (const linha of linhasNoPapel(papel, linhas)) {
      assert.doesNotMatch(textoDesenhadoNoPdf(linha), /\?/);
    }
  }
});

test("impressão térmica individual: cego oculta o esperado do caixa aberto", () => {
  const aberto = item({
    status: "aberto",
    fiado: null,
    movimentos: [mov({ tipo: "abertura", entrada: 80, valor_liquido: 80 })],
  });
  const oculto = { ...aberto, ...sanitizarSessaoCaixaAbertoCego(aberto) };
  const texto = linhasRelatorioCaixaTermica({
    empresa,
    caixa: oculto,
    colunas: colunasPapel("80mm"),
    ocultarEsperado: true,
  }).join("\n");
  assert.match(texto, /CAIXA #1 ABERTO/);
  assert.match(texto, /Esperado: —/);
  assert.doesNotMatch(texto, /R\$\s80,00\n.*Esperado/);
  assert.doesNotMatch(texto, /CONFERENCIA POR MEIO/);
});

test("impressão consolidada: período, terminais, operadores, caixas e divergências", () => {
  const { c12, c13 } = caixasDoTeste();
  const filtros = lerFiltrosHistoricoCaixa({ de: "2026-12-20", ate: "2026-12-20" }, AGORA);
  const linhas = linhasRelatorioConsolidadoCaixas({
    empresa,
    filtros,
    consolidado: consolidarCaixas([c12, c13]),
    caixas: [c12, c13],
    colunas: colunasPapel("58mm"),
    impressoEm: AGORA,
  });
  const texto = linhas.join("\n");
  assert.match(texto, /CONSOLIDADO DE CAIXAS/);
  assert.match(texto, /Periodo: 20\/12\/2026/);
  assert.match(texto, /Caixas: 2 \(abertos 0, fechados 2\)/);
  assert.match(texto, /Esperado: R\$\s120,00/);
  assert.match(texto, /POR TERMINAL/);
  assert.match(texto, /Terminal 3 \(1 caixa\)/);
  assert.match(texto, /POR OPERADOR/);
  assert.match(texto, /#12 .*Lucas - Terminal 3 - dif\. R\$\s0,00/);
  assert.doesNotMatch(texto, /CAIXAS COM DIVERGENCIA/);
  for (const linha of linhasNoPapel("58mm", linhas)) {
    assert.doesNotMatch(textoDesenhadoNoPdf(linha), /\?/);
  }
});

test("PDF simples: acento e espaço do valor em reais não viram mais '?'", () => {
  assert.equal(textoDesenhadoNoPdf("Débito: R$\u00a050,00 — ok"), "Debito: R$ 50,00 - ok");
  assert.equal(textoDesenhadoNoPdf("emoji 😀"), "emoji ??");
});

// ---------------------------------------------------------------------------
// Proteções no servidor (texto do código)
// ---------------------------------------------------------------------------

test("rota do consolidado: sessão, empresa ativa, permissão do caixa e de administrador", () => {
  const rota = fonte("app/api/impressao/caixa/consolidado/route.ts");
  assert.match(rota, /obterClaimsSessao/);
  assert.match(rota, /buscarVinculoEmpresaAtiva/);
  assert.match(rota, /exigirOperacaoCaixa\(\{[\s\S]*acao: "acessar"/);
  assert.match(rota, /temPermissao\(sessao\.permissoes, "configuracoes", "editar_empresa"\)/);
  assert.ok(
    rota.indexOf("editar_empresa") < rota.indexOf("carregarHistoricoCaixas(empresaId"),
    "a permissão vem antes da consulta"
  );
  assert.doesNotMatch(rota, /searchParams\.get\("empresa_id"\)/);
  assert.doesNotMatch(rota, /rpc_|\.insert\(|\.update\(|\.delete\(/);
});

test("rota individual: caixa por terminal de outro operador não é impresso por quem não é administrador", () => {
  const rota = fonte("app/api/impressao/caixa/[id]/route.ts");
  assert.match(rota, /carregarDetalheCaixa\(\{[\s\S]*?usuarioId: String\(usuarioId\),\s*gestor,/);
  assert.match(rota, /linhasRelatorioCaixaTermica/);
  assert.match(rota, /papel === "a4"/);
  const actions = fonte("app/caixa/actions.ts");
  assert.match(actions, /carregarResumoCaixa[\s\S]*carregarDetalheCaixa\(\{[\s\S]*?usuarioId,\s*gestor,/);
});

test("carregamento do histórico: filtra pela empresa em toda consulta e aplica a visibilidade", () => {
  const carregar = fonte("lib/caixa/carregar.ts");
  const inicio = carregar.indexOf("export async function carregarHistoricoCaixas");
  const fim = carregar.indexOf("export async function carregarPainelCaixa");
  const trecho = carregar.slice(inicio, fim);
  assert.ok(inicio > 0 && fim > inicio);
  assert.match(trecho, /\.eq\("empresa_id", id\)/);
  assert.match(trecho, /String\(linha\.empresa_id\) === id/);
  assert.match(trecho, /caixaVisivelParaUsuario\(/);
  assert.match(trecho, /deveOcultarEsperadoCaixaAberto\(/);
  assert.match(trecho, /sanitizarSessaoCaixaAbertoCego\(item\)/);
  // O fiado fica fora do carregar.ts: o livro do caixa nunca lê vendas_pagamentos.
  assert.doesNotMatch(carregar, /from\("vendas_pagamentos"\)/);
  const fiado = fonte("lib/caixa/fiado-periodo.ts");
  assert.doesNotMatch(fiado, /from\("formas_pagamento"\)/);
  assert.match(fiado, /\.eq\("forma_pagamento_codigo", "FIADO"\)/);
  assert.match(fiado, /\.from\("vendas_pagamentos"\)[\s\S]*\.eq\("empresa_id", empresaId\)/);
  assert.match(fiado, /\.from\("vendas"\)[\s\S]*\.eq\("empresa_id", empresaId\)/);
  assert.doesNotMatch(trecho, /\.insert\(|\.update\(|\.delete\(|\.rpc\(/);
});

test("tela: consolidado só para administrador; histórico respeita a permissão do caixa", () => {
  const page = fonte("app/caixa/page.tsx");
  assert.match(page, /exigirPermissaoOuRedirecionar\(\{\s*modulo: "caixa",\s*acao: "acessar"/);
  assert.match(page, /abaParam === "consolidado"\s*\?\s*gestor/);
  assert.match(page, /carregarHistoricoCaixas\(sessao\.empresaId/);
  const abas = fonte("components/caixa/caixa-abas.tsx");
  assert.match(abas, /item\.id !== "consolidado" \|\| consolidado/);
});

test("PDV mostra o operador logado e, com caixa aberto, o caixa e o terminal", () => {
  const shell = fonte("components/pdv/pdv-shell.tsx");
  assert.match(shell, /data-pdv-operador="true"/);
  assert.match(shell, /Caixa #\{caixaIdentificacao\.numero\}/);
  const page = fonte("app/pdv/page.tsx");
  assert.match(page, /nomeTerminalDaEmpresa\(\s*String\(vinculo\.empresa_id\)/);
  const carregar = fonte("lib/caixa/carregar.ts");
  assert.match(
    carregar.slice(carregar.indexOf("export async function nomeTerminalDaEmpresa")),
    /\.eq\("empresa_id", empresa\)\s*\.eq\("id", terminal\)/
  );
});
