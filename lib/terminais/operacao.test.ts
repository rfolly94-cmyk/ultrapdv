import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { criarAssinadorOperacoes } from "../../print-agent/src/operacao-assinada.mjs";

import { operacaoAssinada, resumoDosDados, textoCanonico } from "./operacao";
import { VALIDADE_ASSINATURA_S, conferirOperacaoAssinada } from "./operacao-conferencia";

const ler = (arquivo: string) =>
  readFileSync(new URL(`../../${arquivo}`, import.meta.url), "utf8");

const origem = "https://ultrapdv.app";
const empresaId = "11111111-1111-4111-8111-111111111111";
const sessaoId = "22222222-2222-4222-8222-222222222222";
const alvo = "33333333-3333-4333-8333-333333333333";
const agoraMs = 1_766_200_000_000;
const dados = {
  idempotencyKey: alvo,
  descontoCentavos: 0,
  itens: [{ produtoId: empresaId, quantidade: 2, descricao: "Pão de açúcar \u2028" }],
  pagamentos: [{ valorCentavos: 1000, motorChave: null, pix: undefined }],
};
const assinador = criarAssinadorOperacoes();

async function assinar(troca: Record<string, unknown> = {}, conteudo: unknown = dados) {
  const pedido = {
    empresaId,
    sessaoId,
    operacao: operacaoAssinada("venda", alvo),
    resumo: await resumoDosDados(conteudo),
    nonce: "n".repeat(43),
    momento: agoraMs / 1000,
    ...troca,
  };
  const saida = assinador.assinar(pedido, (troca.origem as string) ?? origem);
  assert.equal(saida.ok, true);
  const { chave, assinatura } = saida as { chave: string; assinatura: string };
  return { chave, assinatura, nonce: pedido.nonce, momento: pedido.momento };
}
const esperado = { tipo: "venda" as const, alvo, dados, origem, empresaId, sessaoId, agoraMs };

test("o servidor confere a assinatura feita pelo Connector", async () => {
  assert.deepEqual(await conferirOperacaoAssinada(await assinar(), esperado), {
    impressao: assinador.impressao,
    nonce: "n".repeat(43),
  });
});

test("qualquer dado trocado depois de assinar invalida", async () => {
  const assinatura = await assinar();
  const { chave: outraChave } = criarAssinadorOperacoes().assinar(
    { empresaId, sessaoId, operacao: `venda:${alvo}`, resumo: "r".repeat(43), nonce: "n".repeat(43), momento: 1 },
    origem
  ) as { chave: string };
  assert.ok(outraChave);
  for (const troca of [
    { dados: { ...dados, descontoCentavos: 500 } },
    { dados: { ...dados, itens: [{ ...dados.itens[0], quantidade: 1 }] } },
    { dados: { ...dados, pagamentos: [{ valorCentavos: 1, motorChave: null }] } },
    { dados: { ...dados, extra: null } },
    { tipo: "editar" as const },
    { alvo: empresaId },
    { empresaId: sessaoId },
    { sessaoId: empresaId },
    { origem: "https://outro.app" },
  ]) {
    assert.equal(await conferirOperacaoAssinada(assinatura, { ...esperado, ...troca }), null, JSON.stringify(troca));
  }
  for (const troca of [
    { nonce: "x".repeat(43) },
    { momento: assinatura.momento + 1 },
    { chave: undefined },
    { chave: outraChave },
    { assinatura: "A".repeat(86) },
    { assinatura: `${assinatura.assinatura}=` },
  ]) {
    assert.equal(await conferirOperacaoAssinada({ ...assinatura, ...troca }, esperado), null, JSON.stringify(troca));
  }
  for (const valor of [null, undefined, "x", {}, []]) {
    assert.equal(await conferirOperacaoAssinada(valor, esperado), null);
  }
});

test("assinatura antiga ou adiantada não serve", async () => {
  const assinatura = await assinar();
  const em = (segundos: number) =>
    conferirOperacaoAssinada(assinatura, { ...esperado, agoraMs: agoraMs + segundos * 1000 });
  assert.ok(await em(VALIDADE_ASSINATURA_S));
  assert.ok(await em(-VALIDADE_ASSINATURA_S));
  assert.equal(await em(VALIDADE_ASSINATURA_S + 1), null);
  assert.equal(await em(-VALIDADE_ASSINATURA_S - 1), null);
});

test("o resumo não depende da ordem nem de campo ausente, e distingue os valores", async () => {
  assert.equal(textoCanonico({ b: 1, a: [undefined, "x"], c: undefined }), '{"a":[null,"x"],"b":1}');
  // O que viaja em JSON chega igual.
  assert.equal(textoCanonico(JSON.parse(JSON.stringify(dados))), textoCanonico(dados));
  const diferentes = [{ a: 1 }, { a: "1" }, { a: null }, {}, { a: [1] }, { a: { 0: 1 } }, { a: 1, b: null }];
  assert.equal(new Set(diferentes.map(textoCanonico)).size, diferentes.length);
  assert.match(await resumoDosDados(dados), /^[A-Za-z0-9_-]{43}$/);
});

test("toda operação protegida confere a assinatura e a leva ao banco", () => {
  for (const [arquivo, tipo] of [
    ["app/pdv/actions.ts", "venda"],
    ["app/pdv/editar-actions.ts", "editar"],
    ["app/clientes/[id]/carteira/actions.ts", "receber"],
    ["app/clientes/[id]/carteira/actions.ts", "estornar"],
    ["app/api/clientes/[id]/carteira/receber/route.ts", "receber"],
    ["app/api/clientes/[id]/carteira/estornar-recebimento/route.ts", "estornar"],
    ["app/api/clientes/[id]/carteira/cancelar-itens/route.ts", "cancelar_itens"],
    ["app/api/vendas/[id]/cancelar/route.ts", "cancelar"],
    ["app/caixa/actions.ts", "devolver"],
    ["app/api/vendas/[id]/devolucao/route.ts", "devolver"],
  ]) {
    const fonte = ler(arquivo);
    assert.match(fonte, new RegExp(`tipo: "${tipo}"`), arquivo);
    const conferidas = fonte.match(/await autorizarOperacao\(/g)?.length;
    assert.equal(fonte.match(/autorizacao\.cabecalhos/g)?.length, conferidas, arquivo);
    assert.equal(fonte.match(/codigo: recusaDoComputador\(error\)/g)?.length, conferidas, arquivo);
  }
  const nfe = ler("app/fiscal/nfe/operacoes-actions.ts");
  assert.match(nfe, /autorizacao: await autorizarOperacao\(\{[\s\S]{0,120}tipo: "nfe"/);
});

test("login do site não se passa pelo aplicativo nas operações que só o site tem", () => {
  const fonte = ler("lib/terminais/autorizacao.ts");
  const lista = fonte.match(/OPERACOES_DO_APLICATIVO = new Set<TipoOperacaoAssinada>\(\[([^\]]+)/)?.[1] ?? "";
  assert.deepEqual(lista.match(/\w+/g), ["venda", "receber", "estornar", "cancelar_itens"]);
});

test("parear e desligar a proteção pedem a senha antes de qualquer gravação", () => {
  const terminais = ler("app/configuracoes/terminais/actions.ts");
  const parear = terminais.slice(terminais.indexOf("export async function parearEsteComputador"));
  assert.ok(parear.indexOf("conferirSenha(") > 0 && parear.indexOf("conferirSenha(") < parear.indexOf("criarDesafioTerminal("));
  const caixa = ler("app/configuracoes/caixa/actions.ts");
  const definir = caixa.slice(caixa.indexOf("async function definirProtecao"));
  assert.ok(definir.indexOf("conferirSenha(") > 0 && definir.indexOf("conferirSenha(") < definir.indexOf("rpcServidor("));
  assert.doesNotMatch(ler("lib/auth/conferir-senha.ts"), /console\./);
});

test("a migration nasce desligada e não é executável pelo navegador", () => {
  const sql = ler("supabase/migrations/20261223100000_venda_assinada_pelo_computador.sql");
  assert.match(sql, /vender_somente_pareado boolean NOT NULL DEFAULT false/);
  assert.match(sql, /ALTER TABLE public\.terminais_operacoes ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role/);
});
