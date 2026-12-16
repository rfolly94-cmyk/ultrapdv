-- Base do TEF com o navegador transportando mensagens assinadas (docs/plano-tef-nuvem.md).
-- Não aplicar automaticamente: exige autorização do responsável.
-- Nenhuma empresa muda de modo: transporte nasce 'local'.
-- A assinatura é conferida no servidor antes destas funções. Elas garantem estado, unicidade e isolamento.
-- Não guarda PAN, PIN, trilha, comprovante nem chave privada.

BEGIN;

ALTER TABLE public.tef_motor_empresas
  ADD COLUMN IF NOT EXISTS transporte text NOT NULL DEFAULT 'local';

ALTER TABLE public.tef_motor_empresas
  DROP CONSTRAINT IF EXISTS tef_motor_empresas_transporte_check;
ALTER TABLE public.tef_motor_empresas
  ADD CONSTRAINT tef_motor_empresas_transporte_check CHECK (transporte IN ('local', 'navegador'));

COMMENT ON COLUMN public.tef_motor_empresas.transporte IS
  'local: o servidor chama o Connector. navegador: o navegador transporta mensagens assinadas.';

ALTER TABLE public.tef_motor_terminais
  ADD COLUMN IF NOT EXISTS chave_id text,
  ADD COLUMN IF NOT EXISTS chave_publica text,
  ADD COLUMN IF NOT EXISTS pareado_por uuid,
  ADD COLUMN IF NOT EXISTS pareado_em timestamptz,
  ADD COLUMN IF NOT EXISTS revogado_em timestamptz;

ALTER TABLE public.tef_motor_terminais
  DROP CONSTRAINT IF EXISTS tef_motor_terminais_chave_check;
ALTER TABLE public.tef_motor_terminais
  ADD CONSTRAINT tef_motor_terminais_chave_check CHECK (
    (chave_id IS NULL AND chave_publica IS NULL)
    OR (chave_id IS NOT NULL AND chave_publica IS NOT NULL AND pareado_em IS NOT NULL)
  );

CREATE UNIQUE INDEX IF NOT EXISTS ux_tef_motor_terminais_chave
  ON public.tef_motor_terminais (chave_id)
  WHERE chave_id IS NOT NULL;

COMMENT ON COLUMN public.tef_motor_terminais.revogado_em IS
  'Impede nova cobrança. A chave permanece para comprovar operações iniciadas antes da revogação.';

CREATE TABLE IF NOT EXISTS public.tef_motor_pareamentos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas (id),
  criado_por uuid NOT NULL,
  codigo_hash text NOT NULL,
  expira_em timestamptz NOT NULL,
  consumido_em timestamptz,
  terminal_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tef_motor_pareamentos_codigo_key UNIQUE (codigo_hash),
  CONSTRAINT tef_motor_pareamentos_codigo_check CHECK (codigo_hash ~ '^[0-9a-f]{64}$')
);

COMMENT ON TABLE public.tef_motor_pareamentos IS
  'Códigos de uso único para parear um caixa. Guarda somente o hash. Não é visível aos usuários.';

CREATE TABLE IF NOT EXISTS public.tef_motor_operacoes (
  id uuid PRIMARY KEY,
  empresa_id uuid NOT NULL REFERENCES public.empresas (id),
  terminal_id uuid NOT NULL,
  usuario_id uuid NOT NULL,
  ambiente text NOT NULL,
  modalidade text NOT NULL,
  valor_centavos integer NOT NULL,
  parcelas smallint NOT NULL DEFAULT 1,
  chave text NOT NULL,
  desafio text NOT NULL,
  venda_idempotency_key uuid NOT NULL,
  pagamento_ordem smallint NOT NULL,
  status text NOT NULL DEFAULT 'autorizada',
  venda_id uuid REFERENCES public.vendas (id) ON DELETE RESTRICT,
  dados_retomada jsonb,
  resultado jsonb,
  resultado_em timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tef_motor_operacoes_terminal_fkey
    FOREIGN KEY (empresa_id, terminal_id) REFERENCES public.tef_motor_terminais (empresa_id, terminal_id),
  CONSTRAINT tef_motor_operacoes_ambiente_check CHECK (ambiente IN ('homologacao', 'producao')),
  CONSTRAINT tef_motor_operacoes_modalidade_check CHECK (modalidade IN ('debito', 'credito', 'pix')),
  CONSTRAINT tef_motor_operacoes_valor_check CHECK (valor_centavos > 0),
  CONSTRAINT tef_motor_operacoes_parcelas_check CHECK (parcelas BETWEEN 1 AND 99),
  CONSTRAINT tef_motor_operacoes_ordem_check CHECK (pagamento_ordem BETWEEN 0 AND 99),
  CONSTRAINT tef_motor_operacoes_chave_check
    CHECK (chave = id::text || ':' || modalidade || ':' || valor_centavos::text),
  CONSTRAINT tef_motor_operacoes_status_check
    CHECK (status IN ('autorizada', 'desconhecida', 'confirmada', 'vinculada', 'nao_efetivada', 'expirada')),
  CONSTRAINT tef_motor_operacoes_venda_check CHECK ((status = 'vinculada') = (venda_id IS NOT NULL)),
  CONSTRAINT tef_motor_operacoes_resultado_check
    CHECK (status = 'autorizada' OR resultado IS NOT NULL)
);

COMMENT ON TABLE public.tef_motor_operacoes IS
  'Cobranças TEF autorizadas pelo servidor. Gravada antes de a autorização sair. Silêncio não encerra operação.';

COMMENT ON COLUMN public.tef_motor_operacoes.dados_retomada IS
  'Itens e pagamentos para concluir a venda em outra aba. Apagado quando a operação se encerra ou é vinculada.';

COMMENT ON COLUMN public.tef_motor_operacoes.pagamento_ordem IS
  'Posição do pagamento na venda. Uma venda pode ter vários cartões; cada posição aceita uma só cobrança viva.';

-- Uma operação em aberto por caixa.
CREATE UNIQUE INDEX IF NOT EXISTS ux_tef_motor_operacoes_aberta_terminal
  ON public.tef_motor_operacoes (empresa_id, terminal_id)
  WHERE status IN ('autorizada', 'desconhecida');

-- O mesmo pagamento da venda não pode ter duas cobranças vivas. Nova tentativa exige prova de que a anterior não foi efetivada.
CREATE UNIQUE INDEX IF NOT EXISTS ux_tef_motor_operacoes_pagamento_venda
  ON public.tef_motor_operacoes (empresa_id, venda_idempotency_key, pagamento_ordem)
  WHERE status IN ('autorizada', 'desconhecida', 'confirmada', 'vinculada');

CREATE INDEX IF NOT EXISTS ix_tef_motor_operacoes_venda
  ON public.tef_motor_operacoes (venda_id)
  WHERE venda_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_tef_motor_operacoes_sem_venda
  ON public.tef_motor_operacoes (empresa_id, created_at DESC)
  WHERE status = 'confirmada';

ALTER TABLE public.tef_motor_pareamentos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tef_motor_operacoes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tef_motor_operacoes_select ON public.tef_motor_operacoes;
CREATE POLICY tef_motor_operacoes_select
  ON public.tef_motor_operacoes
  FOR SELECT
  TO authenticated
  USING (public.tem_acesso_empresa(empresa_id));

REVOKE ALL ON public.tef_motor_pareamentos FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.tef_motor_pareamentos TO service_role;

REVOKE ALL ON public.tef_motor_operacoes FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT (
  id, empresa_id, terminal_id, usuario_id, ambiente, modalidade, valor_centavos, parcelas,
  status, venda_id, resultado_em, created_at, updated_at
) ON public.tef_motor_operacoes TO authenticated;
-- Escrita somente pelas funções abaixo.
GRANT SELECT ON public.tef_motor_operacoes TO service_role;

CREATE OR REPLACE FUNCTION public.tef_motor_consumir_pareamento(
  p_empresa_id uuid,
  p_usuario_id uuid,
  p_codigo_hash text,
  p_terminal_id uuid,
  p_dispositivo_id uuid,
  p_chave_id text,
  p_chave_publica text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  UPDATE public.tef_motor_pareamentos
  SET consumido_em = now(), terminal_id = p_terminal_id
  WHERE empresa_id = p_empresa_id
    AND codigo_hash = p_codigo_hash
    AND criado_por = p_usuario_id
    AND consumido_em IS NULL
    AND expira_em > now();
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  INSERT INTO public.tef_motor_terminais AS t (
    empresa_id, terminal_id, dispositivo_id, chave_id, chave_publica, pareado_por, pareado_em
  )
  VALUES (
    p_empresa_id, p_terminal_id, p_dispositivo_id, p_chave_id, p_chave_publica, p_usuario_id, now()
  )
  ON CONFLICT (empresa_id, terminal_id) DO UPDATE
  SET
    -- Outro computador com o mesmo terminal precisa ser aprovado de novo para produção.
    producao_autorizada = t.producao_autorizada AND t.dispositivo_id = EXCLUDED.dispositivo_id,
    dispositivo_id = EXCLUDED.dispositivo_id,
    chave_id = EXCLUDED.chave_id,
    chave_publica = EXCLUDED.chave_publica,
    pareado_por = EXCLUDED.pareado_por,
    pareado_em = EXCLUDED.pareado_em,
    revogado_em = NULL,
    updated_at = now();
  RETURN true;
END;
$function$;

-- Retorna 'aberta', 'terminal_indisponivel', 'terminal_ocupado' ou 'pagamento_ja_cobrado'.
-- Não confere plano, permissão nem liberação de produção: o servidor confere antes de chamar.
CREATE OR REPLACE FUNCTION public.tef_motor_abrir_operacao(
  p_id uuid,
  p_empresa_id uuid,
  p_terminal_id uuid,
  p_usuario_id uuid,
  p_ambiente text,
  p_modalidade text,
  p_valor_centavos integer,
  p_parcelas integer,
  p_desafio text,
  p_venda_idempotency_key uuid,
  p_pagamento_ordem integer,
  p_dados_retomada jsonb
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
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
$function$;

-- Recebe um estado já comprovado por resultado assinado e conferido no servidor.
-- Retorna o estado gravado, ou 'conflito' quando a prova contradiz uma operação encerrada. Nunca regride.
CREATE OR REPLACE FUNCTION public.tef_motor_registrar_resultado(
  p_empresa_id uuid,
  p_operacao_id uuid,
  p_status text,
  p_resultado jsonb
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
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
$function$;

-- Associa o pagamento confirmado a uma única venda da mesma empresa. Repetir com a mesma venda não altera nada.
-- Vários cartões da mesma venda são vinculados um a um, todos com a mesma chave de idempotência.
CREATE OR REPLACE FUNCTION public.tef_motor_vincular_operacao(
  p_empresa_id uuid,
  p_operacao_id uuid,
  p_venda_id uuid,
  p_venda_idempotency_key uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_operacao public.tef_motor_operacoes%ROWTYPE;
BEGIN
  -- Bloqueia em ordem fixa os pagamentos da mesma venda, para que não terminem em vendas diferentes.
  PERFORM 1
  FROM public.tef_motor_operacoes o
  WHERE o.empresa_id = p_empresa_id AND o.venda_idempotency_key = p_venda_idempotency_key
  ORDER BY o.id
  FOR UPDATE;

  SELECT * INTO v_operacao
  FROM public.tef_motor_operacoes o
  WHERE o.empresa_id = p_empresa_id AND o.id = p_operacao_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Operação TEF não encontrada nesta empresa.';
  END IF;
  IF v_operacao.venda_idempotency_key IS DISTINCT FROM p_venda_idempotency_key THEN
    RAISE EXCEPTION 'Este pagamento pertence a outra venda.';
  END IF;
  IF v_operacao.status = 'vinculada' THEN
    IF v_operacao.venda_id IS DISTINCT FROM p_venda_id THEN
      RAISE EXCEPTION 'Este pagamento já está vinculado a outra venda.';
    END IF;
    RETURN true;
  END IF;
  IF v_operacao.status <> 'confirmada' THEN
    RAISE EXCEPTION 'O pagamento TEF não está confirmado.';
  END IF;
  PERFORM 1 FROM public.vendas v WHERE v.id = p_venda_id AND v.empresa_id = p_empresa_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Venda não encontrada nesta empresa.';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM public.tef_motor_operacoes o
    WHERE o.empresa_id = p_empresa_id
      AND o.venda_id IS NOT NULL
      AND (o.venda_id = p_venda_id) IS DISTINCT FROM (o.venda_idempotency_key = p_venda_idempotency_key)
  ) THEN
    RAISE EXCEPTION 'Os pagamentos desta venda pertencem a vendas diferentes.';
  END IF;

  UPDATE public.tef_motor_operacoes
  SET status = 'vinculada', venda_id = p_venda_id, dados_retomada = NULL, updated_at = now()
  WHERE empresa_id = p_empresa_id AND id = p_operacao_id;
  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.tef_motor_consumir_pareamento(uuid, uuid, text, uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tef_motor_abrir_operacao(uuid, uuid, uuid, uuid, text, text, integer, integer, text, uuid, integer, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tef_motor_registrar_resultado(uuid, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tef_motor_vincular_operacao(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tef_motor_consumir_pareamento(uuid, uuid, text, uuid, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.tef_motor_abrir_operacao(uuid, uuid, uuid, uuid, text, text, integer, integer, text, uuid, integer, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.tef_motor_registrar_resultado(uuid, uuid, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.tef_motor_vincular_operacao(uuid, uuid, uuid, uuid) TO service_role;

COMMIT;
