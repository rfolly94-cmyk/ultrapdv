-- Relatório SOMENTE LEITURA: divergências entre vendas e livro do caixa.
-- Não corrige nada. Depende da migration 20261219120000_caixa_fase1_integridade.
-- Cada linha é um indício para conferência humana, não uma prova de erro.
BEGIN TRANSACTION READ ONLY;

WITH livro AS (
  SELECT m.empresa_id, m.venda_id, round(SUM(m.entrada - m.saida), 2) AS total
  FROM public.caixa_movimentacoes AS m
  WHERE m.venda_id IS NOT NULL
    AND m.tipo IN ('venda', 'ajuste_venda', 'estorno_venda')
  GROUP BY m.empresa_id, m.venda_id
),
pagamentos AS (
  SELECT l.empresa_id, l.venda_id, round(COALESCE(SUM(p.liquido), 0), 2) AS total
  FROM livro AS l
  LEFT JOIN LATERAL public.venda_pagamentos_liquidos_interno(l.empresa_id, l.venda_id) AS p ON true
  GROUP BY l.empresa_id, l.venda_id
)
SELECT 'venda cancelada sem devolução registrada' AS situacao,
       v.empresa_id, v.numero::text AS referencia, l.total AS valor, v.updated_at AS data
FROM public.vendas AS v
JOIN livro AS l ON l.empresa_id = v.empresa_id AND l.venda_id = v.id
WHERE v.status = 'cancelada'
  AND l.total <> 0
  AND NOT EXISTS (
    SELECT 1 FROM public.vendas_devolucoes AS d
    WHERE d.empresa_id = v.empresa_id AND d.venda_id = v.id
  )
  -- Valor que virou crédito do cliente não sai do caixa.
  AND NOT EXISTS (
    SELECT 1 FROM public.carteira_cliente_recebimento_estornos AS e
    WHERE e.empresa_id = v.empresa_id AND e.venda_id = v.id AND e.destino = 'CREDITO'
  )

UNION ALL
SELECT 'venda com pagamento diferente do livro',
       v.empresa_id, v.numero::text, p.total - l.total, v.updated_at
FROM public.vendas AS v
JOIN livro AS l ON l.empresa_id = v.empresa_id AND l.venda_id = v.id
JOIN pagamentos AS p ON p.empresa_id = v.empresa_id AND p.venda_id = v.id
WHERE v.status = 'finalizada'
  AND p.total <> l.total

-- Mesmo total, mas em outra forma: altera o dinheiro esperado na gaveta.
UNION ALL
SELECT 'venda com forma de pagamento diferente do livro',
       v.empresa_id, v.numero::text, MAX(f.diferenca), v.updated_at
FROM public.vendas AS v
JOIN livro AS l ON l.empresa_id = v.empresa_id AND l.venda_id = v.id
JOIN pagamentos AS p ON p.empresa_id = v.empresa_id AND p.venda_id = v.id
CROSS JOIN LATERAL (
  SELECT x.forma_pagamento_id, round(SUM(x.valor), 2) AS diferenca
  FROM (
    SELECT q.forma_pagamento_id, q.liquido AS valor
    FROM public.venda_pagamentos_liquidos_interno(v.empresa_id, v.id) AS q
    UNION ALL
    SELECT m.forma_pagamento_id, m.saida - m.entrada
    FROM public.caixa_movimentacoes AS m
    WHERE m.empresa_id = v.empresa_id AND m.venda_id = v.id
      AND m.tipo IN ('venda', 'ajuste_venda', 'estorno_venda')
  ) AS x
  GROUP BY x.forma_pagamento_id
  HAVING round(SUM(x.valor), 2) <> 0
) AS f
WHERE v.status = 'finalizada'
  AND p.total = l.total
GROUP BY v.empresa_id, v.id, v.numero, v.updated_at

UNION ALL
SELECT m.tipo || ' com possível repetição (menos de 1 minuto)',
       m.empresa_id, 'caixa ' || c.numero::text, m.entrada + m.saida, m.created_at
FROM public.caixa_movimentacoes AS m
JOIN public.caixas AS c ON c.empresa_id = m.empresa_id AND c.id = m.caixa_id
WHERE m.tipo IN ('sangria', 'suprimento')
  AND EXISTS (
    SELECT 1 FROM public.caixa_movimentacoes AS a
    WHERE a.empresa_id = m.empresa_id
      AND a.caixa_id = m.caixa_id
      AND a.tipo = m.tipo
      AND a.entrada = m.entrada
      AND a.saida = m.saida
      AND (a.created_at, a.id) < (m.created_at, m.id)
      AND a.created_at > m.created_at - interval '1 minute'
  )
ORDER BY 2, 5;

ROLLBACK;
