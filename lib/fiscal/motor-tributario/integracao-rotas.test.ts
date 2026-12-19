import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { postarEmissaoFiscal } from "@/lib/fiscal/emitir-com-revalidacao";

const ler = (arquivo: string) => readFileSync(path.join(process.cwd(), arquivo), "utf8");

test("todas as rotas de emissão e pré-visualização passam pelo motor tributário (mesmo núcleo)", () => {
  const venda = [
    "app/api/fiscal/geranet/nfce-emitir-venda/route.ts",
    "app/api/fiscal/geranet/nfce-contingencia-venda/route.ts",
    "lib/fiscal/nfe55/preparar-nfe-venda.ts",
    "lib/fiscal/nfe55/preparar-nfe-operacao.ts",
  ];
  for (const arquivo of venda) assert.match(ler(arquivo), /aplicarMotorTributarioNaEmissao\(/, arquivo);
  const avulsas = [
    "app/api/fiscal/geranet/nfce-emitir/route.ts",
    "app/api/fiscal/geranet/nfe-emitir/route.ts",
    "app/api/fiscal/geranet/nfe55-emitir/route.ts",
    "app/api/fiscal/geranet/nfce-preview/route.ts",
    "app/api/fiscal/geranet/item-preview/route.ts",
  ];
  for (const arquivo of avulsas) {
    const fonte = ler(arquivo);
    assert.match(fonte, /aplicarMotorAoGrupoVivo\(/, arquivo);
    assert.match(fonte, /grupo: motorGrupo\.grupo/, arquivo);
    assert.ok(fonte.indexOf("aplicarMotorAoGrupoVivo(") < fonte.indexOf("} = montarItemGeranet({"), arquivo);
  }
  // Pré-visualizações de NF-e usam o mesmo preparo da emissão.
  assert.match(ler("app/api/fiscal/geranet/nfe-preview-venda/route.ts"), /prepararNfeVenda\(/);
  assert.match(ler("app/api/fiscal/geranet/nfe-preview-operacao/route.ts"), /prepararNfeOperacao\(/);
});

test("decisão congelada antes da reserva de número nas emissões de venda e operação", () => {
  for (const arquivo of [
    "app/api/fiscal/geranet/nfce-emitir-venda/route.ts",
    "app/api/fiscal/geranet/nfe-emitir-venda/route.ts",
    "app/api/fiscal/geranet/nfe-emitir-operacao/route.ts",
  ]) {
    const fonte = ler(arquivo);
    const decisao = fonte.indexOf("registrarDecisaoFiscal(");
    assert.ok(decisao > 0, arquivo);
    assert.ok(decisao < fonte.indexOf('"rpc_reservar_emissao_fiscal"'), arquivo);
    assert.match(fonte, /revalidacaoConfirmada: body\.revalidar_tributacao === true/, arquivo);
  }
});

test("revalidação: só com confirmação do operador; a emissão automática do PDV nunca confirma", async () => {
  const original = globalThis.fetch;
  const corpos: Array<Record<string, unknown>> = [];
  let chamada = 0;
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    corpos.push(JSON.parse(String(init.body)));
    chamada += 1;
    return chamada === 1
      ? new Response(JSON.stringify({ ok: false, revalidacaoTributariaNecessaria: true, diferencas: ["item 1: icms_aliquota"] }), { status: 409 })
      : new Response(JSON.stringify({ ok: true, autorizada: true }), { status: 200 });
  }) as typeof fetch;
  try {
    let pergunta = "";
    const ok = await postarEmissaoFiscal("/x", { idempotencia: "v1", corpo: { venda_id: "v1" }, confirmar: (m) => ((pergunta = m), true) });
    assert.equal(ok.dados.autorizada, true);
    assert.match(pergunta, /icms_aliquota/);
    assert.equal(corpos[0].revalidar_tributacao, undefined);
    assert.equal(corpos[1].revalidar_tributacao, true);

    chamada = 0;
    corpos.length = 0;
    const recusou = await postarEmissaoFiscal("/x", { idempotencia: "v1", corpo: {}, confirmar: () => false });
    assert.equal(recusou.response.status, 409);
    assert.equal(corpos.length, 1);
  } finally {
    globalThis.fetch = original;
  }
  const pdv = ler("lib/fiscal/nfce/chamar-emissao-nfce-venda.ts");
  assert.doesNotMatch(pdv, /revalidar_tributacao/);
  assert.match(pdv, /revalidacaoTributariaNecessaria: true/);
  for (const tela of [
    "components/vendas/emitir-nfce-venda-button.tsx",
    "components/vendas/emitir-nfe-venda-button.tsx",
    "components/fiscal/nfe55/nfe-emissao-form.tsx",
    "components/fiscal/nfe55/operacao-fiscal-editor.tsx",
  ]) {
    assert.match(ler(tela), /revalidar_tributacao|postarEmissaoFiscal\(/, tela);
  }
});

test("CRT 4 (MEI) aceito na configuração e nas rotas de emissão", () => {
  assert.match(ler("app/configuracoes/fiscal/actions.ts"), /!\[1, 2, 3, 4\]\.includes\(crt\)/);
  assert.match(ler("app/configuracoes/fiscal/page.tsx"), /<option value="4">/);
  for (const arquivo of [
    "app/api/fiscal/geranet/nfce-emitir-venda/route.ts",
    "app/api/fiscal/geranet/nfce-contingencia-venda/route.ts",
    "app/api/fiscal/geranet/nfce-emitir/route.ts",
    "app/api/fiscal/geranet/nfe-emitir/route.ts",
    "app/api/fiscal/geranet/nfe55-emitir/route.ts",
    "lib/fiscal/nfe55/preparar-nfe-venda.ts",
  ]) {
    assert.doesNotMatch(ler(arquivo), /!\[1, 2, 3\]\.includes\(\s*crt\s*\)/, arquivo);
  }
});
