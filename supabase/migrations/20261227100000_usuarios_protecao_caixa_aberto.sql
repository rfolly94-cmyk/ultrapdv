-- Etapa 5.2: usuário com caixa aberto não é desativado nem excluído; a senha de
-- quem tem caixa independente aberto não é redefinida por outra pessoa; toda
-- redefinição fica registrada e derruba os acessos anteriores.
-- Não altera caixas, movimentos, senhas nem vínculos existentes.

DO $$
BEGIN
  IF to_regprocedure('public.caixa_em_encerramento_interno(uuid)') IS NULL THEN
    RAISE EXCEPTION 'Aplique antes a migration 20261226100000_caixa_encerramento_administrativo.';
  END IF;
END;
$$;

-- Registro. Nunca guarda senha.
CREATE TABLE public.usuarios_eventos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  usuario_id uuid NOT NULL,
  usuario_nome text,
  responsavel_id uuid,
  responsavel_nome text,
  tipo text NOT NULL CHECK (tipo IN (
    'senha_redefinida', 'senha_recuperada', 'desativado', 'reativado', 'perfil_alterado', 'vinculo_removido'
  )),
  situacao text NOT NULL DEFAULT 'concluido' CHECK (situacao IN ('pendente', 'concluido', 'falhou')),
  detalhe text,
  created_at timestamptz NOT NULL DEFAULT now(),
  concluido_em timestamptz
);
CREATE INDEX ix_usuarios_eventos_empresa ON public.usuarios_eventos (empresa_id, created_at DESC);
CREATE INDEX ix_usuarios_eventos_pendente ON public.usuarios_eventos (usuario_id) WHERE situacao = 'pendente';
ALTER TABLE public.usuarios_eventos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.usuarios_eventos FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.usuarios_eventos TO authenticated, service_role;
CREATE POLICY administrador_visualiza_usuarios_eventos ON public.usuarios_eventos
  FOR SELECT TO authenticated USING (public.eh_admin_empresa(empresa_id));

-- Login emitido até este instante não vale mais. O token do navegador dura até
-- uma hora depois de a sessão ser apagada, por isso o corte é conferido aqui.
CREATE TABLE public.usuarios_sessoes_corte (
  usuario_id uuid PRIMARY KEY REFERENCES public.usuarios(id) ON DELETE CASCADE,
  em timestamptz NOT NULL
);
ALTER TABLE public.usuarios_sessoes_corte ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.usuarios_sessoes_corte FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.sessao_encerrada()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  -- Sem "iat" (chamada do servidor em nome do usuário) não há token a conferir.
  SELECT EXISTS (
    SELECT 1 FROM public.usuarios_sessoes_corte AS c
    WHERE c.usuario_id = (SELECT auth.uid())
      AND (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'iat')::numeric
        <= floor(extract(epoch FROM c.em))
  );
$$;
REVOKE ALL ON FUNCTION public.sessao_encerrada() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sessao_encerrada() TO authenticated, service_role;

-- Base da RLS: com o login encerrado, nada da empresa é lido nem gravado.
CREATE OR REPLACE FUNCTION public.tem_acesso_empresa(p_empresa_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  select exists (
    select 1
    from public.usuarios_empresas ue
    where ue.usuario_id = (select auth.uid())
      and ue.empresa_id = p_empresa_id
      and ue.ativo = true
  ) and not (select public.sessao_encerrada());
$$;

CREATE OR REPLACE FUNCTION public.eh_admin_empresa(p_empresa_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  select exists (
    select 1
    from public.usuarios_empresas ue
    where ue.usuario_id = (select auth.uid())
      and ue.empresa_id = p_empresa_id
      and ue.ativo = true
      and ue.perfil = 'administrador'
  ) and not (select public.sessao_encerrada());
$$;

-- "Caixa nº 12 (Terminal 3)", para dizer o que impede.
CREATE FUNCTION public.usuario_caixas_abertos_interno(p_usuario_id uuid, p_empresa_id uuid, p_so_independente boolean)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT string_agg(
    'caixa nº ' || c.numero || COALESCE(' (' || t.nome || ')', ''), ', ' ORDER BY c.numero
  )
  FROM public.caixas AS c
  LEFT JOIN public.terminais AS t ON t.id = c.terminal_id
  WHERE c.usuario_abertura_id = p_usuario_id AND c.status = 'aberto'
    AND (p_empresa_id IS NULL OR c.empresa_id = p_empresa_id)
    AND (c.por_terminal OR NOT p_so_independente);
$$;
REVOKE ALL ON FUNCTION public.usuario_caixas_abertos_interno(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;

-- Vale para qualquer caminho, inclusive a chave do servidor.
CREATE FUNCTION public.usuarios_empresas_proteger_caixa()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_caixas text;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.usuario_id = OLD.usuario_id AND NEW.empresa_id = OLD.empresa_id
    AND (NEW.ativo OR NOT OLD.ativo) THEN
    RETURN NEW;
  END IF;
  -- Exclusão da própria empresa em cascata não é barrada aqui.
  IF EXISTS (SELECT 1 FROM public.empresas WHERE id = OLD.empresa_id) THEN
    v_caixas := public.usuario_caixas_abertos_interno(OLD.usuario_id, OLD.empresa_id, false);
    IF v_caixas IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'UP003', MESSAGE =
        'Este usuário está com o ' || v_caixas || ' aberto. Feche o caixa antes de desativar ou remover o acesso.';
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
REVOKE ALL ON FUNCTION public.usuarios_empresas_proteger_caixa() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER usuarios_empresas_proteger_caixa
  BEFORE UPDATE OF ativo, usuario_id, empresa_id OR DELETE ON public.usuarios_empresas
  FOR EACH ROW EXECUTE FUNCTION public.usuarios_empresas_proteger_caixa();

CREATE FUNCTION public.usuarios_proteger_caixa()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_caixas text;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.ativo OR NOT OLD.ativo) THEN
    RETURN NEW;
  END IF;
  v_caixas := public.usuario_caixas_abertos_interno(OLD.id, NULL, false);
  IF v_caixas IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'UP003', MESSAGE =
      'Este usuário está com o ' || v_caixas || ' aberto. Feche o caixa antes de desativar ou excluir.';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
REVOKE ALL ON FUNCTION public.usuarios_proteger_caixa() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER usuarios_proteger_caixa
  BEFORE UPDATE OF ativo OR DELETE ON public.usuarios
  FOR EACH ROW EXECUTE FUNCTION public.usuarios_proteger_caixa();

-- Abertura e desativação ao mesmo tempo: a segunda espera a primeira e a vê.
-- A redefinição de senha em andamento segura a abertura por até 2 minutos.
CREATE FUNCTION public.caixas_conferir_operador()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_ativo boolean;
BEGIN
  IF NEW.status IS DISTINCT FROM 'aberto' OR (TG_OP = 'UPDATE' AND OLD.status = 'aberto') THEN
    RETURN NEW;
  END IF;
  SELECT ativo INTO v_ativo FROM public.usuarios_empresas
  WHERE usuario_id = NEW.usuario_abertura_id AND empresa_id = NEW.empresa_id
  FOR SHARE;
  -- Reabrir caixa compartilhado de quem já saiu continua permitido.
  IF v_ativo IS NOT TRUE AND (TG_OP = 'INSERT' OR NEW.por_terminal) THEN
    RAISE EXCEPTION 'O acesso deste operador à empresa está desativado.';
  END IF;
  IF NEW.por_terminal AND EXISTS (
    SELECT 1 FROM public.usuarios_eventos AS e
    WHERE e.usuario_id = NEW.usuario_abertura_id AND e.situacao = 'pendente'
      AND e.created_at > clock_timestamp() - interval '2 minutes'
  ) THEN
    RAISE EXCEPTION 'A senha deste operador está sendo redefinida. Tente de novo em instantes.';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.caixas_conferir_operador() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER caixas_conferir_operador
  BEFORE INSERT OR UPDATE OF status ON public.caixas
  FOR EACH ROW EXECUTE FUNCTION public.caixas_conferir_operador();

-- Registra qualquer mudança de acesso. Sem responsável quando feita fora do sistema.
CREATE FUNCTION public.usuarios_empresas_registrar_evento()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_tipo text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_tipo := 'vinculo_removido';
  ELSIF OLD.ativo AND NOT NEW.ativo THEN
    v_tipo := 'desativado';
  ELSIF NEW.ativo AND NOT OLD.ativo THEN
    v_tipo := 'reativado';
  ELSIF NEW.perfil IS DISTINCT FROM OLD.perfil THEN
    v_tipo := 'perfil_alterado';
  END IF;
  IF v_tipo IS NULL OR NOT EXISTS (SELECT 1 FROM public.empresas WHERE id = OLD.empresa_id) THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.usuarios_eventos (
    empresa_id, usuario_id, usuario_nome, responsavel_id, responsavel_nome, tipo, detalhe, concluido_em
  ) VALUES (
    OLD.empresa_id, OLD.usuario_id, (SELECT nome FROM public.usuarios WHERE id = OLD.usuario_id),
    auth.uid(), (SELECT nome FROM public.usuarios WHERE id = auth.uid()), v_tipo,
    CASE WHEN TG_OP = 'UPDATE' AND NEW.perfil IS DISTINCT FROM OLD.perfil
      THEN OLD.perfil || ' > ' || NEW.perfil END,
    now()
  );
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.usuarios_empresas_registrar_evento() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER usuarios_empresas_registrar_evento
  AFTER UPDATE OF ativo, perfil OR DELETE ON public.usuarios_empresas
  FOR EACH ROW EXECUTE FUNCTION public.usuarios_empresas_registrar_evento();

-- Assume quem pede, confere usuarios.<ação> e trava o vínculo do usuário afetado.
CREATE FUNCTION public.usuario_administrar_interno(p_usuario_id uuid, p_alvo_id uuid, p_acao text)
RETURNS public.usuarios_empresas
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_empresa uuid;
  v_admin boolean;
  v_alvo public.usuarios_empresas%ROWTYPE;
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  v_empresa := public.caixa_empresa_ativa_usuario();
  v_admin := public.eh_admin_empresa(v_empresa);
  -- Nenhum outro perfil administra usuários por padrão (lib/permissoes/presets.ts).
  IF NOT v_admin AND NOT EXISTS (
    SELECT 1 FROM public.usuarios_permissoes_empresas AS p
    WHERE p.usuario_id = p_usuario_id AND p.empresa_id = v_empresa AND p.modulo = 'usuarios'
      AND p.permissoes -> p_acao = 'true'::jsonb
  ) THEN
    RAISE EXCEPTION 'Você não tem permissão para esta ação.';
  END IF;
  SELECT * INTO v_alvo FROM public.usuarios_empresas
  WHERE empresa_id = v_empresa AND usuario_id = p_alvo_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Recurso não encontrado.';
  END IF;
  IF v_alvo.perfil = 'administrador' AND NOT v_admin THEN
    RAISE EXCEPTION 'Só um administrador altera o acesso de outro administrador.';
  END IF;
  RETURN v_alvo;
END;
$$;
REVOKE ALL ON FUNCTION public.usuario_administrar_interno(uuid, uuid, text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.srv_definir_acesso_usuario(
  p_usuario_id uuid, p_alvo_id uuid, p_perfil text, p_ativo boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_alvo public.usuarios_empresas%ROWTYPE;
BEGIN
  v_alvo := public.usuario_administrar_interno(p_usuario_id, p_alvo_id, 'editar');
  IF p_ativo IS NULL OR p_perfil IS NULL THEN
    RAISE EXCEPTION 'Informe o perfil e a situação do acesso.';
  END IF;
  IF v_alvo.ativo AND NOT p_ativo THEN
    PERFORM public.usuario_administrar_interno(p_usuario_id, p_alvo_id, 'desativar');
  END IF;
  IF p_perfil = 'administrador' AND v_alvo.perfil <> 'administrador'
    AND NOT public.eh_admin_empresa(v_alvo.empresa_id) THEN
    RAISE EXCEPTION 'Só um administrador concede o perfil de administrador.';
  END IF;
  UPDATE public.usuarios_empresas SET perfil = p_perfil, ativo = p_ativo
  WHERE empresa_id = v_alvo.empresa_id AND usuario_id = p_alvo_id;
END;
$$;

CREATE FUNCTION public.usuario_encerrar_sessoes_interno(p_usuario_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
BEGIN
  INSERT INTO public.usuarios_sessoes_corte (usuario_id, em) VALUES (p_usuario_id, clock_timestamp())
  ON CONFLICT (usuario_id) DO UPDATE SET em = EXCLUDED.em;
  DELETE FROM public.terminais_credenciais WHERE usuario_id = p_usuario_id;
  DELETE FROM auth.sessions WHERE user_id = p_usuario_id;
END;
$$;
REVOKE ALL ON FUNCTION public.usuario_encerrar_sessoes_interno(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- 1º passo da redefinição: confere, registra e já derruba os acessos. A senha é
-- trocada pelo servidor no Supabase Auth e nunca passa por aqui.
CREATE FUNCTION public.srv_iniciar_redefinicao_senha(p_usuario_id uuid, p_alvo_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_alvo public.usuarios_empresas%ROWTYPE;
  v_caixas text;
  v_id uuid;
BEGIN
  v_alvo := public.usuario_administrar_interno(p_usuario_id, p_alvo_id, 'editar');
  IF EXISTS (SELECT 1 FROM public.administradores_plataforma WHERE usuario_id = p_alvo_id AND ativo)
    AND p_alvo_id <> p_usuario_id THEN
    RAISE EXCEPTION 'A senha deste usuário não pode ser redefinida por aqui. Ele deve usar "Recuperar senha".';
  END IF;
  IF p_alvo_id <> p_usuario_id AND EXISTS (
    SELECT 1 FROM public.usuarios_empresas
    WHERE usuario_id = p_alvo_id AND empresa_id <> v_alvo.empresa_id AND ativo
  ) THEN
    RAISE EXCEPTION 'Este usuário também acessa outra empresa. Ele mesmo deve trocar a senha em "Recuperar senha".';
  END IF;
  v_caixas := public.usuario_caixas_abertos_interno(p_alvo_id, NULL, true);
  IF v_caixas IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'UP003', MESSAGE =
      'Este usuário está com o ' || v_caixas || ' aberto. Feche o caixa antes de redefinir a senha.';
  END IF;
  INSERT INTO public.usuarios_eventos (
    empresa_id, usuario_id, usuario_nome, responsavel_id, responsavel_nome, tipo, situacao
  ) VALUES (
    v_alvo.empresa_id, p_alvo_id, (SELECT nome FROM public.usuarios WHERE id = p_alvo_id),
    p_usuario_id, (SELECT nome FROM public.usuarios WHERE id = p_usuario_id), 'senha_redefinida', 'pendente'
  ) RETURNING id INTO v_id;
  PERFORM public.usuario_encerrar_sessoes_interno(p_alvo_id);
  RETURN v_id;
END;
$$;

-- 2º passo: fecha o registro e derruba quem entrou com a senha antiga no intervalo.
CREATE FUNCTION public.srv_concluir_redefinicao_senha(p_usuario_id uuid, p_evento_id uuid, p_ok boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_alvo uuid;
BEGIN
  UPDATE public.usuarios_eventos
  SET situacao = CASE WHEN p_ok THEN 'concluido' ELSE 'falhou' END, concluido_em = clock_timestamp()
  WHERE id = p_evento_id AND responsavel_id = p_usuario_id AND situacao = 'pendente'
  RETURNING usuario_id INTO v_alvo;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Redefinição não encontrada.';
  END IF;
  IF p_ok THEN
    PERFORM public.usuario_encerrar_sessoes_interno(v_alvo);
  END IF;
END;
$$;

-- A própria pessoa trocou a senha pelo link do e-mail.
CREATE FUNCTION public.srv_registrar_recuperacao_senha(p_usuario_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
BEGIN
  INSERT INTO public.usuarios_eventos (
    empresa_id, usuario_id, usuario_nome, responsavel_id, responsavel_nome, tipo, concluido_em
  )
  SELECT ue.empresa_id, u.id, u.nome, u.id, u.nome, 'senha_recuperada', now()
  FROM public.usuarios_empresas AS ue JOIN public.usuarios AS u ON u.id = ue.usuario_id
  WHERE ue.usuario_id = p_usuario_id AND ue.ativo;
  IF EXISTS (SELECT 1 FROM public.usuarios WHERE id = p_usuario_id) THEN
    PERFORM public.usuario_encerrar_sessoes_interno(p_usuario_id);
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.srv_definir_acesso_usuario(uuid, uuid, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.srv_iniciar_redefinicao_senha(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.srv_concluir_redefinicao_senha(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.srv_registrar_recuperacao_senha(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.srv_definir_acesso_usuario(uuid, uuid, text, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.srv_iniciar_redefinicao_senha(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.srv_concluir_redefinicao_senha(uuid, uuid, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.srv_registrar_recuperacao_senha(uuid) TO service_role;
