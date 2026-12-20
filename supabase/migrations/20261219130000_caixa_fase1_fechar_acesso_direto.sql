-- Múltiplos caixas, fase 1 (parte 2 de 2): fecha o acesso direto do navegador.
-- APLICAR SOMENTE depois de publicar o código que usa as funções srv_*.
-- Com o código anterior em produção, esta migration interrompe caixa, vendas e carteira.

DO $$
DECLARE
  f record;
BEGIN
  IF to_regprocedure('public.srv_registrar_devolucao_venda(uuid, uuid)') IS NULL THEN
    RAISE EXCEPTION 'Aplique antes a migration 20261219120000_caixa_fase1_integridade.';
  END IF;

  FOR f IN
    SELECT p.oid::regprocedure AS assinatura
    FROM pg_proc AS p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN (
        'rpc_abrir_caixa', 'rpc_movimentar_caixa', 'rpc_fechar_caixa',
        'rpc_iniciar_fechamento_caixa', 'rpc_confirmar_fechamento_caixa', 'rpc_reabrir_caixa',
        'rpc_definir_controle_caixa', 'rpc_definir_fechamento_caixa_cego',
        'rpc_definir_abrir_gaveta_apos_venda_dinheiro', 'rpc_registrar_abertura_gaveta',
        'rpc_finalizar_venda', 'rpc_finalizar_venda_com_caixa', 'rpc_editar_venda_pdv',
        'rpc_receber_carteira_cliente', 'rpc_receber_carteira_com_caixa',
        'rpc_estornar_recebimento_carteira', 'rpc_estornar_recebimento_carteira_com_caixa'
      )
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.assinatura);
  END LOOP;
END;
$$;

-- Vendas, itens, pagamentos e cobranças PIX só são gravados pelo servidor.
-- A leitura continua pela RLS.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON TABLE public.vendas, public.vendas_itens, public.vendas_pagamentos, public.cobrancas_pix
  FROM PUBLIC, anon, authenticated;

REVOKE TRUNCATE, REFERENCES, TRIGGER
  ON TABLE public.caixas, public.caixa_movimentacoes, public.caixa_fechamentos,
           public.caixa_fechamentos_meios, public.caixa_reaberturas, public.caixa_eventos,
           public.caixa_configuracoes
  FROM PUBLIC, anon, authenticated;

-- Fechamento cego: com o caixa aberto, só o administrador lê o livro direto no banco.
-- As telas leem pelo servidor, que oculta os valores conforme a permissão.
CREATE OR REPLACE FUNCTION public.caixa_leitura_direta_permitida(p_empresa_id uuid, p_caixa_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT public.tem_acesso_empresa(p_empresa_id)
    AND (
      public.eh_admin_empresa(p_empresa_id)
      OR NOT EXISTS (
        SELECT 1
        FROM public.caixa_configuracoes AS cfg
        JOIN public.caixas AS c ON c.empresa_id = cfg.empresa_id
        WHERE cfg.empresa_id = p_empresa_id
          AND cfg.fechamento_caixa_cego = true
          AND c.id = p_caixa_id
          AND c.status = 'aberto'
      )
    );
$$;
REVOKE ALL ON FUNCTION public.caixa_leitura_direta_permitida(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.caixa_leitura_direta_permitida(uuid, uuid) TO authenticated, service_role;

ALTER POLICY usuario_visualiza_caixa_movimentacoes ON public.caixa_movimentacoes
  USING (public.caixa_leitura_direta_permitida(empresa_id, caixa_id));
ALTER POLICY usuario_visualiza_caixa_fechamentos ON public.caixa_fechamentos
  USING (public.caixa_leitura_direta_permitida(empresa_id, caixa_id));
ALTER POLICY usuario_visualiza_caixa_fechamentos_meios ON public.caixa_fechamentos_meios
  USING (public.caixa_leitura_direta_permitida(empresa_id, caixa_id));

NOTIFY pgrst, 'reload schema';
