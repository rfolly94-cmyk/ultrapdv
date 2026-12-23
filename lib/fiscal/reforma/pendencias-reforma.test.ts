/**
 * Avisos da Reforma por regime. As alíquotas de CBS de 2027 e do Simples
 * usadas aqui são PARÂMETROS DE TESTE, não valores legais.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { preValidarTributacaoVendaPdv } from "@/lib/fiscal/motor-tributario/pre-validar-venda";
import type { RegraMatrizTributaria } from "@/lib/fiscal/motor-tributario/tipos";

import { montarItemGeranet } from "@/lib/fiscal/geranet/montar-item";
import { montarItemDevolucaoFornecedor } from "@/lib/fiscal/entrada/montar-item-devolucao";
import { avaliarStatusFiscalProduto } from "@/lib/fiscal/status-fiscal-produto";

import { diaFiscal, hojeFiscal } from "./data-fiscal";
import { avaliarPendenciasReforma, diasAte, LINK_EMPRESA_FISCAL, LINK_MATRIZ, LINK_PRODUTOS_PENDENTES, pendenciasAcionaveis } from "./pendencias-reforma";
import { pisCofinsOmissivelNaData } from "./pis-cofins-2027";

const E = "11111111-0000-4000-8000-000000000001";
const OUTRA = "11111111-0000-4000-8000-000000000002";
const UFS = [
  "AC", "AL", "AM", "AP", "BA", "CE", "DF", "ES", "GO", "MA", "MG", "MS", "MT", "PA",
  "PB", "PE", "PI", "PR", "RJ", "RN", "RO", "RR", "RS", "SC", "SE", "SP", "TO",
];

const grupo = (crt: number, over: Record<string, unknown> = {}) => ({
  id: "g1",
  empresa_id: E,
  nome: "Grupo",
  ativo: true,
  cfop_interno: "5102",
  cfop_interestadual: "6102",
  icms_cst_csosn: crt === 3 ? "00" : "102",
  icms_aliquota: crt === 3 ? 18 : 0,
  pis_cst: "01",
  pis_aliquota: 1.65,
  cofins_cst: "01",
  cofins_aliquota: 7.6,
  cst_ibscbs: "000",
  classificacao_ibscbs: "000001",
  aliquota_ibs_uf: 0.1,
  aliquota_ibs_municipio: 0,
  aliquota_cbs: 0.9,
  ...over,
});

const produtos = [
  { id: "p1", empresa_id: E, nome: "Celular", grupo_fiscal_id: "g1", ativo: true, tipo_item: "00" },
  { id: "p2", empresa_id: E, nome: "Capinha", grupo_fiscal_id: "g1", ativo: true, tipo_item: "00" },
  { id: "p3", empresa_id: E, nome: "Refrigerante", grupo_fiscal_id: "g1", ativo: true, tipo_item: "00" },
  { id: "px", empresa_id: OUTRA, nome: "De outra empresa", grupo_fiscal_id: "g1", ativo: true, tipo_item: "00" },
];
const fiscais = [
  { produto_id: "p1", empresa_id: E, ncm: "85171231", cest: "", origem_produto: "0" },
  { produto_id: "p2", empresa_id: E, ncm: "85171231", cest: "", origem_produto: "0" },
  // NCM da tabela oficial do Imposto Seletivo (IT 2026.004).
  { produto_id: "p3", empresa_id: E, ncm: "22021000", cest: "", origem_produto: "0" },
  { produto_id: "px", empresa_id: OUTRA, ncm: "22021000", cest: "", origem_produto: "0" },
];

const regra = (over: Record<string, unknown>) =>
  ({ id: `r-${JSON.stringify(over).length}`, empresa_id: E, nome: "Regra", ativo: true, versao: 1, vigencia_inicio: "2026-01-01", ...over }) as unknown as RegraMatrizTributaria;

function avaliar(p: { crt: unknown; uf?: string; hoje: string; regras?: RegraMatrizTributaria[]; grupoOver?: Record<string, unknown>; produtos?: typeof produtos; fiscais?: typeof fiscais }) {
  return avaliarPendenciasReforma({
    empresa: { empresaId: E, crt: p.crt, uf: p.uf ?? "MT", ambiente: 1, fusoHorario: "America/Cuiaba", tpRegimeIbscbs: null },
    produtos: p.produtos ?? produtos,
    produtosFiscal: p.fiscais ?? fiscais,
    grupos: [grupo(Number(p.crt), p.grupoOver)],
    regras: p.regras ?? [],
    hoje: p.hoje,
  });
}

const motor = (r: ReturnType<typeof avaliar>) => r.pendencias.filter((x) => x.id.startsWith("motor-"));

test("Simples sem cAtivSN e sem alíquotas do Simples: UM cartão, prazo de 01/03/2027, sem bloquear a venda de hoje", () => {
  const r = avaliar({ crt: 1, hoje: "2026-12-21" });
  const m = motor(r);
  assert.equal(m.length, 1, JSON.stringify(r.pendencias));
  const c = m[0]!;
  assert.deepEqual([c.gravidade, c.prazo, c.acao?.href, c.titulo], ["prazo", "2027-03-01", LINK_MATRIZ, "IBS/CBS do Simples Nacional incompleto"]);
  assert.equal(c.itens?.length, 3);
  assert.match(c.itens!.join(" "), /cAtivSN[\s\S]*IBS do Simples[\s\S]*CBS do Simples/);
  assert.match(c.detalhe, /^3 produtos afetados\. A partir de 01\/03\/2027 .* até lá as vendas seguem normalmente\.$/);
  assert.equal(c.totalProdutos, 3);
  assert.ok(!r.pendencias.some((x) => x.gravidade === "bloqueando"));
  // A venda de hoje continua válida: o aviso não interrompe nada.
  for (const hoje of ["2026-12-21", "2027-01-15", "2027-02-28"]) {
    const v = preValidarTributacaoVendaPdv({
      empresa: { empresaId: E, crt: 1, uf: "MT", ambiente: 1, fusoHorario: "America/Cuiaba" },
      itens: [{ produtoId: "p1" }],
      produtos,
      produtosFiscal: fiscais,
      grupos: [grupo(1)],
      regras: [],
      agora: new Date(`${hoje}T15:00:00Z`),
    });
    assert.deepEqual(v.impeditivos, [], hoje);
  }
});

test("Simples configurado na matriz não gera pendência; depois de 01/03 a falta vira 'recusando notas'", () => {
  const sn = [regra({ crt: 1, c_ativ_sn: "01", ibs_sn_aliquota: "0.1", cbs_sn_aliquota: "0.7" })];
  assert.deepEqual(motor(avaliar({ crt: 1, hoje: "2026-12-21", regras: sn })), []);
  const tarde = motor(avaliar({ crt: 1, hoje: "2027-03-05" }));
  assert.ok(tarde.length > 0 && tarde.every((x) => x.gravidade === "bloqueando"));
});

test("Regime normal: CBS de 2027 sem valor avisa até 01/01/2027; com regra da empresa, some", () => {
  const r = avaliar({ crt: 3, hoje: "2026-12-21" });
  const m = motor(r);
  assert.equal(m.length, 1, JSON.stringify(r.pendencias));
  assert.equal(m[0]!.prazo, "2027-01-01");
  assert.equal(m[0]!.gravidade, "prazo");
  assert.match(m[0]!.itens!.join(" "), /CBS válida em 01\/01\/2027 não está configurada/);
  assert.equal(diasAte("2026-12-21", "2027-01-01"), 11);
  const comCbs = avaliar({ crt: 3, hoje: "2026-12-21", regras: [regra({ vigencia_inicio: "2027-01-01", aliquota_cbs: "7.77" })] });
  assert.deepEqual(motor(comCbs), []);
  assert.ok(comCbs.pendencias.some((x) => x.id === "cbs-2027-sem-tabela-oficial" && x.gravidade === "informativo"));
});

test("MEI: nada a configurar para IBS/CBS", () => {
  const r = avaliar({ crt: 4, hoje: "2026-12-21" });
  assert.deepEqual(pendenciasAcionaveis(r), []);
  assert.ok(!r.pendencias.some((x) => x.id === "imposto-seletivo-ncm" || x.id === "pis-cofins-2027"));
});

test("sem regime ou UF: leva à configuração fiscal da empresa", () => {
  for (const [crt, uf] of [[null, "MT"], [1, ""]] as const) {
    const r = avaliar({ crt, uf, hoje: "2026-12-21" });
    assert.equal(r.pendencias.length, 1);
    assert.equal(r.pendencias[0]!.acao?.href, LINK_EMPRESA_FISCAL);
  }
});

test("Imposto Seletivo e PIS/COFINS são informativos; dados de outra empresa não entram", () => {
  const r = avaliar({ crt: 1, hoje: "2026-12-21", regras: [regra({ crt: 1, c_ativ_sn: "01", ibs_sn_aliquota: "0.1", cbs_sn_aliquota: "0.7" })] });
  const is = r.pendencias.find((x) => x.id === "imposto-seletivo-ncm");
  assert.equal(is?.gravidade, "informativo");
  assert.deepEqual(is?.produtos, ["Refrigerante"]);
  assert.match(is!.detalhe, /^1 produto tem NCM/);
  assert.ok(r.pendencias.some((x) => x.id === "pis-cofins-2027"));
  assert.ok(!JSON.stringify(r).includes("De outra empresa"));
  assert.ok(!avaliar({ crt: 1, hoje: "2027-02-01" }).pendencias.some((x) => x.id === "pis-cofins-2027"));
});

test("27 UFs × regimes: prazo certo por regime e inutilização só em AC, BA e SP", () => {
  for (const uf of UFS) {
    const n = avaliar({ crt: 3, uf, hoje: "2026-12-21" });
    assert.ok(motor(n).every((x) => x.prazo === "2027-01-01") && motor(n).length > 0, uf);
    const s = avaliar({ crt: 1, uf, hoje: "2026-12-21" });
    assert.ok(motor(s).every((x) => x.prazo === "2027-03-01") && motor(s).length > 0, uf);
    assert.deepEqual(pendenciasAcionaveis(avaliar({ crt: 4, uf, hoje: "2026-12-21" })), [], uf);
    assert.equal(n.pendencias.some((x) => x.id === "inutilizacao-encerrada"), ["AC", "BA", "SP"].includes(uf), uf);
  }
});

test("avisos não bloqueiam: telas só leem, e a pendência nunca é usada na venda ou na emissão", () => {
  const raiz = new URL("../../../", import.meta.url);
  const ler = (p: string) => readFileSync(new URL(p, raiz), "utf8");
  for (const arquivo of ["app/painel/page.tsx", "app/configuracoes/fiscal/page.tsx"]) {
    assert.match(ler(arquivo), /carregarPendenciasReforma/, arquivo);
  }
  assert.match(ler("app/painel/page.tsx"), /temPermissao\(sessao\.permissoes, "fiscal", "configurar_fiscal"\)/);
  const servidor = ler("lib/fiscal/reforma/pendencias-reforma-servidor.ts");
  assert.doesNotMatch(servidor, /\.(insert|update|upsert|delete|rpc)\(/);
  assert.equal((servidor.match(/\.eq\("empresa_id", empresaId\)/g) ?? []).length, 4);
  for (const arquivo of ["app/pdv/actions.ts", "app/api/fiscal/geranet/nfce-emitir-venda/route.ts", "lib/fiscal/motor-tributario/resolver-tributacao.ts"]) {
    assert.doesNotMatch(ler(arquivo), /pendencias-reforma/, arquivo);
  }
});

test("produtos sem grupo fiscal, sem NCM ou com grupo incompleto: um aviso consolidado, com link para a lista filtrada", () => {
  const ps = [
    ...produtos,
    { id: "p4", empresa_id: E, nome: "Sem grupo", grupo_fiscal_id: null as unknown as string, ativo: true, tipo_item: "00" },
    { id: "p5", empresa_id: E, nome: "Sem NCM", grupo_fiscal_id: "g1", ativo: true, tipo_item: "00" },
    { id: "p6", empresa_id: E, nome: "Inativo sem grupo", grupo_fiscal_id: null as unknown as string, ativo: false, tipo_item: "00" },
    { id: "p7", empresa_id: OUTRA, nome: "Outra empresa sem grupo", grupo_fiscal_id: null as unknown as string, ativo: true, tipo_item: "00" },
  ];
  const fs = [...fiscais, { produto_id: "p4", empresa_id: E, ncm: "85171231", cest: "", origem_produto: "0" }];
  const sn = [regra({ crt: 1, c_ativ_sn: "01", ibs_sn_aliquota: "0.1", cbs_sn_aliquota: "0.7" })];
  const r = avaliar({ crt: 1, hoje: "2026-12-21", regras: sn, produtos: ps, fiscais: fs });
  const c = r.pendencias.find((x) => x.id === "produtos-sem-configuracao-fiscal");
  assert.ok(c, JSON.stringify(r.pendencias));
  assert.equal(c.gravidade, "configuracao");
  assert.equal(c.acao?.href, LINK_PRODUTOS_PENDENTES);
  assert.equal(c.totalProdutos, 2);
  assert.deepEqual(c.produtos, ["Sem grupo", "Sem NCM"]);
  assert.deepEqual(c.itens, ["1 produto sem grupo fiscal", "1 produto sem NCM válido (8 dígitos)"]);
  assert.match(c.detalhe, /não preenche NCM, CST nem alíquotas automaticamente/);
  // Vem antes dos prazos e aparece no painel.
  assert.equal(r.pendencias[0]!.id, "produtos-sem-configuracao-fiscal");
  assert.ok(pendenciasAcionaveis(r).some((x) => x.id === c.id));
  // Esses produtos não entram no cartão da Reforma (já falham hoje).
  assert.deepEqual(motor(r), []);
  // Mesmo critério do selo "Fiscal pendente" da lista de produtos.
  assert.equal(avaliarStatusFiscalProduto({ ncm: "", grupo: null }).ok, false);
});

test("grupo incompleto aponta também para os grupos fiscais; cadastro completo não gera aviso", () => {
  const r = avaliar({ crt: 3, hoje: "2026-12-21", grupoOver: { cfop_interno: null } });
  const c = r.pendencias.find((x) => x.id === "produtos-sem-configuracao-fiscal");
  assert.equal(c?.totalProdutos, 3);
  assert.deepEqual(c?.acoesExtras?.map((a) => a.href), ["/produtos/grupos-fiscais"]);
  assert.ok(!avaliar({ crt: 3, hoje: "2026-12-21" }).pendencias.some((x) => x.id === "produtos-sem-configuracao-fiscal"));
});

test("vigências pelo fuso da empresa: 23h30 de 31/12 em Cuiabá ainda é 2026", () => {
  const instante = new Date("2027-01-01T03:30:00.000Z"); // 00h30 em Brasília, 23h30 em Cuiabá
  assert.equal(diaFiscal(instante), "2027-01-01");
  assert.equal(diaFiscal(instante, "America/Cuiaba"), "2026-12-31");
  assert.equal(diaFiscal(instante, "America/Rio_Branco"), "2026-12-31");
  assert.equal(diaFiscal(instante, "America/Noronha"), "2027-01-01");
  assert.equal(diaFiscal("2027-01-01T03:30:00.000Z", "America/Manaus"), "2026-12-31");
  assert.equal(diaFiscal(instante, "Fuso/Invalido"), "2027-01-01");
  assert.equal(hojeFiscal("America/Cuiaba", instante), "2026-12-31");
  assert.equal(pisCofinsOmissivelNaData(instante), true);
  assert.equal(pisCofinsOmissivelNaData(instante, "America/Cuiaba"), false);
  // Status fiscal do produto: em Cuiabá o CST de PIS/COFINS ainda é exigido.
  const g = { ...grupo(3, { pis_cst: null, cofins_cst: null }), id: "g1" } as never;
  assert.equal(avaliarStatusFiscalProduto({ ncm: "85171231", grupo: g, hoje: instante }).ok, true);
  assert.equal(avaliarStatusFiscalProduto({ ncm: "85171231", grupo: g, hoje: instante, fusoHorario: "America/Cuiaba" }).ok, false);
  assert.equal(avaliarStatusFiscalProduto({ ncm: "85171231", grupo: g, hoje: hojeFiscal("America/Cuiaba", instante) }).ok, false);
});

test("devolução e complementar: sem a data da nota original não monta; com ela, segue a tributação da nota original", () => {
  const base = {
    produto: { codigo: "1", codigoBarras: null, nome: "Item", unidadeMedida: "UN", tipoItem: "00", precoVenda: 10 },
    fiscal: { ncm: "85171231", cest: "", origemProduto: "0" },
    grupo: { cfopInterno: "1202", cfopInterestadual: "2202", icmsCstCsosn: "102", icmsAliquota: 0, pisCst: "49", pisAliquota: 0, cofinsCst: "49", cofinsAliquota: 0, ipiCst: null, ipiAliquota: null, cstIbscbs: null, classificacaoIbscbs: null, aliquotaIbsUf: 0, aliquotaIbsMunicipio: 0, aliquotaCbs: 0 },
    modelo: "55" as const, perfilIpi: "NAO_CONTRIBUINTE", codigoRegimeTributario: 1, ambiente: "2", operacao: "interna" as const, quantidade: 1, desconto: 0,
    dataEmissao: "2027-01-10",
  } as unknown as Parameters<typeof montarItemGeranet>[0];
  for (const finalidade of ["2", "4"]) {
    assert.throws(() => montarItemGeranet({ ...base, finalidade }), /sem a data da nota original/);
    assert.throws(() => montarItemGeranet({ ...base, finalidade, dataReferencia: "" }), /sem a data da nota original/);
  }
  // Nota original de 2026: mantém PIS/COFINS. Nota original de 2027: sem PIS/COFINS.
  assert.equal(montarItemGeranet({ ...base, finalidade: "4", dataReferencia: "2026-11-01" }).item.pisCst, "49");
  assert.ok(!montarItemGeranet({ ...base, finalidade: "4", dataReferencia: "2027-01-01" }).item.pisCst);
  // NF-e normal não depende de nota original.
  assert.ok(!montarItemGeranet({ ...base, finalidade: "1" }).item.pisCst);
  // Devolução a fornecedor sem chave da nota original vira pendência (não emite).
  const semChave = montarItemDevolucaoFornecedor({
    descricao: "PECA", codigo: "1", unidade: "UN", ncm: "85177099", cfop: "5202", quantidade: 1, valorUnitario: 10,
    dadosFiscaisOriginal: null, regraIcmsDevolucao: "102", codigoRegimeTributario: 1, ambiente: "2", dataEmissao: new Date("2027-01-10T15:00:00Z"),
  } as Parameters<typeof montarItemDevolucaoFornecedor>[0]);
  assert.equal(semChave.item, undefined);
  assert.match(semChave.pendencias.join(" "), /Chave de acesso da nota original ausente/);
});

test("NF-e de operação: finalidade pelo tipo, devolução e complementar só com a nota original; vigências pelo fuso da empresa", () => {
  const raiz = new URL("../../../", import.meta.url);
  const ler = (p: string) => readFileSync(new URL(p, raiz), "utf8");
  const op = ler("lib/fiscal/nfe55/preparar-nfe-operacao.ts");
  assert.match(op, /const identidadeEsperada = identidadeSugeridaParaTipo\(tipo\);\s*const finalidadeEsperada = identidadeEsperada\?\.finNfe \?\? "1"/);
  assert.match(op, /Devolução e NF-e complementar exigem a nota original referenciada/);
  assert.match(op, /Esta NF-e precisa da nota original autorizada/);
  assert.match(ler("app/api/fiscal/geranet/nfe-emitir-devolucao-fornecedor/route.ts"), /chaveReferencia: String\(devolucao\.chave_documento_origem/);
  for (const arquivo of ["app/produtos/grupos-fiscais/page.tsx", "app/produtos/actions.ts"]) {
    assert.doesNotMatch(ler(arquivo), /pisCofinsOmissivelNaData\(new Date\(\)\)/, arquivo);
  }
  assert.match(ler("app/produtos/page.tsx"), /filtroInicial=\{params\.filtro === "fiscal_pendente"/);
  assert.match(ler("app/produtos/produtos-workspace.tsx"), /filtro === "fiscal_pendente" && \(produto\.fiscal_ok \|\| !produto\.ativo\)/);
});
