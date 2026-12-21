-- Caixas independentes: o banco passa a restringir a leitura por operador e a
-- exigir administrador na intervenção. Não altera dados nem o modo tradicional.
-- Aplicar DEPOIS de publicar o código desta mudança: o anterior procura caixas
-- abertos de outros operadores (avisos e fechamento cego) com o acesso do usuário.

DO $$
BEGIN
  IF to_regprocedure('public.srv_intervir_caixa(uuid, uuid, text, text)') IS NULL
    OR to_regprocedure('public.caixa_leitura_direta_permitida(uuid, uuid)') IS NULL THEN
    RAISE EXCEPTION 'Aplique antes as migrations 20261219130000 e 20261221100000.';
  END IF;
END;
$$;

-- Mesma regra do sistema para configuracoes.editar_empresa: administrador sempre;
-- gerente por padrão; a permissão personalizada prevalece sobre o padrão.
CREATE FUNCTION public.caixa_gestor_interno(p_empresa_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.usuarios_empresas AS ue
    LEFT JOIN public.usuarios_permissoes_empresas AS p
      ON p.usuario_id = ue.usuario_id AND p.empresa_id = ue.empresa_id
      AND p.modulo = 'configuracoes'
    WHERE ue.usuario_id = auth.uid()
      AND ue.empresa_id = p_empresa_id
      AND ue.ativo = true
      AND CASE
        WHEN lower(btrim(ue.perfil)) = 'administrador' THEN true
        WHEN jsonb_typeof(p.permissoes -> 'editar_empresa') = 'boolean'
          THEN (p.permissoes ->> 'editar_empresa')::boolean
        ELSE lower(btrim(ue.perfil)) = 'gerente'
      END
  );
$$;
REVOKE ALL ON FUNCTION public.caixa_gestor_interno(uuid) FROM PUBLIC, anon, authenticated;

-- Mesma regra de caixaVisivelParaUsuario (lib/caixa/historico.ts).
CREATE FUNCTION public.caixa_visivel_para_usuario(
  p_empresa_id uuid, p_por_terminal boolean, p_usuario_abertura_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT public.tem_acesso_empresa(p_empresa_id)
    AND (
      p_usuario_abertura_id = auth.uid()
      OR (NOT p_por_terminal AND NOT public.caixa_por_terminal_interno(p_empresa_id))
      OR public.caixa_gestor_interno(p_empresa_id)
    );
$$;
REVOKE ALL ON FUNCTION public.caixa_visivel_para_usuario(uuid, boolean, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.caixa_visivel_para_usuario(uuid, boolean, uuid) TO authenticated, service_role;

CREATE FUNCTION public.caixa_registro_visivel(p_empresa_id uuid, p_caixa_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.caixas AS c
    WHERE c.id = p_caixa_id AND c.empresa_id = p_empresa_id
      AND public.caixa_visivel_para_usuario(c.empresa_id, c.por_terminal, c.usuario_abertura_id)
  );
$$;
REVOKE ALL ON FUNCTION public.caixa_registro_visivel(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.caixa_registro_visivel(uuid, uuid) TO authenticated, service_role;

-- Movimentos, fechamentos e meios: a regra do fechamento cego continua igual.
CREATE OR REPLACE FUNCTION public.caixa_leitura_direta_permitida(p_empresa_id uuid, p_caixa_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT public.caixa_registro_visivel(p_empresa_id, p_caixa_id)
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

ALTER POLICY usuario_visualiza_caixas ON public.caixas
  USING (public.caixa_visivel_para_usuario(empresa_id, por_terminal, usuario_abertura_id));
ALTER POLICY usuario_visualiza_caixa_reaberturas ON public.caixa_reaberturas
  USING (public.caixa_registro_visivel(empresa_id, caixa_id));
ALTER POLICY usuario_visualiza_caixa_eventos ON public.caixa_eventos
  USING (public.caixa_registro_visivel(empresa_id, caixa_id));

-- A intervenção vale só enquanto quem a registrou for administrador.
CREATE OR REPLACE FUNCTION public.caixa_tem_evento_recente_interno(p_caixa_id uuid, p_tipo text)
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
      AND public.caixa_gestor_interno(e.empresa_id)
  );
$$;

CREATE OR REPLACE FUNCTION public.srv_intervir_caixa(
  p_usuario_id uuid, p_caixa_id uuid, p_tipo text, p_motivo text
)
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
  IF NOT public.caixa_gestor_interno(v_empresa) THEN
    RAISE EXCEPTION 'Só o administrador da empresa pode intervir no caixa.';
  END IF;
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
