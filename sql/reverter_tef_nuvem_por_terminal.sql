-- Desfaz a migration 20261229100000, só enquanto ninguém usou o TEF pela nuvem.
-- NÃO é migration e não roda sozinho: exige autorização do responsável.
-- Normalmente é desnecessário: o código anterior convive com a migration. Volte o site ANTES de rodar.
-- Com qualquer cobrança, ordem ou empresa no modo nuvem, este script para e nada muda.
-- Depois, retire a versão do histórico: supabase migration repair --status reverted 20261229100000

BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  LOCK TABLE public.tef_motor_operacoes, public.tef_motor_ordens, public.tef_motor_empresas IN ACCESS EXCLUSIVE MODE;
  IF EXISTS (SELECT 1 FROM public.tef_motor_operacoes) OR EXISTS (SELECT 1 FROM public.tef_motor_ordens)
    OR EXISTS (SELECT 1 FROM public.tef_motor_empresas WHERE transporte <> 'local') THEN
    RAISE EXCEPTION 'O TEF pela nuvem já foi usado. Mantenha a migration: os registros são prova financeira.';
  END IF;
END;
$$;

DROP TRIGGER trg_tef_motor_operacoes_conferir_vinculo ON public.tef_motor_operacoes;
DROP FUNCTION public.tef_motor_operacoes_conferir_vinculo();
DROP FUNCTION public.srv_tef_abrir_operacao(uuid, uuid, uuid, text, uuid, uuid, text, text, integer, integer, text, uuid, integer, jsonb);
DROP FUNCTION public.srv_tef_abrir_ordem(uuid, uuid, text, text, text, uuid, uuid, text);
DROP FUNCTION public.srv_tef_definir_transporte(uuid, text);
DROP FUNCTION public.srv_tef_liberar_ponto(uuid, uuid, text);
DROP FUNCTION public.srv_tef_resolver_operacao(uuid, uuid, text);
DROP FUNCTION public.srv_tef_salvar_ponto(uuid, uuid, text, text);
DROP FUNCTION public.tef_concluir_ordem(uuid, uuid, text, jsonb);
DROP FUNCTION public.tef_exigir_admin_interno(uuid);
DROP FUNCTION public.tef_operacao_em_aberto_interno(uuid, uuid, text);
DROP FUNCTION public.tef_registrar_situacao(uuid, text, uuid, uuid, text, text);
DROP FUNCTION public.tef_terminal_da_chave_interno(uuid, text, uuid);

ALTER TABLE public.tef_motor_operacoes
  DROP CONSTRAINT tef_motor_operacoes_caixa_terminal_fkey,
  DROP CONSTRAINT tef_motor_operacoes_resolvida_check;
DROP INDEX public.ux_tef_motor_operacoes_aberta_terminal, public.ux_tef_motor_operacoes_pagamento_venda,
  public.ux_tef_motor_operacoes_desafio, public.ix_tef_motor_operacoes_caixa_pendente;
ALTER TABLE public.tef_motor_operacoes
  DROP COLUMN caixa_terminal_id, DROP COLUMN caixa_id, DROP COLUMN sessao_id, DROP COLUMN ponto_id,
  DROP COLUMN dispositivo_id, DROP COLUMN chave_id, DROP COLUMN chave_publica, DROP COLUMN cancelada_em,
  DROP COLUMN vinculo_comprovado_em, DROP COLUMN resolvida_em, DROP COLUMN resolvida_por, DROP COLUMN resolvida_motivo;
DROP TABLE public.tef_motor_ordens, public.tef_motor_pontos;

CREATE UNIQUE INDEX ux_tef_motor_operacoes_aberta_terminal ON public.tef_motor_operacoes USING btree (empresa_id, terminal_id) WHERE (status = ANY (ARRAY['autorizada'::text, 'desconhecida'::text]));
CREATE UNIQUE INDEX ux_tef_motor_operacoes_pagamento_venda ON public.tef_motor_operacoes USING btree (empresa_id, venda_idempotency_key, pagamento_ordem) WHERE (status = ANY (ARRAY['autorizada'::text, 'desconhecida'::text, 'confirmada'::text, 'vinculada'::text]));

CREATE OR REPLACE FUNCTION public.caixa_exigir_sem_pendencia_interno(p_caixa_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.tef_motor_abrir_operacao(p_id uuid, p_empresa_id uuid, p_terminal_id uuid, p_usuario_id uuid, p_ambiente text, p_modalidade text, p_valor_centavos integer, p_parcelas integer, p_desafio text, p_venda_idempotency_key uuid, p_pagamento_ordem integer, p_dados_retomada jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_indice text;
BEGIN
  PERFORM 1
  FROM public.tef_motor_terminais t
  WHERE t.empresa_id = p_empresa_id
    AND t.terminal_id = p_terminal_id
    AND t.chave_publica IS NOT NULL
    AND t.revogado_em IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'terminal_indisponivel';
  END IF;

  INSERT INTO public.tef_motor_operacoes (
    id, empresa_id, terminal_id, usuario_id, ambiente, modalidade, valor_centavos, parcelas,
    chave, desafio, venda_idempotency_key, pagamento_ordem, dados_retomada
  )
  VALUES (
    p_id, p_empresa_id, p_terminal_id, p_usuario_id, p_ambiente, p_modalidade, p_valor_centavos, p_parcelas,
    p_id::text || ':' || p_modalidade || ':' || p_valor_centavos::text, p_desafio, p_venda_idempotency_key,
    p_pagamento_ordem, p_dados_retomada
  );
  RETURN 'aberta';
EXCEPTION
  WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_indice = CONSTRAINT_NAME;
    IF v_indice = 'ux_tef_motor_operacoes_aberta_terminal' THEN
      RETURN 'terminal_ocupado';
    ELSIF v_indice = 'ux_tef_motor_operacoes_pagamento_venda' THEN
      RETURN 'pagamento_ja_cobrado';
    END IF;
    RAISE;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.tef_motor_registrar_resultado(p_empresa_id uuid, p_operacao_id uuid, p_status text, p_resultado jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_status text;
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('confirmada', 'nao_efetivada', 'expirada', 'desconhecida') OR p_resultado IS NULL THEN
    RAISE EXCEPTION 'Resultado TEF inválido.';
  END IF;

  SELECT o.status INTO v_status
  FROM public.tef_motor_operacoes o
  WHERE o.empresa_id = p_empresa_id AND o.id = p_operacao_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Operação TEF não encontrada nesta empresa.';
  END IF;

  IF v_status = p_status AND v_status <> 'desconhecida' THEN
    RETURN v_status;
  END IF;
  IF v_status = 'vinculada' AND p_status = 'confirmada' THEN
    RETURN v_status;
  END IF;
  IF v_status NOT IN ('autorizada', 'desconhecida') THEN
    RETURN 'conflito';
  END IF;
  -- Já houve journal neste caixa; a ausência posterior não prova que nada foi cobrado.
  IF v_status = 'desconhecida' AND p_status = 'expirada' THEN
    RETURN 'conflito';
  END IF;

  UPDATE public.tef_motor_operacoes
  SET
    status = p_status,
    resultado = p_resultado,
    resultado_em = now(),
    dados_retomada = CASE WHEN p_status IN ('nao_efetivada', 'expirada') THEN NULL ELSE dados_retomada END,
    updated_at = now()
  WHERE empresa_id = p_empresa_id AND id = p_operacao_id;
  RETURN p_status;
END;
$function$
;

REVOKE ALL ON FUNCTION public.tef_motor_abrir_operacao(uuid, uuid, uuid, uuid, text, text, integer, integer, text, uuid, integer, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tef_motor_abrir_operacao(uuid, uuid, uuid, uuid, text, text, integer, integer, text, uuid, integer, jsonb) TO service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';
