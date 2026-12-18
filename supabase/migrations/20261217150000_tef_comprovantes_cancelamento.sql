-- Comprovantes originais de cancelamento TEF devolvidos pela PayGo.
-- Não aplicar automaticamente: exige autorização do responsável.
-- Sem esta tabela o sistema usa somente o journal do computador que fez o cancelamento.
-- Guarda o texto impresso pela rede, com o cartão já mascarado. Não guarda PAN completo, PIN nem trilha.
-- O texto não pode ser regravado: service_role só insere e completa o vínculo com a venda.

BEGIN;

CREATE TABLE IF NOT EXISTS public.tef_comprovantes_cancelamento (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas (id),
  venda_id uuid REFERENCES public.vendas (id) ON DELETE RESTRICT,
  terminal_id uuid NOT NULL,
  ambiente text NOT NULL,
  chave text NOT NULL,
  requisicao text,
  referencia text,
  referencia_original text,
  autorizacao_original text,
  valor_centavos integer,
  via_estabelecimento text,
  via_cliente text,
  concluido_em timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tef_comprovantes_cancelamento_chave_key UNIQUE (empresa_id, chave),
  CONSTRAINT tef_comprovantes_cancelamento_chave_check CHECK (chave ~ '^(adm|cancelamento):[A-Za-z0-9:-]{1,108}$'),
  CONSTRAINT tef_comprovantes_cancelamento_ambiente_check CHECK (ambiente IN ('homologacao', 'producao')),
  CONSTRAINT tef_comprovantes_cancelamento_valor_check CHECK (valor_centavos IS NULL OR valor_centavos > 0),
  CONSTRAINT tef_comprovantes_cancelamento_vias_check CHECK (
    (via_estabelecimento IS NOT NULL OR via_cliente IS NOT NULL)
    AND length(coalesce(via_estabelecimento, '')) <= 4096
    AND length(coalesce(via_cliente, '')) <= 4096
  )
);

COMMENT ON TABLE public.tef_comprovantes_cancelamento IS
  'Vias originais do cancelamento TEF, por empresa, ligadas à operação e, quando comprovada, à venda original.';

CREATE INDEX IF NOT EXISTS tef_comprovantes_cancelamento_venda_idx
  ON public.tef_comprovantes_cancelamento (empresa_id, venda_id)
  WHERE venda_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS tef_comprovantes_cancelamento_data_idx
  ON public.tef_comprovantes_cancelamento (empresa_id, ambiente, concluido_em DESC);

ALTER TABLE public.tef_comprovantes_cancelamento ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tef_comprovantes_cancelamento_select ON public.tef_comprovantes_cancelamento;
CREATE POLICY tef_comprovantes_cancelamento_select
  ON public.tef_comprovantes_cancelamento
  FOR SELECT
  TO authenticated
  USING (public.tem_acesso_empresa(empresa_id));

REVOKE ALL ON TABLE public.tef_comprovantes_cancelamento FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.tef_comprovantes_cancelamento TO authenticated;
GRANT SELECT, INSERT ON TABLE public.tef_comprovantes_cancelamento TO service_role;
GRANT UPDATE (venda_id) ON TABLE public.tef_comprovantes_cancelamento TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
