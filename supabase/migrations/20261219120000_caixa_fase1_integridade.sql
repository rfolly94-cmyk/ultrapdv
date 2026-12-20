-- Múltiplos caixas, fase 1 (parte 1 de 2): integridade financeira.
-- Só acrescenta: o código anterior continua funcionando depois desta migration.
-- A parte 2 fecha o acesso direto e só pode ser aplicada com o código novo publicado.
--
-- Conceitos que ficam separados:
--   cancelamento comercial   -> vendas.status (não depende de caixa aberto)
--   cancelamento fiscal      -> fiscal_emissoes (não é tocado aqui)
--   estorno do pagamento     -> vendas_devolucoes (pendente até a devolução acontecer)
--   saída física do dinheiro -> caixa_movimentacoes, na sessão em que o dinheiro saiu

-- ---------------------------------------------------------------------------
-- Livro do caixa: novos tipos e chave contra repetição
-- ---------------------------------------------------------------------------
ALTER TABLE public.caixa_movimentacoes DROP CONSTRAINT IF EXISTS caixa_movimentacoes_tipo_check;
ALTER TABLE public.caixa_movimentacoes ADD CONSTRAINT caixa_movimentacoes_tipo_check CHECK (
  tipo IN (
    'abertura', 'suprimento', 'sangria', 'ajuste', 'venda',
    'recebimento_carteira', 'estorno_recebimento', 'ajuste_venda', 'estorno_venda'
  )
);

ALTER TABLE public.caixa_movimentacoes ADD COLUMN IF NOT EXISTS chave_idempotencia uuid;

CREATE UNIQUE INDEX IF NOT EXISTS ux_caixa_movimentacoes_chave_idempotencia
  ON public.caixa_movimentacoes (empresa_id, chave_idempotencia)
  WHERE chave_idempotencia IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS ux_caixa_movimentacoes_origem_estorno_venda
  ON public.caixa_movimentacoes (empresa_id, origem_tipo, origem_id)
  WHERE origem_tipo = 'estorno_venda' AND origem_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_caixa_movimentacoes_venda
  ON public.caixa_movimentacoes (empresa_id, venda_id)
  WHERE venda_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Estorno do pagamento: uma linha por pagamento a devolver.
-- Vendas canceladas antes desta migration não recebem linha (histórico intacto).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.vendas_devolucoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas (id) ON DELETE CASCADE,
  venda_id uuid NOT NULL REFERENCES public.vendas (id) ON DELETE RESTRICT,
  venda_numero bigint,
  cliente_nome text,
  -- pagamento_venda: vendas_pagamentos.id
  -- recebimento_carteira: carteira_cliente_recebimento_estornos.id
  origem text NOT NULL CHECK (origem IN ('pagamento_venda', 'recebimento_carteira')),
  origem_id uuid NOT NULL,
  forma_pagamento_id uuid,
  forma_tipo text,
  forma_codigo text,
  forma_nome text,
  afeta_caixa_fisico boolean NOT NULL DEFAULT false,
  valor numeric(14, 2) NOT NULL CHECK (valor > 0),
  status text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'registrada')),
  movimento_original_id uuid REFERENCES public.caixa_movimentacoes (id) ON DELETE RESTRICT,
  movimento_id uuid REFERENCES public.caixa_movimentacoes (id) ON DELETE RESTRICT,
  criado_por uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  registrado_por uuid,
  registrado_em timestamptz,
  UNIQUE (empresa_id, origem, origem_id),
  CHECK ((status = 'registrada') = (registrado_em IS NOT NULL AND registrado_por IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS ix_vendas_devolucoes_venda
  ON public.vendas_devolucoes (empresa_id, venda_id);
CREATE INDEX IF NOT EXISTS ix_vendas_devolucoes_pendentes
  ON public.vendas_devolucoes (empresa_id, created_at)
  WHERE status = 'pendente';

ALTER TABLE public.vendas_devolucoes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.vendas_devolucoes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.vendas_devolucoes TO authenticated;
GRANT ALL ON TABLE public.vendas_devolucoes TO service_role;

DROP POLICY IF EXISTS usuario_visualiza_vendas_devolucoes ON public.vendas_devolucoes;
CREATE POLICY usuario_visualiza_vendas_devolucoes ON public.vendas_devolucoes
  FOR SELECT TO authenticated USING (public.tem_acesso_empresa(empresa_id));

-- ---------------------------------------------------------------------------
-- Internas
-- ---------------------------------------------------------------------------

-- O servidor valida sessão, plano e permissão e só então age em nome do usuário.
-- Vale apenas até o fim da transação.
CREATE OR REPLACE FUNCTION public.servidor_assumir_usuario(p_usuario_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
BEGIN
  IF p_usuario_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.usuarios AS u WHERE u.id = p_usuario_id AND u.ativo = true
  ) THEN
    RAISE EXCEPTION 'Usuário não autenticado.';
  END IF;
  PERFORM set_config('request.jwt.claim.sub', p_usuario_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', p_usuario_id, 'role', 'authenticated')::text,
    true
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.caixa_controle_ativo_interno(p_empresa_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT COALESCE(
    (SELECT c.controle_caixa_ativo FROM public.caixa_configuracoes AS c WHERE c.empresa_id = p_empresa_id),
    true
  );
$$;

-- Sempre a primeira trava das operações abaixo: mesma ordem da finalização (caixa, depois estoque).
CREATE OR REPLACE FUNCTION public.caixa_travar_aberto_interno(p_empresa_id uuid)
RETURNS SETOF public.caixas
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT c.*
  FROM public.caixas AS c
  WHERE c.empresa_id = p_empresa_id
    AND c.status = 'aberto'
    AND c.filial_id IS NULL
  FOR UPDATE;
$$;

-- Pagamentos confirmados da venda, sem fiado e já sem o troco.
-- Distribui o troco na mesma ordem de rpc_finalizar_venda_com_caixa.
CREATE OR REPLACE FUNCTION public.venda_pagamentos_liquidos_interno(p_empresa_id uuid, p_venda_id uuid)
RETURNS TABLE (
  pagamento_id uuid,
  forma_pagamento_id uuid,
  forma_tipo text,
  forma_codigo text,
  forma_nome text,
  permite_troco boolean,
  afeta_caixa_fisico boolean,
  liquido numeric
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT
    p.id,
    p.forma_pagamento_id,
    p.tipo,
    p.codigo,
    p.nome,
    p.permite_troco,
    p.afeta_caixa_fisico,
    round(
      p.valor - CASE
        WHEN p.permite_troco THEN LEAST(p.valor, GREATEST(p.troco - p.troco_anterior, 0))
        ELSE 0
      END,
      2
    )
  FROM (
    SELECT
      vp.id,
      vp.forma_pagamento_id,
      fp.tipo,
      fp.codigo,
      fp.nome,
      COALESCE(fp.permite_troco, false) AS permite_troco,
      COALESCE(fp.afeta_caixa_fisico, false) AS afeta_caixa_fisico,
      round(COALESCE(vp.valor, 0), 2) AS valor,
      COALESCE(v.troco, 0) AS troco,
      COALESCE(
        SUM(round(COALESCE(vp.valor, 0), 2)) OVER (
          PARTITION BY COALESCE(fp.permite_troco, false)
          ORDER BY vp.id
          ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
        ),
        0
      ) AS troco_anterior
    FROM public.vendas_pagamentos AS vp
    JOIN public.vendas AS v ON v.empresa_id = vp.empresa_id AND v.id = vp.venda_id
    JOIN public.formas_pagamento AS fp
      ON fp.empresa_id = vp.empresa_id AND fp.id = vp.forma_pagamento_id
    WHERE vp.empresa_id = p_empresa_id
      AND vp.venda_id = p_venda_id
      AND vp.status = 'confirmado'
      AND COALESCE(fp.permite_fiado, false) = false
  ) AS p;
$$;

-- Devoluções do fiado já recebido: nascem dos estornos gravados nesta mesma transação.
CREATE OR REPLACE FUNCTION public.vendas_devolucoes_do_fiado_interno(p_empresa_id uuid, p_usuario_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  INSERT INTO public.vendas_devolucoes (
    empresa_id, venda_id, venda_numero, cliente_nome, origem, origem_id,
    forma_pagamento_id, forma_tipo, forma_codigo, forma_nome, afeta_caixa_fisico,
    valor, movimento_original_id, criado_por
  )
  SELECT
    e.empresa_id, e.venda_id, v.numero, NULLIF(btrim(c.nome), ''), 'recebimento_carteira', e.id,
    r.forma_pagamento_id, fp.tipo, COALESCE(fp.codigo, r.forma_pagamento_codigo),
    COALESCE(fp.nome, r.forma_pagamento_nome), COALESCE(fp.afeta_caixa_fisico, false),
    e.valor,
    (
      SELECT m.id FROM public.caixa_movimentacoes AS m
      WHERE m.empresa_id = e.empresa_id
        AND m.origem_tipo = 'recebimento_carteira'
        AND m.origem_id = e.recebimento_id
      LIMIT 1
    ),
    p_usuario_id
  FROM public.carteira_cliente_recebimento_estornos AS e
  JOIN public.vendas AS v ON v.empresa_id = e.empresa_id AND v.id = e.venda_id
  JOIN public.carteira_cliente_recebimentos AS r
    ON r.empresa_id = e.empresa_id AND r.id = e.recebimento_id
  LEFT JOIN public.formas_pagamento AS fp
    ON fp.empresa_id = r.empresa_id AND fp.id = r.forma_pagamento_id
  LEFT JOIN public.clientes AS c ON c.empresa_id = e.empresa_id AND c.id = e.cliente_id
  WHERE e.empresa_id = p_empresa_id
    AND e.usuario_id = p_usuario_id
    AND e.origem = 'RECEBIMENTO_FIADO'
    AND e.destino = 'DEVOLUCAO'
    AND e.status = 'PENDENTE'
    AND e.created_at = now()
  ON CONFLICT (empresa_id, origem, origem_id) DO NOTHING;
$$;

-- Registra que o valor foi devolvido. Com o controle de caixa ativo, a saída entra na sessão
-- aberta agora, com referência ao movimento (e, por ele, à sessão) de origem.
CREATE OR REPLACE FUNCTION public.vendas_registrar_devolucao_interno(
  p_empresa_id uuid,
  p_usuario_id uuid,
  p_devolucao_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_controle boolean := public.caixa_controle_ativo_interno(p_empresa_id);
  v_caixa public.caixas%ROWTYPE;
  v_dev public.vendas_devolucoes%ROWTYPE;
  v_mov_id uuid;
BEGIN
  IF v_controle THEN
    SELECT * INTO v_caixa FROM public.caixa_travar_aberto_interno(p_empresa_id);
  END IF;

  SELECT d.* INTO v_dev
  FROM public.vendas_devolucoes AS d
  WHERE d.empresa_id = p_empresa_id AND d.id = p_devolucao_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Devolução não encontrada.';
  END IF;

  IF v_dev.status = 'registrada' THEN
    RETURN jsonb_build_object('ok', true, 'devolucao_id', v_dev.id, 'valor', v_dev.valor, 'reutilizada', true);
  END IF;

  IF v_controle THEN
    IF v_caixa.id IS NULL THEN
      RAISE EXCEPTION 'Abra o caixa para registrar a devolução ao cliente.';
    END IF;
    IF v_dev.afeta_caixa_fisico
      AND v_dev.valor > public.caixa_saldo_dinheiro(p_empresa_id, v_caixa.id) THEN
      RAISE EXCEPTION 'O caixa não tem dinheiro suficiente para esta devolução. Faça um suprimento antes.';
    END IF;

    INSERT INTO public.caixa_movimentacoes (
      empresa_id, filial_id, caixa_id, tipo, origem_tipo, origem_id,
      forma_pagamento_id, forma_tipo, forma_codigo, forma_nome,
      permite_troco_snapshot, afeta_caixa_fisico_snapshot,
      venda_id, venda_numero, cliente_nome, entrada, saida, descricao, usuario_id, estorno_de_id
    )
    VALUES (
      p_empresa_id, v_caixa.filial_id, v_caixa.id, 'estorno_venda', 'estorno_venda', v_dev.id,
      v_dev.forma_pagamento_id, v_dev.forma_tipo, v_dev.forma_codigo, v_dev.forma_nome,
      false, v_dev.afeta_caixa_fisico,
      v_dev.venda_id, v_dev.venda_numero, v_dev.cliente_nome, 0, v_dev.valor,
      'Devolução da venda #' || COALESCE(v_dev.venda_numero::text, ''),
      p_usuario_id, v_dev.movimento_original_id
    )
    RETURNING id INTO v_mov_id;

    UPDATE public.caixas SET updated_at = now()
    WHERE empresa_id = p_empresa_id AND id = v_caixa.id;
  END IF;

  UPDATE public.vendas_devolucoes
  SET status = 'registrada', movimento_id = v_mov_id,
      registrado_por = p_usuario_id, registrado_em = now()
  WHERE empresa_id = p_empresa_id AND id = v_dev.id;

  UPDATE public.carteira_cliente_recebimento_estornos AS e
  SET status = 'CONCLUIDO', concluido_at = now()
  WHERE e.empresa_id = p_empresa_id
    AND e.status = 'PENDENTE'
    AND e.destino = 'DEVOLUCAO'
    AND CASE v_dev.origem
      WHEN 'pagamento_venda' THEN e.venda_pagamento_id = v_dev.origem_id
      ELSE e.id = v_dev.origem_id
    END;

  RETURN jsonb_build_object(
    'ok', true, 'devolucao_id', v_dev.id, 'valor', v_dev.valor,
    'caixa_id', v_caixa.id, 'movimento_id', v_mov_id
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- Conferência: considera ajustes e devoluções de venda
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_iniciar_fechamento_caixa(p_caixa_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'auth'
    AS $$
DECLARE
  v_usuario_id uuid := auth.uid();
  v_empresa_id uuid;
  v_caixa public.caixas%ROWTYPE;
  v_cego boolean := false;
  v_versao text;
  v_qtd integer;
  v_meios jsonb := '[]'::jsonb;
  v_meio record;
  v_item jsonb;
  v_saldo_inicial numeric(14, 2) := 0;
  v_vendas numeric(14, 2) := 0;
  v_recebimentos numeric(14, 2) := 0;
  v_suprimentos numeric(14, 2) := 0;
  v_sangrias numeric(14, 2) := 0;
  v_estornos numeric(14, 2) := 0;
  v_fisico numeric(14, 2) := 0;
BEGIN
  IF v_usuario_id IS NULL THEN
    RAISE EXCEPTION 'Usuário não autenticado.';
  END IF;

  v_empresa_id := public.caixa_empresa_ativa_usuario();

  IF p_caixa_id IS NULL THEN
    RAISE EXCEPTION 'Caixa é obrigatório.';
  END IF;

  SELECT c.*
  INTO v_caixa
  FROM public.caixas AS c
  WHERE c.empresa_id = v_empresa_id
    AND c.id = p_caixa_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Caixa não encontrado.';
  END IF;

  IF v_caixa.status IS DISTINCT FROM 'aberto' THEN
    RAISE EXCEPTION 'Este caixa já está fechado.';
  END IF;

  SELECT COALESCE(cfg.fechamento_caixa_cego, false)
  INTO v_cego
  FROM public.caixa_configuracoes AS cfg
  WHERE cfg.empresa_id = v_empresa_id;

  v_cego := COALESCE(v_cego, false);

  SELECT COUNT(*)::integer
  INTO v_qtd
  FROM public.caixa_movimentacoes AS m
  WHERE m.empresa_id = v_empresa_id
    AND m.caixa_id = v_caixa.id;

  v_versao := public.caixa_versao_livro(v_empresa_id, v_caixa.id);

  SELECT
    COALESCE(SUM(m.entrada) FILTER (WHERE m.tipo = 'abertura'), 0),
    COALESCE(SUM(m.entrada - m.saida) FILTER (WHERE m.tipo IN ('venda', 'ajuste_venda')), 0),
    COALESCE(SUM(m.entrada - m.saida) FILTER (WHERE m.tipo = 'recebimento_carteira'), 0),
    COALESCE(SUM(m.entrada) FILTER (WHERE m.tipo = 'suprimento'), 0),
    COALESCE(SUM(m.saida) FILTER (WHERE m.tipo = 'sangria'), 0),
    COALESCE(SUM(m.saida - m.entrada) FILTER (WHERE m.tipo IN ('estorno_recebimento', 'estorno_venda')), 0)
  INTO
    v_saldo_inicial,
    v_vendas,
    v_recebimentos,
    v_suprimentos,
    v_sangrias,
    v_estornos
  FROM public.caixa_movimentacoes AS m
  WHERE m.empresa_id = v_empresa_id
    AND m.caixa_id = v_caixa.id;

  v_fisico := public.caixa_saldo_dinheiro(v_empresa_id, v_caixa.id);

  FOR v_meio IN
    SELECT *
    FROM public.caixa_meios_esperados(v_empresa_id, v_caixa.id)
  LOOP
    v_item := jsonb_build_object(
      'chave', v_meio.chave,
      'forma_pagamento_id', v_meio.forma_pagamento_id,
      'forma_nome', v_meio.forma_nome_snapshot,
      'forma_tipo', v_meio.forma_tipo_snapshot,
      'forma_codigo', v_meio.forma_codigo_snapshot,
      'afeta_caixa_fisico', v_meio.afeta_caixa_fisico_snapshot
    );
    IF NOT v_cego THEN
      v_item := v_item || jsonb_build_object('valor_esperado', v_meio.valor_esperado);
    END IF;
    v_meios := v_meios || jsonb_build_array(v_item);
  END LOOP;

  RETURN jsonb_strip_nulls(
    jsonb_build_object(
      'ok', true,
      'caixa_id', v_caixa.id,
      'numero', v_caixa.numero,
      'aberto_em', v_caixa.aberto_em,
      'usuario_abertura_id', v_caixa.usuario_abertura_id,
      'versao_livro', v_versao,
      'movimentos_qtd', v_qtd,
      'fechamento_cego', v_cego,
      'saldo_inicial', v_saldo_inicial,
      'vendas_liquidas', v_vendas,
      'recebimentos_carteira', v_recebimentos,
      'suprimentos', v_suprimentos,
      'sangrias', v_sangrias,
      'estornos', v_estornos,
      'dinheiro_fisico_esperado', CASE WHEN v_cego THEN NULL ELSE v_fisico END,
      'meios', v_meios
    )
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- Portas do servidor (somente service_role)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.srv_abrir_caixa(
  p_usuario_id uuid,
  p_saldo_inicial numeric,
  p_observacao text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  RETURN public.rpc_abrir_caixa(
    p_saldo_inicial => p_saldo_inicial,
    p_observacao => p_observacao
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.srv_iniciar_fechamento_caixa(
  p_usuario_id uuid,
  p_caixa_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  RETURN public.rpc_iniciar_fechamento_caixa(
    p_caixa_id => p_caixa_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.srv_confirmar_fechamento_caixa(
  p_usuario_id uuid,
  p_caixa_id uuid,
  p_versao_livro text,
  p_meios jsonb,
  p_observacao text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  RETURN public.rpc_confirmar_fechamento_caixa(
    p_caixa_id => p_caixa_id,
    p_versao_livro => p_versao_livro,
    p_meios => p_meios,
    p_observacao => p_observacao
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.srv_reabrir_caixa(
  p_usuario_id uuid,
  p_caixa_id uuid,
  p_motivo text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  RETURN public.rpc_reabrir_caixa(
    p_caixa_id => p_caixa_id,
    p_motivo => p_motivo
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.srv_definir_controle_caixa(
  p_usuario_id uuid,
  p_ativo boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  RETURN public.rpc_definir_controle_caixa(
    p_ativo => p_ativo
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.srv_definir_abrir_gaveta_apos_venda_dinheiro(
  p_usuario_id uuid,
  p_ativo boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  RETURN public.rpc_definir_abrir_gaveta_apos_venda_dinheiro(
    p_ativo => p_ativo
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.srv_definir_fechamento_caixa_cego(
  p_usuario_id uuid,
  p_habilitado boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  RETURN public.rpc_definir_fechamento_caixa_cego(
    p_habilitado => p_habilitado
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.srv_registrar_abertura_gaveta(
  p_usuario_id uuid,
  p_origem text,
  p_venda_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  RETURN public.rpc_registrar_abertura_gaveta(
    p_origem => p_origem,
    p_venda_id => p_venda_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.srv_estornar_recebimento_carteira(
  p_usuario_id uuid,
  p_empresa_id uuid,
  p_cliente_id uuid,
  p_recebimento_id uuid,
  p_motivo text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  RETURN public.rpc_estornar_recebimento_carteira(
    p_empresa_id => p_empresa_id,
    p_cliente_id => p_cliente_id,
    p_recebimento_id => p_recebimento_id,
    p_motivo => p_motivo
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.srv_estornar_recebimento_carteira_com_caixa(
  p_usuario_id uuid,
  p_empresa_id uuid,
  p_cliente_id uuid,
  p_recebimento_id uuid,
  p_motivo text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  RETURN public.rpc_estornar_recebimento_carteira_com_caixa(
    p_empresa_id => p_empresa_id,
    p_cliente_id => p_cliente_id,
    p_recebimento_id => p_recebimento_id,
    p_motivo => p_motivo
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.srv_receber_carteira_cliente(
  p_usuario_id uuid,
  p_empresa_id uuid,
  p_cliente_id uuid,
  p_forma_pagamento_id uuid,
  p_modo text,
  p_valor numeric DEFAULT NULL,
  p_item_ids jsonb DEFAULT '[]'::jsonb,
  p_observacao text DEFAULT NULL,
  p_idempotency_key uuid DEFAULT NULL
)
RETURNS TABLE (recebimento_id uuid, valor_recebido numeric, saldo_anterior numeric, saldo_atual numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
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
$$;

CREATE OR REPLACE FUNCTION public.srv_receber_carteira_com_caixa(
  p_usuario_id uuid,
  p_empresa_id uuid,
  p_cliente_id uuid,
  p_forma_pagamento_id uuid,
  p_modo text,
  p_valor numeric DEFAULT NULL,
  p_item_ids jsonb DEFAULT '[]'::jsonb,
  p_observacao text DEFAULT NULL,
  p_idempotency_key uuid DEFAULT NULL
)
RETURNS TABLE (recebimento_id uuid, valor_recebido numeric, saldo_anterior numeric, saldo_atual numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  RETURN QUERY SELECT * FROM public.rpc_receber_carteira_com_caixa(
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
$$;

CREATE OR REPLACE FUNCTION public.srv_finalizar_venda(
  p_usuario_id uuid,
  p_empresa_id uuid,
  p_idempotency_key uuid,
  p_cliente_id uuid,
  p_tipo_venda text,
  p_modelo_fiscal_intencao text,
  p_desconto numeric,
  p_acrescimo numeric,
  p_frete numeric,
  p_troco numeric,
  p_observacao text,
  p_itens jsonb,
  p_pagamentos jsonb
)
RETURNS TABLE (venda_id uuid, numero bigint, valor_produtos numeric, desconto numeric, acrescimo numeric, frete numeric, valor_total numeric, troco numeric, status text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  RETURN QUERY SELECT * FROM public.rpc_finalizar_venda(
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
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.srv_finalizar_venda_com_caixa(
  p_usuario_id uuid,
  p_empresa_id uuid,
  p_idempotency_key uuid,
  p_cliente_id uuid,
  p_tipo_venda text,
  p_modelo_fiscal_intencao text,
  p_desconto numeric,
  p_acrescimo numeric,
  p_frete numeric,
  p_troco numeric,
  p_observacao text,
  p_itens jsonb,
  p_pagamentos jsonb
)
RETURNS TABLE (venda_id uuid, numero bigint, valor_total numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  RETURN QUERY SELECT * FROM public.rpc_finalizar_venda_com_caixa(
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
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.srv_movimentar_caixa(
  p_usuario_id uuid,
  p_caixa_id uuid,
  p_tipo text,
  p_valor numeric,
  p_motivo text,
  p_chave_idempotencia uuid,
  p_observacao text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_empresa_id uuid;
  v_mov public.caixa_movimentacoes%ROWTYPE;
  v_res jsonb;
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  v_empresa_id := public.caixa_empresa_ativa_usuario();

  IF p_chave_idempotencia IS NULL THEN
    RAISE EXCEPTION 'Atualize a página e tente novamente.';
  END IF;

  PERFORM 1 FROM public.caixas AS c
  WHERE c.empresa_id = v_empresa_id AND c.id = p_caixa_id
  FOR UPDATE;

  SELECT m.* INTO v_mov
  FROM public.caixa_movimentacoes AS m
  WHERE m.empresa_id = v_empresa_id AND m.chave_idempotencia = p_chave_idempotencia;

  IF FOUND THEN
    IF v_mov.caixa_id IS DISTINCT FROM p_caixa_id
      OR v_mov.tipo IS DISTINCT FROM lower(btrim(COALESCE(p_tipo, '')))
      OR v_mov.entrada + v_mov.saida IS DISTINCT FROM round(p_valor, 2) THEN
      RAISE EXCEPTION 'Esta movimentação já foi registrada com outros dados. Atualize a página.';
    END IF;
    RETURN jsonb_build_object('ok', true, 'caixa_id', v_mov.caixa_id, 'movimento_id', v_mov.id, 'reutilizada', true);
  END IF;

  v_res := public.rpc_movimentar_caixa(
    p_caixa_id => p_caixa_id, p_tipo => p_tipo, p_valor => p_valor,
    p_motivo => p_motivo, p_observacao => p_observacao
  );

  UPDATE public.caixa_movimentacoes
  SET chave_idempotencia = p_chave_idempotencia
  WHERE empresa_id = v_empresa_id AND id = (v_res ->> 'movimento_id')::uuid;

  RETURN v_res;
END;
$$;

-- Edição da venda: lança no caixa aberto só a diferença desta edição, por forma de pagamento.
CREATE OR REPLACE FUNCTION public.srv_editar_venda_pdv(
  p_usuario_id uuid,
  p_empresa_id uuid,
  p_venda_id uuid,
  p_cliente_id uuid DEFAULT NULL,
  p_desconto numeric DEFAULT 0,
  p_troco numeric DEFAULT 0,
  p_itens jsonb DEFAULT '[]'::jsonb,
  p_pagamentos jsonb DEFAULT '[]'::jsonb
)
RETURNS TABLE (
  venda_id uuid, numero bigint, valor_produtos numeric, desconto numeric, acrescimo numeric,
  frete numeric, valor_total numeric, troco numeric, status text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_caixa public.caixas%ROWTYPE;
  v_controle boolean;
  v_no_livro boolean;
  v_antes jsonb;
  v_res record;
  v_dif record;
  v_cliente text;
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  IF p_empresa_id IS DISTINCT FROM public.caixa_empresa_ativa_usuario() THEN
    RAISE EXCEPTION 'Empresa da sessão não confere.';
  END IF;

  v_controle := public.caixa_controle_ativo_interno(p_empresa_id);
  IF v_controle THEN
    SELECT * INTO v_caixa FROM public.caixa_travar_aberto_interno(p_empresa_id);
  END IF;

  -- Mesma trava e mesma ordem de rpc_editar_venda_pdv.
  PERFORM pg_advisory_xact_lock(hashtext(p_empresa_id::text), hashtext(p_venda_id::text));
  PERFORM 1 FROM public.vendas AS v
  WHERE v.empresa_id = p_empresa_id AND v.id = p_venda_id FOR UPDATE;

  v_no_livro := v_controle AND EXISTS (
    SELECT 1 FROM public.caixa_movimentacoes AS m
    WHERE m.empresa_id = p_empresa_id AND m.venda_id = p_venda_id AND m.tipo = 'venda'
  );
  SELECT COALESCE(jsonb_agg(to_jsonb(l)), '[]'::jsonb) INTO v_antes
  FROM public.venda_pagamentos_liquidos_interno(p_empresa_id, p_venda_id) AS l;

  SELECT * INTO v_res FROM public.rpc_editar_venda_pdv(
    p_empresa_id => p_empresa_id, p_venda_id => p_venda_id, p_cliente_id => p_cliente_id,
    p_desconto => p_desconto, p_troco => p_troco, p_itens => p_itens, p_pagamentos => p_pagamentos
  );

  IF v_no_livro THEN
    SELECT NULLIF(btrim(c.nome), '') INTO v_cliente
    FROM public.clientes AS c WHERE c.empresa_id = p_empresa_id AND c.id = p_cliente_id;

    FOR v_dif IN
      SELECT
        t.forma_pagamento_id,
        max(t.forma_tipo) AS forma_tipo,
        max(t.forma_codigo) AS forma_codigo,
        max(t.forma_nome) AS forma_nome,
        bool_or(t.permite_troco) AS permite_troco,
        bool_or(t.afeta_caixa_fisico) AS afeta_caixa_fisico,
        round(sum(t.liquido), 2) AS diferenca
      FROM (
        SELECT d.forma_pagamento_id, d.forma_tipo, d.forma_codigo, d.forma_nome,
               d.permite_troco, d.afeta_caixa_fisico, d.liquido
        FROM public.venda_pagamentos_liquidos_interno(p_empresa_id, p_venda_id) AS d
        UNION ALL
        SELECT a.forma_pagamento_id, a.forma_tipo, a.forma_codigo, a.forma_nome,
               a.permite_troco, a.afeta_caixa_fisico, -a.liquido
        FROM jsonb_to_recordset(v_antes) AS a(
          forma_pagamento_id uuid, forma_tipo text, forma_codigo text, forma_nome text,
          permite_troco boolean, afeta_caixa_fisico boolean, liquido numeric
        )
      ) AS t
      GROUP BY t.forma_pagamento_id
      HAVING round(sum(t.liquido), 2) <> 0
      ORDER BY t.forma_pagamento_id
    LOOP
      IF v_caixa.id IS NULL THEN
        RAISE EXCEPTION 'Abra o caixa para alterar os pagamentos desta venda.';
      END IF;
      INSERT INTO public.caixa_movimentacoes (
        empresa_id, filial_id, caixa_id, tipo, origem_tipo, origem_id,
        forma_pagamento_id, forma_tipo, forma_codigo, forma_nome,
        permite_troco_snapshot, afeta_caixa_fisico_snapshot,
        venda_id, venda_numero, cliente_nome, entrada, saida, descricao, usuario_id, estorno_de_id
      )
      VALUES (
        p_empresa_id, v_caixa.filial_id, v_caixa.id, 'ajuste_venda', 'ajuste_venda', p_venda_id,
        v_dif.forma_pagamento_id, v_dif.forma_tipo, v_dif.forma_codigo, v_dif.forma_nome,
        v_dif.permite_troco, v_dif.afeta_caixa_fisico,
        p_venda_id, v_res.numero, v_cliente,
        GREATEST(v_dif.diferenca, 0), GREATEST(-v_dif.diferenca, 0),
        'Edição da venda #' || COALESCE(v_res.numero::text, ''),
        p_usuario_id,
        (
          SELECT m.id FROM public.caixa_movimentacoes AS m
          WHERE m.empresa_id = p_empresa_id AND m.venda_id = p_venda_id AND m.tipo = 'venda'
          ORDER BY (m.forma_pagamento_id IS NOT DISTINCT FROM v_dif.forma_pagamento_id) DESC, m.created_at, m.id
          LIMIT 1
        )
      );
      UPDATE public.caixas SET updated_at = now()
      WHERE empresa_id = p_empresa_id AND id = v_caixa.id;
    END LOOP;
  END IF;

  RETURN QUERY SELECT v_res.venda_id, v_res.numero, v_res.valor_produtos, v_res.desconto,
    v_res.acrescimo, v_res.frete, v_res.valor_total, v_res.troco, v_res.status;
END;
$$;

-- Cancelamento comercial: só exige caixa aberto quando o dinheiro sai agora.
CREATE OR REPLACE FUNCTION public.srv_cancelar_venda_comercial(
  p_usuario_id uuid,
  p_empresa_id uuid,
  p_venda_id uuid,
  p_motivo text,
  p_destino_recebido text DEFAULT NULL,
  p_devolver_dinheiro boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_devolver boolean := COALESCE(p_devolver_dinheiro, false);
  v_caixa public.caixas%ROWTYPE;
  v_antes jsonb;
  v_res jsonb;
  v_id uuid;
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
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
$$;

CREATE OR REPLACE FUNCTION public.srv_cancelar_itens_carteira(
  p_usuario_id uuid,
  p_empresa_id uuid,
  p_cliente_id uuid,
  p_item_ids uuid[],
  p_motivo text,
  p_destino_recebido text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_res jsonb;
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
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
$$;

CREATE OR REPLACE FUNCTION public.srv_registrar_devolucao_venda(p_usuario_id uuid, p_devolucao_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  RETURN public.vendas_registrar_devolucao_interno(
    public.caixa_empresa_ativa_usuario(), p_usuario_id, p_devolucao_id
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- Permissões de execução
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  f record;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS assinatura, p.proname
    FROM pg_proc AS p
    WHERE p.pronamespace = 'public'::regnamespace
      AND (
        p.proname LIKE 'srv\_%'
        OR p.proname IN (
          'servidor_assumir_usuario', 'caixa_controle_ativo_interno', 'caixa_travar_aberto_interno',
          'venda_pagamentos_liquidos_interno', 'vendas_devolucoes_do_fiado_interno',
          'vendas_registrar_devolucao_interno'
        )
      )
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f.assinatura);
    IF f.proname LIKE 'srv\_%' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f.assinatura);
    END IF;
  END LOOP;
END;
$$;

NOTIFY pgrst, 'reload schema';
