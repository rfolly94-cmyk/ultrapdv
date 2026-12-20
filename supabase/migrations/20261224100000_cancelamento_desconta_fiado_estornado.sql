-- Cancelamento de venda fiado depois de estornar o recebimento.
--
-- O valor pago pelo cliente somava todo recebimento alocado à venda, inclusive
-- o que já tinha sido estornado (estorno do recebimento ou cancelamento de
-- itens). Cancelar a venda gerava crédito ou devolução em duplicidade.
--
-- Só muda o cálculo daqui em diante: não altera créditos nem vendas existentes.

BEGIN;

-- Cada trecho precisa aparecer exatamente uma vez na definição vigente. Se a
-- função no banco for diferente da esperada, nada é alterado.
DO $mig$
DECLARE
  r record;
  v_def text;
BEGIN
  SELECT replace(pg_get_functiondef(p.oid), chr(13), '') INTO STRICT v_def
  FROM pg_proc AS p
  WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname = 'rpc_cancelar_venda_comercial'
    AND p.pronargs = 5;

  FOR r IN
    SELECT * FROM (VALUES
      -- Total pago pelo cliente.
      (
'      AND ci.titulo_id = v_titulo_id;',
'      AND ci.titulo_id = v_titulo_id
      AND NOT EXISTS (
        SELECT 1
        FROM public.carteira_cliente_recebimento_estornos AS e
        WHERE e.empresa_id = a.empresa_id
          AND e.alocacao_id = a.id
      );'),
      -- Recebimentos estornados por este cancelamento.
      (
'        AND ci.titulo_id = v_titulo_id
      ORDER BY a.id',
'        AND ci.titulo_id = v_titulo_id
        AND NOT EXISTS (
          SELECT 1
          FROM public.carteira_cliente_recebimento_estornos AS e
          WHERE e.empresa_id = a.empresa_id
            AND e.alocacao_id = a.id
        )
      ORDER BY a.id')
    ) AS x(de, para)
  LOOP
    IF (length(v_def) - length(replace(v_def, r.de, ''))) / length(r.de) <> 1 THEN
      RAISE EXCEPTION 'A função rpc_cancelar_venda_comercial está diferente do esperado. Nada foi alterado.';
    END IF;
    v_def := replace(v_def, r.de, r.para);
  END LOOP;

  -- CREATE OR REPLACE preserva o dono e as permissões atuais.
  EXECUTE v_def;
END;
$mig$;

COMMIT;
