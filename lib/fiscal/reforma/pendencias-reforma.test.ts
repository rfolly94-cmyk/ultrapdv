/**
 * Avisos da Reforma por regime. As alíquotas de CBS de 2027 e do Simples
 * usadas aqui são PARÂMETROS DE TESTE, não valores legais.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { preValidarTributacaoVendaPdv } from "@/lib/fiscal/motor-tributario/pre-validar-venda";
import type { RegraMatrizTributaria } from "@/lib/fiscal/motor-tributario/tipos";

import { avaliarPendenciasReforma, diasAte, LINK_EMPRESA_FISCAL, LINK_MATRIZ, pendenciasAcionaveis } from "./pendencias-reforma";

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

function avaliar(p: { crt: unknown; uf?: string; hoje: string; regras?: RegraMatrizTributaria[]; grupoOver?: Record<string, unknown> }) {
  return avaliarPendenciasReforma({
    empresa: { empresaId: E, crt: p.crt, uf: p.uf ?? "MT", ambiente: 1, fusoHorario: "America/Cuiaba", tpRegimeIbscbs: null },
    produtos,
    produtosFiscal: fiscais,
    grupos: [grupo(Number(p.crt), p.grupoOver)],
    regras: p.regras ?? [],
    hoje: p.hoje,
  });
}

const motor = (r: ReturnType<typeof avaliar>) => r.pendencias.filter((x) => x.id.startsWith("motor-"));

test("Simples sem cAtivSN e sem alíquotas do Simples: aviso com prazo de 01/03/2027, sem bloquear a venda de hoje", () => {
  const r = avaliar({ crt: 1, hoje: "2026-12-21" });
  const m = motor(r);
  assert.ok(m.length >= 1, JSON.stringify(r.pendencias));
  assert.ok(m.every((x) => x.gravidade === "prazo" && x.prazo === "2027-03-01" && x.acao?.href === LINK_MATRIZ));
  assert.match(m.map((x) => x.detalhe).join(" "), /cAtivSN/);
  assert.match(m[0]!.detalhe, /Afeta 3 produtos/);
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
  assert.match(m[0]!.detalhe, /CBS válida em 01\/01\/2027 não está configurada/);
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
