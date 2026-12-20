-- Fase 2 dos múltiplos caixas: identificação dos terminais. Aditiva.
-- Não aplicar automaticamente: exige autorização do responsável.
-- Requer a 20261219120000 (servidor_assumir_usuario e srv_abrir_caixa). Independe da 20261219130000.
-- O código anterior continua funcionando. Não altera o motor TEF, não consome licença e não limita vendas.
-- Navegador não lê nem grava estas tabelas: tudo passa pelo servidor, que valida sessão e permissão.

BEGIN;

CREATE TABLE public.terminais (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas (id) ON DELETE CASCADE,
  numero integer NOT NULL,
  nome text NOT NULL,
  status text NOT NULL,
  dispositivo_id uuid NOT NULL,
  usa_conector boolean NOT NULL DEFAULT false,
  credencial_versao integer NOT NULL DEFAULT 1,
  criado_por uuid NOT NULL,
  autorizado_por uuid,
  autorizado_em timestamptz,
  desativado_em timestamptz,
  ultimo_acesso_em timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT terminais_empresa_id_key UNIQUE (empresa_id, id),
  CONSTRAINT terminais_empresa_numero_key UNIQUE (empresa_id, numero),
  CONSTRAINT terminais_empresa_dispositivo_key UNIQUE (empresa_id, dispositivo_id),
  CONSTRAINT terminais_nome_check CHECK (nome = btrim(nome) AND length(nome) BETWEEN 1 AND 60),
  CONSTRAINT terminais_status_check CHECK (status IN ('pendente', 'ativo', 'desativado')),
  CONSTRAINT terminais_autorizacao_check CHECK (status <> 'ativo' OR autorizado_em IS NOT NULL)
);

CREATE UNIQUE INDEX ux_terminais_empresa_nome
  ON public.terminais (empresa_id, lower(nome))
  WHERE status <> 'desativado';

COMMENT ON TABLE public.terminais IS
  'Computadores identificados de cada empresa. Não é licença. O terminal permanece o mesmo quando o computador é substituído.';
COMMENT ON COLUMN public.terminais.dispositivo_id IS
  'Identificador do computador informado pelo Connector ou, sem ele, guardado no navegador.';
COMMENT ON COLUMN public.terminais.credencial_versao IS
  'Aumenta ao desativar ou substituir o computador e invalida a credencial anterior.';

CREATE TABLE public.terminais_acessos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas (id) ON DELETE CASCADE,
  usuario_id uuid NOT NULL,
  sessao_id uuid NOT NULL,
  terminal_id uuid,
  login_em timestamptz NOT NULL,
  ultimo_acesso_em timestamptz NOT NULL DEFAULT now(),
  logout_em timestamptz,
  CONSTRAINT terminais_acessos_sessao_key UNIQUE (empresa_id, sessao_id),
  CONSTRAINT terminais_acessos_terminal_fkey
    FOREIGN KEY (empresa_id, terminal_id) REFERENCES public.terminais (empresa_id, id)
);

CREATE INDEX ix_terminais_acessos_empresa_login ON public.terminais_acessos (empresa_id, login_em DESC);
CREATE INDEX ix_terminais_acessos_terminal ON public.terminais_acessos (empresa_id, terminal_id, ultimo_acesso_em DESC);

COMMENT ON TABLE public.terminais_acessos IS
  'Um registro por login. Atualizar a página ou renovar o token mantém a mesma sessão e não cria outro.';

CREATE TABLE public.terminais_eventos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas (id) ON DELETE CASCADE,
  terminal_id uuid NOT NULL,
  tipo text NOT NULL,
  usuario_id uuid NOT NULL,
  detalhes jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT terminais_eventos_terminal_fkey
    FOREIGN KEY (empresa_id, terminal_id) REFERENCES public.terminais (empresa_id, id),
  CONSTRAINT terminais_eventos_tipo_check CHECK (
    tipo IN ('criado', 'autorizado', 'renomeado', 'desativado', 'reativado', 'substituido', 'computador_atualizado')
  )
);

CREATE INDEX ix_terminais_eventos_terminal ON public.terminais_eventos (empresa_id, terminal_id, created_at DESC);

-- Só registra em qual terminal o caixa foi aberto. Sessão por terminal é da Fase 3.
ALTER TABLE public.caixas ADD COLUMN terminal_id uuid;
ALTER TABLE public.caixas
  ADD CONSTRAINT caixas_terminal_fkey
  FOREIGN KEY (empresa_id, terminal_id) REFERENCES public.terminais (empresa_id, id);
CREATE INDEX ix_caixas_terminal ON public.caixas (empresa_id, terminal_id) WHERE terminal_id IS NOT NULL;

COMMENT ON COLUMN public.caixas.terminal_id IS
  'Terminal em que o caixa foi aberto. Nulo em caixas anteriores à identificação ou abertos em computador não identificado.';

ALTER TABLE public.terminais ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.terminais_acessos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.terminais_eventos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.terminais, public.terminais_acessos, public.terminais_eventos
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.terminais, public.terminais_acessos, public.terminais_eventos TO service_role;

-- ---------------------------------------------------------------------------
-- Auxiliares
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.terminais_travar_empresa_interno(p_empresa_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT pg_advisory_xact_lock(hashtextextended('ultrapdv-terminais:' || p_empresa_id::text, 0));
$$;

CREATE FUNCTION public.terminais_evento_interno(
  p_empresa_id uuid, p_terminal_id uuid, p_tipo text, p_usuario_id uuid, p_detalhes jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path TO ''
AS $$
  INSERT INTO public.terminais_eventos (empresa_id, terminal_id, tipo, usuario_id, detalhes)
  VALUES (p_empresa_id, p_terminal_id, p_tipo, p_usuario_id, COALESCE(p_detalhes, '{}'::jsonb));
$$;

-- ---------------------------------------------------------------------------
-- Identificação e registro do login
-- ---------------------------------------------------------------------------
-- p_terminal_id e p_credencial_versao só chegam de credencial assinada já conferida no servidor.
-- p_gestor: o servidor confirmou a permissão de configurar a empresa.
-- p_cadastrar = false nunca cria terminal; só reconhece e registra o acesso.
CREATE FUNCTION public.srv_identificar_terminal(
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
  v_outro public.terminais%ROWTYPE;
  v_numero integer;
  v_nome text;
  v_base text;
  v_ativo boolean;
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  v_empresa := public.caixa_empresa_ativa_usuario();
  IF p_sessao_id IS NULL THEN
    RAISE EXCEPTION 'Sessão não identificada.';
  END IF;

  IF p_terminal_id IS NOT NULL THEN
    SELECT * INTO v_t FROM public.terminais
    WHERE empresa_id = v_empresa AND id = p_terminal_id AND credencial_versao = p_credencial_versao;
  END IF;

  -- Com credencial válida, só o identificador vindo do Connector substitui o anterior.
  IF p_dispositivo_id IS NOT NULL AND (
    v_t.id IS NULL OR (COALESCE(p_usa_conector, false) AND v_t.dispositivo_id <> p_dispositivo_id)
  ) THEN
    PERFORM public.terminais_travar_empresa_interno(v_empresa);
    SELECT * INTO v_outro FROM public.terminais
    WHERE empresa_id = v_empresa AND dispositivo_id = p_dispositivo_id;

    IF v_t.id IS NULL THEN
      v_t := v_outro;
    ELSIF v_outro.id IS NOT NULL THEN
      -- O mesmo computador já tem cadastro próprio: prevalece o que está ativo.
      IF v_outro.status = 'ativo' THEN
        v_t := v_outro;
      END IF;
    ELSE
      -- Relê com trava: uma substituição simultânea invalida esta credencial.
      UPDATE public.terminais
      SET dispositivo_id = p_dispositivo_id, updated_at = now()
      WHERE id = v_t.id AND credencial_versao = p_credencial_versao;
      IF FOUND THEN
        PERFORM public.terminais_evento_interno(
          v_empresa, v_t.id, 'computador_atualizado', p_usuario_id,
          jsonb_build_object('anterior', v_t.dispositivo_id, 'novo', p_dispositivo_id)
        );
        SELECT * INTO v_t FROM public.terminais WHERE id = v_t.id;
      ELSE
        v_t := NULL;
      END IF;
    END IF;
  END IF;

  IF v_t.id IS NULL AND COALESCE(p_cadastrar, false) AND p_dispositivo_id IS NOT NULL THEN
    -- A trava da empresa já foi obtida acima.
    -- O primeiro computador com Connector entra sem aprovação. Nos demais, só quem administra dispensa a aprovação.
    v_ativo := COALESCE(p_usa_conector, false) AND (
      COALESCE(p_gestor, false)
      OR NOT EXISTS (SELECT 1 FROM public.terminais WHERE empresa_id = v_empresa)
    );
    -- O limite vale só para pedidos pendentes, para não encher a lista.
    IF v_ativo OR (
      SELECT count(*) FROM public.terminais WHERE empresa_id = v_empresa AND status = 'pendente'
    ) < 20 THEN
      SELECT COALESCE(max(numero), 0) + 1 INTO v_numero FROM public.terminais WHERE empresa_id = v_empresa;
      -- Aproveita o nome dado no pareamento do TEF, se houver. Nada é gravado lá.
      SELECT NULLIF(btrim(m.nome), '') INTO v_base
      FROM public.tef_motor_terminais AS m
      WHERE m.empresa_id = v_empresa AND m.dispositivo_id = p_dispositivo_id AND m.revogado_em IS NULL
      ORDER BY m.updated_at DESC
      LIMIT 1;
      v_nome := COALESCE(v_base, 'Terminal ' || v_numero);
      WHILE EXISTS (
        SELECT 1 FROM public.terminais
        WHERE empresa_id = v_empresa AND status <> 'desativado' AND lower(nome) = lower(v_nome)
      ) LOOP
        v_numero := v_numero + 1;
        v_nome := 'Terminal ' || v_numero;
      END LOOP;

      INSERT INTO public.terminais (
        empresa_id, numero, nome, status, dispositivo_id, usa_conector, criado_por, autorizado_por, autorizado_em
      )
      VALUES (
        v_empresa, v_numero, v_nome, CASE WHEN v_ativo THEN 'ativo' ELSE 'pendente' END, p_dispositivo_id,
        COALESCE(p_usa_conector, false), p_usuario_id,
        CASE WHEN v_ativo THEN p_usuario_id END, CASE WHEN v_ativo THEN now() END
      )
      RETURNING * INTO v_t;
      PERFORM public.terminais_evento_interno(
        v_empresa, v_t.id, 'criado', p_usuario_id,
        jsonb_build_object('nome', v_nome, 'status', v_t.status, 'conector', v_t.usa_conector)
      );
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
    'estado', v_t.status, 'terminal_id', v_t.id, 'nome', v_t.nome, 'versao', v_t.credencial_versao
  );
END;
$$;

CREATE FUNCTION public.srv_registrar_logout_terminal(p_usuario_id uuid, p_sessao_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path TO ''
AS $$
  UPDATE public.terminais_acessos
  SET logout_em = now(), ultimo_acesso_em = now()
  WHERE sessao_id = p_sessao_id AND usuario_id = p_usuario_id AND logout_em IS NULL;
$$;

-- ---------------------------------------------------------------------------
-- Gestão. O servidor confere a permissão antes; o banco confere a empresa.
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.terminais_travar_interno(p_usuario_id uuid, p_terminal_id uuid)
RETURNS public.terminais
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
  PERFORM public.terminais_travar_empresa_interno(v_empresa);
  SELECT * INTO v_t FROM public.terminais
  WHERE empresa_id = v_empresa AND id = p_terminal_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Terminal não encontrado.';
  END IF;
  RETURN v_t;
END;
$$;

CREATE FUNCTION public.srv_renomear_terminal(p_usuario_id uuid, p_terminal_id uuid, p_nome text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_t public.terminais%ROWTYPE;
  v_nome text := btrim(COALESCE(p_nome, ''));
BEGIN
  v_t := public.terminais_travar_interno(p_usuario_id, p_terminal_id);
  IF length(v_nome) NOT BETWEEN 1 AND 60 THEN
    RAISE EXCEPTION 'Informe um nome com até 60 caracteres.';
  END IF;
  IF v_nome = v_t.nome THEN
    RETURN;
  END IF;
  IF v_t.status <> 'desativado' AND EXISTS (
    SELECT 1 FROM public.terminais
    WHERE empresa_id = v_t.empresa_id AND id <> v_t.id AND status <> 'desativado' AND lower(nome) = lower(v_nome)
  ) THEN
    RAISE EXCEPTION 'Já existe um terminal com este nome.';
  END IF;
  UPDATE public.terminais SET nome = v_nome, updated_at = now() WHERE id = v_t.id;
  PERFORM public.terminais_evento_interno(
    v_t.empresa_id, v_t.id, 'renomeado', p_usuario_id, jsonb_build_object('anterior', v_t.nome, 'novo', v_nome)
  );
END;
$$;

-- Autoriza um terminal pendente ou reativa um desativado.
CREATE FUNCTION public.srv_ativar_terminal(p_usuario_id uuid, p_terminal_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_t public.terminais%ROWTYPE;
BEGIN
  v_t := public.terminais_travar_interno(p_usuario_id, p_terminal_id);
  IF v_t.status = 'ativo' THEN
    RETURN;
  END IF;
  IF v_t.status = 'desativado' AND EXISTS (
    SELECT 1 FROM public.terminais
    WHERE empresa_id = v_t.empresa_id AND id <> v_t.id AND status <> 'desativado' AND lower(nome) = lower(v_t.nome)
  ) THEN
    RAISE EXCEPTION 'Outro terminal já usa o nome "%". Renomeie um deles antes de reativar.', v_t.nome;
  END IF;
  UPDATE public.terminais
  SET status = 'ativo', autorizado_por = p_usuario_id, autorizado_em = now(), desativado_em = NULL, updated_at = now()
  WHERE id = v_t.id;
  PERFORM public.terminais_evento_interno(
    v_t.empresa_id, v_t.id, CASE WHEN v_t.status = 'pendente' THEN 'autorizado' ELSE 'reativado' END, p_usuario_id
  );
END;
$$;

CREATE FUNCTION public.srv_desativar_terminal(p_usuario_id uuid, p_terminal_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_t public.terminais%ROWTYPE;
BEGIN
  v_t := public.terminais_travar_interno(p_usuario_id, p_terminal_id);
  IF v_t.status = 'desativado' THEN
    RETURN;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.caixas
    WHERE empresa_id = v_t.empresa_id AND status = 'aberto' AND terminal_id = v_t.id
  ) THEN
    RAISE EXCEPTION 'Este terminal está com o caixa aberto. Feche o caixa antes de desativar.';
  END IF;
  -- Caixa aberto sem terminal pode ser deste computador: na dúvida, não desativa.
  IF v_t.status = 'ativo' AND EXISTS (
    SELECT 1 FROM public.caixas
    WHERE empresa_id = v_t.empresa_id AND status = 'aberto' AND terminal_id IS NULL
  ) THEN
    RAISE EXCEPTION 'Há um caixa aberto sem terminal identificado. Feche esse caixa antes de desativar.';
  END IF;
  UPDATE public.terminais
  SET status = 'desativado', desativado_em = now(), credencial_versao = credencial_versao + 1, updated_at = now()
  WHERE id = v_t.id;
  PERFORM public.terminais_evento_interno(
    v_t.empresa_id, v_t.id, 'desativado', p_usuario_id, jsonb_build_object('status_anterior', v_t.status)
  );
END;
$$;

-- O computador cadastrado em p_novo_id assume o terminal p_terminal_id, que mantém nome, número e histórico.
-- Permitido com caixa aberto: é o caso do computador que quebrou durante o expediente.
CREATE FUNCTION public.srv_substituir_computador_terminal(p_usuario_id uuid, p_terminal_id uuid, p_novo_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_t public.terminais%ROWTYPE;
  v_novo public.terminais%ROWTYPE;
BEGIN
  v_t := public.terminais_travar_interno(p_usuario_id, p_terminal_id);
  IF p_novo_id IS NULL OR p_novo_id = p_terminal_id THEN
    RAISE EXCEPTION 'Escolha o novo computador.';
  END IF;
  v_novo := public.terminais_travar_interno(p_usuario_id, p_novo_id);
  IF v_t.status <> 'ativo' THEN
    RAISE EXCEPTION 'Só é possível substituir o computador de um terminal ativo.';
  END IF;
  IF v_novo.status = 'desativado' THEN
    RAISE EXCEPTION 'O novo computador está desativado.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.caixas WHERE empresa_id = v_t.empresa_id AND terminal_id = v_novo.id) THEN
    RAISE EXCEPTION 'O novo computador já tem caixas no próprio histórico e não pode assumir outro terminal.';
  END IF;

  -- O cadastro provisório do novo computador é absorvido: os acessos passam para o terminal que fica.
  UPDATE public.terminais_acessos SET terminal_id = v_t.id
  WHERE empresa_id = v_t.empresa_id AND terminal_id = v_novo.id;
  UPDATE public.terminais_eventos
  SET terminal_id = v_t.id, detalhes = detalhes || jsonb_build_object('cadastro_absorvido', v_novo.nome)
  WHERE empresa_id = v_t.empresa_id AND terminal_id = v_novo.id;
  DELETE FROM public.terminais WHERE id = v_novo.id;

  UPDATE public.terminais
  SET dispositivo_id = v_novo.dispositivo_id,
      usa_conector = v_novo.usa_conector,
      ultimo_acesso_em = GREATEST(v_t.ultimo_acesso_em, v_novo.ultimo_acesso_em),
      credencial_versao = credencial_versao + 1,
      updated_at = now()
  WHERE id = v_t.id;
  PERFORM public.terminais_evento_interno(
    v_t.empresa_id, v_t.id, 'substituido', p_usuario_id,
    jsonb_build_object('anterior', v_t.dispositivo_id, 'novo', v_novo.dispositivo_id, 'cadastro_absorvido', v_novo.nome)
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- Abertura do caixa com o terminal, na mesma transação
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.srv_abrir_caixa_terminal(
  p_usuario_id uuid, p_terminal_id uuid, p_credencial_versao integer, p_saldo_inicial numeric,
  p_observacao text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_empresa uuid;
  v_terminal uuid;
  v_res jsonb;
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  v_empresa := public.caixa_empresa_ativa_usuario();
  -- Mesma linha travada pela desativação: ou o caixa abre antes e a impede, ou ela termina antes.
  SELECT id INTO v_terminal FROM public.terminais
  WHERE empresa_id = v_empresa AND id = p_terminal_id AND credencial_versao = p_credencial_versao
    AND status = 'ativo'
  FOR UPDATE;
  v_res := public.srv_abrir_caixa(p_usuario_id, p_saldo_inicial, p_observacao);
  -- Terminal que deixou de estar ativo não impede a abertura nesta fase: o caixa fica sem terminal.
  IF v_terminal IS NOT NULL THEN
    UPDATE public.caixas SET terminal_id = v_terminal
    WHERE empresa_id = v_empresa AND status = 'aberto' AND terminal_id IS NULL AND usuario_abertura_id = p_usuario_id;
  END IF;
  RETURN v_res;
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
        'terminais_travar_empresa_interno', 'terminais_evento_interno', 'terminais_travar_interno',
        'srv_identificar_terminal', 'srv_registrar_logout_terminal', 'srv_renomear_terminal', 'srv_ativar_terminal',
        'srv_desativar_terminal', 'srv_substituir_computador_terminal', 'srv_abrir_caixa_terminal'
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
