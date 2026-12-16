BEGIN;

-- Numeração comercial por empresa.
-- O índice ux_vendas_empresa_numero permanece.
-- Nenhuma venda, pagamento, journal TEF ou documento fiscal é reescrito.
-- O contador só avança quando está atrás de um número já commitado.

CREATE OR REPLACE FUNCTION public.reservar_numero_venda(p_empresa_id uuid)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_numero bigint;
  v_max bigint;
BEGIN
  IF p_empresa_id IS NULL THEN
    RAISE EXCEPTION 'Empresa obrigatória para numerar a venda.';
  END IF;

  -- Mesma chave da finalização avulsa antiga. Uma transação ainda
  -- em andamento durante esta troca espera aqui, em vez de calcular
  -- outro MAX(numero) + 1 por fora do contador.
  PERFORM pg_advisory_xact_lock(hashtext(p_empresa_id::text));

  INSERT INTO public.comercial_numeracoes (
    empresa_id,
    tipo_documento,
    proximo_numero
  )
  VALUES (
    p_empresa_id,
    'VENDA',
    1
  )
  ON CONFLICT (empresa_id, tipo_documento)
  DO NOTHING;

  SELECT cn.proximo_numero
  INTO v_numero
  FROM public.comercial_numeracoes cn
  WHERE cn.empresa_id = p_empresa_id
    AND cn.tipo_documento = 'VENDA'
  FOR UPDATE;

  IF NOT FOUND OR v_numero IS NULL OR v_numero <= 0 THEN
    RAISE EXCEPTION 'Numeração comercial inválida.';
  END IF;

  -- Piso lido com a linha da empresa travada. Não renumera venda
  -- existente: se o contador ficou para trás, o próximo número é o
  -- primeiro livre acima do maior número já commitado.
  SELECT coalesce(max(v.numero), 0)
  INTO v_max
  FROM public.vendas v
  WHERE v.empresa_id = p_empresa_id
    AND v.numero IS NOT NULL;

  IF v_numero <= v_max THEN
    v_numero := v_max + 1;
  END IF;

  UPDATE public.comercial_numeracoes cn
  SET
    proximo_numero = v_numero + 1,
    updated_at = now()
  WHERE cn.empresa_id = p_empresa_id
    AND cn.tipo_documento = 'VENDA';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Não foi possível avançar a numeração da empresa.';
  END IF;

  RETURN v_numero;
END;
$function$;

COMMENT ON FUNCTION public.reservar_numero_venda(uuid) IS
  'Reserva o próximo número de venda da empresa. A trava da linha vale até o fim da transação.';

REVOKE ALL ON FUNCTION public.reservar_numero_venda(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reservar_numero_venda(uuid) FROM anon;
REVOKE ALL ON FUNCTION public.reservar_numero_venda(uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.reservar_numero_venda(uuid) TO postgres;
GRANT EXECUTE ON FUNCTION public.reservar_numero_venda(uuid) TO service_role;

-- Serializa com finalizações avulsas que ainda usem o advisory lock
-- antigo e com a reserva por linha usada no caminho de produto.
DO $patch$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT DISTINCT empresa_id
    FROM public.vendas
  LOOP
    PERFORM pg_advisory_xact_lock(hashtext(r.empresa_id::text));
  END LOOP;

  PERFORM 1
  FROM public.comercial_numeracoes cn
  WHERE cn.tipo_documento = 'VENDA'
  FOR UPDATE;
END
$patch$;

UPDATE public.comercial_numeracoes cn
SET
  proximo_numero = greatest(cn.proximo_numero, mx.max_numero + 1),
  updated_at = now()
FROM (
  SELECT v.empresa_id, max(v.numero) AS max_numero
  FROM public.vendas v
  WHERE v.numero IS NOT NULL
  GROUP BY v.empresa_id
) mx
WHERE cn.tipo_documento = 'VENDA'
  AND cn.empresa_id = mx.empresa_id
  AND cn.proximo_numero <= mx.max_numero;

DO $patch$
DECLARE
  v_oid oid;
  v_def text;
  v_inicio int;
  v_relativo int;
  v_trecho text;
BEGIN
  SELECT p.oid
  INTO v_oid
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'finalizar_venda_comercial_com_avulsos_interno';

  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'finalizar_venda_comercial_com_avulsos_interno não encontrada.';
  END IF;

  v_def := pg_get_functiondef(v_oid);

  IF position('public.reservar_numero_venda(p_empresa_id)' IN v_def) = 0 THEN
    v_inicio := position(
      'PERFORM pg_advisory_xact_lock(hashtext(p_empresa_id::text));' IN v_def
    );
    IF v_inicio = 0 THEN
      RAISE EXCEPTION 'Bloco advisory da venda avulsa não encontrado.';
    END IF;

    v_relativo := position(
      'INSERT INTO public.vendas (' IN substring(v_def FROM v_inicio)
    );
    IF v_relativo <= 1 THEN
      RAISE EXCEPTION 'INSERT da venda avulsa não encontrado após a numeração.';
    END IF;

    v_trecho := substring(v_def FROM v_inicio FOR v_relativo - 1);
    IF position('max(v.numero)' IN v_trecho) = 0 THEN
      RAISE EXCEPTION 'A numeração avulsa deixou de usar MAX(numero) antes da troca.';
    END IF;
    IF position('INSERT INTO public.vendas' IN v_trecho) > 0
       OR position('INSERT INTO public.vendas_pagamentos' IN v_trecho) > 0 THEN
      RAISE EXCEPTION 'A troca da numeração avulsa alcançaria a gravação da venda.';
    END IF;

    v_def := overlay(
      v_def
      PLACING E'v_numero := public.reservar_numero_venda(p_empresa_id);\n\n  '
      FROM v_inicio
      FOR v_relativo - 1
    );

    IF position('INSERT INTO public.vendas (' IN v_def) = 0
       OR position('INSERT INTO public.vendas_pagamentos' IN v_def) = 0
       OR position('max(v.numero)' IN v_def) > 0 THEN
      RAISE EXCEPTION 'A função avulsa ficou inconsistente após a troca.';
    END IF;

    EXECUTE v_def;
  END IF;

  SELECT p.oid
  INTO v_oid
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'finalizar_venda_comercial_interno_v1';

  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'finalizar_venda_comercial_interno_v1 não encontrada.';
  END IF;

  v_def := pg_get_functiondef(v_oid);

  IF position('public.reservar_numero_venda(p_empresa_id)' IN v_def) = 0 THEN
    v_inicio := position('INSERT INTO public.comercial_numeracoes (' IN v_def);
    IF v_inicio = 0 THEN
      RAISE EXCEPTION 'Reserva antiga de comercial_numeracoes não encontrada.';
    END IF;

    v_relativo := position(
      'UPDATE public.vendas v' IN substring(v_def FROM v_inicio)
    );
    IF v_relativo <= 1 THEN
      RAISE EXCEPTION 'Gravação do número na venda de produto não encontrada.';
    END IF;

    v_trecho := substring(v_def FROM v_inicio FOR v_relativo - 1);
    IF position('FOR UPDATE' IN v_trecho) = 0
       OR position('proximo_numero' IN v_trecho) = 0 THEN
      RAISE EXCEPTION 'Bloco de numeração do produto não é o esperado.';
    END IF;
    IF position('UPDATE public.vendas' IN v_trecho) > 0
       OR position('INSERT INTO public.vendas_pagamentos' IN v_trecho) > 0 THEN
      RAISE EXCEPTION 'A troca da numeração de produto alcançaria pagamento ou cabeçalho.';
    END IF;

    v_def := overlay(
      v_def
      PLACING E'v_numero := public.reservar_numero_venda(p_empresa_id);\n\n  '
      FROM v_inicio
      FOR v_relativo - 1
    );

    IF position('UPDATE public.vendas v' IN v_def) = 0
       OR position('INSERT INTO public.vendas_pagamentos' IN v_def) = 0
       OR position('INSERT INTO public.comercial_numeracoes' IN v_def) > 0
       OR position('public.reservar_numero_venda(p_empresa_id)' IN v_def) = 0 THEN
      RAISE EXCEPTION 'A função de produto ficou inconsistente após a troca.';
    END IF;

    EXECUTE v_def;
  END IF;
END
$patch$;

DO $patch$
DECLARE
  v_def text;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_indexes
    WHERE schemaname = 'public'
      AND indexname = 'ux_vendas_empresa_numero'
  ) THEN
    RAISE EXCEPTION 'ux_vendas_empresa_numero não pode ser removido.';
  END IF;

  SELECT pg_get_functiondef(p.oid)
  INTO v_def
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'rpc_finalizar_venda'
    AND pg_get_function_identity_arguments(p.oid) LIKE 'p_empresa_id uuid, p_idempotency_key uuid%';

  IF v_def IS NULL
     OR position('v_idem.venda_id IS NOT NULL' IN v_def) = 0
     OR position('FROM public.finalizar_venda_comercial_interno(' IN v_def) = 0 THEN
    RAISE EXCEPTION 'A idempotência de rpc_finalizar_venda foi alterada.';
  END IF;

  SELECT pg_get_functiondef(p.oid)
  INTO v_def
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'finalizar_venda_comercial_interno'
    AND pg_get_function_identity_arguments(p.oid) NOT LIKE '%p_idempotency_key%';

  IF position('finalizar_venda_comercial_interno_v1(' IN v_def) = 0
     OR position('finalizar_venda_comercial_com_avulsos_interno(' IN v_def) = 0 THEN
    RAISE EXCEPTION 'O encaminhamento entre produto e item avulso mudou.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.comercial_numeracoes cn
    JOIN (
      SELECT v.empresa_id, max(v.numero) AS max_numero
      FROM public.vendas v
      WHERE v.numero IS NOT NULL
      GROUP BY v.empresa_id
    ) mx ON mx.empresa_id = cn.empresa_id
    WHERE cn.tipo_documento = 'VENDA'
      AND cn.proximo_numero <= mx.max_numero
  ) THEN
    RAISE EXCEPTION 'O contador continua atrás de uma venda já existente.';
  END IF;
END
$patch$;

COMMIT;
