-- Produção TEF autorizada por caixa, e não mais pela empresa inteira.
-- Não aplicar automaticamente: exige autorização do responsável.
-- A aprovação vale para uma instalação: reinstalar o ponto exige nova aprovação só daquele caixa.
-- tef_motor_empresas.producao_autorizada é preservada, mas o sistema passa apenas a desligá-la.
-- Se a versão anterior do sistema voltar, um caixa aprovado depois desta migration precisa de nova aprovação.

BEGIN;

CREATE TABLE IF NOT EXISTS public.tef_motor_terminais (
  empresa_id uuid NOT NULL REFERENCES public.empresas (id),
  terminal_id uuid NOT NULL,
  dispositivo_id uuid NOT NULL,
  nome text NOT NULL DEFAULT '',
  producao_autorizada boolean NOT NULL DEFAULT false,
  producao_journal text NOT NULL DEFAULT '',
  producao_autorizada_por uuid,
  producao_autorizada_em timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tef_motor_terminais_pkey PRIMARY KEY (empresa_id, terminal_id),
  CONSTRAINT tef_motor_terminais_nome_check CHECK (length(nome) <= 60),
  CONSTRAINT tef_motor_terminais_producao_check
    CHECK (NOT producao_autorizada OR (length(producao_journal) > 0 AND producao_autorizada_em IS NOT NULL))
);

COMMENT ON TABLE public.tef_motor_terminais IS
  'Caixas com TEF de cada empresa. Um computador pode ter um terminal para cada empresa. Sem senha, ponto ou chave privada.';

COMMENT ON COLUMN public.tef_motor_terminais.producao_journal IS
  'Instalação aprovada pelo administrador. A aprovação não vale para outra instalação do mesmo caixa.';

-- Preserva exatamente o caixa que já podia cobrar: empresa autorizada e o último teste de PinPad aprovado.
INSERT INTO public.tef_motor_terminais (
  empresa_id, terminal_id, dispositivo_id,
  producao_autorizada, producao_journal, producao_autorizada_por, producao_autorizada_em
)
SELECT
  ultimo.empresa_id, ultimo.terminal_id, ultimo.dispositivo_id,
  true, ultimo.journal_instalacao, ultimo.aprovado_por, now()
FROM (
  SELECT DISTINCT ON (p.empresa_id) p.*
  FROM public.tef_motor_pinpad_producao p
  ORDER BY p.empresa_id, p.created_at DESC
) AS ultimo
JOIN public.tef_motor_empresas e ON e.empresa_id = ultimo.empresa_id
WHERE e.producao_autorizada
  AND ultimo.aprovado
  AND length(ultimo.journal_instalacao) > 0
ON CONFLICT (empresa_id, terminal_id) DO NOTHING;

CREATE INDEX IF NOT EXISTS tef_motor_pinpad_producao_terminal_idx
  ON public.tef_motor_pinpad_producao (empresa_id, terminal_id, created_at DESC);

ALTER TABLE public.tef_motor_terminais ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tef_motor_terminais_select ON public.tef_motor_terminais;
CREATE POLICY tef_motor_terminais_select
  ON public.tef_motor_terminais
  FOR SELECT
  TO authenticated
  USING (public.tem_acesso_empresa(empresa_id));

REVOKE ALL ON public.tef_motor_terminais FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.tef_motor_terminais TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.tef_motor_terminais TO service_role;

COMMIT;
