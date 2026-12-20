-- Venda assinada pelo computador: um login copiado não vende em outro computador.
-- Não aplicar automaticamente: exige autorização do responsável.
-- Requer a 20261222100000. Independe da 20261219130000.
--
-- Vale só com "Vender só em computadores pareados" ou "Um caixa por terminal" ligado. Os dois nascem desligados.
-- Cada venda, edição, recebimento de fiado e cancelamento chega assinado pelo UltraPDV Connector.
-- O servidor confere a assinatura; o banco confere se a chave é a do computador comprovado e se já foi usada.

BEGIN;

DO $$
BEGIN
  IF to_regprocedure('public.srv_aceitar_prova_terminal(uuid, uuid, text, text, text, text)') IS NULL THEN
    RAISE EXCEPTION 'Aplique antes a migration 20261222100000_terminais_prova_assinada.';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- Estrutura
-- ---------------------------------------------------------------------------
ALTER TABLE public.caixa_configuracoes
  ADD COLUMN vender_somente_pareado boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.caixa_configuracoes.vender_somente_pareado IS
  'No caixa tradicional, só computador pareado vende pelo site. No caixa por terminal isso já é obrigatório.';

ALTER TABLE public.terminais_credenciais ADD COLUMN chave_operacao uuid;
COMMENT ON COLUMN public.terminais_credenciais.chave_operacao IS
  'Resumo da chave temporária do Connector, reconhecida pela chave pareada do computador. Muda quando o Connector reinicia.';

-- Em "identificar", o alvo é a chave temporária que o computador está reconhecendo.
ALTER TABLE public.terminais_desafios DROP CONSTRAINT terminais_desafios_finalidade_check;
ALTER TABLE public.terminais_desafios ADD CONSTRAINT terminais_desafios_finalidade_check CHECK (
  (finalidade = 'parear' AND terminal_id IS NULL AND alvo IS NULL)
  OR (finalidade = 'identificar' AND terminal_id IS NOT NULL)
  OR (finalidade = 'abrir' AND terminal_id IS NOT NULL AND alvo IS NULL)
  OR (finalidade IN ('movimentar', 'fechar', 'reabrir') AND terminal_id IS NOT NULL AND alvo IS NOT NULL)
);

CREATE TABLE public.terminais_operacoes (
  empresa_id uuid NOT NULL REFERENCES public.empresas (id) ON DELETE CASCADE,
  nonce text NOT NULL CHECK (nonce ~ '^[A-Za-z0-9_-]{43}$'),
  usado_tx xid8 NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (empresa_id, nonce)
);
COMMENT ON TABLE public.terminais_operacoes IS
  'Assinaturas já usadas. Guardadas por uma hora; o servidor só aceita as dos últimos dois minutos.';
ALTER TABLE public.terminais_operacoes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.terminais_operacoes FROM PUBLIC, anon, authenticated, service_role;

CREATE INDEX ix_terminais_acessos_sessao ON public.terminais_acessos (sessao_id);

-- ---------------------------------------------------------------------------
-- Conferência
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.terminais_exige_assinatura_interno(p_empresa_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT COALESCE(
    (SELECT c.vender_somente_pareado OR c.caixa_por_terminal
     FROM public.caixa_configuracoes AS c WHERE c.empresa_id = p_empresa_id),
    false
  );
$$;

-- Cabeçalho do servidor, só depois de conferida a assinatura: "<chave temporária>:<nonce>" ou "mobile:<login>".
-- UP003: a tela identifica o computador de novo e repete a mesma operação uma vez.
CREATE FUNCTION public.terminais_exigir_operacao_interno(p_empresa_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_valor text;
  v_terminal uuid;
BEGIN
  IF NOT public.terminais_exige_assinatura_interno(p_empresa_id) THEN
    RETURN;
  END IF;
  v_valor := COALESCE(current_setting('ultrapdv.operacao', true), '');

  -- O aplicativo tem login próprio. Um login que já abriu o site não vale como se fosse dele.
  IF v_valor ~ '^mobile:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN
    IF EXISTS (
      SELECT 1 FROM public.terminais_acessos WHERE sessao_id = split_part(v_valor, ':', 2)::uuid
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'UP003',
        MESSAGE = 'Este login é do site e não pode ser usado pelo aplicativo. Entre de novo no aplicativo.';
    END IF;
    RETURN;
  END IF;

  IF v_valor ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}:[A-Za-z0-9_-]{43}$' THEN
    v_terminal := public.caixa_terminal_atual_interno(p_empresa_id);
    -- Sem terminal comprovado o cabeçalho pode estar vazio: nem tenta ler o login dele.
    IF v_terminal IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.terminais_credenciais
      WHERE terminal_id = v_terminal
        AND sessao_id = split_part(current_setting('ultrapdv.terminal', true), ':', 2)::uuid
        AND chave_operacao = split_part(v_valor, ':', 1)::uuid
    ) THEN
      -- Uso único. Só a mesma transação pode passar aqui de novo.
      INSERT INTO public.terminais_operacoes AS o (empresa_id, nonce, usado_tx)
      VALUES (p_empresa_id, split_part(v_valor, ':', 2), pg_current_xact_id())
      ON CONFLICT (empresa_id, nonce) DO UPDATE SET usado_tx = EXCLUDED.usado_tx
      WHERE o.usado_tx = EXCLUDED.usado_tx;
      IF FOUND THEN
        RETURN;
      END IF;
    END IF;
  END IF;

  RAISE EXCEPTION USING ERRCODE = 'UP003',
    MESSAGE = 'Este computador não foi confirmado e nada foi registrado. Confira se ele está pareado e se o UltraPDV Connector está aberto.';
END;
$$;

-- Com a proteção ligada, o login também não grava venda direto nas tabelas, por fora do sistema.
CREATE FUNCTION public.vendas_recusar_gravacao_direta()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF (TG_OP <> 'INSERT' AND public.terminais_exige_assinatura_interno(OLD.empresa_id))
     OR (TG_OP <> 'DELETE' AND public.terminais_exige_assinatura_interno(NEW.empresa_id)) THEN
    RAISE EXCEPTION USING ERRCODE = 'UP003', MESSAGE = 'Operação permitida somente pelo sistema.';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
CREATE TRIGGER vendas_sem_gravacao_direta BEFORE INSERT OR UPDATE OR DELETE ON public.vendas
  FOR EACH ROW WHEN (current_user IN ('anon', 'authenticated')) EXECUTE FUNCTION public.vendas_recusar_gravacao_direta();
CREATE TRIGGER vendas_itens_sem_gravacao_direta BEFORE INSERT OR UPDATE OR DELETE ON public.vendas_itens
  FOR EACH ROW WHEN (current_user IN ('anon', 'authenticated')) EXECUTE FUNCTION public.vendas_recusar_gravacao_direta();
CREATE TRIGGER vendas_pagamentos_sem_gravacao_direta BEFORE INSERT OR UPDATE OR DELETE ON public.vendas_pagamentos
  FOR EACH ROW WHEN (current_user IN ('anon', 'authenticated')) EXECUTE FUNCTION public.vendas_recusar_gravacao_direta();

-- ---------------------------------------------------------------------------
-- Credencial do terminal com a chave temporária
-- ---------------------------------------------------------------------------
DROP FUNCTION public.terminais_credenciar_interno(uuid, uuid, uuid, uuid, text);
-- Com assinatura obrigatória, 15 minutos: a página renova antes. Sem ela, a credencial só informa o terminal.
CREATE FUNCTION public.terminais_credenciar_interno(
  p_empresa_id uuid, p_terminal_id uuid, p_usuario_id uuid, p_sessao_id uuid, p_chave_id text,
  p_chave_operacao uuid DEFAULT NULL
)
RETURNS timestamptz
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  DELETE FROM public.terminais_credenciais WHERE empresa_id = p_empresa_id AND expira_em < now() - interval '1 day';
  DELETE FROM public.terminais_operacoes WHERE empresa_id = p_empresa_id AND created_at < now() - interval '1 hour';
  INSERT INTO public.terminais_credenciais AS c (
    terminal_id, sessao_id, empresa_id, usuario_id, chave_id, chave_operacao, provado_em, expira_em
  )
  VALUES (
    p_terminal_id, p_sessao_id, p_empresa_id, p_usuario_id, p_chave_id, p_chave_operacao, now(),
    now() + CASE WHEN public.terminais_exige_assinatura_interno(p_empresa_id) THEN interval '15 minutes' ELSE interval '12 hours' END
  )
  ON CONFLICT (terminal_id, sessao_id) DO UPDATE
  SET usuario_id = EXCLUDED.usuario_id, chave_id = EXCLUDED.chave_id,
      -- Prova de outra operação não traz a chave temporária e mantém a já reconhecida.
      chave_operacao = COALESCE(EXCLUDED.chave_operacao, CASE WHEN c.chave_id = EXCLUDED.chave_id THEN c.chave_operacao END),
      provado_em = EXCLUDED.provado_em, expira_em = EXCLUDED.expira_em
  RETURNING c.expira_em;
$$;

CREATE FUNCTION public.srv_definir_venda_somente_pareado(p_usuario_id uuid, p_ativo boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_empresa uuid;
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  v_empresa := public.caixa_empresa_ativa_usuario();
  IF NOT public.eh_admin_empresa(v_empresa) THEN
    RAISE EXCEPTION 'Somente o administrador da empresa pode mudar esta opção.';
  END IF;
  IF p_ativo AND NOT EXISTS (
    SELECT 1 FROM public.terminais WHERE empresa_id = v_empresa AND chave_id IS NOT NULL AND bloqueado_em IS NULL
  ) THEN
    RAISE EXCEPTION 'Pareie ao menos um computador em Configurações > Terminais antes de ligar esta opção.';
  END IF;
  INSERT INTO public.caixa_configuracoes (empresa_id, vender_somente_pareado, updated_at)
  VALUES (v_empresa, COALESCE(p_ativo, false), now())
  ON CONFLICT (empresa_id) DO UPDATE
  SET vender_somente_pareado = EXCLUDED.vender_somente_pareado, updated_at = now();
END;
$$;

-- Troca trechos que precisam aparecer exatamente uma vez na definição vigente.
-- Se a função no banco for diferente da esperada, a migration inteira é desfeita.
DO $mig$
DECLARE
  r record;
  v_def text;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      ('servidor_assumir_usuario', 1,
'  PERFORM set_config(
    ''ultrapdv.terminal'',',
'  PERFORM set_config(
    ''ultrapdv.operacao'',
    COALESCE(NULLIF(current_setting(''request.headers'', true), '''')::jsonb ->> ''x-ultrapdv-operacao'', ''''),
    true
  );
  PERFORM set_config(
    ''ultrapdv.terminal'','),
      ('srv_identificar_terminal', 9,
'    ''por_terminal'', public.caixa_por_terminal_interno(v_empresa)',
'    ''por_terminal'', public.caixa_por_terminal_interno(v_empresa),
    ''exige_assinatura'', public.terminais_exige_assinatura_interno(v_empresa),
    ''chave_operacao'', (
      SELECT c.chave_operacao FROM public.terminais_credenciais AS c
      WHERE c.terminal_id = v_t.id AND c.sessao_id = p_sessao_id AND c.chave_id = v_t.chave_id AND c.expira_em > now()
    )'),
      ('srv_aceitar_prova_terminal', 6,
'public.terminais_credenciar_interno(v_empresa, v_t.id, p_usuario_id, p_sessao_id, v_t.chave_id)',
'public.terminais_credenciar_interno(
      v_empresa, v_t.id, p_usuario_id, p_sessao_id, v_t.chave_id,
      CASE WHEN v_d.finalidade = ''identificar'' THEN v_d.alvo END
    )'),
      ('rpc_finalizar_venda', 12,
'  IF p_idempotency_key IS NULL THEN
    RAISE EXCEPTION
      ''Idempotency-Key é obrigatória.'';',
'  PERFORM public.terminais_exigir_operacao_interno(p_empresa_id);

  IF p_idempotency_key IS NULL THEN
    RAISE EXCEPTION
      ''Idempotency-Key é obrigatória.'';'),
      ('rpc_editar_venda_pdv', 7,
'    RAISE EXCEPTION ''Usuário não possui acesso à empresa informada.'';
  END IF;
',
'    RAISE EXCEPTION ''Usuário não possui acesso à empresa informada.'';
  END IF;

  PERFORM public.terminais_exigir_operacao_interno(p_empresa_id);
'),
      ('rpc_receber_carteira_cliente', 8,
'    RAISE EXCEPTION ''Usuário sem acesso à empresa.'';
  END IF;
',
'    RAISE EXCEPTION ''Usuário sem acesso à empresa.'';
  END IF;

  PERFORM public.terminais_exigir_operacao_interno(p_empresa_id);
'),
      ('rpc_estornar_recebimento_carteira', 4,
'    RAISE EXCEPTION ''Usuário não possui vínculo ativo com a empresa.'';
  END IF;
',
'    RAISE EXCEPTION ''Usuário não possui vínculo ativo com a empresa.'';
  END IF;

  PERFORM public.terminais_exigir_operacao_interno(p_empresa_id);
'),
      ('rpc_cancelar_itens_carteira', 6,
'    RAISE EXCEPTION ''Usuário não possui vínculo ativo com a empresa.'';
  END IF;
',
'    RAISE EXCEPTION ''Usuário não possui vínculo ativo com a empresa.'';
  END IF;

  PERFORM public.terminais_exigir_operacao_interno(p_empresa_id);
'),
      ('rpc_cancelar_venda_comercial', 5,
'  IF p_empresa_id IS NULL
     OR p_usuario_id IS NULL
     OR p_venda_id IS NULL THEN',
'  PERFORM public.terminais_exigir_operacao_interno(p_empresa_id);

  IF p_empresa_id IS NULL
     OR p_usuario_id IS NULL
     OR p_venda_id IS NULL THEN'),
      ('srv_registrar_devolucao_venda', 2,
'  PERFORM public.servidor_assumir_usuario(p_usuario_id);
',
'  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  PERFORM public.terminais_exigir_operacao_interno(public.caixa_empresa_ativa_usuario());
')
    ) AS x(nome, argumentos, de, para)
  LOOP
    SELECT replace(pg_get_functiondef(p.oid), chr(13), '') INTO STRICT v_def
    FROM pg_proc AS p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname = r.nome AND p.pronargs = r.argumentos;
    IF (length(v_def) - length(replace(v_def, r.de, ''))) / length(r.de) <> 1 THEN
      RAISE EXCEPTION 'A função % está diferente do esperado. Nada foi alterado.', r.nome;
    END IF;
    EXECUTE replace(v_def, r.de, r.para);
  END LOOP;
END;
$mig$;

DO $$
DECLARE
  f record;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS assinatura, p.proname
    FROM pg_proc AS p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN (
        'terminais_exige_assinatura_interno', 'terminais_exigir_operacao_interno', 'vendas_recusar_gravacao_direta',
        'terminais_credenciar_interno', 'srv_definir_venda_somente_pareado'
      )
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f.assinatura);
    IF f.proname LIKE 'srv\_%' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f.assinatura);
    END IF;
  END LOOP;
END;
$$;

COMMIT;

NOTIFY pgrst, 'reload schema';
