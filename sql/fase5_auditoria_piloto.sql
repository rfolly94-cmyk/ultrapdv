-- Auditoria do piloto de múltiplos caixas. SÓ LEITURA: não altera nada.
-- Rode no editor SQL do Supabase. Troque o CNPJ e, se quiser, o período.
-- Toda linha com "problema" maior que zero precisa de explicação antes de seguir.

BEGIN READ ONLY;

WITH alvo AS (
  SELECT id AS empresa_id, now() - interval '7 days' AS desde
  FROM public.empresas WHERE cnpj = '00000000000000'
),
cx AS (
  SELECT c.* FROM public.caixas AS c JOIN alvo AS a ON a.empresa_id = c.empresa_id AND c.created_at >= a.desde
),
mov AS (
  SELECT m.*, c.por_terminal, c.usuario_abertura_id FROM public.caixa_movimentacoes AS m JOIN cx AS c ON c.id = m.caixa_id
),
vd AS (
  SELECT v.* FROM public.vendas AS v JOIN alvo AS a ON a.empresa_id = v.empresa_id AND v.created_at >= a.desde
)
SELECT '00 empresa não encontrada (confira o CNPJ)' AS verificacao, (1 - count(*))::bigint AS problema FROM alvo
UNION ALL
SELECT '01 movimento de outro operador em caixa independente', count(*) FROM mov WHERE por_terminal AND usuario_id <> usuario_abertura_id
UNION ALL
SELECT '02 mais de um caixa aberto no mesmo terminal', count(*) FROM (
  SELECT 1 FROM cx WHERE status = 'aberto' AND por_terminal GROUP BY terminal_id HAVING count(*) > 1) AS x
UNION ALL
SELECT '03 venda lançada duas vezes no livro', count(*) FROM (
  SELECT 1 FROM mov WHERE tipo = 'venda' GROUP BY venda_id HAVING count(DISTINCT created_at) > 1) AS x
UNION ALL
SELECT '04 mesma venda em dois caixas', count(*) FROM (
  SELECT 1 FROM mov WHERE tipo = 'venda' GROUP BY venda_id HAVING count(DISTINCT caixa_id) > 1) AS x
UNION ALL
SELECT '05 número de venda repetido', count(*) FROM (SELECT 1 FROM vd GROUP BY numero HAVING count(*) > 1) AS x
UNION ALL
SELECT '06 dinheiro esperado no último fechamento diferente do livro', count(*) FROM (
  SELECT 1 FROM cx AS c
  JOIN LATERAL (
    SELECT f.caixa_fechamento_id, sum(f.valor_esperado) AS esperado FROM public.caixa_fechamentos_meios AS f
    WHERE f.caixa_id = c.id AND f.afeta_caixa_fisico_snapshot
    GROUP BY f.caixa_fechamento_id ORDER BY max(f.created_at) DESC LIMIT 1) AS u ON true
  WHERE c.status = 'fechado' AND u.esperado <> public.caixa_saldo_dinheiro(c.empresa_id, c.id)) AS x
UNION ALL
SELECT '07 venda paga em dinheiro fora do livro (controle de caixa ligado)', count(*) FROM vd AS v
  JOIN public.caixa_configuracoes AS g ON g.empresa_id = v.empresa_id AND g.controle_caixa_ativo
  WHERE v.status = 'finalizada'
    AND EXISTS (SELECT 1 FROM public.vendas_pagamentos AS p JOIN public.formas_pagamento AS f ON f.id = p.forma_pagamento_id
                WHERE p.venda_id = v.id AND p.status = 'confirmado' AND f.afeta_caixa_fisico)
    AND NOT EXISTS (SELECT 1 FROM public.caixa_movimentacoes AS m WHERE m.venda_id = v.id)
UNION ALL
SELECT '08 PIX pago sem venda há mais de 10 minutos', count(*) FROM public.cobrancas_pix AS p JOIN alvo AS a ON a.empresa_id = p.empresa_id
  WHERE p.status = 'paga' AND p.venda_id IS NULL AND p.created_at >= a.desde AND p.created_at < now() - interval '10 minutes'
UNION ALL
SELECT '09 documento fiscal aguardando reconciliação há mais de 30 minutos', count(*) FROM public.fiscal_emissoes AS e JOIN alvo AS a ON a.empresa_id = e.empresa_id
  WHERE e.status = 'aguardando_reconciliacao' AND e.created_at >= a.desde AND e.created_at < now() - interval '30 minutes'
UNION ALL
SELECT '10 estoque com movimento que não fecha', count(*) FROM public.estoque_movimentacoes AS m JOIN alvo AS a ON a.empresa_id = m.empresa_id
  WHERE m.created_at >= a.desde AND abs(m.saldo_posterior - m.saldo_anterior) <> m.quantidade AND m.tipo IN ('VENDA', 'CANCELAMENTO_VENDA', 'ESTORNO_EDICAO')
ORDER BY 1;

-- Fechamentos do período, para comparar com o papel.
SELECT c.numero, t.nome AS terminal, u.nome AS operador, c.status, c.created_at AS abertura,
       f.forma_nome_snapshot AS meio, f.valor_esperado, f.valor_informado, f.diferenca
FROM public.caixas AS c
JOIN public.empresas AS e ON e.id = c.empresa_id AND e.cnpj = '00000000000000'
LEFT JOIN public.terminais AS t ON t.id = c.terminal_id
LEFT JOIN public.usuarios AS u ON u.id = c.usuario_abertura_id
LEFT JOIN public.caixa_fechamentos_meios AS f ON f.caixa_id = c.id
WHERE c.created_at >= now() - interval '7 days'
ORDER BY c.numero, f.created_at, f.forma_nome_snapshot;

ROLLBACK;
