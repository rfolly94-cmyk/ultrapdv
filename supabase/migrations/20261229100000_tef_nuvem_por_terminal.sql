-- TEF pela nuvem: ponto de captura por terminal, cobrança vinculada ao caixa e ordens administrativas.
-- Não aplicar automaticamente: exige autorização do responsável.
-- Requer a 20261216121000 e a 20261228100000. Aditiva: nenhuma empresa muda de modo e nada é reinstalado.
--
-- A assinatura é conferida no servidor antes destas funções. Elas garantem estado, unicidade, caixa e isolamento.
-- Não guarda PAN, senha, comprovante nem chave privada.

BEGIN;

DO $$
BEGIN
  IF to_regprocedure('public.caixa_em_encerramento_interno(uuid)') IS NULL
    OR to_regclass('public.tef_motor_operacoes') IS NULL THEN
    RAISE EXCEPTION 'Aplique antes as migrations 20261216121000 e 20261226100000.';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- Ponto de captura por terminal e ambiente
-- ---------------------------------------------------------------------------
CREATE TABLE public.tef_motor_pontos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas (id),
  terminal_id uuid NOT NULL,
  ambiente text NOT NULL,
  ponto text NOT NULL,
  situacao text NOT NULL DEFAULT 'cadastrado',
  tef_terminal_id uuid,
  dispositivo_id uuid,
  journal_instalacao text,
  instalado_em timestamptz,
  desativado_em timestamptz,
  criado_por uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tef_motor_pontos_terminal_fkey
    FOREIGN KEY (empresa_id, terminal_id) REFERENCES public.terminais (empresa_id, id),
  CONSTRAINT tef_motor_pontos_ambiente_check CHECK (ambiente IN ('homologacao', 'producao')),
  CONSTRAINT tef_motor_pontos_ponto_check CHECK (ponto ~ '^[A-Za-z0-9._-]{1,40}$'),
  CONSTRAINT tef_motor_pontos_situacao_check
    CHECK (situacao IN ('cadastrado', 'instalado', 'aguardando_liberacao', 'desativado')),
  CONSTRAINT tef_motor_pontos_instalado_check CHECK (
    situacao NOT IN ('instalado', 'aguardando_liberacao')
    OR (tef_terminal_id IS NOT NULL AND dispositivo_id IS NOT NULL AND instalado_em IS NOT NULL)
  ),
  CONSTRAINT tef_motor_pontos_desativado_check CHECK ((situacao = 'desativado') = (desativado_em IS NOT NULL))
);

-- Um ponto por terminal em cada ambiente.
CREATE UNIQUE INDEX ux_tef_motor_pontos_terminal
  ON public.tef_motor_pontos (empresa_id, terminal_id, ambiente) WHERE situacao <> 'desativado';
-- O mesmo ponto nunca fica em dois computadores, nem em duas empresas. Vale também enquanto espera a liberação.
CREATE UNIQUE INDEX ux_tef_motor_pontos_numero
  ON public.tef_motor_pontos (ambiente, upper(ponto)) WHERE situacao <> 'desativado';
-- Uma instalação da biblioteca atende um só ponto.
CREATE UNIQUE INDEX ux_tef_motor_pontos_instalacao
  ON public.tef_motor_pontos (empresa_id, tef_terminal_id, ambiente)
  WHERE situacao IN ('instalado', 'aguardando_liberacao');

COMMENT ON TABLE public.tef_motor_pontos IS
  'Ponto de captura PayGo de cada terminal. Trocar de computador exige liberação do fornecedor.';
COMMENT ON COLUMN public.tef_motor_pontos.tef_terminal_id IS
  'Terminal do Connector em que a biblioteca instalou o ponto. Outro computador não cobra com ele.';

-- O ponto de homologação da empresa passa ao único terminal que já usa o TEF. Continua "cadastrado":
-- a situação assinada pelo próprio computador é que comprova a instalação. Com dúvida, nada é copiado.
-- O ponto de produção nunca foi gravado no banco: o administrador informa na tela.
INSERT INTO public.tef_motor_pontos (empresa_id, terminal_id, ambiente, ponto)
SELECT c.empresa_id, u.id, 'homologacao', c.ponto_homologacao
FROM public.tef_configuracoes AS c
JOIN LATERAL (
  SELECT min(t.id::text)::uuid AS id, count(DISTINCT t.id) AS total
  FROM public.tef_motor_terminais AS m
  JOIN public.terminais AS t
    ON t.empresa_id = m.empresa_id AND t.dispositivo_id = m.dispositivo_id AND t.status = 'ativo'
  WHERE m.empresa_id = c.empresa_id
) AS u ON u.total = 1
WHERE c.ponto_homologacao <> ''
  AND NOT EXISTS (
    SELECT 1 FROM public.tef_configuracoes AS o
    WHERE o.empresa_id <> c.empresa_id AND upper(o.ponto_homologacao) = upper(c.ponto_homologacao)
  );

-- ---------------------------------------------------------------------------
-- Cobrança: de qual computador, caixa e login
-- ---------------------------------------------------------------------------
ALTER TABLE public.tef_motor_operacoes
  ADD COLUMN caixa_terminal_id uuid,
  ADD COLUMN caixa_id uuid REFERENCES public.caixas (id) ON DELETE RESTRICT,
  ADD COLUMN sessao_id uuid,
  ADD COLUMN ponto_id uuid REFERENCES public.tef_motor_pontos (id),
  ADD COLUMN dispositivo_id uuid,
  ADD COLUMN chave_id text,
  ADD COLUMN chave_publica text,
  ADD COLUMN cancelada_em timestamptz,
  ADD COLUMN vinculo_comprovado_em timestamptz,
  ADD COLUMN resolvida_em timestamptz,
  ADD COLUMN resolvida_por uuid,
  ADD COLUMN resolvida_motivo text,
  ADD CONSTRAINT tef_motor_operacoes_caixa_terminal_fkey
    FOREIGN KEY (empresa_id, caixa_terminal_id) REFERENCES public.terminais (empresa_id, id),
  ADD CONSTRAINT tef_motor_operacoes_resolvida_check CHECK (
    (resolvida_em IS NULL AND resolvida_por IS NULL AND resolvida_motivo IS NULL)
    OR (resolvida_em IS NOT NULL AND resolvida_por IS NOT NULL AND COALESCE(length(btrim(resolvida_motivo)), 0) >= 15)
  );

-- Resolvido pelo administrador, o terminal volta a cobrar outras vendas. O motor local ainda recusa se
-- houver operação de verdade em aberto, e a mesma venda continua sem nova cobrança.
DROP INDEX public.ux_tef_motor_operacoes_aberta_terminal;
CREATE UNIQUE INDEX ux_tef_motor_operacoes_aberta_terminal
  ON public.tef_motor_operacoes (empresa_id, terminal_id)
  WHERE status IN ('autorizada', 'desconhecida') AND resolvida_em IS NULL;

-- Cancelado na maquininha antes da venda, o mesmo pagamento pode ser cobrado de novo.
DROP INDEX public.ux_tef_motor_operacoes_pagamento_venda;
CREATE UNIQUE INDEX ux_tef_motor_operacoes_pagamento_venda
  ON public.tef_motor_operacoes (empresa_id, venda_idempotency_key, pagamento_ordem)
  WHERE status IN ('autorizada', 'desconhecida', 'confirmada', 'vinculada') AND cancelada_em IS NULL;

CREATE UNIQUE INDEX ux_tef_motor_operacoes_desafio ON public.tef_motor_operacoes (desafio);
CREATE INDEX ix_tef_motor_operacoes_caixa_pendente
  ON public.tef_motor_operacoes (caixa_id)
  WHERE status IN ('autorizada', 'desconhecida', 'confirmada') AND cancelada_em IS NULL AND resolvida_em IS NULL;

COMMENT ON COLUMN public.tef_motor_operacoes.chave_publica IS
  'Chave do computador no momento da cobrança. O resultado continua conferível depois de trocar ou parear de novo.';
COMMENT ON COLUMN public.tef_motor_operacoes.vinculo_comprovado_em IS
  'O journal do computador já registra a venda. Enquanto vazio, o sistema repete o vínculo.';
COMMENT ON COLUMN public.tef_motor_operacoes.resolvida_motivo IS
  'Pagamento sem venda conferido fora do sistema pelo administrador. Não altera o resultado nem libera nova cobrança do mesmo pagamento.';

-- ---------------------------------------------------------------------------
-- Ordens sem valor: menu, instalação, configuração, PinPad e volta ao modo local
-- ---------------------------------------------------------------------------
CREATE TABLE public.tef_motor_ordens (
  id uuid PRIMARY KEY,
  empresa_id uuid NOT NULL REFERENCES public.empresas (id),
  terminal_id uuid NOT NULL,
  usuario_id uuid NOT NULL,
  comando text NOT NULL,
  ambiente text NOT NULL,
  tef_terminal_id uuid NOT NULL,
  dispositivo_id uuid NOT NULL,
  chave_id text NOT NULL,
  chave_publica text NOT NULL,
  ponto_id uuid REFERENCES public.tef_motor_pontos (id),
  desafio text NOT NULL,
  codigo text,
  resultado jsonb,
  concluida_em timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tef_motor_ordens_desafio_key UNIQUE (desafio),
  CONSTRAINT tef_motor_ordens_terminal_fkey
    FOREIGN KEY (empresa_id, terminal_id) REFERENCES public.terminais (empresa_id, id),
  CONSTRAINT tef_motor_ordens_comando_check
    CHECK (comando IN ('administrar', 'instalar', 'configurar', 'pinpad', 'modo_local')),
  CONSTRAINT tef_motor_ordens_ambiente_check CHECK (ambiente IN ('homologacao', 'producao')),
  CONSTRAINT tef_motor_ordens_ponto_check CHECK ((comando = 'instalar') = (ponto_id IS NOT NULL))
);
CREATE INDEX ix_tef_motor_ordens_empresa ON public.tef_motor_ordens (empresa_id, created_at DESC);

COMMENT ON TABLE public.tef_motor_ordens IS
  'Ordens assinadas pelo servidor que não cobram. O resultado é aceito uma vez, assinado pelo computador.';

ALTER TABLE public.tef_motor_pontos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tef_motor_ordens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tef_motor_pontos, public.tef_motor_ordens FROM PUBLIC, anon, authenticated, service_role;
-- Leitura pelo servidor, que filtra a empresa. Escrita só pelas funções abaixo.
GRANT SELECT ON public.tef_motor_pontos, public.tef_motor_ordens TO service_role;

-- ---------------------------------------------------------------------------
-- Funções internas
-- ---------------------------------------------------------------------------
-- Terminal dono da chave. Pareado de novo, desativado ou clonado deixa de autorizar.
CREATE FUNCTION public.tef_terminal_da_chave_interno(p_empresa_id uuid, p_chave_id text, p_dispositivo_id uuid)
RETURNS public.terminais
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT t.* FROM public.terminais AS t
  WHERE t.empresa_id = p_empresa_id AND t.chave_id = p_chave_id AND t.dispositivo_id = p_dispositivo_id
    AND t.status = 'ativo' AND t.bloqueado_em IS NULL
  FOR SHARE;
$$;

CREATE FUNCTION public.tef_exigir_admin_interno(p_usuario_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_empresa uuid;
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  v_empresa := public.caixa_empresa_ativa_usuario();
  IF public.eh_admin_empresa(v_empresa) IS NOT TRUE THEN
    RAISE EXCEPTION 'Somente o administrador da empresa pode alterar o TEF.';
  END IF;
  RETURN v_empresa;
END;
$$;

CREATE FUNCTION public.tef_operacao_em_aberto_interno(p_empresa_id uuid, p_terminal_id uuid, p_ambiente text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.tef_motor_operacoes AS o
    WHERE o.empresa_id = p_empresa_id
      AND (p_terminal_id IS NULL OR o.caixa_terminal_id = p_terminal_id)
      AND (p_ambiente IS NULL OR o.ambiente = p_ambiente)
      AND o.status IN ('autorizada', 'desconhecida', 'confirmada')
      AND o.cancelada_em IS NULL AND o.resolvida_em IS NULL
  );
$$;

-- ---------------------------------------------------------------------------
-- Pontos
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.srv_tef_salvar_ponto(p_usuario_id uuid, p_terminal_id uuid, p_ambiente text, p_ponto text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_empresa uuid := public.tef_exigir_admin_interno(p_usuario_id);
  v_atual public.tef_motor_pontos%ROWTYPE;
  v_id uuid;
BEGIN
  PERFORM 1 FROM public.terminais WHERE id = p_terminal_id AND empresa_id = v_empresa AND status = 'ativo' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'O terminal não está ativo nesta empresa.';
  END IF;
  IF COALESCE(p_ponto, '') !~ '^[A-Za-z0-9._-]{1,40}$' OR COALESCE(p_ambiente, '') NOT IN ('homologacao', 'producao') THEN
    RAISE EXCEPTION 'Informe o número do ponto de captura como o fornecedor passou.';
  END IF;
  SELECT * INTO v_atual FROM public.tef_motor_pontos
  WHERE empresa_id = v_empresa AND terminal_id = p_terminal_id AND ambiente = p_ambiente AND situacao <> 'desativado'
  FOR UPDATE;
  IF upper(v_atual.ponto) = upper(p_ponto) THEN
    RETURN v_atual.id;
  END IF;
  IF v_atual.situacao IN ('instalado', 'aguardando_liberacao') THEN
    RAISE EXCEPTION 'Este terminal já tem um ponto instalado. Peça a liberação ao fornecedor e desative o ponto antes de cadastrar outro.';
  END IF;
  UPDATE public.tef_motor_pontos SET situacao = 'desativado', desativado_em = now(), updated_at = now() WHERE id = v_atual.id;
  INSERT INTO public.tef_motor_pontos (empresa_id, terminal_id, ambiente, ponto, criado_por)
  VALUES (v_empresa, p_terminal_id, p_ambiente, p_ponto, p_usuario_id)
  RETURNING id INTO v_id;
  RETURN v_id;
EXCEPTION
  WHEN unique_violation THEN
    -- Não diz onde: pode ser outra empresa.
    RAISE EXCEPTION 'Este ponto de captura já está em uso em outro terminal. Cada terminal precisa do próprio ponto.';
END;
$$;

-- 'pedir_liberacao': para de cobrar neste computador. 'desativar': o fornecedor já liberou.
CREATE FUNCTION public.srv_tef_liberar_ponto(p_usuario_id uuid, p_ponto_id uuid, p_acao text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_empresa uuid := public.tef_exigir_admin_interno(p_usuario_id);
  v_ponto public.tef_motor_pontos%ROWTYPE;
  v_nova text;
BEGIN
  -- A cobrança bloqueia o ponto para leitura: uma das duas espera a outra.
  SELECT * INTO v_ponto FROM public.tef_motor_pontos WHERE id = p_ponto_id AND empresa_id = v_empresa FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'O ponto de captura não foi encontrado nesta empresa.';
  END IF;
  IF public.tef_operacao_em_aberto_interno(v_empresa, v_ponto.terminal_id, v_ponto.ambiente) THEN
    RAISE EXCEPTION 'Há pagamento na maquininha sem conclusão ou sem venda neste terminal. Resolva antes de liberar o ponto.';
  END IF;
  v_nova := CASE
    WHEN p_acao = 'pedir_liberacao' AND v_ponto.situacao IN ('instalado', 'aguardando_liberacao') THEN 'aguardando_liberacao'
    WHEN p_acao = 'desativar' AND v_ponto.situacao IN ('cadastrado', 'aguardando_liberacao') THEN 'desativado'
  END;
  IF v_nova IS NULL THEN
    RAISE EXCEPTION 'Peça a liberação ao fornecedor antes de desativar um ponto instalado.';
  END IF;
  UPDATE public.tef_motor_pontos
  SET situacao = v_nova, desativado_em = CASE WHEN v_nova = 'desativado' THEN now() END, updated_at = now()
  WHERE id = v_ponto.id;
  RETURN v_nova;
END;
$$;

-- Chamada com a situação assinada pelo computador. Devolve se este computador pode usar o ponto do terminal.
-- Também registra o terminal do Connector, que as cobranças e a aprovação de produção usam.
CREATE FUNCTION public.tef_registrar_situacao(
  p_empresa_id uuid, p_chave_id text, p_dispositivo_id uuid, p_tef_terminal_id uuid, p_ambiente text, p_journal text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_terminal public.terminais;
  v_ponto public.tef_motor_pontos%ROWTYPE;
BEGIN
  v_terminal := public.tef_terminal_da_chave_interno(p_empresa_id, p_chave_id, p_dispositivo_id);
  IF v_terminal.id IS NULL THEN
    RETURN 'terminal_indisponivel';
  END IF;
  INSERT INTO public.tef_motor_terminais AS m (empresa_id, terminal_id, dispositivo_id)
  VALUES (p_empresa_id, p_tef_terminal_id, p_dispositivo_id)
  ON CONFLICT (empresa_id, terminal_id) DO UPDATE
  -- Pasta copiada para outro computador precisa ser aprovada de novo para produção.
  SET producao_autorizada = false, dispositivo_id = EXCLUDED.dispositivo_id, updated_at = now()
  WHERE m.dispositivo_id <> EXCLUDED.dispositivo_id;

  SELECT * INTO v_ponto FROM public.tef_motor_pontos
  WHERE empresa_id = p_empresa_id AND terminal_id = v_terminal.id AND ambiente = p_ambiente AND situacao <> 'desativado'
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'ponto_nao_cadastrado';
  END IF;
  IF v_ponto.situacao = 'aguardando_liberacao' THEN
    RETURN 'ponto_em_liberacao';
  END IF;
  IF v_ponto.situacao = 'instalado'
    AND (v_ponto.tef_terminal_id <> p_tef_terminal_id OR v_ponto.dispositivo_id <> p_dispositivo_id) THEN
    RETURN 'ponto_em_outro_computador';
  END IF;
  IF COALESCE(p_journal, '') = '' THEN
    RETURN 'ponto_nao_instalado';
  END IF;
  UPDATE public.tef_motor_pontos
  SET situacao = 'instalado', tef_terminal_id = p_tef_terminal_id, dispositivo_id = p_dispositivo_id,
      journal_instalacao = p_journal, instalado_em = COALESCE(instalado_em, now()), updated_at = now()
  WHERE id = v_ponto.id AND (situacao <> 'instalado' OR journal_instalacao IS DISTINCT FROM p_journal);
  RETURN 'instalado';
EXCEPTION
  WHEN unique_violation THEN
    RETURN 'ponto_em_outro_computador';
END;
$$;

-- ---------------------------------------------------------------------------
-- Cobrança
-- ---------------------------------------------------------------------------
DROP FUNCTION public.tef_motor_abrir_operacao(uuid, uuid, uuid, uuid, text, text, integer, integer, text, uuid, integer, jsonb);

-- Gravada antes de a autorização sair. O caixa fica travado até o fim: ele não fecha com a cobrança nascendo.
-- Plano, permissão e liberação de produção são conferidos no servidor antes de chamar.
CREATE FUNCTION public.srv_tef_abrir_operacao(
  p_usuario_id uuid, p_id uuid, p_sessao_id uuid, p_chave_id text, p_dispositivo_id uuid, p_tef_terminal_id uuid,
  p_ambiente text, p_modalidade text, p_valor_centavos integer, p_parcelas integer, p_desafio text,
  p_venda_idempotency_key uuid, p_pagamento_ordem integer, p_dados_retomada jsonb
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_empresa uuid;
  v_terminal public.terminais;
  v_caixa public.caixas%ROWTYPE;
  v_ponto uuid;
  v_indice text;
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  v_empresa := public.caixa_empresa_ativa_usuario();
  -- Trocar a forma de cobrar espera esta cobrança, e vice-versa.
  PERFORM 1 FROM public.tef_motor_empresas
  WHERE empresa_id = v_empresa AND habilitado AND transporte = 'navegador' AND ambiente = p_ambiente
  FOR SHARE;
  IF NOT FOUND THEN
    RETURN 'tef_indisponivel';
  END IF;

  -- Caixa antes do terminal, como na venda e no fechamento.
  IF public.caixa_controle_ativo_interno(v_empresa) THEN
    SELECT c.* INTO v_caixa FROM public.caixa_travar_aberto_interno(v_empresa) AS c;
    IF NOT FOUND THEN
      RETURN 'caixa_fechado';
    END IF;
  END IF;
  v_terminal := public.tef_terminal_da_chave_interno(v_empresa, p_chave_id, p_dispositivo_id);
  IF v_terminal.id IS NULL THEN
    RETURN 'terminal_indisponivel';
  END IF;
  IF v_caixa.por_terminal AND v_caixa.terminal_id IS DISTINCT FROM v_terminal.id THEN
    RETURN 'terminal_divergente';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.comercial_idempotencias AS i
    WHERE i.empresa_id = v_empresa AND i.idempotency_key = p_venda_idempotency_key AND i.venda_id IS NOT NULL
  ) THEN
    RETURN 'venda_ja_registrada';
  END IF;

  SELECT id INTO v_ponto FROM public.tef_motor_pontos
  WHERE empresa_id = v_empresa AND terminal_id = v_terminal.id AND ambiente = p_ambiente AND situacao = 'instalado'
    AND tef_terminal_id = p_tef_terminal_id AND dispositivo_id = p_dispositivo_id
  FOR SHARE;
  IF v_ponto IS NULL THEN
    RETURN 'ponto_indisponivel';
  END IF;

  INSERT INTO public.tef_motor_operacoes (
    id, empresa_id, terminal_id, usuario_id, ambiente, modalidade, valor_centavos, parcelas, chave, desafio,
    venda_idempotency_key, pagamento_ordem, dados_retomada,
    caixa_terminal_id, caixa_id, sessao_id, ponto_id, dispositivo_id, chave_id, chave_publica
  )
  VALUES (
    p_id, v_empresa, p_tef_terminal_id, p_usuario_id, p_ambiente, p_modalidade, p_valor_centavos, p_parcelas,
    p_id::text || ':' || p_modalidade || ':' || p_valor_centavos::text, p_desafio,
    p_venda_idempotency_key, p_pagamento_ordem, p_dados_retomada,
    v_terminal.id, v_caixa.id, p_sessao_id, v_ponto, p_dispositivo_id, p_chave_id, v_terminal.chave_publica
  );
  RETURN 'aberta';
EXCEPTION
  WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_indice = CONSTRAINT_NAME;
    RETURN CASE v_indice
      WHEN 'ux_tef_motor_operacoes_aberta_terminal' THEN 'terminal_ocupado'
      WHEN 'ux_tef_motor_operacoes_pagamento_venda' THEN 'pagamento_ja_cobrado'
      ELSE 'autorizacao_repetida'
    END;
END;
$$;

-- Igual à anterior, e registra o cancelamento comprovado pelo journal do computador.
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

  IF p_status = 'confirmada' AND p_resultado ->> 'cancelada' = 'true' THEN
    UPDATE public.tef_motor_operacoes
    SET cancelada_em = COALESCE(cancelada_em, now()), updated_at = now()
    WHERE empresa_id = p_empresa_id AND id = p_operacao_id
      AND status IN ('autorizada', 'desconhecida', 'confirmada', 'vinculada');
  END IF;

  IF v_status = 'vinculada' AND p_status = 'confirmada' THEN
    UPDATE public.tef_motor_operacoes
    SET vinculo_comprovado_em = now(), updated_at = now()
    WHERE empresa_id = p_empresa_id AND id = p_operacao_id AND vinculo_comprovado_em IS NULL
      AND venda_id::text = p_resultado ->> 'vendaId';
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

-- Pagamento cancelado na maquininha não paga venda.
CREATE FUNCTION public.tef_motor_operacoes_conferir_vinculo()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.status = 'vinculada' AND OLD.status <> 'vinculada'
    AND (NEW.cancelada_em IS NOT NULL OR NEW.resolvida_em IS NOT NULL) THEN
    RAISE EXCEPTION 'Este pagamento foi cancelado ou já foi resolvido pelo administrador. Ele não pode pagar uma venda.';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_tef_motor_operacoes_conferir_vinculo
  BEFORE UPDATE OF status ON public.tef_motor_operacoes
  FOR EACH ROW EXECUTE FUNCTION public.tef_motor_operacoes_conferir_vinculo();

-- Computador perdido ou pagamento tratado fora do sistema. Destrava o caixa e o ponto, com autor e motivo.
-- O estado da cobrança não muda: o mesmo pagamento não é cobrado de novo sem prova do resultado.
CREATE FUNCTION public.srv_tef_resolver_operacao(p_usuario_id uuid, p_operacao_id uuid, p_motivo text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_empresa uuid := public.tef_exigir_admin_interno(p_usuario_id);
BEGIN
  IF length(btrim(COALESCE(p_motivo, ''))) < 15 THEN
    RAISE EXCEPTION 'Descreva em pelo menos 15 letras como este pagamento foi conferido.';
  END IF;
  UPDATE public.tef_motor_operacoes
  SET resolvida_em = now(), resolvida_por = p_usuario_id, resolvida_motivo = left(btrim(p_motivo), 500), updated_at = now()
  WHERE empresa_id = v_empresa AND id = p_operacao_id AND resolvida_em IS NULL AND cancelada_em IS NULL
    AND status IN ('autorizada', 'desconhecida', 'confirmada')
    -- Uma cobrança que acabou de sair ainda pode estar na maquininha.
    AND created_at < now() - interval '10 minutes';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Este pagamento já foi resolvido ou ainda está em andamento. Aguarde 10 minutos e consulte o resultado antes.';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- Ordens sem valor e modo da empresa
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.srv_tef_abrir_ordem(
  p_usuario_id uuid, p_id uuid, p_comando text, p_ambiente text, p_chave_id text, p_dispositivo_id uuid,
  p_tef_terminal_id uuid, p_desafio text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_empresa uuid;
  v_terminal public.terminais;
  v_ponto public.tef_motor_pontos%ROWTYPE;
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  v_empresa := public.caixa_empresa_ativa_usuario();
  IF p_comando = 'modo_local' THEN
    -- Só devolve o computador ao modo local depois que o administrador mudou a empresa.
    PERFORM 1 FROM public.tef_motor_empresas WHERE empresa_id = v_empresa AND transporte = 'local' FOR SHARE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('estado', 'modo_nuvem_ativo');
    END IF;
  ELSIF p_comando IS DISTINCT FROM 'administrar' AND public.eh_admin_empresa(v_empresa) IS NOT TRUE THEN
    RAISE EXCEPTION 'Somente o administrador da empresa pode alterar o TEF.';
  END IF;
  IF p_comando <> 'modo_local' THEN
    -- Com a empresa no modo local, nenhuma ordem da nuvem sai, nem as sem valor.
    PERFORM 1 FROM public.tef_motor_empresas WHERE empresa_id = v_empresa AND transporte = 'navegador' FOR SHARE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('estado', 'tef_indisponivel');
    END IF;
  END IF;
  v_terminal := public.tef_terminal_da_chave_interno(v_empresa, p_chave_id, p_dispositivo_id);
  IF v_terminal.id IS NULL THEN
    RETURN jsonb_build_object('estado', 'terminal_indisponivel');
  END IF;
  -- O modo local só volta sem nada em aberto na empresa; o resto espera a cobrança deste terminal.
  IF p_comando <> 'administrar' AND public.tef_operacao_em_aberto_interno(
    v_empresa, CASE WHEN p_comando <> 'modo_local' THEN v_terminal.id END, NULL
  ) THEN
    RETURN jsonb_build_object('estado', 'pagamento_em_aberto');
  END IF;
  IF p_comando = 'instalar' THEN
    SELECT * INTO v_ponto FROM public.tef_motor_pontos
    WHERE empresa_id = v_empresa AND terminal_id = v_terminal.id AND ambiente = p_ambiente AND situacao <> 'desativado'
    FOR SHARE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('estado', 'ponto_nao_cadastrado');
    END IF;
    IF v_ponto.situacao = 'aguardando_liberacao' THEN
      RETURN jsonb_build_object('estado', 'ponto_em_liberacao');
    END IF;
    IF v_ponto.situacao = 'instalado'
      AND (v_ponto.tef_terminal_id <> p_tef_terminal_id OR v_ponto.dispositivo_id <> p_dispositivo_id) THEN
      RETURN jsonb_build_object('estado', 'ponto_em_outro_computador');
    END IF;
  END IF;
  INSERT INTO public.tef_motor_ordens (
    id, empresa_id, terminal_id, usuario_id, comando, ambiente, tef_terminal_id, dispositivo_id,
    chave_id, chave_publica, ponto_id, desafio
  )
  VALUES (
    p_id, v_empresa, v_terminal.id, p_usuario_id, p_comando, p_ambiente, p_tef_terminal_id, p_dispositivo_id,
    p_chave_id, v_terminal.chave_publica, v_ponto.id, p_desafio
  );
  RETURN jsonb_build_object('estado', 'aberta', 'ponto', COALESCE(v_ponto.ponto, ''));
EXCEPTION
  WHEN unique_violation THEN
    RETURN jsonb_build_object('estado', 'autorizacao_repetida');
END;
$$;

-- Uma única vez. A prova já foi conferida no servidor com a chave gravada na ordem.
CREATE FUNCTION public.tef_concluir_ordem(p_empresa_id uuid, p_id uuid, p_codigo text, p_resultado jsonb)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  UPDATE public.tef_motor_ordens
  SET codigo = p_codigo, resultado = p_resultado, concluida_em = now()
  WHERE empresa_id = p_empresa_id AND id = p_id AND concluida_em IS NULL;
  RETURN FOUND;
END;
$$;

CREATE FUNCTION public.srv_tef_definir_transporte(p_usuario_id uuid, p_transporte text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_empresa uuid := public.tef_exigir_admin_interno(p_usuario_id);
BEGIN
  PERFORM 1 FROM public.tef_motor_empresas WHERE empresa_id = v_empresa FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Configure o TEF desta empresa antes de mudar a forma de cobrar.';
  END IF;
  IF public.tef_operacao_em_aberto_interno(v_empresa, NULL, NULL) THEN
    RAISE EXCEPTION 'Há pagamento na maquininha sem conclusão ou sem venda. Resolva antes de mudar a forma de cobrar.';
  END IF;
  UPDATE public.tef_motor_empresas SET transporte = p_transporte, updated_at = now() WHERE empresa_id = v_empresa;
END;
$$;

-- ---------------------------------------------------------------------------
-- Fechamento do caixa: só as cobranças DESTE caixa contam
-- ---------------------------------------------------------------------------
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
  SELECT * INTO v_caixa FROM public.caixas WHERE id = p_caixa_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF v_caixa.por_terminal AND NOT v_encerrando AND v_caixa.usuario_abertura_id = auth.uid()
    AND public.caixa_tem_evento_recente_interno(p_caixa_id, 'fechamento_excepcional') THEN
    RETURN;
  END IF;
  -- Vale nos dois modos. Só existem cobranças aqui quando a empresa usa o TEF pela nuvem.
  IF EXISTS (
    SELECT 1 FROM public.tef_motor_operacoes AS o
    WHERE o.empresa_id = v_caixa.empresa_id AND o.caixa_id = p_caixa_id
      AND o.status IN ('autorizada', 'desconhecida', 'confirmada')
      AND o.cancelada_em IS NULL AND o.resolvida_em IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'UP002',
      MESSAGE = 'Há pagamento na maquininha sem conclusão ou sem venda neste caixa. Resolva em Pagamentos da maquininha antes de fechar.';
  END IF;
  IF NOT v_caixa.por_terminal THEN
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

DO $$
DECLARE
  f record;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS assinatura, p.proname
    FROM pg_proc AS p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN (
        'tef_terminal_da_chave_interno', 'tef_exigir_admin_interno', 'tef_operacao_em_aberto_interno',
        'tef_registrar_situacao', 'tef_concluir_ordem', 'tef_motor_operacoes_conferir_vinculo',
        'srv_tef_salvar_ponto', 'srv_tef_liberar_ponto', 'srv_tef_abrir_operacao', 'srv_tef_resolver_operacao',
        'srv_tef_abrir_ordem', 'srv_tef_definir_transporte'
      )
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f.assinatura);
    IF f.proname LIKE 'srv\_%' OR f.proname IN ('tef_registrar_situacao', 'tef_concluir_ordem') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f.assinatura);
    END IF;
  END LOOP;
END;
$$;

COMMIT;

NOTIFY pgrst, 'reload schema';
