-- Devolução de mercadoria vendida (total ou parcial) e base da NF-e de devolução
-- e da NF-e complementar.
--
-- Conceitos que ficam separados:
--   devolução comercial    -> vendas_devolucoes_mercadoria (quantidades, estoque, carteira)
--   restituição ao cliente -> vendas_devolucoes (pendente até o dinheiro sair de fato)
--                             ou carteira_cliente_creditos (crédito ao cliente)
--   documento fiscal       -> fiscal_operacoes 'devolucao_venda' (NF-e de entrada, finNFe 4),
--                             emitida depois, referenciando a nota original
--
-- O cancelamento fiscal da nota original e a NF-e não estornam estoque, caixa nem carteira.
-- Só acrescenta: o código anterior continua funcionando depois desta migration.

BEGIN;
-- Não espera atrás de transação longa: se não obtiver as travas em 5 s, desiste
-- inteira (nada muda) e pode ser reaplicada depois, sem segurar as vendas.
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- Devolução comercial
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.vendas_devolucoes_mercadoria (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas (id) ON DELETE CASCADE,
  venda_id uuid NOT NULL REFERENCES public.vendas (id) ON DELETE RESTRICT,
  venda_numero bigint,
  cliente_id uuid,
  idempotency_key uuid NOT NULL,
  motivo text NOT NULL CHECK (char_length(btrim(motivo)) >= 5),
  destino_restituicao text NOT NULL CHECK (destino_restituicao IN ('DEVOLUCAO', 'CREDITO')),
  valor_total numeric(14, 2) NOT NULL DEFAULT 0 CHECK (valor_total >= 0),
  valor_abatido_carteira numeric(14, 2) NOT NULL DEFAULT 0 CHECK (valor_abatido_carteira >= 0),
  valor_credito numeric(14, 2) NOT NULL DEFAULT 0 CHECK (valor_credito >= 0),
  valor_restituicao numeric(14, 2) NOT NULL DEFAULT 0 CHECK (valor_restituicao >= 0),
  -- Documento autorizado da venda, quando existia no momento da devolução.
  emissao_origem_id uuid REFERENCES public.fiscal_emissoes (id) ON DELETE RESTRICT,
  modelo_documento_origem text,
  chave_documento_origem text,
  situacao_fiscal text NOT NULL DEFAULT 'nao_exigida'
    CHECK (situacao_fiscal IN ('nao_exigida', 'pendente', 'em_emissao', 'emitida')),
  fiscal_operacao_id uuid,
  caixa_id uuid,
  -- Terminal confirmado em que a devolução foi registrada (nulo sem caixa por terminal).
  -- O dinheiro restituído sai do caixa deste terminal e operador, não do caixa da venda.
  terminal_id uuid,
  criado_por uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (empresa_id, idempotency_key),
  FOREIGN KEY (empresa_id, terminal_id) REFERENCES public.terminais (empresa_id, id) ON DELETE RESTRICT,
  CHECK (valor_abatido_carteira + valor_credito + valor_restituicao = valor_total),
  CHECK (chave_documento_origem IS NULL OR chave_documento_origem ~ '^[0-9]{44}$'),
  CHECK ((situacao_fiscal = 'nao_exigida') = (emissao_origem_id IS NULL))
);

CREATE INDEX IF NOT EXISTS ix_vendas_devolucoes_mercadoria_venda
  ON public.vendas_devolucoes_mercadoria (empresa_id, venda_id);
CREATE INDEX IF NOT EXISTS ix_vendas_devolucoes_mercadoria_fiscal_pendente
  ON public.vendas_devolucoes_mercadoria (empresa_id, created_at)
  WHERE situacao_fiscal IN ('pendente', 'em_emissao');

CREATE TABLE IF NOT EXISTS public.vendas_devolucoes_mercadoria_itens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas (id) ON DELETE CASCADE,
  devolucao_id uuid NOT NULL REFERENCES public.vendas_devolucoes_mercadoria (id) ON DELETE RESTRICT,
  venda_id uuid NOT NULL REFERENCES public.vendas (id) ON DELETE RESTRICT,
  venda_item_id uuid NOT NULL REFERENCES public.vendas_itens (id) ON DELETE RESTRICT,
  produto_id uuid,
  produto_nome text,
  unidade_medida text,
  quantidade numeric(14, 4) NOT NULL CHECK (quantidade > 0),
  quantidade_vendida numeric(14, 4) NOT NULL CHECK (quantidade_vendida > 0),
  valor_unitario_venda numeric(14, 6) NOT NULL DEFAULT 0,
  valor_total numeric(14, 2) NOT NULL CHECK (valor_total >= 0),
  valor_abatido_carteira numeric(14, 2) NOT NULL DEFAULT 0 CHECK (valor_abatido_carteira >= 0),
  movimenta_estoque boolean NOT NULL DEFAULT false,
  estoque_movimentacao_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (devolucao_id, venda_item_id),
  CHECK (quantidade <= quantidade_vendida),
  CHECK (valor_abatido_carteira <= valor_total)
);

CREATE INDEX IF NOT EXISTS ix_vendas_devolucoes_mercadoria_itens_item
  ON public.vendas_devolucoes_mercadoria_itens (empresa_id, venda_item_id);

ALTER TABLE public.vendas_devolucoes_mercadoria ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vendas_devolucoes_mercadoria_itens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.vendas_devolucoes_mercadoria FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.vendas_devolucoes_mercadoria_itens FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.vendas_devolucoes_mercadoria TO authenticated;
GRANT SELECT ON TABLE public.vendas_devolucoes_mercadoria_itens TO authenticated;
GRANT ALL ON TABLE public.vendas_devolucoes_mercadoria TO service_role;
GRANT ALL ON TABLE public.vendas_devolucoes_mercadoria_itens TO service_role;

DROP POLICY IF EXISTS usuario_visualiza_devolucoes_mercadoria ON public.vendas_devolucoes_mercadoria;
CREATE POLICY usuario_visualiza_devolucoes_mercadoria ON public.vendas_devolucoes_mercadoria
  FOR SELECT TO authenticated USING (public.tem_acesso_empresa(empresa_id));
DROP POLICY IF EXISTS usuario_visualiza_devolucoes_mercadoria_itens ON public.vendas_devolucoes_mercadoria_itens;
CREATE POLICY usuario_visualiza_devolucoes_mercadoria_itens ON public.vendas_devolucoes_mercadoria_itens
  FOR SELECT TO authenticated USING (public.tem_acesso_empresa(empresa_id));

-- ---------------------------------------------------------------------------
-- Restituição: a mesma fila de devoluções do Caixa, uma linha por pagamento.
-- O Caixa registra a saída quando o dinheiro (ou o estorno no cartão/PIX) acontece.
-- ---------------------------------------------------------------------------
ALTER TABLE public.vendas_devolucoes DROP CONSTRAINT IF EXISTS vendas_devolucoes_origem_check;
ALTER TABLE public.vendas_devolucoes ADD CONSTRAINT vendas_devolucoes_origem_check CHECK (
  origem IN ('pagamento_venda', 'recebimento_carteira', 'devolucao_mercadoria')
);
ALTER TABLE public.vendas_devolucoes
  ADD COLUMN IF NOT EXISTS devolucao_mercadoria_id uuid
    REFERENCES public.vendas_devolucoes_mercadoria (id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS pagamento_origem_id uuid;
ALTER TABLE public.vendas_devolucoes DROP CONSTRAINT IF EXISTS vendas_devolucoes_mercadoria_vinculo_check;
ALTER TABLE public.vendas_devolucoes ADD CONSTRAINT vendas_devolucoes_mercadoria_vinculo_check CHECK (
  (origem = 'devolucao_mercadoria') = (devolucao_mercadoria_id IS NOT NULL AND pagamento_origem_id IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_vendas_devolucoes_mercadoria_pagamento
  ON public.vendas_devolucoes (empresa_id, devolucao_mercadoria_id, pagamento_origem_id)
  WHERE devolucao_mercadoria_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_vendas_devolucoes_pagamento_origem
  ON public.vendas_devolucoes (empresa_id, pagamento_origem_id)
  WHERE pagamento_origem_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Estoque: entrada própria da devolução, uma por item devolvido.
-- ---------------------------------------------------------------------------
ALTER TABLE public.estoque_movimentacoes DROP CONSTRAINT IF EXISTS estoque_movimentacoes_tipo_check;
ALTER TABLE public.estoque_movimentacoes ADD CONSTRAINT estoque_movimentacoes_tipo_check CHECK (
  tipo IN (
    'ENTRADA', 'SAIDA', 'AJUSTE_POSITIVO', 'AJUSTE_NEGATIVO', 'VENDA', 'ESTORNO_EDICAO',
    'CANCELAMENTO_VENDA', 'DEVOLUCAO_FORNECEDOR', 'BONIFICACAO_SAIDA', 'TRANSFERENCIA_SAIDA',
    'TRANSFERENCIA_ENTRADA', 'DEVOLUCAO_VENDA'
  )
);
ALTER TABLE public.estoque_movimentacoes
  ADD COLUMN IF NOT EXISTS venda_devolucao_item_id uuid
    REFERENCES public.vendas_devolucoes_mercadoria_itens (id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX IF NOT EXISTS ux_estoque_mov_devolucao_venda_item
  ON public.estoque_movimentacoes (empresa_id, venda_devolucao_item_id)
  WHERE venda_devolucao_item_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- NF-e de devolução de venda e NF-e complementar como operações fiscais.
-- Nenhuma das duas movimenta estoque ou financeiro.
-- ---------------------------------------------------------------------------
ALTER TABLE public.fiscal_operacoes DROP CONSTRAINT IF EXISTS fiscal_operacoes_tipo_check;
ALTER TABLE public.fiscal_operacoes ADD CONSTRAINT fiscal_operacoes_tipo_check CHECK (
  tipo_operacao_interno IN ('bonificacao', 'transferencia', 'venda', 'devolucao_venda', 'complementar')
);
ALTER TABLE public.fiscal_operacoes
  ADD COLUMN IF NOT EXISTS devolucao_mercadoria_id uuid
    REFERENCES public.vendas_devolucoes_mercadoria (id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS emissao_origem_id uuid
    REFERENCES public.fiscal_emissoes (id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS chave_documento_origem text;
ALTER TABLE public.fiscal_operacoes DROP CONSTRAINT IF EXISTS fiscal_operacoes_documento_origem_check;
ALTER TABLE public.fiscal_operacoes ADD CONSTRAINT fiscal_operacoes_documento_origem_check CHECK (
  (tipo_operacao_interno NOT IN ('devolucao_venda', 'complementar'))
  OR (
    emissao_origem_id IS NOT NULL
    AND chave_documento_origem ~ '^[0-9]{44}$'
    AND saida_estoque_processada_at IS NULL
    AND recebimento_processado_at IS NULL
  )
);
ALTER TABLE public.fiscal_operacoes DROP CONSTRAINT IF EXISTS fiscal_operacoes_devolucao_vinculo_check;
ALTER TABLE public.fiscal_operacoes ADD CONSTRAINT fiscal_operacoes_devolucao_vinculo_check CHECK (
  (tipo_operacao_interno = 'devolucao_venda') = (devolucao_mercadoria_id IS NOT NULL)
);
-- Uma NF-e de devolução viva por devolução comercial; a cancelada libera outra.
CREATE UNIQUE INDEX IF NOT EXISTS ux_fiscal_operacoes_devolucao_mercadoria_ativa
  ON public.fiscal_operacoes (empresa_id, devolucao_mercadoria_id)
  WHERE devolucao_mercadoria_id IS NOT NULL AND status NOT IN ('cancelada', 'rejeitada');
-- Uma NF-e complementar em preparação ou em trânsito por nota original: dois
-- cliques ou duas abas não geram dois complementos do mesmo erro. Depois de
-- autorizada, outra complementar da mesma nota pode ser gerada.
CREATE UNIQUE INDEX IF NOT EXISTS ux_fiscal_operacoes_complementar_em_aberto
  ON public.fiscal_operacoes (empresa_id, emissao_origem_id)
  WHERE tipo_operacao_interno = 'complementar'
    AND status IN ('rascunho', 'pronta_para_verificacao', 'pronta_para_emissao', 'enviando', 'aguardando_reconciliacao');

ALTER TABLE public.fiscal_operacoes_itens
  ADD COLUMN IF NOT EXISTS numero_item_origem integer CHECK (numero_item_origem IS NULL OR numero_item_origem > 0),
  ADD COLUMN IF NOT EXISTS venda_devolucao_item_id uuid
    REFERENCES public.vendas_devolucoes_mercadoria_itens (id) ON DELETE RESTRICT;

-- A trava antiga aceita só bonificação, transferência e venda. Troca trechos que
-- precisam aparecer exatamente uma vez na definição vigente; se a função no banco
-- for diferente da esperada, a migration inteira é desfeita.
DO $mig$
DECLARE
  r record;
  v_def text;
BEGIN
  SELECT replace(pg_get_functiondef(p.oid), chr(13), '') INTO STRICT v_def
  FROM pg_proc AS p
  WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'fiscal_operacoes_assert_mesma_empresa';
  FOR r IN
    SELECT * FROM (VALUES
      ('if new.tipo_operacao_interno not in (''bonificacao'', ''transferencia'', ''venda'') then
      raise exception ''Esta tabela aceita apenas bonificação, transferência ou venda.'';',
       'if new.tipo_operacao_interno not in (''bonificacao'', ''transferencia'', ''venda'', ''devolucao_venda'', ''complementar'') then
      raise exception ''Esta tabela aceita apenas bonificação, transferência, venda, devolução de venda ou NF-e complementar.'';'),
      ('if new.tipo_operacao_interno in (''bonificacao'', ''venda'') then',
       'if new.tipo_operacao_interno in (''bonificacao'', ''venda'', ''devolucao_venda'', ''complementar'') then')
    ) AS x(de, para)
  LOOP
    IF (length(v_def) - length(replace(v_def, r.de, ''))) / length(r.de) <> 1 THEN
      RAISE EXCEPTION 'fiscal_operacoes_assert_mesma_empresa difere do esperado: %', left(r.de, 60);
    END IF;
    v_def := replace(v_def, r.de, r.para);
  END LOOP;
  EXECUTE v_def;
END;
$mig$;

-- O documento de origem e a devolução precisam ser da mesma empresa da operação.
CREATE OR REPLACE FUNCTION public.fiscal_operacoes_origem_mesma_empresa()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.emissao_origem_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.fiscal_emissoes AS e
    WHERE e.id = NEW.emissao_origem_id AND e.empresa_id = NEW.empresa_id
      AND e.status = 'autorizada' AND e.chave_acesso = NEW.chave_documento_origem
  ) THEN
    RAISE EXCEPTION 'O documento fiscal de origem não é uma nota autorizada desta empresa.';
  END IF;
  IF NEW.devolucao_mercadoria_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.vendas_devolucoes_mercadoria AS d
    WHERE d.id = NEW.devolucao_mercadoria_id AND d.empresa_id = NEW.empresa_id
      AND d.emissao_origem_id = NEW.emissao_origem_id
  ) THEN
    RAISE EXCEPTION 'A devolução não pertence a esta empresa ou não corresponde ao documento de origem.';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.fiscal_operacoes_origem_mesma_empresa() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_fiscal_operacoes_origem_mesma_empresa ON public.fiscal_operacoes;
CREATE TRIGGER trg_fiscal_operacoes_origem_mesma_empresa
  BEFORE INSERT OR UPDATE OF emissao_origem_id, devolucao_mercadoria_id, chave_documento_origem, empresa_id
  ON public.fiscal_operacoes
  FOR EACH ROW EXECUTE FUNCTION public.fiscal_operacoes_origem_mesma_empresa();

-- Catálogo de tipos (FK de fiscal_operacoes): as linhas já vêm da migration
-- 20260817200000; aqui só se garante que existam, sem alterar valores.
INSERT INTO public.fiscal_tipos_operacao (codigo, rotulo, requer_documento_origem, disponivel, movimenta_estoque, vincula_venda)
VALUES
  ('devolucao_venda', 'Devolução de venda', true, false, true, true),
  ('complementar', 'NF-e complementar', true, false, false, false)
ON CONFLICT (codigo) DO NOTHING;

-- A situação fiscal da devolução acompanha a NF-e dela, por qualquer caminho
-- (emissão, reconciliação, cancelamento).
CREATE OR REPLACE FUNCTION public.fiscal_operacoes_sincronizar_devolucao()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.tipo_operacao_interno = 'devolucao_venda' AND OLD.devolucao_mercadoria_id IS NOT NULL THEN
      UPDATE public.vendas_devolucoes_mercadoria
      SET situacao_fiscal = 'pendente', fiscal_operacao_id = NULL, updated_at = now()
      WHERE empresa_id = OLD.empresa_id AND id = OLD.devolucao_mercadoria_id
        AND situacao_fiscal <> 'nao_exigida'
        AND (fiscal_operacao_id IS NULL OR fiscal_operacao_id = OLD.id);
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.tipo_operacao_interno <> 'devolucao_venda' OR NEW.devolucao_mercadoria_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.status IN ('cancelada', 'rejeitada') THEN
    UPDATE public.vendas_devolucoes_mercadoria
    SET situacao_fiscal = 'pendente', fiscal_operacao_id = NULL, updated_at = now()
    WHERE empresa_id = NEW.empresa_id AND id = NEW.devolucao_mercadoria_id
      AND fiscal_operacao_id IS NOT DISTINCT FROM NEW.id;
  ELSE
    UPDATE public.vendas_devolucoes_mercadoria
    SET situacao_fiscal = CASE WHEN NEW.status = 'autorizada' THEN 'emitida' ELSE 'em_emissao' END,
        fiscal_operacao_id = NEW.id,
        updated_at = now()
    WHERE empresa_id = NEW.empresa_id AND id = NEW.devolucao_mercadoria_id;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.fiscal_operacoes_sincronizar_devolucao() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_fiscal_operacoes_sincronizar_devolucao ON public.fiscal_operacoes;
CREATE TRIGGER trg_fiscal_operacoes_sincronizar_devolucao
  AFTER INSERT OR UPDATE OF status OR DELETE ON public.fiscal_operacoes
  FOR EACH ROW EXECUTE FUNCTION public.fiscal_operacoes_sincronizar_devolucao();

ALTER TABLE public.vendas_devolucoes_mercadoria
  DROP CONSTRAINT IF EXISTS vendas_devolucoes_mercadoria_operacao_fkey;
ALTER TABLE public.vendas_devolucoes_mercadoria
  ADD CONSTRAINT vendas_devolucoes_mercadoria_operacao_fkey
  FOREIGN KEY (fiscal_operacao_id) REFERENCES public.fiscal_operacoes (id) ON DELETE SET NULL;

-- ---------------------------------------------------------------------------
-- Travas: depois de uma devolução, a venda não é cancelada, editada nem tem
-- itens cancelados pela carteira (o estorno seria em dobro).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.vendas_possui_devolucao_mercadoria_interno(p_empresa_id uuid, p_venda_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.vendas_devolucoes_mercadoria AS d
    WHERE d.empresa_id = p_empresa_id AND d.venda_id = p_venda_id
  );
$$;

CREATE OR REPLACE FUNCTION public.vendas_bloquear_apos_devolucao()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF TG_TABLE_NAME = 'vendas' THEN
    IF NEW.status = 'cancelada' AND OLD.status IS DISTINCT FROM 'cancelada'
      AND public.vendas_possui_devolucao_mercadoria_interno(NEW.empresa_id, NEW.id) THEN
      RAISE EXCEPTION 'Esta venda tem devolução de mercadoria registrada e não pode ser cancelada.';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'vendas_itens' THEN
    IF public.vendas_possui_devolucao_mercadoria_interno(OLD.empresa_id, OLD.venda_id)
      AND (
        TG_OP = 'DELETE'
        OR NEW.quantidade IS DISTINCT FROM OLD.quantidade
        OR NEW.valor_total IS DISTINCT FROM OLD.valor_total
        OR NEW.produto_id IS DISTINCT FROM OLD.produto_id
        OR NEW.venda_id IS DISTINCT FROM OLD.venda_id
      ) THEN
      RAISE EXCEPTION 'Esta venda tem devolução de mercadoria registrada e não pode ser editada.';
    END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  -- estoque_movimentacoes
  -- NF-e de devolução de venda e complementar nunca movimentam estoque: a
  -- devolução comercial já devolveu a mercadoria; a complementar só corrige valor.
  IF NEW.fiscal_operacao_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.fiscal_operacoes AS o
    WHERE o.id = NEW.fiscal_operacao_id
      AND o.tipo_operacao_interno IN ('devolucao_venda', 'complementar')
  ) THEN
    RAISE EXCEPTION 'NF-e de devolução de venda ou complementar não movimenta estoque.';
  END IF;
  IF NEW.venda_id IS NOT NULL
    AND NEW.tipo IN ('CANCELAMENTO_VENDA', 'ESTORNO_EDICAO')
    AND public.vendas_possui_devolucao_mercadoria_interno(NEW.empresa_id, NEW.venda_id) THEN
    RAISE EXCEPTION 'Esta venda tem devolução de mercadoria registrada: o estoque já voltou pelos itens devolvidos.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS vendas_trava_devolucao ON public.vendas;
CREATE TRIGGER vendas_trava_devolucao BEFORE UPDATE OF status ON public.vendas
  FOR EACH ROW EXECUTE FUNCTION public.vendas_bloquear_apos_devolucao();
DROP TRIGGER IF EXISTS vendas_itens_trava_devolucao ON public.vendas_itens;
CREATE TRIGGER vendas_itens_trava_devolucao BEFORE UPDATE OR DELETE ON public.vendas_itens
  FOR EACH ROW EXECUTE FUNCTION public.vendas_bloquear_apos_devolucao();
DROP TRIGGER IF EXISTS estoque_movimentacoes_trava_devolucao ON public.estoque_movimentacoes;
CREATE TRIGGER estoque_movimentacoes_trava_devolucao BEFORE INSERT ON public.estoque_movimentacoes
  FOR EACH ROW EXECUTE FUNCTION public.vendas_bloquear_apos_devolucao();

-- ---------------------------------------------------------------------------
-- Resumo
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.vendas_devolucao_mercadoria_resumo_interno(p_empresa_id uuid, p_devolucao_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT jsonb_build_object(
    'ok', true,
    'devolucao_id', d.id,
    'venda_id', d.venda_id,
    'venda_numero', d.venda_numero,
    'valor_total', d.valor_total,
    'valor_abatido_carteira', d.valor_abatido_carteira,
    'valor_credito', d.valor_credito,
    'valor_restituicao', d.valor_restituicao,
    'situacao_fiscal', d.situacao_fiscal,
    'restituicao_pendente', COALESCE((
      SELECT SUM(r.valor) FROM public.vendas_devolucoes AS r
      WHERE r.empresa_id = d.empresa_id AND r.devolucao_mercadoria_id = d.id AND r.status = 'pendente'
    ), 0),
    'restituicao_registrada', COALESCE((
      SELECT SUM(r.valor) FROM public.vendas_devolucoes AS r
      WHERE r.empresa_id = d.empresa_id AND r.devolucao_mercadoria_id = d.id AND r.status = 'registrada'
    ), 0)
  )
  FROM public.vendas_devolucoes_mercadoria AS d
  WHERE d.empresa_id = p_empresa_id AND d.id = p_devolucao_id;
$$;

-- O que cada pagamento direto da venda ainda permite devolver (fiado fica de fora).
CREATE OR REPLACE FUNCTION public.vendas_devolucao_pagamentos_disponiveis_interno(p_empresa_id uuid, p_venda_id uuid)
RETURNS TABLE (
  pagamento_id uuid, forma_pagamento_id uuid, forma_tipo text, forma_codigo text, forma_nome text,
  afeta_caixa_fisico boolean, disponivel numeric
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT l.pagamento_id, l.forma_pagamento_id, l.forma_tipo, l.forma_codigo, l.forma_nome, l.afeta_caixa_fisico,
         GREATEST(l.liquido - COALESCE((
           SELECT SUM(d.valor) FROM public.vendas_devolucoes AS d
           WHERE d.empresa_id = p_empresa_id AND d.venda_id = p_venda_id
             AND d.pagamento_origem_id = l.pagamento_id AND d.origem = 'devolucao_mercadoria'
         ), 0), 0)::numeric(14, 2)
  FROM public.venda_pagamentos_liquidos_interno(p_empresa_id, p_venda_id) AS l
  WHERE l.liquido > 0;
$$;

-- ---------------------------------------------------------------------------
-- Registro da devolução: uma transação, sob a trava da carteira e do caixa.
--
-- p_itens: [{ "venda_item_id": uuid, "quantidade": número }]
-- p_restituicoes (opcional, destino DEVOLUCAO): [{ "pagamento_id": uuid, "valor": número }]
--   Sem ela, o valor é dividido entre os pagamentos na proporção do que ainda
--   pode ser restituído de cada um.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.srv_registrar_devolucao_mercadoria(
  p_usuario_id uuid,
  p_empresa_id uuid,
  p_venda_id uuid,
  p_idempotency_key uuid,
  p_itens jsonb,
  p_motivo text,
  p_destino text,
  p_restituicoes jsonb DEFAULT '[]'::jsonb,
  p_devolver_dinheiro boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_motivo text := btrim(COALESCE(p_motivo, ''));
  v_destino text := upper(btrim(COALESCE(p_destino, '')));
  v_devolver boolean := COALESCE(p_devolver_dinheiro, false);
  v_existente public.vendas_devolucoes_mercadoria%ROWTYPE;
  v_venda public.vendas%ROWTYPE;
  v_caixa public.caixas%ROWTYPE;
  v_vi public.vendas_itens%ROWTYPE;
  v_ci public.carteira_cliente_itens%ROWTYPE;
  v_emissao record;
  v_req record;
  v_dev_id uuid := gen_random_uuid();
  v_item_id uuid;
  v_mov_id uuid;
  v_base_itens numeric;
  v_fator numeric;
  v_ja_qtd numeric;
  v_ja_valor numeric;
  v_liquido_linha numeric;
  v_valor numeric(14, 2);
  v_abate numeric(14, 2);
  v_total numeric(14, 2) := 0;
  v_abatido numeric(14, 2) := 0;
  v_restante numeric(14, 2);
  v_credito numeric(14, 2) := 0;
  v_restituicao numeric(14, 2) := 0;
  v_disponivel_total numeric(14, 2);
  v_alocado numeric(14, 2);
  v_alocacao jsonb;
  v_ok boolean;
  v_qtd_pagamentos integer;
  v_saldo_anterior numeric;
  v_saldo_posterior numeric;
  v_estoque public.estoque_atual%ROWTYPE;
  v_titulos uuid[] := ARRAY[]::uuid[];
  v_titulo uuid;
  v_id uuid;
BEGIN
  PERFORM public.servidor_assumir_usuario(p_usuario_id);
  PERFORM pg_advisory_xact_lock(hashtext('caixa-carteira:' || p_empresa_id::text));
  IF p_empresa_id IS DISTINCT FROM public.caixa_empresa_ativa_usuario() THEN
    RAISE EXCEPTION 'Empresa da sessão não confere.';
  END IF;
  PERFORM public.terminais_exigir_operacao_interno(p_empresa_id);

  IF p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'Chave de idempotência obrigatória.';
  END IF;

  -- Repetição: devolve o que já foi registrado, sem mexer em nada.
  SELECT d.* INTO v_existente
  FROM public.vendas_devolucoes_mercadoria AS d
  WHERE d.empresa_id = p_empresa_id AND d.idempotency_key = p_idempotency_key;
  IF FOUND THEN
    IF v_existente.venda_id IS DISTINCT FROM p_venda_id THEN
      RAISE EXCEPTION 'Esta chave de idempotência já foi usada em outra venda.';
    END IF;
    RETURN public.vendas_devolucao_mercadoria_resumo_interno(p_empresa_id, v_existente.id)
      || jsonb_build_object('reutilizada', true);
  END IF;

  IF char_length(v_motivo) < 5 THEN
    RAISE EXCEPTION 'Informe o motivo da devolução com pelo menos 5 caracteres.';
  END IF;
  IF v_destino NOT IN ('DEVOLUCAO', 'CREDITO') THEN
    RAISE EXCEPTION 'Destino da restituição inválido.';
  END IF;
  IF p_itens IS NULL OR jsonb_typeof(p_itens) <> 'array' OR jsonb_array_length(p_itens) = 0 THEN
    RAISE EXCEPTION 'Informe ao menos um item a devolver.';
  END IF;
  IF p_restituicoes IS NOT NULL AND jsonb_typeof(p_restituicoes) <> 'array' THEN
    RAISE EXCEPTION 'Divisão da restituição inválida.';
  END IF;

  -- Mesma ordem de travas do cancelamento: caixa, depois venda.
  IF v_devolver AND v_destino = 'DEVOLUCAO' AND public.caixa_controle_ativo_interno(p_empresa_id) THEN
    SELECT * INTO v_caixa FROM public.caixa_travar_aberto_interno(p_empresa_id);
    IF v_caixa.id IS NULL THEN
      RAISE EXCEPTION 'Não há caixa aberto. Registre a devolução sem marcar a entrega do dinheiro e conclua depois, no Caixa.';
    END IF;
  END IF;

  SELECT v.* INTO v_venda
  FROM public.vendas AS v
  WHERE v.empresa_id = p_empresa_id AND v.id = p_venda_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Venda não encontrada.';
  END IF;
  IF v_venda.status IS DISTINCT FROM 'finalizada' THEN
    RAISE EXCEPTION 'Somente venda finalizada pode receber devolução.';
  END IF;

  -- Documento fiscal da venda: em processamento bloqueia; autorizado exige a NF-e de devolução.
  IF EXISTS (
    SELECT 1 FROM public.fiscal_emissoes AS e
    WHERE e.empresa_id = p_empresa_id AND e.origem_tipo = 'venda' AND e.origem_id = p_venda_id
      AND e.status IN ('reservada', 'enviando', 'aguardando_reconciliacao',
                       'aguardando_transmissao_contingencia', 'transmitindo_contingencia')
  ) THEN
    RAISE EXCEPTION 'O documento fiscal desta venda ainda está em processamento. Conclua a emissão ou a reconciliação antes da devolução.';
  END IF;
  SELECT e.id, e.modelo, e.chave_acesso INTO v_emissao
  FROM public.fiscal_emissoes AS e
  WHERE e.empresa_id = p_empresa_id AND e.origem_tipo = 'venda' AND e.origem_id = p_venda_id
    AND e.status = 'autorizada'
  ORDER BY e.autorizada_at DESC NULLS LAST, e.created_at DESC
  LIMIT 1;
  IF v_emissao.id IS NOT NULL AND COALESCE(v_emissao.chave_acesso, '') !~ '^[0-9]{44}$' THEN
    RAISE EXCEPTION 'O documento autorizado desta venda está sem chave de acesso. Reconcilie a emissão antes da devolução.';
  END IF;

  IF (SELECT count(*) FROM jsonb_array_elements(p_itens)) <> (
    SELECT count(DISTINCT e ->> 'venda_item_id') FROM jsonb_array_elements(p_itens) AS e
  ) THEN
    RAISE EXCEPTION 'Um mesmo item foi informado mais de uma vez.';
  END IF;

  -- Trava os itens da venda (ordem fixa) e calcula o fator de rateio dos totais da venda.
  PERFORM 1 FROM public.vendas_itens AS vi
  WHERE vi.empresa_id = p_empresa_id AND vi.venda_id = p_venda_id
  ORDER BY vi.id
  FOR UPDATE;
  SELECT COALESCE(SUM(vi.valor_total), 0) INTO v_base_itens
  FROM public.vendas_itens AS vi
  WHERE vi.empresa_id = p_empresa_id AND vi.venda_id = p_venda_id;
  -- Desconto e acréscimo da venda entram na proporção; o frete não é restituído aqui.
  v_fator := CASE
    WHEN v_base_itens > 0 THEN GREATEST(COALESCE(v_venda.valor_total, 0) - COALESCE(v_venda.frete, 0), 0) / v_base_itens
    ELSE 0
  END;

  INSERT INTO public.vendas_devolucoes_mercadoria (
    id, empresa_id, venda_id, venda_numero, cliente_id, idempotency_key, motivo,
    destino_restituicao, emissao_origem_id, modelo_documento_origem, chave_documento_origem,
    situacao_fiscal, caixa_id, terminal_id, criado_por
  )
  VALUES (
    v_dev_id, p_empresa_id, p_venda_id, v_venda.numero, v_venda.cliente_id, p_idempotency_key, v_motivo,
    v_destino, v_emissao.id, v_emissao.modelo, v_emissao.chave_acesso,
    CASE WHEN v_emissao.id IS NULL THEN 'nao_exigida' ELSE 'pendente' END,
    v_caixa.id, public.caixa_terminal_atual_interno(p_empresa_id), p_usuario_id
  );

  FOR v_req IN
    SELECT (e ->> 'venda_item_id')::uuid AS venda_item_id, (e ->> 'quantidade')::numeric AS quantidade
    FROM jsonb_array_elements(p_itens) AS e
    ORDER BY 1
  LOOP
    SELECT vi.* INTO v_vi
    FROM public.vendas_itens AS vi
    WHERE vi.empresa_id = p_empresa_id AND vi.venda_id = p_venda_id AND vi.id = v_req.venda_item_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Item não pertence a esta venda.';
    END IF;
    IF v_req.quantidade IS NULL OR v_req.quantidade <= 0 THEN
      RAISE EXCEPTION 'Quantidade a devolver inválida para %.', COALESCE(v_vi.produto_nome, 'o item');
    END IF;
    IF COALESCE(v_vi.quantidade, 0) <= 0 THEN
      RAISE EXCEPTION 'Quantidade vendida inválida para %.', COALESCE(v_vi.produto_nome, 'o item');
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.estoque_movimentacoes AS em
      WHERE em.empresa_id = p_empresa_id AND em.venda_item_id = v_vi.id AND em.tipo = 'CANCELAMENTO_VENDA'
    ) THEN
      RAISE EXCEPTION 'O item % já foi cancelado e não pode ser devolvido.', COALESCE(v_vi.produto_nome, '');
    END IF;

    SELECT COALESCE(SUM(di.quantidade), 0), COALESCE(SUM(di.valor_total), 0)
    INTO v_ja_qtd, v_ja_valor
    FROM public.vendas_devolucoes_mercadoria_itens AS di
    WHERE di.empresa_id = p_empresa_id AND di.venda_item_id = v_vi.id;

    IF v_req.quantidade + v_ja_qtd > v_vi.quantidade THEN
      RAISE EXCEPTION 'A quantidade a devolver de % (%) supera o saldo que ainda pode ser devolvido (%).',
        COALESCE(v_vi.produto_nome, 'o item'), v_req.quantidade, v_vi.quantidade - v_ja_qtd;
    END IF;

    v_liquido_linha := round(COALESCE(v_vi.valor_total, 0) * v_fator, 2);
    IF v_req.quantidade + v_ja_qtd = v_vi.quantidade THEN
      -- Última parte da linha: o resto exato, sem diferença de arredondamento.
      v_valor := GREATEST(v_liquido_linha - v_ja_valor, 0);
    ELSE
      v_valor := LEAST(round(v_liquido_linha * v_req.quantidade / v_vi.quantidade, 2), GREATEST(v_liquido_linha - v_ja_valor, 0));
    END IF;

    INSERT INTO public.vendas_devolucoes_mercadoria_itens (
      empresa_id, devolucao_id, venda_id, venda_item_id, produto_id, produto_nome, unidade_medida,
      quantidade, quantidade_vendida, valor_unitario_venda, valor_total, movimenta_estoque
    )
    VALUES (
      p_empresa_id, v_dev_id, p_venda_id, v_vi.id, v_vi.produto_id, v_vi.produto_nome, v_vi.unidade_medida,
      v_req.quantidade, v_vi.quantidade, COALESCE(v_vi.valor_unitario, 0), v_valor,
      v_vi.produto_id IS NOT NULL AND COALESCE(v_vi.origem_item, 'produto') <> 'avulso'
    )
    RETURNING id INTO v_item_id;

    -- Estoque: volta a quantidade devolvida (item avulso não tem estoque).
    IF v_vi.produto_id IS NOT NULL AND COALESCE(v_vi.origem_item, 'produto') <> 'avulso' THEN
      SELECT ea.* INTO v_estoque
      FROM public.estoque_atual AS ea
      WHERE ea.empresa_id = p_empresa_id AND ea.produto_id = v_vi.produto_id
      FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Estoque atual não encontrado para o produto %.', COALESCE(v_vi.produto_nome, v_vi.produto_id::text);
      END IF;
      v_saldo_anterior := COALESCE(v_estoque.quantidade, 0);
      v_saldo_posterior := v_saldo_anterior + v_req.quantidade;
      UPDATE public.estoque_atual SET quantidade = v_saldo_posterior, updated_at = now()
      WHERE id = v_estoque.id;
      INSERT INTO public.estoque_movimentacoes (
        empresa_id, produto_id, venda_id, venda_item_id, venda_devolucao_item_id, usuario_id,
        tipo, origem, quantidade, saldo_anterior, saldo_posterior, observacao
      )
      VALUES (
        p_empresa_id, v_vi.produto_id, p_venda_id, v_vi.id, v_item_id, p_usuario_id,
        'DEVOLUCAO_VENDA', 'DEVOLUCAO_VENDA', v_req.quantidade, v_saldo_anterior, v_saldo_posterior,
        'Devolução da venda #' || COALESCE(v_venda.numero::text, '')
      )
      RETURNING id INTO v_mov_id;
      UPDATE public.vendas_devolucoes_mercadoria_itens SET estoque_movimentacao_id = v_mov_id
      WHERE id = v_item_id;
    END IF;

    -- Fiado em aberto deste item: abate primeiro (não é dinheiro devolvido).
    v_abate := 0;
    SELECT ci.* INTO v_ci
    FROM public.carteira_cliente_itens AS ci
    WHERE ci.empresa_id = p_empresa_id AND ci.venda_item_id = v_vi.id
      AND ci.status IN ('ABERTO', 'PARCIAL') AND ci.valor_aberto > 0
    ORDER BY ci.id
    LIMIT 1
    FOR UPDATE;
    IF FOUND AND v_valor > 0 THEN
      v_abate := LEAST(v_valor, v_ci.valor_aberto);
      UPDATE public.carteira_cliente_itens AS ci
      SET valor_aberto = ci.valor_aberto - v_abate,
          status = CASE
            WHEN ci.valor_aberto - v_abate > 0 THEN ci.status
            WHEN ci.valor_aberto = ci.valor_original THEN 'CANCELADO'
            ELSE 'QUITADO'
          END,
          updated_at = now()
      WHERE ci.id = v_ci.id;
      UPDATE public.carteira_cliente_titulos AS t
      SET valor_aberto = t.valor_aberto - v_abate, updated_at = now()
      WHERE t.empresa_id = p_empresa_id AND t.id = v_ci.titulo_id;
      INSERT INTO public.carteira_cliente_movimentacoes (
        empresa_id, cliente_id, usuario_id, tipo, origem, valor, venda_id, titulo_id, descricao
      )
      VALUES (
        p_empresa_id, v_ci.cliente_id, p_usuario_id, 'ESTORNO', 'DEVOLUCAO_VENDA', v_abate, p_venda_id, v_ci.titulo_id,
        'Abatimento do fiado pela devolução de ' || COALESCE(v_vi.produto_nome, 'item')
          || ' da venda nº ' || COALESCE(v_venda.numero::text, 'sem número')
      );
      UPDATE public.vendas_devolucoes_mercadoria_itens SET valor_abatido_carteira = v_abate
      WHERE id = v_item_id;
      IF NOT v_ci.titulo_id = ANY (v_titulos) THEN
        v_titulos := v_titulos || v_ci.titulo_id;
      END IF;
    END IF;

    v_total := v_total + v_valor;
    v_abatido := v_abatido + v_abate;
  END LOOP;

  -- Títulos que zeraram: quitado se houve recebimento, cancelado se não.
  FOREACH v_titulo IN ARRAY v_titulos LOOP
    UPDATE public.carteira_cliente_titulos AS t
    SET status = CASE
          WHEN t.valor_aberto > 0 THEN t.status
          WHEN EXISTS (
            SELECT 1 FROM public.carteira_cliente_itens AS ci
            WHERE ci.empresa_id = t.empresa_id AND ci.titulo_id = t.id AND ci.status IN ('QUITADO', 'PARCIAL')
          ) THEN 'QUITADO'
          ELSE 'CANCELADO'
        END
    WHERE t.empresa_id = p_empresa_id AND t.id = v_titulo;
  END LOOP;
  IF array_length(v_titulos, 1) > 0 AND v_venda.cliente_id IS NOT NULL THEN
    PERFORM public.carteira_recalcular_saldo_cliente_interno(p_empresa_id, v_venda.cliente_id);
  END IF;

  v_restante := v_total - v_abatido;

  IF v_restante > 0 AND v_destino = 'CREDITO' THEN
    IF v_venda.cliente_id IS NULL THEN
      RAISE EXCEPTION 'Crédito exige cliente identificado na venda. Escolha a devolução do valor.';
    END IF;
    INSERT INTO public.carteira_cliente_creditos (
      empresa_id, cliente_id, origem, venda_id, recebimento_id, valor_original, valor_disponivel, status, observacao
    )
    VALUES (
      p_empresa_id, v_venda.cliente_id, 'DEVOLUCAO_VENDA', p_venda_id, NULL, v_restante, v_restante, 'DISPONIVEL',
      'Crédito pela devolução de mercadoria da venda nº ' || COALESCE(v_venda.numero::text, 'sem número')
    );
    INSERT INTO public.carteira_cliente_movimentacoes (
      empresa_id, cliente_id, usuario_id, tipo, origem, valor, venda_id, descricao
    )
    VALUES (
      p_empresa_id, v_venda.cliente_id, p_usuario_id, 'CREDITO', 'CREDITO_DEVOLUCAO_VENDA', v_restante, p_venda_id,
      'Crédito ao cliente pela devolução de mercadoria da venda nº ' || COALESCE(v_venda.numero::text, 'sem número')
    );
    v_credito := v_restante;
  ELSIF v_restante > 0 THEN
    -- Só pode voltar ao cliente o que ele pagou diretamente na venda e ainda não foi restituído.
    SELECT COALESCE(SUM(p.disponivel), 0), count(*) INTO v_disponivel_total, v_qtd_pagamentos
    FROM public.vendas_devolucao_pagamentos_disponiveis_interno(p_empresa_id, p_venda_id) AS p;
    IF v_disponivel_total < v_restante THEN
      RAISE EXCEPTION 'O valor a restituir (R$ %) supera o que foi pago diretamente nesta venda e ainda não foi restituído (R$ %). Escolha crédito ao cliente.',
        v_restante, v_disponivel_total;
    END IF;

    IF p_restituicoes IS NOT NULL AND jsonb_array_length(p_restituicoes) > 0 THEN
      IF (SELECT count(*) FROM jsonb_array_elements(p_restituicoes)) <> (
        SELECT count(DISTINCT e ->> 'pagamento_id') FROM jsonb_array_elements(p_restituicoes) AS e
      ) THEN
        RAISE EXCEPTION 'Um mesmo pagamento foi informado mais de uma vez na restituição.';
      END IF;
      IF EXISTS (
        SELECT 1 FROM jsonb_array_elements(p_restituicoes) AS e
        WHERE (e ->> 'valor') IS NULL OR (e ->> 'valor')::numeric < 0
      ) THEN
        RAISE EXCEPTION 'Valor de restituição inválido.';
      END IF;
      IF EXISTS (
        SELECT 1 FROM jsonb_array_elements(p_restituicoes) AS e
        LEFT JOIN public.vendas_devolucao_pagamentos_disponiveis_interno(p_empresa_id, p_venda_id) AS p
          ON p.pagamento_id = (e ->> 'pagamento_id')::uuid
        WHERE round((e ->> 'valor')::numeric, 2) > 0
          AND (p.pagamento_id IS NULL OR round((e ->> 'valor')::numeric, 2) > p.disponivel)
      ) THEN
        RAISE EXCEPTION 'A restituição informada para um pagamento supera o que ele ainda permite devolver ou o pagamento não é desta venda.';
      END IF;
      SELECT COALESCE(SUM(round((e ->> 'valor')::numeric, 2)), 0) INTO v_alocado
      FROM jsonb_array_elements(p_restituicoes) AS e;
      IF v_alocado <> v_restante THEN
        RAISE EXCEPTION 'A soma da restituição por forma de pagamento precisa ser R$ %.', v_restante;
      END IF;
      v_alocacao := (
        SELECT jsonb_object_agg(e ->> 'pagamento_id', round((e ->> 'valor')::numeric, 2))
        FROM jsonb_array_elements(p_restituicoes) AS e
        WHERE round((e ->> 'valor')::numeric, 2) > 0
      );
    ELSE
      -- Proporcional ao que cada pagamento ainda permite devolver; o último recebe a diferença de centavos.
      SELECT jsonb_object_agg(a.pagamento_id::text, a.alocado), bool_and(a.alocado <= a.disponivel AND a.alocado >= 0)
      INTO v_alocacao, v_ok
      FROM (
        SELECT q.pagamento_id, q.disponivel,
          CASE WHEN q.rn = q.cnt
            THEN v_restante - COALESCE(SUM(q.parcial) OVER (ORDER BY q.disponivel, q.pagamento_id
                   ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0)
            ELSE q.parcial
          END AS alocado
        FROM (
          SELECT p.pagamento_id, p.disponivel,
            LEAST(round(v_restante * p.disponivel / v_disponivel_total, 2), p.disponivel) AS parcial,
            row_number() OVER (ORDER BY p.disponivel, p.pagamento_id) AS rn,
            count(*) OVER () AS cnt
          FROM public.vendas_devolucao_pagamentos_disponiveis_interno(p_empresa_id, p_venda_id) AS p
        ) AS q
      ) AS a;
      IF NOT COALESCE(v_ok, false) THEN
        RAISE EXCEPTION 'Não foi possível dividir a restituição entre os pagamentos. Informe a divisão manualmente.';
      END IF;
    END IF;

    INSERT INTO public.vendas_devolucoes (
      empresa_id, venda_id, venda_numero, cliente_nome, origem, origem_id,
      forma_pagamento_id, forma_tipo, forma_codigo, forma_nome, afeta_caixa_fisico,
      valor, movimento_original_id, criado_por, devolucao_mercadoria_id, pagamento_origem_id
    )
    SELECT
      p_empresa_id, p_venda_id, v_venda.numero,
      (SELECT NULLIF(btrim(c.nome), '') FROM public.clientes AS c
       WHERE c.empresa_id = p_empresa_id AND c.id = v_venda.cliente_id),
      'devolucao_mercadoria', gen_random_uuid(),
      p.forma_pagamento_id, p.forma_tipo, p.forma_codigo, p.forma_nome, COALESCE(p.afeta_caixa_fisico, false),
      (v_alocacao ->> p.pagamento_id::text)::numeric,
      (
        SELECT m.id FROM public.caixa_movimentacoes AS m
        WHERE m.empresa_id = p_empresa_id AND m.venda_id = p_venda_id
          AND m.tipo IN ('venda', 'ajuste_venda')
        ORDER BY (m.origem_id IS NOT DISTINCT FROM p.pagamento_id) DESC,
                 (m.forma_pagamento_id IS NOT DISTINCT FROM p.forma_pagamento_id) DESC,
                 m.created_at, m.id
        LIMIT 1
      ),
      p_usuario_id, v_dev_id, p.pagamento_id
    FROM public.vendas_devolucao_pagamentos_disponiveis_interno(p_empresa_id, p_venda_id) AS p
    WHERE (v_alocacao ->> p.pagamento_id::text)::numeric > 0;
    v_restituicao := v_restante;

    IF v_devolver THEN
      FOR v_id IN
        SELECT d.id FROM public.vendas_devolucoes AS d
        WHERE d.empresa_id = p_empresa_id AND d.devolucao_mercadoria_id = v_dev_id
          AND d.status = 'pendente' AND d.afeta_caixa_fisico
        ORDER BY d.id
      LOOP
        PERFORM public.vendas_registrar_devolucao_interno(p_empresa_id, p_usuario_id, v_id);
      END LOOP;
    END IF;
  END IF;

  UPDATE public.vendas_devolucoes_mercadoria
  SET valor_total = v_total,
      valor_abatido_carteira = v_abatido,
      valor_credito = v_credito,
      valor_restituicao = v_restituicao,
      updated_at = now()
  WHERE empresa_id = p_empresa_id AND id = v_dev_id;

  RETURN public.vendas_devolucao_mercadoria_resumo_interno(p_empresa_id, v_dev_id)
    || jsonb_build_object('reutilizada', false);
END;
$$;

-- ---------------------------------------------------------------------------
-- Acesso: só o servidor, depois de validar sessão, plano e permissão.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.vendas_possui_devolucao_mercadoria_interno(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.vendas_bloquear_apos_devolucao() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.vendas_devolucao_mercadoria_resumo_interno(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.vendas_devolucao_pagamentos_disponiveis_interno(uuid, uuid) FROM PUBLIC, anon, authenticated;
-- Leitura para a tela de devolução, pelo servidor, depois de validar sessão e permissão.
GRANT EXECUTE ON FUNCTION public.vendas_devolucao_pagamentos_disponiveis_interno(uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.srv_registrar_devolucao_mercadoria(uuid, uuid, uuid, uuid, jsonb, text, text, jsonb, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.srv_registrar_devolucao_mercadoria(uuid, uuid, uuid, uuid, jsonb, text, text, jsonb, boolean)
  TO service_role;

DO $conferencia$
DECLARE
  v_fn record;
BEGIN
  FOR v_fn IN
    SELECT p.oid, p.proname FROM pg_proc AS p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN ('srv_registrar_devolucao_mercadoria', 'vendas_possui_devolucao_mercadoria_interno',
                        'vendas_devolucao_mercadoria_resumo_interno', 'vendas_bloquear_apos_devolucao',
                        'vendas_devolucao_pagamentos_disponiveis_interno', 'fiscal_operacoes_origem_mesma_empresa')
  LOOP
    IF has_function_privilege('anon', v_fn.oid, 'EXECUTE') OR has_function_privilege('authenticated', v_fn.oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'A função % ficou aberta ao navegador.', v_fn.proname;
    END IF;
  END LOOP;
  IF NOT has_function_privilege('service_role',
    'public.srv_registrar_devolucao_mercadoria(uuid, uuid, uuid, uuid, jsonb, text, text, jsonb, boolean)'::regprocedure,
    'EXECUTE') THEN
    RAISE EXCEPTION 'O servidor perdeu o acesso à devolução de mercadoria.';
  END IF;
END;
$conferencia$;

NOTIFY pgrst, 'reload schema';

COMMIT;
