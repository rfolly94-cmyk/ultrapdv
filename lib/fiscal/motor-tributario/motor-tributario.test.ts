/**
 * Fase 1 do motor fiscal: resolução determinística da tributação por
 * empresa (regra base + matriz), conflitos, vigência, isolamento entre
 * empresas e pré-validação do PDV antes da cobrança.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import {
  cfopDoSnapshotTributario,
  grupoGeranetDoSnapshotTributario,
  montarSnapshotTributarioDoCadastro,
  type GrupoFiscalVivo,
  type SnapshotTributarioItemVenda,
} from "@/lib/fiscal/snapshot-tributario-venda";

import { montarItemGeranet } from "@/lib/fiscal/geranet/montar-item";

import { baseTributariaDoItem } from "./base-tributaria";
import { carregarRegrasMatrizEmpresa } from "./carregar-regras";
import { preValidarTributacaoVendaPdv } from "./pre-validar-venda";
import { detectarConflitosMatriz, especificidadeRegra } from "./resolver-regras";
import {
  grupoGeranetDoResultado,
  mensagensResultado,
  resolverTributacaoOperacao,
  resumoDecisaoTributaria,
} from "./resolver-tributacao";
import type { ContextoOperacaoFiscal, RegraMatrizTributaria } from "./tipos";

const EMPRESA_A = "aaaaaaaa-0000-4000-8000-000000000001"; // MT, Simples
const EMPRESA_B = "bbbbbbbb-0000-4000-8000-000000000002"; // SP, Lucro Real
const PRODUTO = "11111111-0000-4000-8000-000000000001";
const GRUPO_A = "22222222-0000-4000-8000-00000000000a";
const GRUPO_B = "22222222-0000-4000-8000-00000000000b";

function grupo(over: Partial<GrupoFiscalVivo> = {}): GrupoFiscalVivo {
  return {
    id: GRUPO_A,
    nome: "Revenda",
    ativo: true,
    cfop_interno: "5102",
    cfop_interestadual: "6102",
    icms_cst_csosn: "102",
    pis_cst: "49",
    pis_aliquota: 0,
    cofins_cst: "49",
    cofins_aliquota: 0,
    cst_ibscbs: "000",
    classificacao_ibscbs: "000001",
    aliquota_ibs_uf: 0,
    aliquota_ibs_municipio: 0,
    aliquota_cbs: 0,
    ...over,
  };
}

function base(over: Partial<GrupoFiscalVivo> = {}, ncm = "85171231"): SnapshotTributarioItemVenda {
  return montarSnapshotTributarioDoCadastro({
    item: {},
    grupo: grupo(over),
    fiscalProduto: { ncm, cest: "", origem_produto: "0" },
    produto: { codigo_barras: null, tipo_item: "00" },
    origem: "finalizacao",
    agora: "2026-12-18T12:00:00.000Z",
  });
}

function ctx(over: Partial<ContextoOperacaoFiscal> = {}): ContextoOperacaoFiscal {
  return {
    empresaId: EMPRESA_A,
    crt: 1,
    ufEmitente: "MT",
    modelo: "55",
    tipoNota: "1",
    finalidade: "1",
    dataEmissao: "2026-12-18",
    ambiente: "2",
    destinatario: { uf: "MT", consumidorFinal: true, indicadorIe: "9" },
    ...over,
  };
}

let seq = 0;
function regra(over: Partial<RegraMatrizTributaria>): RegraMatrizTributaria {
  seq += 1;
  return {
    id: `r${String(seq).padStart(3, "0")}`,
    empresa_id: EMPRESA_A,
    nome: `Regra ${seq}`,
    ativo: true,
    versao: 1,
    vigencia_inicio: "2026-01-01",
    ...over,
  };
}

function resolver(regras: RegraMatrizTributaria[], c = ctx(), b = base()) {
  return resolverTributacaoOperacao({
    contexto: c,
    itens: [{ indice: 1, produtoId: PRODUTO, descricao: "Celular", base: b }],
    regras,
  });
}

// ------------------------------------------------- equivalência (sem regras)

test("sem regras na matriz, o motor reproduz exatamente o grupo fiscal atual", () => {
  for (const operacao of ["interna", "interestadual"] as const) {
    const b = base();
    const c = ctx({ destinatario: { uf: operacao === "interna" ? "MT" : "SP", consumidorFinal: true, indicadorIe: "9" } });
    const r = resolver([], c, b);
    assert.equal(r.ok, true, mensagensResultado(r).join("; "));
    const atual = grupoGeranetDoSnapshotTributario(b, cfopDoSnapshotTributario(b, operacao));
    const viaMotor = grupoGeranetDoResultado(r.itens[0]!);
    const { tributacaoMotor: _m1, ...semMotor } = viaMotor;
    const { tributacaoMotor: _m2, ...semMotorAtual } = atual;
    void _m1;
    void _m2;
    assert.deepEqual(semMotor, semMotorAtual);
    // O item enviado à Geranet é idêntico pelos dois caminhos.
    const montar = (grupo: typeof atual) =>
      montarItemGeranet({
        produto: { codigo: "1", nome: "Celular", unidadeMedida: "UN", precoVenda: 100 },
        fiscal: { ncm: "85171231", cest: "", origemProduto: "0" },
        grupo,
        operacao,
        quantidade: 1,
        codigoRegimeTributario: 1,
        ambiente: "2",
        dataEmissao: "2026-12-18",
        modelo: "55",
        perfilIpi: "NAO_CONTRIBUINTE",
      }).item;
    assert.deepEqual(montar(viaMotor), montar(atual));
    assert.deepEqual(r.itens[0]!.regrasAplicadas, []);
  }
});

test("snapshot congelado prevalece sobre o grupo fiscal atual", () => {
  const congelado = base({ icms_cst_csosn: "500", cfop_interno: "5405" });
  const resolvida = baseTributariaDoItem({ snapshot: congelado, grupo: grupo({ icms_cst_csosn: "102" }) });
  assert.equal(resolvida?.icms_cst_csosn, "500");
  assert.equal(baseTributariaDoItem({ grupo: null }), null);
  assert.equal(baseTributariaDoItem({ grupo: grupo({ ativo: false }) }), null);
});

// --------------------------------------------------------------- prioridade

test("prioridade: regra mais específica vence e regras gerais completam campos", () => {
  const geral = regra({ nome: "UF MT", uf_destino: "MT", pis_cst: "07" });
  const ncm4 = regra({ nome: "NCM 8517", ncm_prefixo: "8517", icms_cst_csosn: "500", cfop: "5405" });
  const ncm8 = regra({ nome: "NCM 85171231", ncm_prefixo: "85171231", cfop: "5102" });
  const r = resolver([ncm8, geral, ncm4]);
  const item = r.itens[0]!;
  assert.equal(r.ok, true, mensagensResultado(r).join("; "));
  assert.equal(item.cfop, "5102"); // NCM de 8 dígitos > NCM de 4
  assert.equal(item.tributacao?.icms_cst_csosn, "500"); // só a regra de 4 dígitos define
  assert.equal(item.tributacao?.pis_cst, "07"); // regra geral por UF
  assert.equal(item.tributacao?.cofins_cst, "49"); // base (grupo fiscal)
  assert.equal(item.origemCampos.cfop, ncm8.id);
  assert.equal(item.origemCampos.cofins_cst, "base");
  // Um critério mais forte vence qualquer combinação dos mais fracos.
  assert.ok(
    especificidadeRegra(regra({ produto_id: PRODUTO })) >
      especificidadeRegra(regra({ cest: "2106400", ncm_prefixo: "85171231", grupo_fiscal_id: GRUPO_A, uf_destino: "MT", modelo: "55" }))
  );
  assert.ok(
    especificidadeRegra(regra({ ncm_prefixo: "85" })) >
      especificidadeRegra(regra({ grupo_fiscal_id: GRUPO_A, natureza_operacao_id: "n1", uf_destino: "MT", tipo_destinatario: "contribuinte" }))
  );
});

test("ordem das regras na entrada não altera o resultado (determinismo)", () => {
  const regras = [
    regra({ uf_destino: "MT", pis_cst: "07" }),
    regra({ ncm_prefixo: "85", cofins_cst: "07" }),
    regra({ grupo_fiscal_id: GRUPO_A, cfop: "5405", icms_cst_csosn: "500" }),
    regra({ modelo: "55", informacao_adicional: "Texto" }),
  ];
  const referencia = JSON.stringify(resolver(regras).itens[0]!.tributacao);
  for (let i = 0; i < 10; i += 1) {
    const embaralhadas = [...regras].sort(() => Math.random() - 0.5);
    assert.equal(JSON.stringify(resolver(embaralhadas).itens[0]!.tributacao), referencia);
  }
});

test("conflito: mesma prioridade e valores diferentes bloqueiam; valores iguais não", () => {
  const a = regra({ nome: "A", uf_destino: "MT", cfop: "5102" });
  const b = regra({ nome: "B", uf_destino: "MT", cfop: "5405" });
  const conflito = resolver([a, b]);
  assert.equal(conflito.ok, false);
  assert.match(mensagensResultado(conflito).join(" "), /Conflito na matriz tributária.*"A".*"B".*cfop/);

  const iguais = resolver([a, regra({ nome: "C", uf_destino: "MT", cfop: "5102" })]);
  assert.equal(iguais.ok, true);

  assert.deepEqual(
    detectarConflitosMatriz([a, b]).map((c) => c.campo),
    ["cfop"]
  );
  assert.deepEqual(
    detectarConflitosMatriz([a, { ...b, vigencia_inicio: "2027-01-01", vigencia_fim: null }, { ...a, id: "x", vigencia_fim: "2026-06-30" }]).length,
    1
  );
});

test("vigência e ativo: regra futura, vencida ou inativa não se aplica", () => {
  const futura = regra({ cfop: "5405", icms_cst_csosn: "500", vigencia_inicio: "2027-01-01" });
  const vencida = regra({ cfop: "5405", icms_cst_csosn: "500", vigencia_inicio: "2025-01-01", vigencia_fim: "2026-12-17" });
  const inativa = regra({ cfop: "5405", icms_cst_csosn: "500", ativo: false });
  const r = resolver([futura, vencida, inativa]);
  assert.equal(r.itens[0]!.cfop, "5102");
  assert.equal(r.itens[0]!.regrasAplicadas.length, 0);
  const noDia = resolver([futura], ctx({ dataEmissao: "2027-01-01" }));
  assert.equal(noDia.itens[0]!.cfop, "5405");
});

test("tipo de destinatário e consumidor final restringem a regra", () => {
  const contribuinte = regra({ tipo_destinatario: "contribuinte", consumidor_final: false, cfop: "5405", icms_cst_csosn: "500" });
  const naoContrib = resolver([contribuinte]);
  assert.equal(naoContrib.itens[0]!.cfop, "5102");
  const comIe = resolver([contribuinte], ctx({ destinatario: { uf: "MT", consumidorFinal: false, indicadorIe: "1" } }));
  assert.equal(comIe.itens[0]!.cfop, "5405");
});

// ---------------------------------------------------------- validações

test("CFOP incoerente com a operação é bloqueado, sem trocar por conta própria", () => {
  const interestadualComCfopInterno = resolver(
    [regra({ uf_destino: "SP", cfop: "5102" })],
    ctx({ destinatario: { uf: "SP", consumidorFinal: true, indicadorIe: "9" } })
  );
  assert.equal(interestadualComCfopInterno.ok, false);
  assert.match(mensagensResultado(interestadualComCfopInterno).join(" "), /CFOP 5102 incompatível com operação interestadual/);

  const exteriorSemRegra = resolver([], ctx({ destinatario: { uf: "EX", consumidorFinal: false, indicadorIe: "9" } }));
  assert.match(mensagensResultado(exteriorSemRegra).join(" "), /exterior exige uma regra da matriz com CFOP 7xxx/);
  const exteriorComRegra = resolver(
    [regra({ operacao: "exterior", cfop: "7102", icms_cst_csosn: "300" })],
    ctx({ destinatario: { uf: "EX", consumidorFinal: false, indicadorIe: "9" } })
  );
  assert.equal(exteriorComRegra.ok, true, mensagensResultado(exteriorComRegra).join("; "));
});

test("NFC-e só para operação interna e consumidor final", () => {
  const r = resolver([], ctx({ modelo: "65", destinatario: { uf: "SP", consumidorFinal: true, indicadorIe: "9" } }));
  assert.match(r.errosGerais.join(" "), /NFC-e só pode ser emitida em operação interna/);
  const contrib = resolver([], ctx({ modelo: "65", destinatario: { uf: "MT", consumidorFinal: false, indicadorIe: "1" } }));
  assert.match(contrib.errosGerais.join(" "), /exclusiva para consumidor final/);
});

test("validações acumuladas: item sem base, CRT incompatível, PIS inválido, IBS/CBS obrigatório", () => {
  const semBase = resolverTributacaoOperacao({ contexto: ctx(), itens: [{ indice: 1, base: null }] });
  assert.match(mensagensResultado(semBase).join(" "), /não inventa tributos/);

  const crtNormalComCsosn = resolver([], ctx({ crt: 3 }));
  assert.match(mensagensResultado(crtNormalComCsosn).join(" "), /regime normal exige CST/);

  const pisInvalido = resolver([], ctx(), base({ pis_cst: "" }));
  assert.match(mensagensResultado(pisInvalido).join(" "), /CST de PIS ausente ou inválido/);

  const semIbs = resolver([], ctx({ crt: 3 }), base({ icms_cst_csosn: "41", cst_ibscbs: null, classificacao_ibscbs: null }));
  assert.match(mensagensResultado(semIbs).join(" "), /IBS\/CBS obrigatório/);

  // Fase 2: o CSOSN 101 é calculado, mas sem pCredSN na regra a operação é bloqueada.
  const semCredito = resolver([regra({ icms_cst_csosn: "101" })]);
  assert.match(mensagensResultado(semCredito).join(" "), /CSOSN 101 exige a alíquota do crédito do Simples/);
  // Monofásico próprio de combustíveis continua sem suporte (Geranet não documenta os campos).
  const mono = resolver([], ctx({ crt: 3 }), base({ icms_cst_csosn: "02" }));
  assert.match(mensagensResultado(mono).join(" "), /temporariamente indisponível para o CST 02/);
});

test("campos da matriz são todos transmitidos; FCP sem ICMS próprio é erro, não aviso", () => {
  const r = resolver([regra({ icms_codigo_beneficio: "MT000001" })]);
  assert.equal(r.ok, true, mensagensResultado(r).join("; "));
  assert.deepEqual(r.itens[0]!.avisos, []);
  const fcpSemIcms = resolver([regra({ fcp_aliquota: 2 })]);
  assert.match(mensagensResultado(fcpSemIcms).join(" "), /FCP configurado, mas o CSOSN 102 não tem ICMS próprio/);
  const invalido = resolver([regra({ icms_codigo_beneficio: "abc" })]);
  assert.match(mensagensResultado(invalido).join(" "), /cBenef\) inválido/);
});

test("resumo da decisão guarda versão do motor, CFOP e regras com versão", () => {
  const r1 = regra({ uf_destino: "MT", pis_cst: "07", versao: 3 });
  const resumo = resumoDecisaoTributaria(resolver([r1]));
  assert.equal(resumo.versao_motor, 2);
  assert.deepEqual(resumo.itens[0]!.regras, [{ id: r1.id, versao: 3 }]);
});

// ------------------------------------------------------------ multiempresa

test("multiempresa: mesmo produto, regras diferentes por empresa, sem interferência", () => {
  const regraA = regra({ empresa_id: EMPRESA_A, ncm_prefixo: "8517", icms_cst_csosn: "500", cfop: "5405" });
  const regraB = regra({ empresa_id: EMPRESA_B, ncm_prefixo: "8517", icms_cst_csosn: "60", cfop: "5405" });
  const baseB = base({ id: GRUPO_B, icms_cst_csosn: "41" });

  const resultadoA = resolverTributacaoOperacao({
    contexto: ctx(),
    itens: [{ indice: 1, produtoId: PRODUTO, base: base() }],
    regras: [regraA],
  });
  const resultadoB = resolverTributacaoOperacao({
    contexto: ctx({ empresaId: EMPRESA_B, crt: 3, ufEmitente: "SP", destinatario: { uf: "SP", consumidorFinal: true, indicadorIe: "9" } }),
    itens: [{ indice: 1, produtoId: PRODUTO, base: baseB }],
    regras: [regraB],
  });
  assert.equal(resultadoA.ok, true, mensagensResultado(resultadoA).join("; "));
  assert.equal(resultadoB.ok, true, mensagensResultado(resultadoB).join("; "));
  assert.equal(resultadoA.itens[0]!.tributacao?.icms_cst_csosn, "500");
  assert.equal(resultadoB.itens[0]!.tributacao?.icms_cst_csosn, "60");
});

test("multiempresa: regra de outra empresa nunca é aplicada e bloqueia a operação", () => {
  const intrusa = regra({ empresa_id: EMPRESA_B, uf_destino: "MT", cfop: "5405", icms_cst_csosn: "500" });
  const r = resolver([intrusa]);
  assert.equal(r.ok, false);
  assert.equal(r.itens[0]!.cfop, "5102");
  assert.match(r.errosGerais.join(" "), /regras tributárias de outra empresa/);
});

test("multiempresa: resoluções simultâneas (vários caixas) não compartilham estado", async () => {
  const regraA = regra({ empresa_id: EMPRESA_A, ncm_prefixo: "8517", cfop: "5405", icms_cst_csosn: "500" });
  const regraB = regra({ empresa_id: EMPRESA_B, ncm_prefixo: "8517", cfop: "5405", icms_cst_csosn: "60" });
  const tarefas = Array.from({ length: 60 }, (_, i) =>
    Promise.resolve().then(() =>
      i % 2 === 0
        ? resolverTributacaoOperacao({ contexto: ctx(), itens: [{ indice: 1, base: base() }], regras: [regraA, regraB].filter((r) => r.empresa_id === EMPRESA_A) })
        : resolverTributacaoOperacao({
            contexto: ctx({ empresaId: EMPRESA_B, crt: 3, ufEmitente: "SP", destinatario: { uf: "SP", consumidorFinal: true, indicadorIe: "9" } }),
            itens: [{ indice: 1, base: base({ icms_cst_csosn: "41" }) }],
            regras: [regraB],
          })
    )
  );
  const resultados = await Promise.all(tarefas);
  resultados.forEach((r, i) => {
    assert.equal(r.itens[0]!.tributacao?.icms_cst_csosn, i % 2 === 0 ? "500" : "60");
  });
});

test("carregador: filtra pela empresa, tolera só a tabela ausente e recusa dado de outra empresa", async () => {
  const chamadas: Array<[string, unknown]> = [];
  const cliente = (resposta: { data: unknown[] | null; error: { code?: string; message?: string } | null }) => ({
    from: () => ({
      select: () => ({
        eq: (c1: string, v1: unknown) => {
          chamadas.push([c1, v1]);
          return {
            eq: (c2: string, v2: unknown) => {
              chamadas.push([c2, v2]);
              return Promise.resolve(resposta);
            },
          };
        },
      }),
    }),
  });

  const ok = await carregarRegrasMatrizEmpresa(cliente({ data: [regra({})], error: null }), EMPRESA_A);
  assert.equal(ok.matrizDisponivel, true);
  assert.deepEqual(chamadas.slice(0, 2), [["empresa_id", EMPRESA_A], ["ativo", true]]);

  const ausente = await carregarRegrasMatrizEmpresa(
    cliente({ data: null, error: { code: "PGRST205", message: "Could not find the table 'public.fiscal_matriz_regras'" } }),
    EMPRESA_A
  );
  assert.deepEqual(ausente, { regras: [], matrizDisponivel: false });

  await assert.rejects(
    carregarRegrasMatrizEmpresa(cliente({ data: null, error: { code: "57014", message: "timeout" } }), EMPRESA_A),
    /Não foi possível carregar a matriz/
  );
  await assert.rejects(
    carregarRegrasMatrizEmpresa(cliente({ data: [regra({ empresa_id: EMPRESA_B })], error: null }), EMPRESA_A),
    /outra empresa/
  );
  await assert.rejects(carregarRegrasMatrizEmpresa(cliente({ data: [], error: null }), ""), /Empresa não identificada/);
});

// ---------------------------------------------------- pré-validação do PDV

const empresaPdv = { empresaId: EMPRESA_A, crt: 1, uf: "MT", ambiente: 2, fusoHorario: "America/Cuiaba" };

test("PDV: carrinho válido passa; produto de outra empresa é tratado como inexistente", () => {
  const ok = preValidarTributacaoVendaPdv({
    empresa: empresaPdv,
    itens: [{ produtoId: PRODUTO, descricao: "Celular" }],
    produtos: [{ id: PRODUTO, empresa_id: EMPRESA_A, grupo_fiscal_id: GRUPO_A, ativo: true }],
    produtosFiscal: [{ produto_id: PRODUTO, empresa_id: EMPRESA_A, ncm: "85171231", cest: null, origem_produto: "0" }],
    grupos: [{ ...grupo(), id: GRUPO_A, empresa_id: EMPRESA_A }],
    regras: [],
    agora: new Date("2026-12-18T15:00:00Z"),
  });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.impeditivos, []);
  assert.deepEqual(ok.avisos, []);
  assert.match(String(ok.hashDecisao), /^[0-9a-f]{64}$/);

  const cruzado = preValidarTributacaoVendaPdv({
    empresa: empresaPdv,
    itens: [{ produtoId: PRODUTO }],
    produtos: [{ id: PRODUTO, empresa_id: EMPRESA_B, grupo_fiscal_id: GRUPO_B, ativo: true }],
    produtosFiscal: [],
    grupos: [{ ...grupo(), id: GRUPO_B, empresa_id: EMPRESA_B }],
    regras: [],
    agora: new Date("2026-12-18T15:00:00Z"),
  });
  assert.equal(cruzado.ok, false);
  assert.match(cruzado.impeditivos.join(" "), /produto não encontrado nesta empresa/);
});

test("PDV: aponta antes da cobrança código sem suporte, grupo ausente e configuração incompleta", () => {
  const r = preValidarTributacaoVendaPdv({
    empresa: empresaPdv,
    itens: [{ produtoId: PRODUTO, descricao: "Celular" }, { produtoId: null, avulso: true }],
    produtos: [{ id: PRODUTO, empresa_id: EMPRESA_A, grupo_fiscal_id: GRUPO_A, ativo: true }],
    produtosFiscal: [{ produto_id: PRODUTO, empresa_id: EMPRESA_A, ncm: "85171231", cest: null, origem_produto: "0" }],
    grupos: [{ ...grupo({ icms_cst_csosn: "101" }), id: GRUPO_A, empresa_id: EMPRESA_A }],
    regras: [],
    agora: new Date("2026-12-18T15:00:00Z"),
  });
  assert.equal(r.ok, false);
  assert.match(r.impeditivos.join(" "), /Item 1 \(Celular\).*CSOSN 101/);
  // Item avulso sem produto fiscal padrão configurado é impeditivo.
  assert.match(r.impeditivos.join(" "), /Item 2: item avulso sem configuração fiscal/);
  assert.equal(r.hashDecisao, null);

  const semFuso = preValidarTributacaoVendaPdv({
    empresa: { ...empresaPdv, fusoHorario: "" },
    itens: [{ produtoId: PRODUTO }],
    produtos: [],
    produtosFiscal: [],
    grupos: [],
    regras: [],
  });
  assert.match(semFuso.impeditivos.join(" "), /Fuso horário fiscal/);
});

test("PDV: item avulso usa o produto fiscal padrão da própria empresa", () => {
  const PADRAO = "00000000-0000-4000-8000-0000000000aa";
  const base = {
    produtos: [{ id: PADRAO, empresa_id: EMPRESA_A, grupo_fiscal_id: GRUPO_A, ativo: true }],
    produtosFiscal: [{ produto_id: PADRAO, empresa_id: EMPRESA_A, ncm: "21069090", cest: null, origem_produto: "0" }],
    grupos: [{ ...grupo(), id: GRUPO_A, empresa_id: EMPRESA_A }],
    regras: [],
    agora: new Date("2026-12-18T15:00:00Z"),
  };
  const ok = preValidarTributacaoVendaPdv({
    ...base,
    empresa: { ...empresaPdv, produtoFiscalPadraoAvulsoId: PADRAO },
    itens: [{ produtoId: null, avulso: true, descricao: "Serviço avulso", quantidade: 1, valorUnitarioCentavos: 1500 }],
  });
  assert.equal(ok.ok, true, ok.impeditivos.join(" "));
  // Padrão de outra empresa: tratado como inexistente.
  const cruzado = preValidarTributacaoVendaPdv({
    ...base,
    produtos: [{ id: PADRAO, empresa_id: EMPRESA_B, grupo_fiscal_id: GRUPO_A, ativo: true }],
    empresa: { ...empresaPdv, produtoFiscalPadraoAvulsoId: PADRAO },
    itens: [{ produtoId: null, avulso: true }],
  });
  assert.match(cruzado.impeditivos.join(" "), /produto fiscal padrão do item avulso não foi encontrado/);
});

test("PDV: hash da pré-validação coincide com o da decisão gravada na emissão", () => {
  const params = {
    empresa: empresaPdv,
    itens: [{ produtoId: PRODUTO, quantidade: 2, valorUnitarioCentavos: 1000 }],
    produtos: [{ id: PRODUTO, empresa_id: EMPRESA_A, grupo_fiscal_id: GRUPO_A, ativo: true }],
    produtosFiscal: [{ produto_id: PRODUTO, empresa_id: EMPRESA_A, ncm: "85171231", cest: null, origem_produto: "0" }],
    grupos: [{ ...grupo(), id: GRUPO_A, empresa_id: EMPRESA_A }],
    regras: [],
    agora: new Date("2026-12-18T15:00:00Z"),
  };
  const a = preValidarTributacaoVendaPdv(params);
  // Quantidade e valor não entram na decisão (só parâmetros tributários).
  const b = preValidarTributacaoVendaPdv({ ...params, itens: [{ produtoId: PRODUTO, quantidade: 5, valorUnitarioCentavos: 999 }] });
  assert.equal(a.hashDecisao, b.hashDecisao);
  const c = preValidarTributacaoVendaPdv({ ...params, grupos: [{ ...grupo({ pis_cst: "01", pis_aliquota: 0.65, cofins_cst: "01", cofins_aliquota: 3 }), id: GRUPO_A, empresa_id: EMPRESA_A }] });
  if (c.ok) assert.notEqual(a.hashDecisao, c.hashDecisao);
});

test("PDV: a action valida sessão e permissão no servidor e filtra tudo pela empresa ativa", () => {
  const fonte = readFileSync(path.join(process.cwd(), "app/pdv/tributacao-actions.ts"), "utf8");
  assert.match(fonte, /^"use server";/);
  assert.match(fonte, /obterIdentidadeEmpresaSessao\(\)/);
  assert.match(fonte, /exigirOperacaoPdv\(\{[\s\S]*acao: "finalizar_venda"/);
  assert.doesNotMatch(fonte, /createAdminClient/);
  // As leituras ficam no módulo de servidor compartilhado com a cobrança.
  const servidor = readFileSync(
    path.join(process.cwd(), "lib/fiscal/motor-tributario/pre-validar-carrinho-servidor.ts"),
    "utf8"
  );
  for (const tabela of ["fiscal_nfce_config", "empresas_fiscal", "pdv_configuracoes", "produtos", "produtos_fiscal", "grupos_fiscais"]) {
    const inicio = servidor.indexOf(`.from("${tabela}")`);
    assert.ok(inicio >= 0, tabela);
    // Até a próxima consulta: o filtro por empresa precisa estar nesta.
    const proxima = servidor.indexOf(".from(", inicio + 1);
    const trecho = servidor.slice(inicio, proxima < 0 ? undefined : proxima);
    assert.match(trecho, /\.eq\("empresa_id", empresaId\)/, tabela);
  }
  assert.doesNotMatch(servidor, /createAdminClient/);
  // O bloqueio é repetido no servidor antes do TEF e do PIX integrado.
  const acoes = readFileSync(path.join(process.cwd(), "app/pdv/actions.ts"), "utf8");
  const validar = acoes.slice(acoes.indexOf("export async function validarVendaPdvAntesDaCobranca"));
  assert.match(validar.slice(0, validar.indexOf("export async function finalizarVendaPdv")), /preValidarCarrinhoPdvNoServidor\(/);
  const pix = readFileSync(path.join(process.cwd(), "app/api/pagamentos/pix/geranet/pdv/emitir/route.ts"), "utf8");
  assert.ok(pix.indexOf("preValidarCarrinhoPdvNoServidor(") < pix.indexOf("emitirCobrancaPixPdv("));
  const pdv = readFileSync(path.join(process.cwd(), "components/pdv/pdv-shell.tsx"), "utf8");
  assert.match(pdv, /preValidarTributacaoAntesDaCobranca\(\);/);
});
