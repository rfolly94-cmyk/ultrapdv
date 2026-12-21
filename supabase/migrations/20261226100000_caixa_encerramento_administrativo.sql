-- Caixas independentes: acaba a intervenção de 30 minutos. O administrador vê
-- tudo, mas não movimenta nem reabre o caixa de outro operador. Resta a ele o
-- encerramento administrativo, no computador do próprio caixa, com motivo e sem
-- transação TEF ou PIX por resolver. O modo tradicional não muda.
-- Não altera caixas, movimentos nem fechamentos existentes.

DO $$
BEGIN
  IF to_regprocedure('public.caixa_gestor_interno(uuid)') IS NULL THEN
    RAISE EXCEPTION 'Aplique antes a migration 20261225100000_caixa_leitura_por_operador.';
  END IF;
END;
$$;

-- Retrato do encerramento: nomes, terminal e valores daquele momento.
ALTER TABLE public.caixa_eventos ADD COLUMN detalhes jsonb;
ALTER TABLE public.caixa_eventos DROP CONSTRAINT caixa_eventos_tipo_check;
-- 'intervencao' fica só para registros antigos: nenhuma função grava mais.
ALTER TABLE public.caixa_eventos ADD CONSTRAINT caixa_eventos_tipo_check CHECK (
  tipo = 'abertura_gaveta'
  OR (tipo IN ('intervencao', 'fechamento_excepcional') AND length(btrim(motivo)) BETWEEN 8 AND 500)
  OR (
    tipo = 'encerramento_administrativo' AND length(btrim(motivo)) BETWEEN 8 AND 500
    AND jsonb_typeof(detalhes) = 'object'
  )
);

-- A marca só existe dentro da transação de srv_iniciar_encerramento_caixa e
-- srv_encerrar_caixa_administrativo. Não há janela de tempo.
CREATE FUNCTION public.caixa_em_encerramento_interno(p_caixa_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT COALESCE(current_setting('ultrapdv.encerramento', true), '') = p_caixa_id::text
    AND EXISTS (
      SELECT 1 FROM public.caixas AS c
      WHERE c.id = p_caixa_id AND public.caixa_gestor_interno(c.empresa_id)
    );
$$;
REVOKE ALL ON FUNCTION public.caixa_em_encerramento_interno(uuid) FROM PUBLIC, anon, authenticated;

-- Só o dono opera. O encerramento dispensa ser o dono, nunca o computador.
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
  IF NOT v_caixa.por_terminal THEN
    RETURN;
  END IF;
  IF v_caixa.usuario_abertura_id IS DISTINCT FROM auth.uid()
    AND NOT public.caixa_em_encerramento_interno(p_caixa_id) THEN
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

CREATE OR REPLACE FUNCTION public.caixa_exigir_prova_operacao_interno(p_caixa_id uuid, p_finalidade text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_empresa uuid;
BEGIN
  SELECT empresa_id INTO v_empresa FROM public.caixas WHERE id = p_caixa_id AND por_terminal;
  IF FOUND THEN
    PERFORM public.caixa_exigir_prova_interno(v_empresa, p_finalidade, p_caixa_id);
  END IF;
END;
$$;

-- Dono: regra de antes, inclusive a justificativa no próprio caixa.
-- Encerramento: sem exceção, e o PIX vencido sem desfecho também impede.
CREATE OR REPLACE FUNCTION public.caixa_exigir_sem_pendencia_interno(p_caixa_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_caixa public.caixas%ROWTYPE;
  v_encerrando boolean := public.caixa_em_encerramento_interno(p_caixa_id);
  v_tef text;
BEGIN
  SELECT * INTO v_caixa FROM public.caixas WHERE id = p_caixa_id AND por_terminal;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF NOT v_encerrando AND v_caixa.usuario_abertura_id = auth.uid()
    AND public.caixa_tem_evento_recente_interno(p_caixa_id, 'fechamento_excepcional') THEN
    RETURN;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.cobrancas_pix AS p
    WHERE p.empresa_id = v_caixa.empresa_id AND p.caixa_id = p_caixa_id AND p.venda_id IS NULL
      AND (
        p.status IN ('paga', 'confirmado_manual', 'divergencia_valor')
        OR (p.status = 'pendente' AND p.expira_em > now())
        OR (v_encerrando AND p.status IN ('pendente', 'aguardando_confirmacao'))
      )
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'UP002',
      MESSAGE = 'Há cobrança PIX pendente neste caixa. Conclua ou cancele a cobrança antes de fechar.';
  END IF;
  -- As transações do computador anterior não aparecem na prova do novo.
  IF v_encerrando AND EXISTS (
    SELECT 1 FROM public.terminais_eventos AS e
    WHERE e.empresa_id = v_caixa.empresa_id AND e.terminal_id = v_caixa.terminal_id
      AND e.tipo IN ('substituido', 'pareado') AND e.created_at > v_caixa.aberto_em
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'UP002',
      MESSAGE = 'O computador deste terminal foi trocado ou pareado de novo com o caixa aberto, e as transações da maquininha não podem ser confirmadas. Só o operador pode fechar este caixa.';
  END IF;
  v_tef := public.caixa_exigir_prova_interno(v_caixa.empresa_id, 'fechar', p_caixa_id);
  IF v_tef IS DISTINCT FROM 'livre' THEN
    RAISE EXCEPTION USING ERRCODE = 'UP002', MESSAGE = CASE v_tef
      WHEN 'ocupado' THEN 'A maquininha está em uso neste terminal. Conclua a operação antes de fechar o caixa.'
      WHEN 'pendente' THEN 'Há transação na maquininha sem conclusão ou sem venda neste terminal. Resolva no TEF antes de fechar o caixa.'
      ELSE 'As transações da maquininha deste computador não puderam ser lidas. Acione o suporte antes de fechar o caixa.'
    END;
  END IF;
END;
$$;

-- Resta só a justificativa para fechar o próprio caixa.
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
    RAISE EXCEPTION 'Só o administrador da empresa pode fechar com justificativa.';
  END IF;
  IF p_tipo IS DISTINCT FROM 'fechamento_excepcional' THEN
    RAISE EXCEPTION 'O administrador não movimenta o caixa de outro operador.';
  END IF;
  IF length(v_motivo) NOT BETWEEN 8 AND 500 THEN
    RAISE EXCEPTION 'Informe o motivo com pelo menos 8 caracteres.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.caixas
    WHERE empresa_id = v_empresa AND id = p_caixa_id AND por_terminal AND status = 'aberto'
      AND usuario_abertura_id = p_usuario_id
  ) THEN
    RAISE EXCEPTION 'A justificativa vale só para o seu próprio caixa aberto.';
  END IF;
  INSERT INTO public.caixa_eventos (empresa_id, caixa_id, usuario_id, tipo, origem, motivo)
  VALUES (v_empresa, p_caixa_id, p_usuario_id, p_tipo, 'caixa', v_motivo);
END;
$$;

-- Assume o usuário, confere quem pode encerrar o quê e trava o caixa.
CREATE FUNCTION public.caixa_travar_encerramento_interno(p_usuario_id uuid, p_caixa_id uuid)
RETURNS public.caixas
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_empresa uuid;
  v_caixa public.caixas%ROWTYPE;
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  v_empresa := public.caixa_empresa_ativa_usuario();
  IF NOT public.caixa_gestor_interno(v_empresa) THEN
    RAISE EXCEPTION 'Só o administrador da empresa pode encerrar o caixa de outro operador.';
  END IF;
  SELECT * INTO v_caixa FROM public.caixas
  WHERE empresa_id = v_empresa AND id = p_caixa_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Caixa não encontrado.';
  END IF;
  IF NOT v_caixa.por_terminal THEN
    RAISE EXCEPTION 'O encerramento administrativo vale só para caixas independentes. Feche este caixa normalmente.';
  END IF;
  IF v_caixa.status IS DISTINCT FROM 'aberto' THEN
    RAISE EXCEPTION 'Este caixa já está fechado.';
  END IF;
  IF v_caixa.usuario_abertura_id = p_usuario_id THEN
    RAISE EXCEPTION 'Este caixa é seu. Use o fechamento normal.';
  END IF;
  RETURN v_caixa;
END;
$$;
REVOKE ALL ON FUNCTION public.caixa_travar_encerramento_interno(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Conferência para o administrador. Não grava nada.
CREATE FUNCTION public.srv_iniciar_encerramento_caixa(p_usuario_id uuid, p_caixa_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_res jsonb;
BEGIN
  PERFORM public.caixa_travar_encerramento_interno(p_usuario_id, p_caixa_id);
  PERFORM set_config('ultrapdv.encerramento', p_caixa_id::text, true);
  v_res := public.rpc_iniciar_fechamento_caixa(p_caixa_id);
  PERFORM set_config('ultrapdv.encerramento', '', true);
  RETURN v_res;
END;
$$;
REVOKE ALL ON FUNCTION public.srv_iniciar_encerramento_caixa(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.srv_iniciar_encerramento_caixa(uuid, uuid) TO service_role;

-- A senha é conferida pelo servidor antes desta chamada: ela nunca vem ao banco.
CREATE FUNCTION public.srv_encerrar_caixa_administrativo(
  p_usuario_id uuid, p_caixa_id uuid, p_versao_livro text, p_meios jsonb, p_motivo text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_caixa public.caixas%ROWTYPE;
  v_motivo text := btrim(COALESCE(p_motivo, ''));
  v_res jsonb;
BEGIN
  v_caixa := public.caixa_travar_encerramento_interno(p_usuario_id, p_caixa_id);
  IF length(v_motivo) NOT BETWEEN 8 AND 500 THEN
    RAISE EXCEPTION 'Informe o motivo com pelo menos 8 caracteres.';
  END IF;

  -- O mesmo fechamento conferido de sempre: não lança nem altera movimentos.
  PERFORM set_config('ultrapdv.encerramento', p_caixa_id::text, true);
  v_res := public.rpc_confirmar_fechamento_caixa(
    p_caixa_id => p_caixa_id, p_versao_livro => p_versao_livro, p_meios => p_meios,
    p_observacao => left('Encerramento administrativo: ' || v_motivo, 500)
  );
  PERFORM set_config('ultrapdv.encerramento', '', true);

  INSERT INTO public.caixa_eventos (empresa_id, caixa_id, usuario_id, tipo, origem, motivo, detalhes)
  VALUES (
    v_caixa.empresa_id, v_caixa.id, p_usuario_id, 'encerramento_administrativo', 'caixa', v_motivo,
    jsonb_build_object(
      'administrador_id', p_usuario_id,
      'administrador_nome', (SELECT nome FROM public.usuarios WHERE id = p_usuario_id),
      'operador_id', v_caixa.usuario_abertura_id,
      'operador_nome', (SELECT nome FROM public.usuarios WHERE id = v_caixa.usuario_abertura_id),
      'terminal_id', v_caixa.terminal_id,
      'terminal_nome', (SELECT nome FROM public.terminais WHERE id = v_caixa.terminal_id),
      'aberto_em', v_caixa.aberto_em,
      'encerrado_em', v_res -> 'fechado_em',
      'fechamento_id', v_res -> 'fechamento_id',
      'versao', v_res -> 'versao',
      'dinheiro_fisico_esperado', v_res -> 'dinheiro_fisico_esperado',
      'dinheiro_contado', v_res -> 'dinheiro_contado',
      'diferenca', v_res -> 'diferenca',
      'meios', v_res -> 'meios'
    )
  );
  RETURN v_res;
END;
$$;
REVOKE ALL ON FUNCTION public.srv_encerrar_caixa_administrativo(uuid, uuid, text, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.srv_encerrar_caixa_administrativo(uuid, uuid, text, jsonb, text) TO service_role;

-- O retrato traz o esperado: com o caixa reaberto e o fechamento cego ligado,
-- segue a mesma regra dos fechamentos.
ALTER POLICY usuario_visualiza_caixa_eventos ON public.caixa_eventos
  USING (
    public.caixa_registro_visivel(empresa_id, caixa_id)
    AND (detalhes IS NULL OR public.caixa_leitura_direta_permitida(empresa_id, caixa_id))
  );
