-- Identidade do terminal comprovada por assinatura do UltraPDV Connector.
-- Não aplicar automaticamente: exige autorização do responsável.
-- Requer a 20261220100000 e a 20261221100000. Independe da 20261219130000.
--
-- Antes: quem conhecesse o identificador do computador recebia a credencial do terminal.
-- Agora: a credencial só sai de um desafio respondido com a chave pareada pelo administrador.
-- Caixa tradicional (por empresa) não exige pareamento nem prova e continua como antes.
-- O servidor confere a assinatura; o banco garante uso único, prazo, vínculo e bloqueio.

BEGIN;

DO $$
BEGIN
  IF to_regprocedure('public.caixa_terminal_atual_interno(uuid)') IS NULL THEN
    RAISE EXCEPTION 'Aplique antes a migration 20261221100000_caixa_por_terminal.';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- Estrutura
-- ---------------------------------------------------------------------------
ALTER TABLE public.terminais
  ADD COLUMN chave_id text,
  ADD COLUMN chave_publica text,
  ADD COLUMN chave_protecao text,
  ADD COLUMN elo text,
  ADD COLUMN pareado_por uuid,
  ADD COLUMN pareado_em timestamptz,
  ADD COLUMN bloqueado_em timestamptz,
  ADD CONSTRAINT terminais_chave_check CHECK (
    CASE WHEN chave_id IS NULL
      THEN chave_publica IS NULL AND chave_protecao IS NULL AND elo IS NULL AND pareado_em IS NULL
        AND pareado_por IS NULL AND bloqueado_em IS NULL
      ELSE status = 'ativo' AND chave_id ~ '^[A-Za-z0-9_-]{43}$'
        AND COALESCE(length(chave_publica), 0) BETWEEN 80 AND 200
        AND COALESCE(chave_protecao, '') IN ('tpm', 'software')
        AND COALESCE(elo, '') ~ '^[A-Za-z0-9_-]{43}$'
        AND pareado_em IS NOT NULL AND pareado_por IS NOT NULL
    END
  );
CREATE UNIQUE INDEX ux_terminais_chave ON public.terminais (chave_id) WHERE chave_id IS NOT NULL;

COMMENT ON COLUMN public.terminais.chave_protecao IS
  'Onde o Connector declarou guardar a chave: tpm (não sai do computador) ou software (Windows, sem exportação).';
COMMENT ON COLUMN public.terminais.elo IS
  'Resumo do segredo da última prova aceita. A prova seguinte precisa revelar o segredo: um computador copiado não o conhece.';
COMMENT ON COLUMN public.terminais.bloqueado_em IS
  'Duas cópias da mesma identidade em uso. Só um novo pareamento libera.';

ALTER TABLE public.terminais_eventos DROP CONSTRAINT terminais_eventos_tipo_check;
ALTER TABLE public.terminais_eventos ADD CONSTRAINT terminais_eventos_tipo_check CHECK (
  tipo IN (
    'criado', 'autorizado', 'renomeado', 'desativado', 'reativado', 'substituido', 'computador_atualizado',
    'pareado', 'clonagem_suspeita'
  )
);

CREATE TABLE public.terminais_desafios (
  desafio text PRIMARY KEY,
  empresa_id uuid NOT NULL REFERENCES public.empresas (id) ON DELETE CASCADE,
  usuario_id uuid NOT NULL,
  sessao_id uuid NOT NULL,
  terminal_id uuid,
  finalidade text NOT NULL,
  alvo uuid,
  origem text NOT NULL,
  chave_id text,
  elo text,
  janela_segundos integer NOT NULL DEFAULT 0,
  expira_em timestamptz NOT NULL,
  aceito_em timestamptz,
  tef_estado text,
  usado_tx xid8,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT terminais_desafios_terminal_fkey
    FOREIGN KEY (empresa_id, terminal_id) REFERENCES public.terminais (empresa_id, id) ON DELETE CASCADE,
  CONSTRAINT terminais_desafios_formato_check CHECK (
    desafio ~ '^[A-Za-z0-9_-]{43}$' AND length(origem) BETWEEN 1 AND 200
  ),
  CONSTRAINT terminais_desafios_finalidade_check CHECK (
    (finalidade = 'parear' AND terminal_id IS NULL AND alvo IS NULL)
    OR (finalidade IN ('identificar', 'abrir') AND terminal_id IS NOT NULL AND alvo IS NULL)
    OR (finalidade IN ('movimentar', 'fechar', 'reabrir') AND terminal_id IS NOT NULL AND alvo IS NOT NULL)
  ),
  CONSTRAINT terminais_desafios_tef_check CHECK (tef_estado IN ('livre', 'ocupado', 'pendente', 'ilegivel'))
);
CREATE INDEX ix_terminais_desafios_empresa ON public.terminais_desafios (empresa_id, expira_em);
CREATE INDEX ix_terminais_desafios_terminal ON public.terminais_desafios (empresa_id, terminal_id);

COMMENT ON TABLE public.terminais_desafios IS
  'Desafios de uso único, por 60 segundos, presos a empresa, usuário, login, terminal, operação e endereço do site.';

CREATE TABLE public.terminais_credenciais (
  terminal_id uuid NOT NULL,
  sessao_id uuid NOT NULL,
  empresa_id uuid NOT NULL REFERENCES public.empresas (id) ON DELETE CASCADE,
  usuario_id uuid NOT NULL,
  chave_id text NOT NULL,
  provado_em timestamptz NOT NULL DEFAULT now(),
  expira_em timestamptz NOT NULL,
  PRIMARY KEY (terminal_id, sessao_id),
  CONSTRAINT terminais_credenciais_terminal_fkey
    FOREIGN KEY (empresa_id, terminal_id) REFERENCES public.terminais (empresa_id, id) ON DELETE CASCADE
);
CREATE INDEX ix_terminais_credenciais_empresa ON public.terminais_credenciais (empresa_id, expira_em);
CREATE INDEX ix_terminais_credenciais_sessao ON public.terminais_credenciais (sessao_id);

COMMENT ON TABLE public.terminais_credenciais IS
  'Um login comprovado em um terminal. Vale enquanto a chave for a atual do terminal e até expira_em.';

ALTER TABLE public.terminais_desafios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.terminais_credenciais ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.terminais_desafios, public.terminais_credenciais FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.terminais_desafios TO service_role;

-- ---------------------------------------------------------------------------
-- De qual terminal veio a operação
-- ---------------------------------------------------------------------------
-- Cabeçalho do servidor: "<terminal>:<login>" ou "<terminal>:<login>:<desafio aceito>".
CREATE OR REPLACE FUNCTION public.caixa_terminal_atual_interno(p_empresa_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_valor text := COALESCE(current_setting('ultrapdv.terminal', true), '');
  v_id uuid;
BEGIN
  IF v_valor !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}(:[A-Za-z0-9_-]{43})?$' THEN
    RETURN NULL;
  END IF;
  SELECT t.id INTO v_id
  FROM public.terminais AS t
  JOIN public.terminais_credenciais AS c ON c.terminal_id = t.id AND c.chave_id = t.chave_id
  WHERE t.empresa_id = p_empresa_id AND t.status = 'ativo' AND t.bloqueado_em IS NULL
    AND t.id = split_part(v_valor, ':', 1)::uuid
    AND c.sessao_id = split_part(v_valor, ':', 2)::uuid
    AND c.usuario_id = auth.uid()
    AND c.expira_em > now();
  RETURN v_id;
END;
$$;

-- Exige a prova feita agora para esta operação, uma única vez, e devolve o estado do TEF assinado nela.
-- UP001: o servidor responde com um desafio novo e a tela repete a operação com a prova.
CREATE FUNCTION public.caixa_exigir_prova_interno(p_empresa_id uuid, p_finalidade text, p_alvo uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_valor text := COALESCE(current_setting('ultrapdv.terminal', true), '');
  v_terminal uuid := public.caixa_terminal_atual_interno(p_empresa_id);
  v_tef text;
BEGIN
  IF v_terminal IS NOT NULL THEN
    UPDATE public.terminais_desafios AS d
    SET usado_tx = pg_current_xact_id()
    WHERE d.desafio = split_part(v_valor, ':', 3)
      AND d.empresa_id = p_empresa_id AND d.usuario_id = auth.uid()
      AND d.sessao_id = split_part(v_valor, ':', 2)::uuid AND d.terminal_id = v_terminal
      AND d.finalidade = p_finalidade AND d.alvo IS NOT DISTINCT FROM p_alvo
      AND d.aceito_em > now() - interval '60 seconds'
      AND d.chave_id = (SELECT t.chave_id FROM public.terminais AS t WHERE t.id = v_terminal)
      AND (d.usado_tx IS NULL OR d.usado_tx = pg_current_xact_id())
    RETURNING d.tef_estado INTO v_tef;
    IF FOUND THEN
      RETURN v_tef;
    END IF;
  END IF;
  RAISE EXCEPTION USING ERRCODE = 'UP001',
    MESSAGE = 'Este computador precisa se identificar para continuar. Confira se o UltraPDV Connector está aberto e tente de novo.';
END;
$$;

CREATE OR REPLACE FUNCTION public.caixa_exigir_operador_interno(p_caixa_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_caixa public.caixas%ROWTYPE;
  v_terminal uuid;
BEGIN
  SELECT * INTO v_caixa FROM public.caixas WHERE id = p_caixa_id;
  IF NOT v_caixa.por_terminal OR public.caixa_tem_evento_recente_interno(p_caixa_id, 'intervencao') THEN
    RETURN;
  END IF;
  IF v_caixa.usuario_abertura_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Este caixa é de outro operador.';
  END IF;
  v_terminal := public.caixa_terminal_atual_interno(v_caixa.empresa_id);
  IF v_terminal IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'UP001',
      MESSAGE = 'Este computador precisa se identificar para continuar. Confira se o UltraPDV Connector está aberto e tente de novo.';
  END IF;
  IF v_caixa.terminal_id IS DISTINCT FROM v_terminal THEN
    RAISE EXCEPTION 'Este caixa é de outro terminal. Use o computador em que ele foi aberto.';
  END IF;
END;
$$;

-- Sangria, suprimento e reabertura. A intervenção do administrador dispensa a prova: já tem nome e motivo.
CREATE FUNCTION public.caixa_exigir_prova_operacao_interno(p_caixa_id uuid, p_finalidade text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_empresa uuid;
BEGIN
  SELECT empresa_id INTO v_empresa FROM public.caixas WHERE id = p_caixa_id AND por_terminal;
  IF FOUND AND NOT public.caixa_tem_evento_recente_interno(p_caixa_id, 'intervencao') THEN
    PERFORM public.caixa_exigir_prova_interno(v_empresa, p_finalidade, p_caixa_id);
  END IF;
END;
$$;

-- Fechamento: sem prova assinada ou sem TEF livre, só com a justificativa do administrador.
CREATE OR REPLACE FUNCTION public.caixa_exigir_sem_pendencia_interno(p_caixa_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_empresa uuid;
  v_tef text;
BEGIN
  SELECT empresa_id INTO v_empresa FROM public.caixas WHERE id = p_caixa_id AND por_terminal;
  IF NOT FOUND OR public.caixa_tem_evento_recente_interno(p_caixa_id, 'fechamento_excepcional') THEN
    RETURN;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.cobrancas_pix AS p
    WHERE p.empresa_id = v_empresa AND p.caixa_id = p_caixa_id AND p.venda_id IS NULL
      AND (
        p.status IN ('paga', 'confirmado_manual', 'divergencia_valor')
        OR (p.status = 'pendente' AND p.expira_em > now())
      )
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'UP002',
      MESSAGE = 'Há cobrança PIX pendente neste caixa. Conclua ou cancele a cobrança antes de fechar.';
  END IF;
  v_tef := public.caixa_exigir_prova_interno(v_empresa, 'fechar', p_caixa_id);
  IF v_tef IS DISTINCT FROM 'livre' THEN
    RAISE EXCEPTION USING ERRCODE = 'UP002', MESSAGE = CASE v_tef
      WHEN 'ocupado' THEN 'A maquininha está em uso neste terminal. Conclua a operação antes de fechar o caixa.'
      WHEN 'pendente' THEN 'Há transação na maquininha sem conclusão ou sem venda neste terminal. Resolva no TEF antes de fechar o caixa.'
      ELSE 'As transações da maquininha deste computador não puderam ser lidas. Acione o suporte antes de fechar o caixa.'
    END;
  END IF;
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
      ('rpc_abrir_caixa',
'    IF v_terminal IS NULL THEN
      RAISE EXCEPTION ''Este computador ainda não é um terminal ativo. Autorize em Configurações > Terminais.'';
    END IF;',
'    IF v_terminal IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = ''UP001'',
        MESSAGE = ''Este computador não está pareado ou ainda não se identificou. O administrador faz o pareamento em Configurações > Terminais.'';
    END IF;
    PERFORM public.caixa_exigir_prova_interno(v_empresa_id, ''abrir'', NULL);'),
      ('rpc_movimentar_caixa',
'  PERFORM public.caixa_exigir_operador_interno(v_caixa.id);',
'  PERFORM public.caixa_exigir_operador_interno(v_caixa.id);
  PERFORM public.caixa_exigir_prova_operacao_interno(v_caixa.id, ''movimentar'');'),
      ('caixa_exigir_reabertura_interno',
'  PERFORM public.caixa_exigir_operador_interno(p_caixa_id);',
'  PERFORM public.caixa_exigir_operador_interno(p_caixa_id);
  PERFORM public.caixa_exigir_prova_operacao_interno(p_caixa_id, ''reabrir'');'),
      ('srv_definir_caixa_por_terminal',
'  INSERT INTO public.caixa_configuracoes (empresa_id, caixa_por_terminal, updated_at)',
'  IF p_ativo AND NOT EXISTS (
    SELECT 1 FROM public.terminais WHERE empresa_id = v_empresa AND chave_id IS NOT NULL AND bloqueado_em IS NULL
  ) THEN
    RAISE EXCEPTION ''Pareie ao menos um computador em Configurações > Terminais antes de ligar esta opção.'';
  END IF;
  INSERT INTO public.caixa_configuracoes (empresa_id, caixa_por_terminal, updated_at)'),
      -- Desativar descarta a chave: reativar não devolve credencial nenhuma.
      ('srv_desativar_terminal',
'credencial_versao = credencial_versao + 1, updated_at = now()',
'credencial_versao = credencial_versao + 1, updated_at = now(),
      chave_id = NULL, chave_publica = NULL, chave_protecao = NULL, elo = NULL,
      pareado_por = NULL, pareado_em = NULL, bloqueado_em = NULL'),
      -- O terminal passa a valer só com a chave do computador novo, se ele já foi pareado.
      ('srv_substituir_computador_terminal',
'      credencial_versao = credencial_versao + 1,
      updated_at = now()',
'      credencial_versao = credencial_versao + 1,
      chave_id = v_novo.chave_id, chave_publica = v_novo.chave_publica, chave_protecao = v_novo.chave_protecao,
      elo = v_novo.elo, pareado_por = v_novo.pareado_por, pareado_em = v_novo.pareado_em,
      bloqueado_em = v_novo.bloqueado_em,
      updated_at = now()')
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

-- Gravava o terminal só com o número da versão, sem prova. rpc_abrir_caixa já grava o terminal comprovado.
DROP FUNCTION public.srv_abrir_caixa_terminal(uuid, uuid, integer, numeric, text);

-- ---------------------------------------------------------------------------
-- Cadastro e identificação
-- ---------------------------------------------------------------------------
-- Quem chama já obteve a trava da empresa.
CREATE FUNCTION public.terminais_cadastrar_interno(
  p_empresa_id uuid, p_usuario_id uuid, p_dispositivo_id uuid, p_usa_conector boolean, p_ativo boolean
)
RETURNS public.terminais
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_t public.terminais%ROWTYPE;
  v_numero integer;
  v_nome text;
BEGIN
  SELECT COALESCE(max(numero), 0) + 1 INTO v_numero FROM public.terminais WHERE empresa_id = p_empresa_id;
  -- Aproveita o nome dado no pareamento do TEF, se houver. Nada é gravado lá.
  SELECT NULLIF(btrim(m.nome), '') INTO v_nome
  FROM public.tef_motor_terminais AS m
  WHERE m.empresa_id = p_empresa_id AND m.dispositivo_id = p_dispositivo_id AND m.revogado_em IS NULL
  ORDER BY m.updated_at DESC
  LIMIT 1;
  v_nome := COALESCE(v_nome, 'Terminal ' || v_numero);
  WHILE EXISTS (
    SELECT 1 FROM public.terminais
    WHERE empresa_id = p_empresa_id AND status <> 'desativado' AND lower(nome) = lower(v_nome)
  ) LOOP
    v_numero := v_numero + 1;
    v_nome := 'Terminal ' || v_numero;
  END LOOP;

  INSERT INTO public.terminais (
    empresa_id, numero, nome, status, dispositivo_id, usa_conector, criado_por, autorizado_por, autorizado_em
  )
  VALUES (
    p_empresa_id, v_numero, v_nome, CASE WHEN p_ativo THEN 'ativo' ELSE 'pendente' END, p_dispositivo_id,
    COALESCE(p_usa_conector, false), p_usuario_id,
    CASE WHEN p_ativo THEN p_usuario_id END, CASE WHEN p_ativo THEN now() END
  )
  RETURNING * INTO v_t;
  PERFORM public.terminais_evento_interno(
    p_empresa_id, v_t.id, 'criado', p_usuario_id,
    jsonb_build_object('nome', v_nome, 'status', v_t.status, 'conector', v_t.usa_conector)
  );
  RETURN v_t;
END;
$$;

-- Só informa: o identificador do computador não é segredo e aqui não há assinatura.
-- Nunca autoriza, nunca emite credencial e nunca troca o computador de um terminal.
-- p_terminal_id, p_credencial_versao e p_gestor continuam na assinatura por compatibilidade e são ignorados.
CREATE OR REPLACE FUNCTION public.srv_identificar_terminal(
  p_usuario_id uuid,
  p_sessao_id uuid,
  p_login_em timestamptz,
  p_terminal_id uuid,
  p_credencial_versao integer,
  p_dispositivo_id uuid,
  p_usa_conector boolean,
  p_cadastrar boolean,
  p_gestor boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_empresa uuid;
  v_t public.terminais%ROWTYPE;
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  v_empresa := public.caixa_empresa_ativa_usuario();
  IF p_sessao_id IS NULL THEN
    RAISE EXCEPTION 'Sessão não identificada.';
  END IF;

  SELECT * INTO v_t FROM public.terminais
  WHERE empresa_id = v_empresa AND dispositivo_id = p_dispositivo_id;

  IF v_t.id IS NULL AND COALESCE(p_cadastrar, false) AND p_dispositivo_id IS NOT NULL THEN
    PERFORM public.terminais_travar_empresa_interno(v_empresa);
    SELECT * INTO v_t FROM public.terminais
    WHERE empresa_id = v_empresa AND dispositivo_id = p_dispositivo_id;
    -- O limite evita encher a lista de pedidos.
    IF v_t.id IS NULL AND (
      SELECT count(*) FROM public.terminais WHERE empresa_id = v_empresa AND status = 'pendente'
    ) < 20 THEN
      v_t := public.terminais_cadastrar_interno(v_empresa, p_usuario_id, p_dispositivo_id, p_usa_conector, false);
    END IF;
  END IF;

  IF v_t.id IS NOT NULL THEN
    UPDATE public.terminais
    SET ultimo_acesso_em = now(), usa_conector = usa_conector OR COALESCE(p_usa_conector, false)
    WHERE id = v_t.id;
  END IF;

  -- Uma sessão encerrada não volta a ser usada; por isso o logout permanece.
  INSERT INTO public.terminais_acessos AS a (empresa_id, usuario_id, sessao_id, terminal_id, login_em)
  VALUES (v_empresa, p_usuario_id, p_sessao_id, v_t.id, LEAST(COALESCE(p_login_em, now()), now()))
  ON CONFLICT (empresa_id, sessao_id) DO UPDATE
  SET ultimo_acesso_em = now(), terminal_id = COALESCE(EXCLUDED.terminal_id, a.terminal_id)
  WHERE a.usuario_id = EXCLUDED.usuario_id;

  IF v_t.id IS NULL THEN
    RETURN jsonb_build_object('estado', 'nao_identificado');
  END IF;
  RETURN jsonb_build_object(
    'estado', v_t.status, 'terminal_id', v_t.id, 'nome', v_t.nome,
    'pareado', v_t.chave_id IS NOT NULL, 'bloqueado', v_t.bloqueado_em IS NOT NULL,
    'por_terminal', public.caixa_por_terminal_interno(v_empresa)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.srv_registrar_logout_terminal(p_usuario_id uuid, p_sessao_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path TO ''
AS $$
  DELETE FROM public.terminais_credenciais WHERE sessao_id = p_sessao_id AND usuario_id = p_usuario_id;
  UPDATE public.terminais_acessos
  SET logout_em = now(), ultimo_acesso_em = now()
  WHERE sessao_id = p_sessao_id AND usuario_id = p_usuario_id AND logout_em IS NULL;
$$;

-- ---------------------------------------------------------------------------
-- Desafio, prova e pareamento
-- ---------------------------------------------------------------------------
-- p_desafio é sorteado pelo servidor. p_terminal_id vem da credencial; p_dispositivo_id, do navegador:
-- os dois só escolhem de qual terminal se pede a prova, e a assinatura precisa confirmar.
CREATE FUNCTION public.srv_criar_desafio_terminal(
  p_usuario_id uuid, p_sessao_id uuid, p_desafio text, p_finalidade text, p_alvo uuid, p_origem text,
  p_terminal_id uuid, p_dispositivo_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_empresa uuid;
  v_t public.terminais%ROWTYPE;
  v_janela integer := 0;
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  v_empresa := public.caixa_empresa_ativa_usuario();
  IF p_sessao_id IS NULL THEN
    RAISE EXCEPTION 'Sessão não identificada.';
  END IF;

  IF p_finalidade = 'parear' THEN
    IF NOT public.eh_admin_empresa(v_empresa) THEN
      RAISE EXCEPTION 'Somente o administrador da empresa pode parear computadores.';
    END IF;
  ELSE
    SELECT * INTO v_t FROM public.terminais
    WHERE empresa_id = v_empresa
      AND CASE WHEN p_terminal_id IS NULL THEN dispositivo_id = p_dispositivo_id ELSE id = p_terminal_id END;
    IF v_t.chave_id IS NULL THEN
      RETURN jsonb_build_object('estado', 'nao_pareado');
    ELSIF v_t.bloqueado_em IS NOT NULL THEN
      RETURN jsonb_build_object('estado', 'bloqueado');
    END IF;
    IF p_finalidade = 'fechar' THEN
      SELECT LEAST(ceil(extract(epoch FROM now() - aberto_em)) + 120, 31536000)::integer INTO v_janela
      FROM public.caixas WHERE empresa_id = v_empresa AND id = p_alvo;
      v_janela := COALESCE(v_janela, 0);
    END IF;
  END IF;

  DELETE FROM public.terminais_desafios WHERE empresa_id = v_empresa AND expira_em < now() - interval '1 day';
  IF (
    SELECT count(*) FROM public.terminais_desafios
    WHERE empresa_id = v_empresa AND expira_em > now() AND sessao_id = p_sessao_id AND aceito_em IS NULL
  ) >= 30 THEN
    RAISE EXCEPTION 'Muitos pedidos de identificação ao mesmo tempo. Aguarde um minuto e tente de novo.';
  END IF;

  INSERT INTO public.terminais_desafios (
    desafio, empresa_id, usuario_id, sessao_id, terminal_id, finalidade, alvo, origem, chave_id, elo,
    janela_segundos, expira_em
  )
  VALUES (
    p_desafio, v_empresa, p_usuario_id, p_sessao_id, v_t.id, p_finalidade, p_alvo, p_origem, v_t.chave_id, v_t.elo,
    v_janela, now() + interval '60 seconds'
  );
  RETURN jsonb_build_object(
    'estado', 'ok', 'chave_id', v_t.chave_id, 'referencia', v_t.elo, 'janela_segundos', v_janela
  );
END;
$$;

-- Por terminal, 15 minutos: a página renova antes. No caixa tradicional a credencial só informa o terminal.
CREATE FUNCTION public.terminais_credenciar_interno(
  p_empresa_id uuid, p_terminal_id uuid, p_usuario_id uuid, p_sessao_id uuid, p_chave_id text
)
RETURNS timestamptz
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  DELETE FROM public.terminais_credenciais WHERE empresa_id = p_empresa_id AND expira_em < now() - interval '1 day';
  INSERT INTO public.terminais_credenciais AS c (
    terminal_id, sessao_id, empresa_id, usuario_id, chave_id, provado_em, expira_em
  )
  VALUES (
    p_terminal_id, p_sessao_id, p_empresa_id, p_usuario_id, p_chave_id, now(),
    now() + CASE WHEN public.caixa_por_terminal_interno(p_empresa_id) THEN interval '15 minutes' ELSE interval '12 hours' END
  )
  ON CONFLICT (terminal_id, sessao_id) DO UPDATE
  SET usuario_id = EXCLUDED.usuario_id, chave_id = EXCLUDED.chave_id,
      provado_em = EXCLUDED.provado_em, expira_em = EXCLUDED.expira_em
  RETURNING c.expira_em;
$$;

-- Chame só depois de conferir a assinatura com a chave pública do terminal.
-- p_elo_anterior é o resumo do segredo revelado na prova, ou nulo se o computador não o conhecia.
CREATE FUNCTION public.srv_aceitar_prova_terminal(
  p_usuario_id uuid, p_sessao_id uuid, p_desafio text, p_elo_anterior text, p_elo_novo text, p_tef_estado text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_empresa uuid;
  v_d public.terminais_desafios%ROWTYPE;
  v_t public.terminais%ROWTYPE;
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  v_empresa := public.caixa_empresa_ativa_usuario();
  SELECT * INTO v_d FROM public.terminais_desafios
  WHERE desafio = p_desafio AND empresa_id = v_empresa AND usuario_id = p_usuario_id
    AND sessao_id = p_sessao_id AND terminal_id IS NOT NULL;
  SELECT * INTO v_t FROM public.terminais WHERE id = v_d.terminal_id FOR UPDATE;
  -- Uso único: a marcação só acontece uma vez, mesmo com respostas simultâneas.
  UPDATE public.terminais_desafios SET aceito_em = now(), tef_estado = p_tef_estado
  WHERE desafio = v_d.desafio AND aceito_em IS NULL AND expira_em > now()
    AND v_t.status = 'ativo' AND v_t.bloqueado_em IS NULL AND v_t.chave_id = v_d.chave_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'UP001',
      MESSAGE = 'A identificação deste computador expirou ou já foi usada. Tente de novo.';
  END IF;

  IF p_elo_anterior IS DISTINCT FROM v_d.elo THEN
    -- O desafio fica encerrado e não autoriza nada: o terminal bloqueado não tem credencial válida.
    UPDATE public.terminais SET bloqueado_em = now(), updated_at = now() WHERE id = v_t.id;
    PERFORM public.terminais_evento_interno(
      v_empresa, v_t.id, 'clonagem_suspeita', p_usuario_id,
      jsonb_build_object('chave_id', v_t.chave_id, 'protecao', v_t.chave_protecao)
    );
    RETURN jsonb_build_object('estado', 'bloqueado');
  END IF;

  UPDATE public.terminais SET elo = p_elo_novo, ultimo_acesso_em = now() WHERE id = v_t.id;
  RETURN jsonb_build_object(
    'estado', 'ok', 'terminal_id', v_t.id,
    'expira_em', public.terminais_credenciar_interno(v_empresa, v_t.id, p_usuario_id, p_sessao_id, v_t.chave_id)
  );
END;
$$;

-- Chame só depois de conferir a assinatura com a própria chave apresentada.
CREATE FUNCTION public.srv_parear_terminal(
  p_usuario_id uuid, p_sessao_id uuid, p_desafio text, p_dispositivo_id uuid,
  p_chave_id text, p_chave_publica text, p_protecao text, p_elo text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_empresa uuid;
  v_t public.terminais%ROWTYPE;
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  v_empresa := public.caixa_empresa_ativa_usuario();
  IF NOT public.eh_admin_empresa(v_empresa) THEN
    RAISE EXCEPTION 'Somente o administrador da empresa pode parear computadores.';
  END IF;
  PERFORM public.terminais_travar_empresa_interno(v_empresa);
  UPDATE public.terminais_desafios SET aceito_em = now()
  WHERE desafio = p_desafio AND empresa_id = v_empresa AND usuario_id = p_usuario_id AND sessao_id = p_sessao_id
    AND finalidade = 'parear' AND aceito_em IS NULL AND expira_em > now();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'O pareamento expirou ou já foi usado. Tente de novo.';
  END IF;

  SELECT * INTO v_t FROM public.terminais
  WHERE empresa_id = v_empresa AND dispositivo_id = p_dispositivo_id FOR UPDATE;
  IF v_t.status = 'desativado' THEN
    RAISE EXCEPTION 'O terminal "%" está desativado. Reative antes de parear.', v_t.nome;
  END IF;
  IF v_t.id IS NULL THEN
    v_t := public.terminais_cadastrar_interno(v_empresa, p_usuario_id, p_dispositivo_id, true, true);
  ELSIF v_t.status = 'pendente' THEN
    PERFORM public.terminais_evento_interno(v_empresa, v_t.id, 'autorizado', p_usuario_id);
  END IF;

  UPDATE public.terminais
  SET status = 'ativo', usa_conector = true,
      autorizado_por = COALESCE(autorizado_por, p_usuario_id), autorizado_em = COALESCE(autorizado_em, now()),
      chave_id = p_chave_id, chave_publica = p_chave_publica, chave_protecao = p_protecao, elo = p_elo,
      pareado_por = p_usuario_id, pareado_em = now(), bloqueado_em = NULL,
      credencial_versao = credencial_versao + 1, ultimo_acesso_em = now(), updated_at = now()
  WHERE id = v_t.id;
  PERFORM public.terminais_evento_interno(
    v_empresa, v_t.id, 'pareado', p_usuario_id,
    jsonb_build_object(
      'protecao', p_protecao, 'chave_id', p_chave_id, 'chave_anterior', v_t.chave_id,
      'estava_bloqueado', v_t.bloqueado_em IS NOT NULL
    )
  );
  RETURN jsonb_build_object(
    'terminal_id', v_t.id, 'nome', v_t.nome,
    'expira_em', public.terminais_credenciar_interno(v_empresa, v_t.id, p_usuario_id, p_sessao_id, p_chave_id)
  );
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
        'caixa_exigir_prova_interno', 'caixa_exigir_prova_operacao_interno', 'terminais_cadastrar_interno',
        'terminais_credenciar_interno', 'srv_criar_desafio_terminal', 'srv_aceitar_prova_terminal',
        'srv_parear_terminal'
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
