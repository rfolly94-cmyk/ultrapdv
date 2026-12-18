-- PIX pela maquininha (TEF PayGo).
--
-- Problema: as validações de PIX na finalização tratam qualquer forma com
-- "pix" no nome como PIX do próprio sistema (Local ou Geranet/C6) e exigem
-- um recebimento em cobrancas_pix. O PIX pago na maquininha não tem esse
-- recebimento: o TEF cobrava e a venda era recusada.
--
-- Correção: a forma de PIX da maquininha deixa de exigir recebimento do
-- sistema, como já acontece com débito e crédito. A prova do pagamento é a
-- chave do motor TEF, conferida no servidor contra o journal antes da
-- gravação (validarTefNaFinalizacao e validarPixNaFinalizacaoComercial).
--
-- Preserva: PIX Local e Geranet/C6 continuam exigindo o recebimento; um
-- recebimento informado continua validado (empresa, valor, status e uso
-- único). A classificação espelha ehPixMaquininha em
-- lib/pdv/tef/atalhos-checkout.ts. Nenhum dado existente é alterado.
--
-- Os dois corpos abaixo são cópias das versões em produção (conferidas em
-- 18/12/2026, iguais a 20260816250000 e 20260918120000), com uma condição a
-- mais no ramo "sem recebimento".

CREATE OR REPLACE FUNCTION public.forma_pagamento_eh_pix_maquininha(
  p_codigo text,
  p_tipo text,
  p_nome text,
  p_permite_fiado boolean DEFAULT false
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $function$
  SELECT coalesce(p_permite_fiado, false) = false
    AND chave LIKE '%pix%'
    AND chave NOT LIKE '%geranet%'
    AND chave NOT LIKE '%bank%'
    AND chave NOT LIKE '%qr%'
    AND chave NOT LIKE '%dinamico%'
    AND chave NOT LIKE '%estatico%'
    AND chave NOT LIKE '%local%'
    AND (
      chave LIKE '%maquininha%'
      OR chave LIKE '%paygo%'
      OR (chave LIKE '%c6%' AND chave LIKE '%pay%')
    )
  FROM (
    SELECT translate(
      lower(concat_ws(' ', coalesce(p_codigo, ''), coalesce(p_tipo, ''), coalesce(p_nome, ''))),
      'áàâãäéèêëíìîïóòôõöúùûüç',
      'aaaaaeeeeiiiiooooouuuuc'
    ) AS chave
  ) AS f;
$function$;

REVOKE ALL ON FUNCTION public.forma_pagamento_eh_pix_maquininha(text, text, text, boolean) FROM PUBLIC, anon;
-- authenticated: o servidor consulta esta função para saber que a migration
-- foi aplicada antes de liberar a cobrança do PIX na maquininha.
GRANT EXECUTE ON FUNCTION public.forma_pagamento_eh_pix_maquininha(text, text, text, boolean) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.pix_local_validar_na_finalizacao(
  p_empresa_id uuid,
  p_pagamentos jsonb,
  p_venda_id uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $function$
DECLARE
  v_pagamento jsonb;
  v_recebimento_id uuid;
  v_valor numeric;
  v_forma_id uuid;
  v_cobranca record;
  v_modo text;
BEGIN
  SELECT modo
  INTO v_modo
  FROM public.integracoes_pix
  WHERE empresa_id = p_empresa_id
    AND ativo = true;

  FOR v_pagamento IN
    SELECT value
    FROM jsonb_array_elements(COALESCE(p_pagamentos, '[]'::jsonb))
  LOOP
    BEGIN
      v_recebimento_id :=
        NULLIF(btrim(COALESCE(
          v_pagamento ->> 'pix_local_recebimento_id',
          v_pagamento ->> 'pix_geranet_cobranca_id'
        )), '')::uuid;
    EXCEPTION
      WHEN OTHERS THEN
        RAISE EXCEPTION 'pix_local_recebimento_id inválido.';
    END;

    BEGIN
      v_forma_id :=
        NULLIF(btrim(v_pagamento ->> 'forma_pagamento_id'), '')::uuid;
    EXCEPTION
      WHEN OTHERS THEN
        RAISE EXCEPTION 'forma_pagamento_id inválido.';
    END;

    v_valor := NULLIF(v_pagamento ->> 'valor', '')::numeric;

    IF v_recebimento_id IS NULL THEN
      IF COALESCE(v_modo, '') = 'local_manual'
         AND EXISTS (
           SELECT 1
           FROM public.formas_pagamento AS fp
           WHERE fp.empresa_id = p_empresa_id
             AND fp.id = v_forma_id
             AND fp.ativo = true
             AND public.forma_pagamento_eh_pix(fp.codigo, fp.tipo, fp.nome)
             AND NOT public.forma_pagamento_eh_pix_maquininha(
               fp.codigo, fp.tipo, fp.nome, fp.permite_fiado
             )
             AND fp.permite_fiado = false
         )
      THEN
        RAISE EXCEPTION
          'Confirme o recebimento do PIX de R$ % antes de finalizar a venda.',
          to_char(COALESCE(v_valor, 0), 'FM999999990.00');
      END IF;

      CONTINUE;
    END IF;

    SELECT
      c.id,
      c.empresa_id,
      c.status,
      c.modo_pix,
      c.venda_id,
      c.valor,
      c.confirmado_manualmente
    INTO v_cobranca
    FROM public.cobrancas_pix AS c
    WHERE c.id = v_recebimento_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Recebimento PIX não encontrado.';
    END IF;

    IF v_cobranca.empresa_id <> p_empresa_id THEN
      RAISE EXCEPTION 'Recurso PIX pertence a outra empresa.';
    END IF;

    IF v_cobranca.modo_pix = 'geranet' THEN
      CONTINUE;
    END IF;

    IF v_cobranca.modo_pix IS DISTINCT FROM 'local_manual' THEN
      RAISE EXCEPTION 'Este recebimento não é um PIX Local.';
    END IF;

    IF v_cobranca.venda_id IS NOT NULL
       AND (
         p_venda_id IS NULL
         OR v_cobranca.venda_id IS DISTINCT FROM p_venda_id
       ) THEN
      RAISE EXCEPTION 'Este PIX já foi utilizado em outra venda.';
    END IF;

    IF v_cobranca.status = 'vinculado_venda'
       AND p_venda_id IS NOT NULL
       AND v_cobranca.venda_id = p_venda_id THEN
      CONTINUE;
    END IF;

    IF v_cobranca.status IS DISTINCT FROM 'confirmado_manual'
       OR v_cobranca.confirmado_manualmente IS NOT TRUE THEN
      RAISE EXCEPTION
        'Confirme o recebimento do PIX de R$ % antes de finalizar a venda.',
        to_char(COALESCE(v_valor, v_cobranca.valor), 'FM999999990.00');
    END IF;

    IF v_cobranca.valor IS DISTINCT FROM v_valor THEN
      RAISE EXCEPTION
        'O valor do PIX confirmado deve ser igual ao pagamento.';
    END IF;
  END LOOP;
END;
$function$;

CREATE OR REPLACE FUNCTION public.pix_geranet_validar_na_finalizacao(
  p_empresa_id uuid,
  p_pagamentos jsonb,
  p_venda_id uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $function$
DECLARE
  v_pagamento jsonb;
  v_recebimento_id uuid;
  v_valor numeric;
  v_forma_id uuid;
  v_cobranca record;
  v_modo text;
BEGIN
  SELECT modo
  INTO v_modo
  FROM public.integracoes_pix
  WHERE empresa_id = p_empresa_id
    AND ativo = true;

  FOR v_pagamento IN
    SELECT value
    FROM jsonb_array_elements(COALESCE(p_pagamentos, '[]'::jsonb))
  LOOP
    BEGIN
      v_recebimento_id :=
        NULLIF(btrim(COALESCE(
          v_pagamento ->> 'pix_local_recebimento_id',
          v_pagamento ->> 'pix_geranet_cobranca_id'
        )), '')::uuid;
    EXCEPTION
      WHEN OTHERS THEN
        RAISE EXCEPTION 'Identificador da cobrança PIX inválido.';
    END;

    BEGIN
      v_forma_id :=
        NULLIF(btrim(v_pagamento ->> 'forma_pagamento_id'), '')::uuid;
    EXCEPTION
      WHEN OTHERS THEN
        RAISE EXCEPTION 'forma_pagamento_id inválido.';
    END;

    v_valor := NULLIF(v_pagamento ->> 'valor', '')::numeric;

    IF v_recebimento_id IS NULL THEN
      IF COALESCE(v_modo, '') = 'geranet'
         AND EXISTS (
           SELECT 1
           FROM public.formas_pagamento AS fp
           WHERE fp.empresa_id = p_empresa_id
             AND fp.id = v_forma_id
             AND fp.ativo = true
             AND public.forma_pagamento_eh_pix(fp.codigo, fp.tipo, fp.nome)
             AND NOT public.forma_pagamento_eh_pix_maquininha(
               fp.codigo, fp.tipo, fp.nome, fp.permite_fiado
             )
             AND fp.permite_fiado = false
         )
      THEN
        RAISE EXCEPTION 'Aguardando confirmação do pagamento PIX.';
      END IF;

      CONTINUE;
    END IF;

    SELECT
      c.id,
      c.empresa_id,
      c.status,
      c.modo_pix,
      c.venda_id,
      c.valor,
      c.valor_pago,
      c.txid,
      c.e2eid,
      c.provedor
    INTO v_cobranca
    FROM public.cobrancas_pix AS c
    WHERE c.id = v_recebimento_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Cobrança PIX não encontrada.';
    END IF;

    IF v_cobranca.empresa_id <> p_empresa_id THEN
      RAISE EXCEPTION 'Recurso PIX pertence a outra empresa.';
    END IF;

    IF v_cobranca.modo_pix = 'local_manual' THEN
      CONTINUE;
    END IF;

    IF v_cobranca.modo_pix IS DISTINCT FROM 'geranet' THEN
      RAISE EXCEPTION 'Este recebimento não é um PIX Geranet.';
    END IF;

    IF v_cobranca.venda_id IS NOT NULL
       AND (
         p_venda_id IS NULL
         OR v_cobranca.venda_id IS DISTINCT FROM p_venda_id
       ) THEN
      RAISE EXCEPTION 'Este PIX já foi utilizado em outra venda.';
    END IF;

    IF v_cobranca.status = 'vinculado_venda'
       AND p_venda_id IS NOT NULL
       AND v_cobranca.venda_id = p_venda_id THEN
      CONTINUE;
    END IF;

    IF v_cobranca.status = 'divergencia_valor' THEN
      RAISE EXCEPTION
        'PIX recebido com valor divergente. Verifique antes de continuar.';
    END IF;

    IF v_cobranca.status IS DISTINCT FROM 'paga' THEN
      RAISE EXCEPTION 'Aguardando confirmação do pagamento PIX.';
    END IF;

    IF v_cobranca.txid IS NULL OR btrim(v_cobranca.txid) = '' THEN
      RAISE EXCEPTION 'Cobrança PIX sem TXID não pode finalizar a venda.';
    END IF;

    IF v_cobranca.valor IS DISTINCT FROM v_valor THEN
      RAISE EXCEPTION
        'O valor do PIX pago deve ser igual ao pagamento.';
    END IF;

    IF lower(btrim(COALESCE(v_cobranca.provedor, ''))) = 'c6bank' THEN
      IF v_cobranca.e2eid IS NULL OR btrim(v_cobranca.e2eid) = '' THEN
        RAISE EXCEPTION
          'Cobrança PIX C6 sem e2eid não pode finalizar a venda.';
      END IF;

      IF v_cobranca.valor_pago IS NULL THEN
        RAISE EXCEPTION
          'Cobrança PIX C6 sem valor pago não pode finalizar a venda.';
      END IF;

      IF v_cobranca.valor_pago IS DISTINCT FROM v_cobranca.valor
         OR v_cobranca.valor_pago IS DISTINCT FROM v_valor THEN
        RAISE EXCEPTION
          'O valor do PIX pago deve ser igual ao pagamento.';
      END IF;
    END IF;
  END LOOP;
END;
$function$;

-- CREATE OR REPLACE mantém as permissões; reafirmadas iguais às de produção.
REVOKE ALL ON FUNCTION public.pix_local_validar_na_finalizacao(uuid, jsonb, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.pix_geranet_validar_na_finalizacao(uuid, jsonb, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pix_local_validar_na_finalizacao(uuid, jsonb, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.pix_geranet_validar_na_finalizacao(uuid, jsonb, uuid) TO service_role;
