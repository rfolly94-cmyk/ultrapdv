import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { fatorRateioVenda, lerPedidoDevolucao, valorDevolucaoItem } from "./devolucao";

const ler = (arquivo: string) => readFileSync(path.join(process.cwd(), arquivo), "utf8");
const UUID = "3f1c2a7e-1b2c-4d3e-8f90-123456789abc";
const ITEM = "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d";

test("rateio igual ao da RPC: desconto entra, frete não", () => {
  // V1 do ensaio: itens 30 + 20, desconto 5, total 45.
  const fator = fatorRateioVenda({ valorTotal: 45, frete: 0, somaItens: 50 });
  assert.equal(fator, 0.9);
  // 1 de 3 unidades de uma linha de 30 → 9,00
  assert.equal(valorDevolucaoItem({ valorTotalLinha: 30, fator, quantidadeVendida: 3, quantidadeJaDevolvida: 0, valorJaDevolvido: 0, quantidade: 1 }), 9);
  // Frete fica fora.
  assert.equal(fatorRateioVenda({ valorTotal: 60, frete: 10, somaItens: 50 }), 1);
  assert.equal(fatorRateioVenda({ valorTotal: 10, frete: 0, somaItens: 0 }), 0);
});

test("última parte da linha leva o resto exato, sem centavo perdido", () => {
  const fator = 1;
  const base = { valorTotalLinha: 10, fator, quantidadeVendida: 3 };
  const a = valorDevolucaoItem({ ...base, quantidadeJaDevolvida: 0, valorJaDevolvido: 0, quantidade: 1 });
  const b = valorDevolucaoItem({ ...base, quantidadeJaDevolvida: 1, valorJaDevolvido: a, quantidade: 1 });
  const c = valorDevolucaoItem({ ...base, quantidadeJaDevolvida: 2, valorJaDevolvido: a + b, quantidade: 1 });
  assert.deepEqual([a, b, c], [3.33, 3.33, 3.34]);
  assert.equal(Math.round((a + b + c) * 100), 1000);
  assert.equal(valorDevolucaoItem({ ...base, quantidadeJaDevolvida: 0, valorJaDevolvido: 0, quantidade: 0 }), 0);
});

test("pedido: valida chave, motivo, destino, itens e divisão", () => {
  const ok = lerPedidoDevolucao({
    idempotency_key: UUID,
    motivo: "Produto com defeito",
    destino: "DEVOLUCAO",
    itens: [{ venda_item_id: ITEM, quantidade: 1 }, { venda_item_id: UUID, quantidade: 0 }],
    restituicoes: [{ pagamento_id: UUID, valor: 9.999 }],
    dinheiro_entregue: true,
  });
  assert.ok(ok.ok);
  if (ok.ok) {
    assert.equal(ok.pedido.itens.length, 1);
    assert.equal(ok.pedido.restituicoes[0].valor, 10);
    assert.equal(ok.pedido.dinheiroEntregue, true);
  }
  // Crédito nunca entrega dinheiro nem aceita divisão.
  const credito = lerPedidoDevolucao({ idempotency_key: UUID, motivo: "Troca de produto", destino: "CREDITO", itens: [{ venda_item_id: ITEM, quantidade: 1 }], restituicoes: [{ pagamento_id: UUID, valor: 5 }], dinheiro_entregue: true });
  assert.ok(credito.ok && credito.pedido.dinheiroEntregue === false && credito.pedido.restituicoes.length === 0);
  for (const [corpo, erro] of [
    [{ motivo: "Defeito", destino: "DEVOLUCAO", itens: [{ venda_item_id: ITEM, quantidade: 1 }] }, /Chave/],
    [{ idempotency_key: UUID, motivo: "x", destino: "DEVOLUCAO", itens: [{ venda_item_id: ITEM, quantidade: 1 }] }, /motivo/],
    [{ idempotency_key: UUID, motivo: "Defeito", destino: "DINHEIRO", itens: [{ venda_item_id: ITEM, quantidade: 1 }] }, /crédito/],
    [{ idempotency_key: UUID, motivo: "Defeito", destino: "DEVOLUCAO", itens: [] }, /pelo menos um item/],
    [{ idempotency_key: UUID, motivo: "Defeito", destino: "DEVOLUCAO", itens: [{ venda_item_id: ITEM, quantidade: 1 }, { venda_item_id: ITEM, quantidade: 2 }] }, /mais de uma vez/],
    [{ idempotency_key: UUID, motivo: "Defeito", destino: "DEVOLUCAO", itens: [{ venda_item_id: ITEM, quantidade: -1 }] }, /Quantidade/],
  ] as const) {
    const r = lerPedidoDevolucao(corpo);
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.erro, erro);
  }
});

test("concorrência e duplicidade na RPC: travas na ordem e saldo relido sob trava", () => {
  const sql = ler("supabase/migrations/20261230100000_devolucao_venda_mercadoria.sql");
  const corpo = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION public.srv_registrar_devolucao_mercadoria"));
  const pos = (trecho: string) => {
    const i = corpo.indexOf(trecho);
    assert.ok(i >= 0, trecho);
    return i;
  };
  // 1) trava da empresa (mesma do caixa e da carteira), 2) repetição pela chave,
  // 3) caixa, 4) venda, 5) itens em ordem fixa, 6) leitura do já devolvido.
  const advisory = pos("pg_advisory_xact_lock(hashtext('caixa-carteira:' || p_empresa_id::text))");
  const repeticao = pos("WHERE d.empresa_id = p_empresa_id AND d.idempotency_key = p_idempotency_key");
  const caixa = pos("FROM public.caixa_travar_aberto_interno(p_empresa_id)");
  const venda = pos("WHERE v.empresa_id = p_empresa_id AND v.id = p_venda_id\n  FOR UPDATE");
  const itens = pos("ORDER BY vi.id\n  FOR UPDATE");
  const jaDevolvido = pos("INTO v_ja_qtd, v_ja_valor");
  assert.ok(advisory < repeticao && repeticao < caixa && caixa < venda && venda < itens && itens < jaDevolvido);
  // A chave repetida devolve o que já existe, sem nova movimentação.
  assert.match(corpo, /RETURN public\.vendas_devolucao_mercadoria_resumo_interno\(p_empresa_id, v_existente\.id\)\s+\|\| jsonb_build_object\('reutilizada', true\)/);
  assert.match(corpo, /já foi usada em outra venda/);
  // Nunca devolve mais que o vendido, mesmo somando devoluções anteriores.
  assert.match(corpo, /IF v_req\.quantidade \+ v_ja_qtd > v_vi\.quantidade THEN/);
  // Restituição limitada ao que cada pagamento ainda permite devolver.
  assert.match(corpo, /IF v_disponivel_total < v_restante THEN/);
  // Garantias no banco, independentes da aplicação.
  assert.match(sql, /UNIQUE \(empresa_id, idempotency_key\)/);
  assert.match(sql, /UNIQUE \(devolucao_id, venda_item_id\)/);
  assert.match(sql, /CHECK \(quantidade <= quantidade_vendida\)/);
  assert.match(sql, /CHECK \(valor_abatido_carteira \+ valor_credito \+ valor_restituicao = valor_total\)/);
  assert.match(sql, /ux_vendas_devolucoes_mercadoria_pagamento/);
  assert.match(sql, /ux_estoque_mov_devolucao_venda_item/);
  assert.match(sql, /ux_fiscal_operacoes_devolucao_mercadoria_ativa/);
  // Empresa da sessão e terminal autorizado dentro da RPC.
  assert.match(corpo, /IF p_empresa_id IS DISTINCT FROM public\.caixa_empresa_ativa_usuario\(\) THEN/);
  assert.match(corpo, /terminais_exigir_operacao_interno\(p_empresa_id\)/);
  // Venda com devolução não é cancelada nem editada (estorno em dobro).
  assert.match(sql, /não pode ser cancelada/);
  assert.match(sql, /CREATE TRIGGER estoque_movimentacoes_trava_devolucao BEFORE INSERT/);
  // Só o servidor executa.
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.srv_registrar_devolucao_mercadoria\([^)]*\)\s+FROM PUBLIC, anon, authenticated;/);
  // Rastreio: operador e terminal de quem devolveu; o dinheiro sai do caixa dele.
  assert.match(sql, /FOREIGN KEY \(empresa_id, terminal_id\) REFERENCES public\.terminais \(empresa_id, id\)/);
  assert.match(corpo, /v_caixa\.id, public\.caixa_terminal_atual_interno\(p_empresa_id\), p_usuario_id/);
});

test("reversão das migrations da devolução: só sem uso e restaurando a trava anterior", () => {
  const sql = ler("sql/reverter_devolucao_venda_mercadoria.sql");
  assert.match(sql, /^BEGIN;$/m);
  assert.match(sql, /^COMMIT;$/m);
  assert.match(sql, /RAISE EXCEPTION 'A devolução de mercadoria ou a NF-e complementar já foi usada/);
  assert.match(sql, /tipo_operacao_interno IN \('devolucao_venda', 'complementar'\)/);
  assert.match(sql, /raise exception 'Esta tabela aceita apenas bonificação, transferência ou venda\.';/);
  assert.ok(sql.indexOf("RAISE EXCEPTION 'A devolução") < sql.indexOf("DROP TABLE"), "a conferência vem antes de apagar");
});

test("rota: guardas na ordem, assinatura e RPC do servidor", () => {
  const rota = ler("app/api/vendas/[id]/devolucao/route.ts");
  assert.match(rota, /acao: "devolver"/);
  assert.match(rota, /exigirOperacaoCaixa\(\{ empresaId, acao: "movimentar"/);
  assert.match(rota, /tipo: "devolver"/);
  assert.match(rota, /"rpc_registrar_devolucao_mercadoria"/);
  // Empresa sempre da sessão; nada de empresa_id vindo do corpo.
  assert.doesNotMatch(rota, /corpo\.empresa_id|body\.empresa_id/);
  assert.ok(rota.indexOf("exigirOperacaoVenda") < rota.indexOf("autorizarOperacao({"));
  assert.ok(rota.indexOf("autorizarOperacao({") < rota.indexOf("rpcServidor("));
  // Nenhuma escrita direta: estoque, carteira e caixa só pela RPC.
  assert.doesNotMatch(rota, /\.(insert|update|delete|upsert)\(/);
});
