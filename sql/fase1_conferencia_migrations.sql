-- Conferência das migrations aditivas da fase 1. Somente leitura.
-- Rode antes e depois de aplicar. Antes: tudo "pendente" e a função "original".
-- Depois: tudo "aplicada" e a função "nova".

SELECT '1. 20261219110000 formas de pagamento' AS item,
       CASE WHEN bool_and(COALESCE(qual, '') || COALESCE(with_check, '') LIKE '%eh_admin_empresa%')
            THEN 'aplicada' ELSE 'pendente' END AS situacao
FROM pg_policies
WHERE schemaname = 'public' AND tablename = 'formas_pagamento' AND cmd IN ('INSERT', 'UPDATE')
UNION ALL
SELECT '2. 20261219111000 configuração PIX',
       CASE WHEN bool_and(COALESCE(qual, '') || COALESCE(with_check, '') LIKE '%eh_admin_empresa%')
            THEN 'aplicada' ELSE 'pendente' END
FROM pg_policies
WHERE schemaname = 'public' AND tablename = 'integracoes_pix' AND cmd IN ('INSERT', 'UPDATE')
UNION ALL
SELECT '3. 20261219120000 caixa',
       CASE WHEN to_regclass('public.vendas_devolucoes') IS NOT NULL
             AND (SELECT count(*) FROM pg_proc
                  WHERE pronamespace = 'public'::regnamespace AND proname LIKE 'srv\_%') >= 19
            THEN 'aplicada' ELSE 'pendente' END
UNION ALL
SELECT '4. função rpc_iniciar_fechamento_caixa',
       CASE WHEN prosrc LIKE '%ajuste_venda%' THEN 'nova'
            WHEN md5(replace(prosrc, chr(13), '')) = 'e70a3115d83db9b5927a7636760b8d5e' THEN 'original'
            ELSE 'DIFERENTE DO ESPERADO: não aplicar' END
FROM pg_proc WHERE oid = 'public.rpc_iniciar_fechamento_caixa(uuid)'::regprocedure
UNION ALL
SELECT '5. 20261219130000 bloqueio do acesso direto',
       CASE WHEN has_function_privilege('authenticated',
              'public.rpc_movimentar_caixa(uuid,text,numeric,text,text)', 'EXECUTE')
            THEN 'pendente (correto nesta etapa)' ELSE 'JÁ APLICADA' END
ORDER BY 1;
