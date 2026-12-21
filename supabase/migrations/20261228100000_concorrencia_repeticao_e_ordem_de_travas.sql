-- Fase 5.3 — correções encontradas no teste de operações simultâneas.
--
-- 1. rpc_finalizar_venda_com_caixa: a repetição atrasada de uma venda que já foi
--    editada lançava de novo os pagamentos no livro do caixa. A venda não
--    duplicava, mas o saldo esperado ficava maior que o dinheiro real.
-- 2. Cancelamento de venda ou de item fiado e recebimento/estorno de fiado
--    bloqueavam o cliente e os títulos em ordem inversa e podiam travar um ao
--    outro (o banco desfazia uma das operações). Agora todos entram pela mesma
--    trava, na mesma ordem: carteira da empresa, depois o caixa.
--
-- Não altera registros existentes. Assinaturas e permissões das funções não mudam.

BEGIN;

CREATE OR REPLACE FUNCTION public.rpc_finalizar_venda_com_caixa(p_empresa_id uuid, p_idempotency_key uuid, p_cliente_id uuid, p_tipo_venda text, p_modelo_fiscal_intencao text, p_desconto numeric, p_acrescimo numeric, p_frete numeric, p_troco numeric, p_observacao text, p_itens jsonb, p_pagamentos jsonb)
 RETURNS TABLE(venda_id uuid, numero bigint, valor_total numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_usuario_id uuid := auth.uid();
  v_empresa_id uuid;
  v_caixa public.caixas%ROWTYPE;
  v_fin record;
  v_venda_id uuid;
  v_numero bigint;
  v_valor_total numeric;
  v_troco_restante numeric(14, 2);
  v_pag record;
  v_entrada numeric(14, 2);
  v_troco_linha numeric(14, 2);
  v_descricao text;
  v_cliente_nome text;
BEGIN
  IF v_usuario_id IS NULL THEN
    RAISE EXCEPTION 'Usuário não autenticado.';
  END IF;

  v_empresa_id := public.caixa_empresa_ativa_usuario();

  IF p_empresa_id IS DISTINCT FROM v_empresa_id THEN
    RAISE EXCEPTION 'Empresa da sessão não confere.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('caixa-venda:' || v_empresa_id::text));

  SELECT c.* INTO v_caixa FROM public.caixa_travar_aberto_interno(v_empresa_id) AS c;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'O caixa foi fechado. Abra um caixa para continuar.';
  END IF;

  SELECT f.*
  INTO v_fin
  FROM public.rpc_finalizar_venda(
    p_empresa_id => p_empresa_id,
    p_idempotency_key => p_idempotency_key,
    p_cliente_id => p_cliente_id,
    p_tipo_venda => p_tipo_venda,
    p_modelo_fiscal_intencao => p_modelo_fiscal_intencao,
    p_desconto => p_desconto,
    p_acrescimo => p_acrescimo,
    p_frete => p_frete,
    p_troco => p_troco,
    p_observacao => p_observacao,
    p_itens => p_itens,
    p_pagamentos => p_pagamentos
  ) AS f
  LIMIT 1;

  IF v_fin.venda_id IS NULL THEN
    RAISE EXCEPTION 'Não foi possível finalizar a venda.';
  END IF;

  v_venda_id := v_fin.venda_id;
  v_numero := v_fin.numero;
  v_valor_total := v_fin.valor_total;
  v_descricao := 'Venda #' || COALESCE(v_numero::text, '');

  -- Repetição de um envio já concluído: a venda já está no livro. Se ela foi
  -- editada nesse meio-tempo, os pagamentos atuais já entraram como ajuste e
  -- lançá-los de novo criaria dinheiro que não existe no caixa.
  IF EXISTS (
    SELECT 1 FROM public.caixa_movimentacoes AS m
    WHERE m.empresa_id = v_empresa_id AND m.venda_id = v_venda_id
      AND m.tipo IN ('venda', 'ajuste_venda')
  ) THEN
    venda_id := v_venda_id;
    numero := v_numero;
    valor_total := v_valor_total;
    RETURN NEXT;
    RETURN;
  END IF;

  SELECT COALESCE(v.troco, 0)
  INTO v_troco_restante
  FROM public.vendas AS v
  WHERE v.empresa_id = v_empresa_id
    AND v.id = v_venda_id;

  v_troco_restante := COALESCE(v_troco_restante, 0);

  SELECT NULLIF(btrim(c.nome), '')
  INTO v_cliente_nome
  FROM public.vendas AS v
  LEFT JOIN public.clientes AS c
    ON c.empresa_id = v.empresa_id
   AND c.id = v.cliente_id
  WHERE v.empresa_id = v_empresa_id
    AND v.id = v_venda_id;

  FOR v_pag IN
    SELECT
      vp.id,
      vp.forma_pagamento_id,
      vp.valor,
      fp.permite_fiado,
      fp.permite_troco,
      fp.afeta_caixa_fisico,
      fp.tipo,
      fp.codigo,
      fp.nome
    FROM public.vendas_pagamentos AS vp
    JOIN public.formas_pagamento AS fp
      ON fp.empresa_id = vp.empresa_id
     AND fp.id = vp.forma_pagamento_id
    WHERE vp.empresa_id = v_empresa_id
      AND vp.venda_id = v_venda_id
      AND vp.status = 'confirmado'
    ORDER BY
      CASE WHEN COALESCE(fp.permite_troco, false) THEN 0 ELSE 1 END,
      vp.id
  LOOP
    IF COALESCE(v_pag.permite_fiado, false) THEN
      CONTINUE;
    END IF;

    v_entrada := round(COALESCE(v_pag.valor, 0), 2);
    v_troco_linha := 0;

    IF v_entrada <= 0 THEN
      CONTINUE;
    END IF;

    IF COALESCE(v_pag.permite_troco, false) AND v_troco_restante > 0 THEN
      IF v_entrada >= v_troco_restante THEN
        v_troco_linha := v_troco_restante;
        v_troco_restante := 0;
      ELSE
        v_troco_linha := v_entrada;
        v_troco_restante := round(v_troco_restante - v_entrada, 2);
      END IF;
    END IF;

    INSERT INTO public.caixa_movimentacoes (
      empresa_id,
      filial_id,
      caixa_id,
      tipo,
      origem_tipo,
      origem_id,
      forma_pagamento_id,
      forma_tipo,
      forma_codigo,
      forma_nome,
      permite_troco_snapshot,
      afeta_caixa_fisico_snapshot,
      venda_id,
      venda_numero,
      cliente_nome,
      entrada,
      saida,
      descricao,
      usuario_id
    )
    VALUES (
      v_empresa_id,
      v_caixa.filial_id,
      v_caixa.id,
      'venda',
      'venda',
      v_pag.id,
      v_pag.forma_pagamento_id,
      v_pag.tipo,
      v_pag.codigo,
      v_pag.nome,
      COALESCE(v_pag.permite_troco, false),
      COALESCE(v_pag.afeta_caixa_fisico, false),
      v_venda_id,
      v_numero,
      v_cliente_nome,
      v_entrada,
      v_troco_linha,
      v_descricao,
      v_usuario_id
    )
    ON CONFLICT (empresa_id, origem_tipo, origem_id)
      WHERE origem_tipo = 'venda' AND origem_id IS NOT NULL
    DO NOTHING;
  END LOOP;

  IF v_troco_restante > 0 THEN
    RAISE EXCEPTION
      'Foi informado troco, mas nenhuma forma selecionada permite troco.';
  END IF;

  UPDATE public.caixas
  SET updated_at = now()
  WHERE empresa_id = v_empresa_id
    AND id = v_caixa.id
    AND status = 'aberto';

  venda_id := v_venda_id;
  numero := v_numero;
  valor_total := v_valor_total;
  RETURN NEXT;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.srv_cancelar_venda_comercial(p_usuario_id uuid, p_empresa_id uuid, p_venda_id uuid, p_motivo text, p_destino_recebido text DEFAULT NULL::text, p_devolver_dinheiro boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_devolver boolean := COALESCE(p_devolver_dinheiro, false);
  v_caixa public.caixas%ROWTYPE;
  v_antes jsonb;
  v_res jsonb;
  v_id uuid;
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  PERFORM pg_advisory_xact_lock(hashtext('caixa-carteira:' || p_empresa_id::text));
  IF p_empresa_id IS DISTINCT FROM public.caixa_empresa_ativa_usuario() THEN
    RAISE EXCEPTION 'Empresa da sessão não confere.';
  END IF;

  IF v_devolver AND public.caixa_controle_ativo_interno(p_empresa_id) THEN
    SELECT * INTO v_caixa FROM public.caixa_travar_aberto_interno(p_empresa_id);
    IF v_caixa.id IS NULL THEN
      RAISE EXCEPTION 'Não há caixa aberto. Cancele sem marcar a entrega do dinheiro e registre a devolução depois, no Caixa.';
    END IF;
  END IF;

  PERFORM 1 FROM public.vendas AS v
  WHERE v.empresa_id = p_empresa_id AND v.id = p_venda_id FOR UPDATE;
  SELECT COALESCE(jsonb_agg(to_jsonb(l)), '[]'::jsonb) INTO v_antes
  FROM public.venda_pagamentos_liquidos_interno(p_empresa_id, p_venda_id) AS l;

  v_res := public.rpc_cancelar_venda_comercial(
    p_empresa_id => p_empresa_id, p_usuario_id => p_usuario_id, p_venda_id => p_venda_id,
    p_motivo => p_motivo, p_destino_recebido => p_destino_recebido
  );

  IF COALESCE((v_res ->> 'reutilizada')::boolean, false) = false
    AND upper(btrim(COALESCE(p_destino_recebido, ''))) <> 'CREDITO' THEN
    INSERT INTO public.vendas_devolucoes (
      empresa_id, venda_id, venda_numero, cliente_nome, origem, origem_id,
      forma_pagamento_id, forma_tipo, forma_codigo, forma_nome, afeta_caixa_fisico,
      valor, movimento_original_id, criado_por
    )
    SELECT
      p_empresa_id, v.id, v.numero, NULLIF(btrim(c.nome), ''), 'pagamento_venda', a.pagamento_id,
      a.forma_pagamento_id, a.forma_tipo, a.forma_codigo, a.forma_nome, a.afeta_caixa_fisico,
      a.liquido,
      (
        SELECT m.id FROM public.caixa_movimentacoes AS m
        WHERE m.empresa_id = p_empresa_id AND m.venda_id = p_venda_id
          AND m.tipo IN ('venda', 'ajuste_venda')
        ORDER BY (m.origem_id IS NOT DISTINCT FROM a.pagamento_id) DESC,
                 (m.forma_pagamento_id IS NOT DISTINCT FROM a.forma_pagamento_id) DESC,
                 m.created_at, m.id
        LIMIT 1
      ),
      p_usuario_id
    FROM jsonb_to_recordset(v_antes) AS a(
      pagamento_id uuid, forma_pagamento_id uuid, forma_tipo text, forma_codigo text,
      forma_nome text, afeta_caixa_fisico boolean, liquido numeric
    )
    JOIN public.vendas AS v ON v.empresa_id = p_empresa_id AND v.id = p_venda_id
    LEFT JOIN public.clientes AS c ON c.empresa_id = v.empresa_id AND c.id = v.cliente_id
    WHERE a.liquido > 0
    ON CONFLICT (empresa_id, origem, origem_id) DO NOTHING;

    PERFORM public.vendas_devolucoes_do_fiado_interno(p_empresa_id, p_usuario_id);
  END IF;

  IF v_devolver THEN
    FOR v_id IN
      SELECT d.id FROM public.vendas_devolucoes AS d
      WHERE d.empresa_id = p_empresa_id AND d.venda_id = p_venda_id
        AND d.status = 'pendente' AND d.afeta_caixa_fisico
      ORDER BY d.id
    LOOP
      PERFORM public.vendas_registrar_devolucao_interno(p_empresa_id, p_usuario_id, v_id);
    END LOOP;
  END IF;

  RETURN v_res || (
    SELECT jsonb_build_object(
      'devolucao_pendente', COALESCE(SUM(d.valor) FILTER (WHERE d.status = 'pendente'), 0),
      'devolucao_concluida', COALESCE(SUM(d.valor) FILTER (WHERE d.status = 'registrada'), 0)
    )
    FROM public.vendas_devolucoes AS d
    WHERE d.empresa_id = p_empresa_id AND d.venda_id = p_venda_id
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.srv_cancelar_itens_carteira(p_usuario_id uuid, p_empresa_id uuid, p_cliente_id uuid, p_item_ids uuid[], p_motivo text, p_destino_recebido text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_res jsonb;
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  PERFORM pg_advisory_xact_lock(hashtext('caixa-carteira:' || p_empresa_id::text));
  IF p_empresa_id IS DISTINCT FROM public.caixa_empresa_ativa_usuario() THEN
    RAISE EXCEPTION 'Empresa da sessão não confere.';
  END IF;
  v_res := public.rpc_cancelar_itens_carteira(
    p_empresa_id => p_empresa_id, p_usuario_id => p_usuario_id, p_cliente_id => p_cliente_id,
    p_item_ids => p_item_ids, p_motivo => p_motivo, p_destino_recebido => p_destino_recebido
  );
  PERFORM public.vendas_devolucoes_do_fiado_interno(p_empresa_id, p_usuario_id);
  RETURN v_res;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.srv_receber_carteira_cliente(p_usuario_id uuid, p_empresa_id uuid, p_cliente_id uuid, p_forma_pagamento_id uuid, p_modo text, p_valor numeric DEFAULT NULL::numeric, p_item_ids jsonb DEFAULT '[]'::jsonb, p_observacao text DEFAULT NULL::text, p_idempotency_key uuid DEFAULT NULL::uuid)
 RETURNS TABLE(recebimento_id uuid, valor_recebido numeric, saldo_anterior numeric, saldo_atual numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  PERFORM pg_advisory_xact_lock(hashtext('caixa-carteira:' || p_empresa_id::text));
  RETURN QUERY SELECT * FROM public.rpc_receber_carteira_cliente(
    p_empresa_id => p_empresa_id,
    p_cliente_id => p_cliente_id,
    p_forma_pagamento_id => p_forma_pagamento_id,
    p_modo => p_modo,
    p_valor => p_valor,
    p_item_ids => p_item_ids,
    p_observacao => p_observacao,
    p_idempotency_key => p_idempotency_key
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.srv_estornar_recebimento_carteira(p_usuario_id uuid, p_empresa_id uuid, p_cliente_id uuid, p_recebimento_id uuid, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  PERFORM pg_advisory_xact_lock(hashtext('caixa-carteira:' || p_empresa_id::text));
  RETURN public.rpc_estornar_recebimento_carteira(
    p_empresa_id => p_empresa_id,
    p_cliente_id => p_cliente_id,
    p_recebimento_id => p_recebimento_id,
    p_motivo => p_motivo
  );
END;
$function$
;

DO $conferencia$
DECLARE
  v_fn record;
BEGIN
  FOR v_fn IN
    SELECT p.oid, p.proname FROM pg_proc AS p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN ('rpc_finalizar_venda_com_caixa', 'srv_cancelar_venda_comercial', 'srv_cancelar_itens_carteira',
                        'srv_receber_carteira_cliente', 'srv_estornar_recebimento_carteira')
  LOOP
    IF has_function_privilege('anon', v_fn.oid, 'EXECUTE') OR has_function_privilege('authenticated', v_fn.oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'A função % ficou aberta ao navegador.', v_fn.proname;
    END IF;
    IF NOT has_function_privilege('service_role', v_fn.oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'O servidor perdeu o acesso à função %.', v_fn.proname;
    END IF;
  END LOOP;
END;
$conferencia$;

NOTIFY pgrst, 'reload schema';

COMMIT;
