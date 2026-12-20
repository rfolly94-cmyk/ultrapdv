-- Fase 3 dos múltiplos caixas: sessão de caixa por terminal e operador.
-- Não aplicar automaticamente: exige autorização do responsável.
-- Requer a 20261219120000 e a 20261220100000. Independe da 20261219130000.
--
-- A empresa escolhe em Configurações > Caixa. Desligado (padrão), tudo continua como antes:
-- um caixa aberto por empresa, usado por todos. O código anterior segue funcionando com a
-- opção desligada; com ela ligada, ele não encontra o caixa e não vende. Ligue só com o
-- código novo publicado.

BEGIN;

DO $$
BEGIN
  IF to_regprocedure('public.srv_abrir_caixa_terminal(uuid,uuid,integer,numeric,text)') IS NULL THEN
    RAISE EXCEPTION 'Aplique antes a migration 20261220100000_terminais_identificacao.';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- Estrutura
-- ---------------------------------------------------------------------------
ALTER TABLE public.caixa_configuracoes ADD COLUMN caixa_por_terminal boolean NOT NULL DEFAULT false;
ALTER TABLE public.caixas ADD COLUMN por_terminal boolean NOT NULL DEFAULT false;
ALTER TABLE public.caixas ADD CONSTRAINT caixas_por_terminal_check CHECK (NOT por_terminal OR terminal_id IS NOT NULL);

COMMENT ON COLUMN public.caixa_configuracoes.caixa_por_terminal IS
  'Ligado: cada terminal tem o próprio caixa, do operador que o abriu. Desligado: um caixa por empresa.';
COMMENT ON COLUMN public.caixas.por_terminal IS
  'Sessão exclusiva do terminal e de quem a abriu. Falso em caixas compartilhados pela empresa.';

-- O índice novo é criado antes de remover o anterior: a regra nunca fica sem garantia.
CREATE UNIQUE INDEX ux_caixas_aberto_empresa_compartilhado
  ON public.caixas (empresa_id) WHERE status = 'aberto' AND filial_id IS NULL AND NOT por_terminal;
CREATE UNIQUE INDEX ux_caixas_aberto_terminal
  ON public.caixas (empresa_id, terminal_id) WHERE status = 'aberto' AND por_terminal;
DROP INDEX public.ux_caixas_aberto_empresa_sem_filial;

ALTER TABLE public.caixa_eventos ADD COLUMN motivo text;
ALTER TABLE public.caixa_eventos DROP CONSTRAINT caixa_eventos_tipo_check;
ALTER TABLE public.caixa_eventos ADD CONSTRAINT caixa_eventos_tipo_check CHECK (
  tipo = 'abertura_gaveta'
  OR (tipo IN ('intervencao', 'fechamento_excepcional') AND length(btrim(motivo)) BETWEEN 8 AND 500)
);

-- Em qual caixa a cobrança nasceu: a pendência bloqueia só o fechamento dele.
ALTER TABLE public.cobrancas_pix ADD COLUMN caixa_id uuid;
ALTER TABLE public.cobrancas_pix ADD CONSTRAINT cobrancas_pix_caixa_fkey
  FOREIGN KEY (empresa_id, caixa_id) REFERENCES public.caixas (empresa_id, id);
CREATE INDEX ix_cobrancas_pix_caixa ON public.cobrancas_pix (empresa_id, caixa_id)
  WHERE caixa_id IS NOT NULL AND venda_id IS NULL;

-- ---------------------------------------------------------------------------
-- De qual terminal veio a operação
-- ---------------------------------------------------------------------------
-- O servidor envia "<terminal>:<versão>" no cabeçalho, lido da credencial assinada. Só as
-- funções srv_* chegam aqui, e só o servidor as executa: o navegador não escolhe o terminal.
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
  PERFORM set_config(
    'ultrapdv.terminal',
    COALESCE(NULLIF(current_setting('request.headers', true), '')::jsonb ->> 'x-ultrapdv-terminal', ''),
    true
  );
END;
$$;

-- Nulo quando a credencial falta, foi invalidada ou o terminal não está ativo.
CREATE FUNCTION public.caixa_terminal_atual_interno(p_empresa_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_valor text := COALESCE(current_setting('ultrapdv.terminal', true), '');
  v_id uuid;
BEGIN
  IF v_valor !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}:[0-9]{1,9}$' THEN
    RETURN NULL;
  END IF;
  SELECT t.id INTO v_id FROM public.terminais AS t
  WHERE t.empresa_id = p_empresa_id AND t.status = 'ativo'
    AND t.id = split_part(v_valor, ':', 1)::uuid
    AND t.credencial_versao = split_part(v_valor, ':', 2)::integer;
  RETURN v_id;
END;
$$;

CREATE FUNCTION public.caixa_por_terminal_interno(p_empresa_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT COALESCE(
    (SELECT c.caixa_por_terminal FROM public.caixa_configuracoes AS c WHERE c.empresa_id = p_empresa_id),
    false
  );
$$;

-- ---------------------------------------------------------------------------
-- Ponto único: qual caixa recebe a operação
-- ---------------------------------------------------------------------------
-- Compartilhado: o caixa da empresa. Por terminal: o deste terminal, e só para quem o abriu.
CREATE OR REPLACE FUNCTION public.caixa_travar_aberto_interno(p_empresa_id uuid)
RETURNS SETOF public.caixas
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
BEGIN
  IF public.caixa_por_terminal_interno(p_empresa_id) THEN
    RETURN QUERY
      SELECT c.* FROM public.caixas AS c
      WHERE c.empresa_id = p_empresa_id AND c.status = 'aberto' AND c.por_terminal
        AND c.terminal_id = public.caixa_terminal_atual_interno(p_empresa_id)
        AND c.usuario_abertura_id = auth.uid()
      FOR UPDATE;
  ELSE
    RETURN QUERY
      SELECT c.* FROM public.caixas AS c
      WHERE c.empresa_id = p_empresa_id AND c.status = 'aberto'
        AND c.filial_id IS NULL AND NOT c.por_terminal
      FOR UPDATE;
  END IF;
END;
$$;

CREATE FUNCTION public.caixa_tem_evento_recente_interno(p_caixa_id uuid, p_tipo text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.caixa_eventos AS e
    WHERE e.caixa_id = p_caixa_id AND e.tipo = p_tipo AND e.usuario_id = auth.uid()
      AND e.created_at > now() - interval '30 minutes'
  );
$$;

-- Operações que informam o caixa: sangria, suprimento, conferência, fechamento e reabertura.
CREATE FUNCTION public.caixa_exigir_operador_interno(p_caixa_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_caixa public.caixas%ROWTYPE;
BEGIN
  SELECT * INTO v_caixa FROM public.caixas WHERE id = p_caixa_id;
  IF NOT v_caixa.por_terminal OR public.caixa_tem_evento_recente_interno(p_caixa_id, 'intervencao') THEN
    RETURN;
  END IF;
  IF v_caixa.usuario_abertura_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Este caixa é de outro operador.';
  END IF;
  IF v_caixa.terminal_id IS DISTINCT FROM public.caixa_terminal_atual_interno(v_caixa.empresa_id) THEN
    RAISE EXCEPTION 'Este caixa é de outro terminal. Use o computador em que ele foi aberto.';
  END IF;
END;
$$;

-- PIX recebido sem venda, ou ainda dentro do prazo, impede fechar. Expirado não impede.
CREATE FUNCTION public.caixa_exigir_sem_pendencia_interno(p_caixa_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.caixas AS c
    JOIN public.cobrancas_pix AS p ON p.empresa_id = c.empresa_id AND p.caixa_id = c.id
    WHERE c.id = p_caixa_id AND c.por_terminal AND p.venda_id IS NULL
      AND (
        p.status IN ('paga', 'confirmado_manual', 'divergencia_valor')
        OR (p.status = 'pendente' AND p.expira_em > now())
      )
  ) AND NOT public.caixa_tem_evento_recente_interno(p_caixa_id, 'fechamento_excepcional') THEN
    RAISE EXCEPTION 'Há cobrança PIX pendente neste caixa. Conclua ou cancele a cobrança antes de fechar.';
  END IF;
END;
$$;

CREATE FUNCTION public.caixa_exigir_reabertura_interno(p_caixa_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_caixa public.caixas%ROWTYPE;
BEGIN
  SELECT * INTO v_caixa FROM public.caixas WHERE id = p_caixa_id;
  IF v_caixa.por_terminal IS DISTINCT FROM public.caixa_por_terminal_interno(v_caixa.empresa_id) THEN
    RAISE EXCEPTION 'Este caixa foi aberto antes da mudança na forma de usar o caixa e não pode ser reaberto.';
  END IF;
  IF NOT v_caixa.por_terminal THEN
    RETURN;
  END IF;
  PERFORM public.caixa_exigir_operador_interno(p_caixa_id);
  -- A trava impede desativar o terminal enquanto o caixa é reaberto.
  PERFORM 1 FROM public.terminais WHERE id = v_caixa.terminal_id AND status = 'ativo' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'O terminal deste caixa está desativado.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.caixas
    WHERE empresa_id = v_caixa.empresa_id AND terminal_id = v_caixa.terminal_id AND status = 'aberto'
  ) THEN
    RAISE EXCEPTION 'Já existe um caixa aberto neste terminal.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.caixas
    WHERE empresa_id = v_caixa.empresa_id AND terminal_id = v_caixa.terminal_id AND id <> v_caixa.id
      AND (aberto_em, numero) > (v_caixa.aberto_em, v_caixa.numero)
  ) THEN
    RAISE EXCEPTION 'Só é possível reabrir o último caixa fechado deste terminal.';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- Abertura
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_abrir_caixa(p_saldo_inicial numeric, p_observacao text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_usuario_id uuid := auth.uid();
  v_empresa_id uuid;
  v_saldo numeric(14, 2);
  v_observacao text := NULLIF(btrim(p_observacao), '');
  v_numero integer;
  v_caixa_id uuid;
  v_aberto_em timestamptz := now();
  v_por_terminal boolean;
  v_terminal uuid;
  v_operador uuid;
BEGIN
  IF v_usuario_id IS NULL THEN
    RAISE EXCEPTION 'Usuário não autenticado.';
  END IF;

  v_empresa_id := public.caixa_empresa_ativa_usuario();

  IF p_saldo_inicial IS NULL THEN
    RAISE EXCEPTION 'Informe o saldo inicial em dinheiro.';
  END IF;

  v_saldo := round(p_saldo_inicial, 2);

  IF v_saldo < 0 THEN
    RAISE EXCEPTION 'O saldo inicial não pode ser negativo.';
  END IF;

  IF v_observacao IS NOT NULL AND char_length(v_observacao) > 500 THEN
    RAISE EXCEPTION 'A observação da abertura deve ter no máximo 500 caracteres.';
  END IF;

  -- Terminal antes da trava da empresa, na mesma ordem de srv_abrir_caixa_terminal.
  v_terminal := public.caixa_terminal_atual_interno(v_empresa_id);
  IF v_terminal IS NOT NULL THEN
    SELECT id INTO v_terminal FROM public.terminais
    WHERE id = v_terminal AND status = 'ativo' FOR UPDATE;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('caixa-abrir:' || v_empresa_id::text));
  v_por_terminal := public.caixa_por_terminal_interno(v_empresa_id);

  IF v_por_terminal THEN
    IF v_terminal IS NULL THEN
      RAISE EXCEPTION 'Este computador ainda não é um terminal ativo. Autorize em Configurações > Terminais.';
    END IF;
    SELECT usuario_abertura_id INTO v_operador FROM public.caixas
    WHERE empresa_id = v_empresa_id AND terminal_id = v_terminal AND status = 'aberto';
    IF FOUND THEN
      IF v_operador = v_usuario_id THEN
        RAISE EXCEPTION 'Seu caixa já está aberto neste terminal.';
      END IF;
      RAISE EXCEPTION 'O caixa deste terminal está aberto por outro operador. Ele precisa ser fechado antes.';
    END IF;
  ELSIF EXISTS (
    SELECT 1 FROM public.caixas AS c
    WHERE c.empresa_id = v_empresa_id AND c.status = 'aberto' AND c.filial_id IS NULL
    FOR UPDATE
  ) THEN
    RAISE EXCEPTION 'Já existe um caixa aberto para esta empresa.';
  END IF;

  SELECT COALESCE(MAX(c.numero), 0) + 1 INTO v_numero
  FROM public.caixas AS c WHERE c.empresa_id = v_empresa_id;

  INSERT INTO public.caixas (
    empresa_id, filial_id, numero, usuario_abertura_id, saldo_inicial, aberto_em, status,
    observacao_abertura, por_terminal, terminal_id
  )
  VALUES (
    v_empresa_id, NULL, v_numero, v_usuario_id, v_saldo, v_aberto_em, 'aberto',
    v_observacao, v_por_terminal, v_terminal
  )
  RETURNING id INTO v_caixa_id;

  INSERT INTO public.caixa_movimentacoes (
    empresa_id, filial_id, caixa_id, tipo, origem_tipo, origem_id, forma_pagamento_id,
    entrada, saida, descricao, usuario_id
  )
  VALUES (
    v_empresa_id, NULL, v_caixa_id, 'abertura', 'sessao', v_caixa_id,
    public.caixa_forma_dinheiro_id(v_empresa_id), v_saldo, 0,
    'Abertura de caixa' || COALESCE(' — ' || v_observacao, ''), v_usuario_id
  );

  RETURN jsonb_build_object(
    'ok', true,
    'caixa_id', v_caixa_id,
    'numero', v_numero,
    'saldo_inicial', v_saldo,
    'saldo_atual', v_saldo,
    'aberto_em', v_aberto_em
  );
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'Já existe um caixa aberto. Atualize a página.';
END;
$$;

-- ---------------------------------------------------------------------------
-- Funções existentes: muda só a escolha do caixa
-- ---------------------------------------------------------------------------
-- Parte da definição vigente e troca um trecho que precisa aparecer exatamente uma vez.
-- Se a função no banco for diferente da esperada, a migration inteira é desfeita.
DO $mig$
DECLARE
  v_selecao constant text :=
'  SELECT c.*
  INTO v_caixa
  FROM public.caixas AS c
  WHERE c.empresa_id = v_empresa_id
    AND c.status = ''aberto''
    AND c.filial_id IS NULL
  FOR UPDATE;';
  v_selecao_nova constant text :=
'  SELECT c.* INTO v_caixa FROM public.caixa_travar_aberto_interno(v_empresa_id) AS c;';
  v_aberto constant text := '  IF v_caixa.status IS DISTINCT FROM ''aberto'' THEN';
  v_operador constant text := '  PERFORM public.caixa_exigir_operador_interno(v_caixa.id);' || E'\n';
  r record;
  v_def text;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      ('rpc_finalizar_venda_com_caixa', v_selecao, v_selecao_nova),
      ('rpc_receber_carteira_com_caixa', v_selecao, v_selecao_nova),
      ('rpc_estornar_recebimento_carteira_com_caixa', v_selecao, v_selecao_nova),
      ('rpc_registrar_abertura_gaveta',
'  SELECT c.id
  INTO v_caixa_id
  FROM public.caixas AS c
  WHERE c.empresa_id = v_empresa_id
    AND c.status = ''aberto''
    AND c.filial_id IS NULL
  FOR UPDATE;',
'  SELECT c.id INTO v_caixa_id FROM public.caixa_travar_aberto_interno(v_empresa_id) AS c;'),
      ('rpc_movimentar_caixa', v_aberto, v_operador || v_aberto),
      ('rpc_iniciar_fechamento_caixa', v_aberto, v_operador || v_aberto),
      ('rpc_confirmar_fechamento_caixa', v_aberto,
        v_operador || '  PERFORM public.caixa_exigir_sem_pendencia_interno(v_caixa.id);' || E'\n' || v_aberto),
      ('rpc_reabrir_caixa',
'  IF v_caixa.status IS DISTINCT FROM ''fechado'' THEN
    RAISE EXCEPTION ''Só é possível reabrir um caixa fechado.'';
  END IF;',
'  IF v_caixa.status IS DISTINCT FROM ''fechado'' THEN
    RAISE EXCEPTION ''Só é possível reabrir um caixa fechado.'';
  END IF;
  PERFORM public.caixa_exigir_reabertura_interno(v_caixa.id);'),
      ('rpc_reabrir_caixa',
'      AND c.filial_id IS NOT DISTINCT FROM v_caixa.filial_id',
'      AND c.filial_id IS NOT DISTINCT FROM v_caixa.filial_id
      AND (NOT v_caixa.por_terminal OR c.terminal_id = v_caixa.terminal_id)'),
      ('rpc_reabrir_caixa',
'      AND o.filial_id IS NOT DISTINCT FROM v_caixa.filial_id',
'      AND o.filial_id IS NOT DISTINCT FROM v_caixa.filial_id
      AND (NOT v_caixa.por_terminal OR o.terminal_id = v_caixa.terminal_id)')
    ) AS x(nome, de, para)
  LOOP
    SELECT replace(pg_get_functiondef(p.oid), chr(13), '') INTO STRICT v_def
    FROM pg_proc AS p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname = r.nome;
    IF (length(v_def) - length(replace(v_def, r.de, ''))) / length(r.de) <> 1 THEN
      RAISE EXCEPTION 'A função % está diferente do esperado. Nada foi alterado.', r.nome;
    END IF;
    EXECUTE replace(v_def, r.de, r.para);
  END LOOP;
END;
$mig$;

-- ---------------------------------------------------------------------------
-- Configuração e intervenção. A permissão é conferida no servidor antes da chamada.
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.srv_definir_caixa_por_terminal(p_usuario_id uuid, p_ativo boolean)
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
  -- Mesma trava da abertura: nenhum caixa abre durante a mudança.
  PERFORM pg_advisory_xact_lock(hashtext('caixa-abrir:' || v_empresa::text));
  IF COALESCE(p_ativo, false) = public.caixa_por_terminal_interno(v_empresa) THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM public.caixas WHERE empresa_id = v_empresa AND status = 'aberto') THEN
    RAISE EXCEPTION 'Feche todos os caixas antes de mudar esta opção.';
  END IF;
  INSERT INTO public.caixa_configuracoes (empresa_id, caixa_por_terminal, updated_at)
  VALUES (v_empresa, COALESCE(p_ativo, false), now())
  ON CONFLICT (empresa_id) DO UPDATE
  SET caixa_por_terminal = EXCLUDED.caixa_por_terminal, updated_at = now();
END;
$$;

-- intervencao: permite, por 30 minutos, operar o caixa de outra pessoa ou de outro terminal.
-- fechamento_excepcional: permite fechar com transação pendente, que continua pendente.
CREATE FUNCTION public.srv_intervir_caixa(p_usuario_id uuid, p_caixa_id uuid, p_tipo text, p_motivo text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_empresa uuid;
  v_motivo text := btrim(COALESCE(p_motivo, ''));
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  v_empresa := public.caixa_empresa_ativa_usuario();
  IF p_tipo IS NULL OR p_tipo NOT IN ('intervencao', 'fechamento_excepcional') THEN
    RAISE EXCEPTION 'Tipo de intervenção inválido.';
  END IF;
  IF length(v_motivo) NOT BETWEEN 8 AND 500 THEN
    RAISE EXCEPTION 'Informe o motivo com pelo menos 8 caracteres.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.caixas WHERE empresa_id = v_empresa AND id = p_caixa_id AND por_terminal
  ) THEN
    RAISE EXCEPTION 'Caixa não encontrado.';
  END IF;
  INSERT INTO public.caixa_eventos (empresa_id, caixa_id, usuario_id, tipo, origem, motivo)
  VALUES (v_empresa, p_caixa_id, p_usuario_id, p_tipo, 'caixa', v_motivo);
END;
$$;

DO $$
DECLARE
  f record;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS assinatura, p.proname
    FROM pg_proc AS p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN (
        'servidor_assumir_usuario', 'caixa_travar_aberto_interno', 'caixa_terminal_atual_interno',
        'caixa_por_terminal_interno', 'caixa_tem_evento_recente_interno', 'caixa_exigir_operador_interno',
        'caixa_exigir_sem_pendencia_interno', 'caixa_exigir_reabertura_interno',
        'srv_definir_caixa_por_terminal', 'srv_intervir_caixa'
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
