import assert from "node:assert/strict";
import { test } from "node:test";

import {
  montarSnapshotTributarioDoCadastro,
  ORIGEM_SNAPSHOT_FALLBACK_LEGADO,
  type GrupoFiscalVivo,
  type SnapshotTributarioItemVenda,
} from "@/lib/fiscal/snapshot-tributario-venda";

import { montarDecisaoFiscal, verificarDecisao } from "./decisao-fiscal";
import { validarFormularioRegra, campoVisivel } from "./formulario-regra";
import { registrarDecisaoFiscal, type ClienteDecisao } from "./persistir-decisao";
import { resolverTributacaoOperacao } from "./resolver-tributacao";
import { simularTributacao } from "./simulador";
import type { ContextoOperacaoFiscal, Crt, RegraMatrizTributaria } from "./tipos";

/*
 * Cenários nacionais obrigatórios. Valores esperados calculados à mão
 * (independentes da implementação), arredondamento de 2 casas meio-para-cima.
 * Alíquotas aqui são PARÂMETROS DE TESTE informados pela "empresa"; o motor
 * não tem alíquota padrão e não as inventa.
 */

const MT = "aaaaaaaa-0000-4000-8000-00000000000a"; // Simples, MT
const SP = "bbbbbbbb-0000-4000-8000-00000000000b"; // Lucro Real, SP
const PR = "cccccccc-0000-4000-8000-00000000000c"; // Lucro Presumido, PR
const MEI = "dddddddd-0000-4000-8000-00000000000d"; // MEI, BA
const FILIAL = "eeeeeeee-0000-4000-8000-00000000000e"; // filial (outro CNPJ = outra empresa)
const PRODUTO = "11111111-0000-4000-8000-000000000001";

function base(g: Partial<GrupoFiscalVivo>, ncm = "85171231"): SnapshotTributarioItemVenda {
  return montarSnapshotTributarioDoCadastro({
    item: {},
    grupo: {
      id: "22222222-0000-4000-8000-000000000001",
      nome: "Grupo",
      ativo: true,
      cfop_interno: "5102",
      cfop_interestadual: "6102",
      pis_cst: "49",
      pis_aliquota: 0,
      cofins_cst: "49",
      cofins_aliquota: 0,
      cst_ibscbs: "000",
      classificacao_ibscbs: "000001",
      aliquota_ibs_uf: 0.1,
      aliquota_ibs_municipio: 0,
      aliquota_cbs: 0.9,
      ...g,
    },
    fiscalProduto: { ncm, cest: "", origem_produto: "0" },
    produto: { ativo: true, tipo_item: "00" },
    origem: ORIGEM_SNAPSHOT_FALLBACK_LEGADO,
  });
}

function ctx(p: {
  empresaId: string;
  crt: Crt;
  uf: string;
  modelo?: "55" | "65";
  ufDestino?: string;
  indicadorIe?: "1" | "2" | "9";
  consumidorFinal?: boolean;
  data?: string;
}): ContextoOperacaoFiscal {
  return {
    empresaId: p.empresaId,
    crt: p.crt,
    ufEmitente: p.uf,
    modelo: p.modelo ?? "55",
    tipoNota: "1",
    finalidade: "1",
    dataEmissao: p.data ?? "2026-12-18",
    ambiente: "2",
    destinatario: {
      uf: p.ufDestino ?? p.uf,
      indicadorIe: p.indicadorIe ?? "9",
      consumidorFinal: p.consumidorFinal ?? true,
    },
  };
}

function regra(empresaId: string, over: Partial<RegraMatrizTributaria>): RegraMatrizTributaria {
  return {
    id: `r-${Math.random().toString(16).slice(2)}`,
    empresa_id: empresaId,
    nome: "Regra",
    ativo: true,
    versao: 1,
    vigencia_inicio: "2026-01-01",
    ...over,
  } as RegraMatrizTributaria;
}

const item = (b: SnapshotTributarioItemVenda, q: string, v: string, extra: Record<string, string> = {}) => ({
  indice: 1,
  produtoId: PRODUTO,
  base: b,
  quantidade: q,
  valorUnitario: v,
  ...extra,
});

test("cenário Simples MT: CSOSN 102 sem ICMS; regra por NCM troca para 101 com crédito de 2,56%", () => {
  const b = base({ icms_cst_csosn: "102" });
  const s1 = simularTributacao({ contexto: ctx({ empresaId: MT, crt: 1, uf: "MT", modelo: "65" }), item: item(b, "2", "50.00"), regras: [] });
  assert.equal(s1.ok, true, s1.erros.join(" "));
  assert.equal(s1.valores?.vProd, "100.00");
  assert.equal(s1.valores?.icms, null);
  assert.equal(s1.cfop, "5102");

  const r = regra(MT, { nome: "Celulares", ncm_prefixo: "8517", icms_cst_csosn: "101", credito_sn_aliquota: 2.56 });
  const s2 = simularTributacao({ contexto: ctx({ empresaId: MT, crt: 1, uf: "MT", modelo: "55" }), item: item(b, "2", "50.00"), regras: [r] });
  assert.equal(s2.ok, true, s2.erros.join(" "));
  assert.equal(s2.codigoIcms, "101");
  assert.equal(s2.valores?.creditoSn, "2.56"); // 100,00 × 2,56%
  assert.deepEqual(s2.regrasAplicadas.map((x) => x.nome), ["Celulares"]);
});

test("cenário Lucro Real SP: interna 18%; interestadual para RJ contribuinte 12% com desconto e frete; PIS/COFINS não cumulativos", () => {
  const b = base({ icms_cst_csosn: "00", icms_aliquota: 18, pis_cst: "01", pis_aliquota: 1.65, cofins_cst: "01", cofins_aliquota: 7.6 });
  const interna = simularTributacao({ contexto: ctx({ empresaId: SP, crt: 3, uf: "SP" }), item: item(b, "10", "15.00"), regras: [] });
  assert.equal(interna.ok, true, interna.erros.join(" "));
  assert.equal(interna.valores?.icms?.valor, "27.00"); // 150 × 18%
  assert.equal(interna.valores?.pis?.valor, "2.48"); // 150 × 1,65% = 2,475 → 2,48
  assert.equal(interna.valores?.cofins?.valor, "11.40"); // 150 × 7,6%

  const inter = regra(SP, { nome: "Interestadual 12%", operacao: "interestadual", icms_aliquota: 12 });
  const s = simularTributacao({
    contexto: ctx({ empresaId: SP, crt: 3, uf: "SP", ufDestino: "RJ", indicadorIe: "1", consumidorFinal: false }),
    item: item(b, "10", "15.00", { desconto: "10.00", frete: "20.00" }),
    regras: [inter],
  });
  assert.equal(s.ok, true, s.erros.join(" "));
  assert.equal(s.operacao, "interestadual");
  assert.equal(s.cfop, "6102");
  assert.equal(s.valores?.valorOperacao, "160.00"); // 150 − 10 + 20
  assert.equal(s.valores?.icms?.valor, "19.20"); // 160 × 12%
  assert.equal(s.valores?.pis?.valor, "2.64"); // 160 × 1,65%
  assert.equal(s.valores?.cofins?.valor, "12.16"); // 160 × 7,6%
  // CRT 3 em 2026: IBS/CBS com as alíquotas configuradas (a Geranet calcula os valores).
  assert.equal(s.reforma?.aliquotaCbs, "0.9000"); // 4 casas, sem passar por float
  assert.equal(s.reforma?.ibscbsManual, "0");
});

test("cenário Lucro Presumido PR: CST 20 com redução de 33,33% e PIS/COFINS cumulativos", () => {
  const b = base({ icms_cst_csosn: "20", icms_aliquota: 18, pis_cst: "01", pis_aliquota: 0.65, cofins_cst: "01", cofins_aliquota: 3 });
  const r = regra(PR, { nome: "Redução PR", icms_percentual_reducao_bc: 33.33 });
  const s = simularTributacao({ contexto: ctx({ empresaId: PR, crt: 3, uf: "PR" }), item: item(b, "1", "200.00"), regras: [r] });
  assert.equal(s.ok, true, s.erros.join(" "));
  assert.equal(s.valores?.icms?.bc, "133.34"); // 200 × (1 − 0,3333)
  assert.equal(s.valores?.icms?.valor, "24.00"); // 133,34 × 18% = 24,0012
  assert.equal(s.valores?.pis?.valor, "1.30");
  assert.equal(s.valores?.cofins?.valor, "6.00");
});

test("cenário MEI (CRT 4): sem ICMS próprio e sem IBS/CBS enquanto a vigência oficial do Simples/MEI não existir", () => {
  const b = base({ icms_cst_csosn: "102" });
  const s = simularTributacao({ contexto: ctx({ empresaId: MEI, crt: 4, uf: "BA", modelo: "65" }), item: item(b, "3", "9.90"), regras: [] });
  assert.equal(s.ok, true, s.erros.join(" "));
  assert.equal(s.valores?.vProd, "29.70");
  assert.equal(s.valores?.icms, null);
  assert.equal(s.reforma, null);
});

test("mesmo produto, tributação diferente por empresa e por destino", () => {
  const b = base({ icms_cst_csosn: "00", icms_aliquota: 18 });
  const simples = simularTributacao({ contexto: ctx({ empresaId: MT, crt: 1, uf: "MT" }), item: item(b, "1", "100"), regras: [regra(MT, { icms_cst_csosn: "102" })] });
  const real = simularTributacao({ contexto: ctx({ empresaId: SP, crt: 3, uf: "SP" }), item: item(b, "1", "100"), regras: [] });
  assert.equal(simples.valores?.icms, null);
  assert.equal(real.valores?.icms?.valor, "18.00");

  const porUf = [regra(SP, { nome: "MG 7%", uf_destino: "MG", operacao: "interestadual", icms_aliquota: 7 })];
  const mg = simularTributacao({ contexto: ctx({ empresaId: SP, crt: 3, uf: "SP", ufDestino: "MG", indicadorIe: "1", consumidorFinal: false }), item: item(b, "1", "100"), regras: porUf });
  const rj = simularTributacao({ contexto: ctx({ empresaId: SP, crt: 3, uf: "SP", ufDestino: "RJ", indicadorIe: "1", consumidorFinal: false }), item: item(b, "1", "100"), regras: porUf });
  assert.equal(mg.valores?.icms?.valor, "7.00");
  assert.equal(rj.valores?.icms?.valor, "18.00"); // sem regra para RJ: vale o grupo
});

test("regras com vigências diferentes: cada data usa a regra vigente", () => {
  const b = base({ icms_cst_csosn: "00", icms_aliquota: 18 });
  const regras = [
    regra(SP, { nome: "1º semestre", vigencia_inicio: "2027-01-01", vigencia_fim: "2027-06-30", icms_aliquota: 12 }),
    regra(SP, { nome: "2º semestre", vigencia_inicio: "2027-07-01", icms_aliquota: 7 }),
  ];
  const em = (data: string) =>
    simularTributacao({ contexto: ctx({ empresaId: SP, crt: 3, uf: "SP", data }), item: item(b, "1", "100"), regras }).valores?.icms?.valor;
  assert.equal(em("2026-12-18"), "18.00");
  assert.equal(em("2027-03-01"), "12.00");
  assert.equal(em("2027-06-30"), "12.00");
  assert.equal(em("2027-07-01"), "7.00");
});

test("filiais distintas: regra de outra empresa nunca entra na decisão", () => {
  const b = base({ icms_cst_csosn: "00", icms_aliquota: 18 });
  const r = resolverTributacaoOperacao({
    contexto: ctx({ empresaId: FILIAL, crt: 3, uf: "SP" }),
    itens: [item(b, "1", "100")],
    regras: [regra(SP, { icms_aliquota: 4 })],
  });
  assert.equal(r.ok, false);
  assert.match(r.errosGerais.join(" "), /outra empresa/);
});

test("valores pequenos, grandes e quantidade fracionária", () => {
  const b = base({ icms_cst_csosn: "00", icms_aliquota: 17 });
  const c = (q: string, v: string) =>
    simularTributacao({ contexto: ctx({ empresaId: SP, crt: 3, uf: "SP" }), item: item(b, q, v), regras: [] }).valores;
  assert.equal(c("1", "0.01")?.icms?.valor, "0.00"); // 0,0017
  assert.equal(c("1", "0.03")?.icms?.valor, "0.01"); // 0,0051 → 0,01
  assert.equal(c("0.375", "12.90")?.vProd, "4.84"); // 4,8375
  assert.equal(c("0.375", "12.90")?.icms?.valor, "0.82"); // 4,84 × 17% = 0,8228
  assert.equal(c("1000", "123456.78")?.icms?.valor, "20987652.60"); // 123.456.780 × 17%
});

// ------------------------------------------------ decisão fiscal e caixas simultâneos

function clienteMemoria() {
  const linhas: Array<Record<string, unknown>> = [];
  const cliente: ClienteDecisao = {
    from: () => ({
      select: () => {
        const filtros: Record<string, unknown> = {};
        const q = {
          eq: (c: string, v: unknown) => ((filtros[c] = v), q),
          order: () => q,
          limit: async () => ({
            data: linhas
              .filter((l) => Object.entries(filtros).every(([c, v]) => l[c] === v))
              .slice(-1)
              .reverse(),
            error: null,
          }),
        };
        return q;
      },
      insert: async (linha: Record<string, unknown>) => {
        const conflitoInicial =
          linha.status === "vigente" &&
          !linha.substitui_id &&
          linhas.some((l) => l.empresa_id === linha.empresa_id && l.chave_documento === linha.chave_documento && l.status === "vigente" && !l.substitui_id);
        if (conflitoInicial) return { data: null, error: { code: "23505", message: "dup" } };
        linhas.push({ ...linha, id: `d${linhas.length + 1}` });
        return { data: null, error: null };
      },
    }),
  };
  return { cliente, linhas };
}

test("decisão: hash não depende de quantidade/valor; mudança de alíquota exige revalidação registrada", async () => {
  const contexto = ctx({ empresaId: SP, crt: 3, uf: "SP", modelo: "65" });
  const decidir = (aliq: number, q: string) =>
    montarDecisaoFiscal(
      contexto,
      resolverTributacaoOperacao({ contexto, itens: [item(base({ icms_cst_csosn: "00", icms_aliquota: aliq }), q, "10")], regras: [] }).itens
    );
  assert.equal(decidir(18, "1").hash, decidir(18, "7").hash);
  assert.notEqual(decidir(18, "1").hash, decidir(12, "1").hash);
  assert.deepEqual(verificarDecisao({ gravada: decidir(18, "1"), atual: decidir(12, "1"), documentoAutorizado: true }), {
    situacao: "documento_autorizado",
  });

  const { cliente, linhas } = clienteMemoria();
  const p = { empresaId: SP, chaveDocumento: "venda-1", modelo: "65" as const };
  assert.equal((await registrarDecisaoFiscal(cliente, { ...p, decisao: decidir(18, "1") })).situacao, "nova");
  assert.equal((await registrarDecisaoFiscal(cliente, { ...p, decisao: decidir(18, "2") })).situacao, "igual");
  const alterada = await registrarDecisaoFiscal(cliente, { ...p, decisao: decidir(12, "1") });
  assert.equal(alterada.ok, false);
  if (!alterada.ok) assert.ok(alterada.diferencas.some((d) => /icms_aliquota/.test(d)));
  assert.equal(linhas.at(-1)?.status, "pendente_revalidacao");
  const confirmada = await registrarDecisaoFiscal(cliente, { ...p, decisao: decidir(12, "1"), revalidacaoConfirmada: true });
  assert.equal(confirmada.situacao, "revalidada");
  assert.equal(linhas.at(-1)?.substitui_id, "d1");
});

test("caixas simultâneos: vendas diferentes não interferem; a mesma venda em dois caixas fica com uma decisão inicial", async () => {
  const contexto = ctx({ empresaId: SP, crt: 3, uf: "SP", modelo: "65" });
  const decisao = (aliq: number) =>
    montarDecisaoFiscal(
      contexto,
      resolverTributacaoOperacao({ contexto, itens: [item(base({ icms_cst_csosn: "00", icms_aliquota: aliq }), "1", "10")], regras: [] }).itens
    );
  const { cliente, linhas } = clienteMemoria();
  const [a, b] = await Promise.all([
    registrarDecisaoFiscal(cliente, { empresaId: SP, chaveDocumento: "venda-caixa-1", modelo: "65", decisao: decisao(18) }),
    registrarDecisaoFiscal(cliente, { empresaId: SP, chaveDocumento: "venda-caixa-2", modelo: "65", decisao: decisao(18) }),
  ]);
  assert.equal(a.situacao, "nova");
  assert.equal(b.situacao, "nova");
  assert.equal(linhas.length, 2);

  // Mesma venda, duas tentativas: a segunda perde o índice único e compara com a gravada.
  const corrida = clienteMemoria();
  corrida.linhas.push({ id: "x1", empresa_id: SP, chave_documento: "venda-9", status: "vigente", substitui_id: null, hash: decisao(18).hash, decisao: decisao(18) });
  let primeira = true;
  const perdedora = await registrarDecisaoFiscal(
    {
      from: (t) => {
        const real = corrida.cliente.from(t);
        return {
          ...real,
          // Simula a leitura feita antes da outra gravar.
          select: (c: string) => {
            if (primeira) {
              primeira = false;
              const q = { eq: () => q, order: () => q, limit: async () => ({ data: [], error: null }) };
              return q;
            }
            return real.select(c);
          },
        };
      },
    },
    { empresaId: SP, chaveDocumento: "venda-9", modelo: "65", decisao: decisao(12) }
  );
  assert.equal(perdedora.ok, false); // comparou com a decisão que ficou gravada (18%)
});

// ------------------------------------------------ formulário da regra

test("formulário: campos condicionais por regime e CST", () => {
  assert.equal(campoVisivel("credito_sn_aliquota", { crt: 3, codigoIcms: "00", pisCst: "" }), false);
  assert.equal(campoVisivel("credito_sn_aliquota", { crt: 1, codigoIcms: "101", pisCst: "" }), true);
  assert.equal(campoVisivel("icms_st_mva", { crt: 3, codigoIcms: "00", pisCst: "" }), false);
  assert.equal(campoVisivel("icms_st_mva", { crt: 3, codigoIcms: "10", pisCst: "" }), true);
  assert.equal(campoVisivel("icms_percentual_diferimento", { crt: 3, codigoIcms: "51", pisCst: "" }), true);
  assert.equal(campoVisivel("pis_aliquota", { crt: 3, codigoIcms: "", pisCst: "06" }), false);
  assert.equal(campoVisivel("ibs_sn_aliquota", { crt: 3, codigoIcms: "", pisCst: "" }), false);
});

test("formulário: valida, descarta campo que não se aplica e não aceita vazio nem conflito de código", () => {
  const ok = validarFormularioRegra({
    nome: "SP interestadual",
    crt: "3",
    operacao: "interestadual",
    vigencia_inicio: "2027-01-01",
    icms_cst_csosn: "00",
    icms_aliquota: "12,00",
    credito_sn_aliquota: "2",
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.dados.icms_aliquota, 12);
    assert.equal(ok.dados.credito_sn_aliquota, null);
    assert.match(ok.avisos.join(" "), /não se aplica/);
    assert.equal("empresa_id" in ok.dados, false);
  }
  const ruins = validarFormularioRegra({ nome: "x", crt: "1", vigencia_inicio: "2027-01-01", icms_cst_csosn: "00", uf_destino: "XX" });
  assert.equal(ruins.ok, false);
  if (!ruins.ok) {
    assert.match(ruins.erros.join(" "), /CSOSN de 3 dígitos/);
    assert.match(ruins.erros.join(" "), /UF de destino inválida/);
  }
  const vazia = validarFormularioRegra({ nome: "x", vigencia_inicio: "2027-01-01" });
  assert.equal(vazia.ok, false);
  const st = validarFormularioRegra({ nome: "x", crt: "3", vigencia_inicio: "2027-01-01", icms_cst_csosn: "10", icms_st_modalidade_bc: "4" });
  assert.equal(st.ok, false);
  if (!st.ok) assert.match(st.erros.join(" "), /exige a MVA/);
  const extra = validarFormularioRegra({ nome: "x", vigencia_inicio: "2027-01-01", cfop: "5102", empresa_id: SP } as Record<string, string>);
  assert.equal(extra.ok, true);
  if (extra.ok) assert.equal("empresa_id" in extra.dados, false);
});
