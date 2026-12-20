import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const ler = (arquivo: string) =>
  readFileSync(new URL(`../../${arquivo}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("a tela de cancelamento não conta fiado já estornado como pago", () => {
  const rota = ler("app/api/vendas/[id]/cancelar/route.ts");
  const trecho = rota.slice(rota.indexOf('"carteira_cliente_recebimento_alocacoes"'));
  assert.match(
    trecho,
    /from\("carteira_cliente_recebimento_estornos"\)[\s\S]*?eq\("empresa_id", ctx\.vinculo\.empresa_id\)[\s\S]*?eq\("venda_id", vendaId\)/
  );
  assert.match(trecho, /filter\(\(alocacao\) => !estornadas\.has\(alocacao\.id\)\)\s*\.reduce\(/);
});

test("o banco desconta o estorno no total e no registro do cancelamento", () => {
  const sql = ler("supabase/migrations/20261224100000_cancelamento_desconta_fiado_estornado.sql");
  assert.equal(sql.match(/NOT EXISTS \(\s*SELECT 1\s*FROM public\.carteira_cliente_recebimento_estornos AS e\s*WHERE e\.empresa_id = a\.empresa_id\s*AND e\.alocacao_id = a\.id/g)?.length, 2);
  assert.match(sql, /<> 1 THEN\s*RAISE EXCEPTION/);
  // Só recria a função: nenhum dado existente é alterado.
  assert.doesNotMatch(sql, /\b(INSERT INTO|UPDATE|DELETE FROM)\b/);
});
