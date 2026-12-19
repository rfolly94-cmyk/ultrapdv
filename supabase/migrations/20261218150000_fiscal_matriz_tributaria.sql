-- Fase 1 do motor fiscal: base da matriz tributária multiempresa.
-- NÃO APLICAR sem autorização explícita do responsável.
--
-- 1. Regras da matriz por empresa (fiscal_matriz_regras), com vigência,
--    versão e histórico imutável. Critérios nulos funcionam como "qualquer valor".
--    Resultado nulo mantém o valor do grupo fiscal (regra base).
-- 2. Tabelas oficiais de referência globais e versionadas (fiscal_tabelas_versoes,
--    fiscal_regras_uf, fiscal_aliquotas_icms_uf, fiscal_mva, fiscal_beneficios_uf).
--    Somente leitura para o cliente; carga só pelo service_role (Master).
--    Esta migration não insere alíquotas, MVA nem benefícios: nada é inventado.
-- 3. Regime de apuração federal da empresa (empresas_fiscal.regime_federal),
--    separado do CRT. Opcional e sem preenchimento automático.
--
-- Sem esta migration aplicada, o motor funciona só com a regra base
-- (grupo fiscal), exatamente como hoje.

BEGIN;

-- ---------------------------------------------------------------- regime federal

ALTER TABLE public.empresas_fiscal
  ADD COLUMN IF NOT EXISTS regime_federal text;

ALTER TABLE public.empresas_fiscal
  DROP CONSTRAINT IF EXISTS empresas_fiscal_regime_federal_check;
ALTER TABLE public.empresas_fiscal
  ADD CONSTRAINT empresas_fiscal_regime_federal_check CHECK (
    regime_federal IS NULL
    OR regime_federal IN ('mei', 'simples_nacional', 'lucro_presumido', 'lucro_real')
  );

COMMENT ON COLUMN public.empresas_fiscal.regime_federal IS
  'Regime de apuração federal (PIS/COFINS/IRPJ), independente do CRT. Nulo = não informado.';

-- -------------------------------------------------------- versões das tabelas

CREATE TABLE IF NOT EXISTS public.fiscal_tabelas_versoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tabela text NOT NULL,
  versao text NOT NULL,
  fonte text NOT NULL,
  fonte_url text,
  hash_sha256 text,
  vigencia_inicio date NOT NULL,
  observacao text,
  carregado_em timestamptz NOT NULL DEFAULT now(),
  carregado_por uuid,
  CONSTRAINT fiscal_tabelas_versoes_unica UNIQUE (tabela, versao),
  CONSTRAINT fiscal_tabelas_versoes_tabela_check CHECK (
    tabela IN ('regras_uf', 'aliquotas_icms_uf', 'mva', 'beneficios_uf', 'cclasstrib', 'ncm', 'cest')
  ),
  CONSTRAINT fiscal_tabelas_versoes_hash_check CHECK (
    hash_sha256 IS NULL OR hash_sha256 ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT fiscal_tabelas_versoes_fonte_check CHECK (length(btrim(fonte)) > 0)
);

COMMENT ON TABLE public.fiscal_tabelas_versoes IS
  'Controle de carga das tabelas fiscais oficiais: versão, fonte, hash e vigência. Global e somente leitura para o cliente.';

-- --------------------------------------------------------------- regras por UF

CREATE TABLE IF NOT EXISTS public.fiscal_regras_uf (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  uf text NOT NULL,
  chave text NOT NULL,
  valor jsonb NOT NULL,
  vigencia_inicio date NOT NULL,
  vigencia_fim date,
  fonte text NOT NULL,
  fonte_url text,
  tabela_versao_id uuid REFERENCES public.fiscal_tabelas_versoes (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fiscal_regras_uf_unica UNIQUE (uf, chave, vigencia_inicio),
  CONSTRAINT fiscal_regras_uf_uf_check CHECK (uf IN (
    'AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA',
    'PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'
  )),
  CONSTRAINT fiscal_regras_uf_chave_check CHECK (chave ~ '^[a-z0-9_]+(\.[a-z0-9_]+)+$'),
  CONSTRAINT fiscal_regras_uf_vigencia_check CHECK (vigencia_fim IS NULL OR vigencia_fim >= vigencia_inicio),
  CONSTRAINT fiscal_regras_uf_fonte_check CHECK (length(btrim(fonte)) > 0)
);

COMMENT ON TABLE public.fiscal_regras_uf IS
  'Exigências estaduais parametrizadas (prazos, limites da NFC-e, cBenef, vinculação de pagamento, contingência), com vigência e fonte. Uma única fonte para as 27 UFs.';

-- ------------------------------------------------------- alíquotas de ICMS

CREATE TABLE IF NOT EXISTS public.fiscal_aliquotas_icms_uf (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  uf_origem text NOT NULL,
  uf_destino text NOT NULL,
  ncm_prefixo text,
  aliquota numeric(7,4) NOT NULL,
  aliquota_fcp numeric(7,4),
  vigencia_inicio date NOT NULL,
  vigencia_fim date,
  fonte text NOT NULL,
  tabela_versao_id uuid REFERENCES public.fiscal_tabelas_versoes (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fiscal_aliquotas_icms_uf_ufs_check CHECK (
    uf_origem ~ '^[A-Z]{2}$' AND uf_destino ~ '^[A-Z]{2}$'
  ),
  CONSTRAINT fiscal_aliquotas_icms_uf_ncm_check CHECK (ncm_prefixo IS NULL OR ncm_prefixo ~ '^\d{2,8}$'),
  CONSTRAINT fiscal_aliquotas_icms_uf_valores_check CHECK (
    aliquota >= 0 AND aliquota <= 100 AND (aliquota_fcp IS NULL OR (aliquota_fcp >= 0 AND aliquota_fcp <= 100))
  ),
  CONSTRAINT fiscal_aliquotas_icms_uf_vigencia_check CHECK (vigencia_fim IS NULL OR vigencia_fim >= vigencia_inicio),
  CONSTRAINT fiscal_aliquotas_icms_uf_fonte_check CHECK (length(btrim(fonte)) > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS fiscal_aliquotas_icms_uf_unica
  ON public.fiscal_aliquotas_icms_uf (uf_origem, uf_destino, coalesce(ncm_prefixo, ''), vigencia_inicio);

COMMENT ON TABLE public.fiscal_aliquotas_icms_uf IS
  'Alíquotas de ICMS internas (origem = destino) e interestaduais, com FCP, por vigência e fonte oficial.';

-- --------------------------------------------------------------------- MVA

CREATE TABLE IF NOT EXISTS public.fiscal_mva (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  uf_origem text NOT NULL,
  uf_destino text NOT NULL,
  ncm_prefixo text,
  cest text,
  mva_original numeric(9,4) NOT NULL,
  base_legal text NOT NULL,
  vigencia_inicio date NOT NULL,
  vigencia_fim date,
  tabela_versao_id uuid REFERENCES public.fiscal_tabelas_versoes (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fiscal_mva_ufs_check CHECK (uf_origem ~ '^[A-Z]{2}$' AND uf_destino ~ '^[A-Z]{2}$'),
  CONSTRAINT fiscal_mva_criterio_check CHECK (ncm_prefixo IS NOT NULL OR cest IS NOT NULL),
  CONSTRAINT fiscal_mva_ncm_check CHECK (ncm_prefixo IS NULL OR ncm_prefixo ~ '^\d{2,8}$'),
  CONSTRAINT fiscal_mva_cest_check CHECK (cest IS NULL OR cest ~ '^\d{7}$'),
  CONSTRAINT fiscal_mva_valor_check CHECK (mva_original >= 0),
  CONSTRAINT fiscal_mva_vigencia_check CHECK (vigencia_fim IS NULL OR vigencia_fim >= vigencia_inicio)
);

COMMENT ON TABLE public.fiscal_mva IS
  'MVA original por protocolo/convênio (UF de origem e destino, NCM/CEST), com base legal e vigência.';

-- ------------------------------------------------------------- benefícios UF

CREATE TABLE IF NOT EXISTS public.fiscal_beneficios_uf (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  uf text NOT NULL,
  codigo text NOT NULL,
  descricao text NOT NULL,
  cst_aplicaveis text[] NOT NULL DEFAULT '{}',
  vigencia_inicio date NOT NULL,
  vigencia_fim date,
  fonte text NOT NULL,
  tabela_versao_id uuid REFERENCES public.fiscal_tabelas_versoes (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fiscal_beneficios_uf_unica UNIQUE (uf, codigo, vigencia_inicio),
  CONSTRAINT fiscal_beneficios_uf_uf_check CHECK (uf ~ '^[A-Z]{2}$'),
  CONSTRAINT fiscal_beneficios_uf_codigo_check CHECK (codigo ~ '^[A-Z]{2}[A-Z0-9]{6}$'),
  CONSTRAINT fiscal_beneficios_uf_vigencia_check CHECK (vigencia_fim IS NULL OR vigencia_fim >= vigencia_inicio)
);

COMMENT ON TABLE public.fiscal_beneficios_uf IS
  'Tabela de códigos de benefício fiscal (cBenef) por UF, com CSTs aplicáveis, vigência e fonte.';

-- ---------------------------------------------------- matriz por empresa

CREATE TABLE IF NOT EXISTS public.fiscal_matriz_regras (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas (id),
  nome text NOT NULL,
  descricao text,
  ativo boolean NOT NULL DEFAULT true,
  versao integer NOT NULL DEFAULT 1,

  -- Critérios (nulo = qualquer valor)
  crt smallint,
  grupo_fiscal_id uuid REFERENCES public.grupos_fiscais (id),
  produto_id uuid REFERENCES public.produtos (id),
  ncm_prefixo text,
  cest text,
  origem_produto text,
  natureza_operacao_id uuid REFERENCES public.fiscal_naturezas_operacao (id),
  modelo text,
  finalidade text,
  operacao text,
  uf_destino text,
  codigo_municipio_destino text,
  tipo_destinatario text,
  consumidor_final boolean,
  vigencia_inicio date NOT NULL,
  vigencia_fim date,

  -- Resultado (nulo = mantém o valor da regra base/grupo fiscal)
  cfop text,
  icms_cst_csosn text,
  icms_modalidade_bc text,
  icms_aliquota numeric(7,4),
  icms_percentual_reducao_bc numeric(7,4),
  icms_codigo_beneficio text,
  icms_percentual_diferimento numeric(7,4),
  icms_motivo_desoneracao text,
  fcp_aliquota numeric(7,4),
  icms_st_modalidade_bc text,
  icms_st_mva numeric(9,4),
  icms_st_aliquota numeric(7,4),
  icms_st_percentual_reducao_bc numeric(7,4),
  fcp_st_aliquota numeric(7,4),
  pis_cst text,
  pis_aliquota numeric(7,4),
  cofins_cst text,
  cofins_aliquota numeric(7,4),
  ipi_cst text,
  ipi_aliquota numeric(7,4),
  cst_ibscbs text,
  classificacao_ibscbs text,
  informacao_adicional text,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,

  CONSTRAINT fiscal_matriz_regras_nome_check CHECK (length(btrim(nome)) BETWEEN 1 AND 120),
  CONSTRAINT fiscal_matriz_regras_crt_check CHECK (crt IS NULL OR crt IN (1, 2, 3, 4)),
  CONSTRAINT fiscal_matriz_regras_ncm_check CHECK (ncm_prefixo IS NULL OR ncm_prefixo ~ '^\d{2,8}$'),
  CONSTRAINT fiscal_matriz_regras_cest_check CHECK (cest IS NULL OR cest ~ '^\d{7}$'),
  CONSTRAINT fiscal_matriz_regras_origem_check CHECK (origem_produto IS NULL OR origem_produto ~ '^[0-8]$'),
  CONSTRAINT fiscal_matriz_regras_modelo_check CHECK (modelo IS NULL OR modelo IN ('55', '65')),
  CONSTRAINT fiscal_matriz_regras_finalidade_check CHECK (finalidade IS NULL OR finalidade IN ('1','2','3','4','5','6')),
  CONSTRAINT fiscal_matriz_regras_operacao_check CHECK (operacao IS NULL OR operacao IN ('interna', 'interestadual', 'exterior')),
  CONSTRAINT fiscal_matriz_regras_uf_check CHECK (uf_destino IS NULL OR uf_destino IN (
    'AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA',
    'PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO','EX'
  )),
  CONSTRAINT fiscal_matriz_regras_municipio_check CHECK (codigo_municipio_destino IS NULL OR codigo_municipio_destino ~ '^\d{7}$'),
  CONSTRAINT fiscal_matriz_regras_destinatario_check CHECK (
    tipo_destinatario IS NULL OR tipo_destinatario IN ('contribuinte', 'isento', 'nao_contribuinte')
  ),
  CONSTRAINT fiscal_matriz_regras_vigencia_check CHECK (vigencia_fim IS NULL OR vigencia_fim >= vigencia_inicio),
  CONSTRAINT fiscal_matriz_regras_cfop_check CHECK (cfop IS NULL OR cfop ~ '^[1-7]\d{3}$'),
  CONSTRAINT fiscal_matriz_regras_icms_check CHECK (icms_cst_csosn IS NULL OR icms_cst_csosn ~ '^\d{2,3}$'),
  CONSTRAINT fiscal_matriz_regras_cbenef_check CHECK (icms_codigo_beneficio IS NULL OR icms_codigo_beneficio ~ '^[A-Z]{2}[A-Z0-9]{6}$'),
  CONSTRAINT fiscal_matriz_regras_pis_check CHECK (pis_cst IS NULL OR pis_cst ~ '^\d{2}$'),
  CONSTRAINT fiscal_matriz_regras_cofins_check CHECK (cofins_cst IS NULL OR cofins_cst ~ '^\d{2}$'),
  CONSTRAINT fiscal_matriz_regras_ipi_check CHECK (ipi_cst IS NULL OR ipi_cst ~ '^\d{2}$'),
  CONSTRAINT fiscal_matriz_regras_ibscbs_check CHECK (
    (cst_ibscbs IS NULL OR cst_ibscbs ~ '^\d{3}$')
    AND (classificacao_ibscbs IS NULL OR classificacao_ibscbs ~ '^\d{6}$')
  ),
  CONSTRAINT fiscal_matriz_regras_percentuais_check CHECK (
    coalesce(icms_aliquota, 0) BETWEEN 0 AND 100
    AND coalesce(icms_percentual_reducao_bc, 0) BETWEEN 0 AND 100
    AND coalesce(icms_percentual_diferimento, 0) BETWEEN 0 AND 100
    AND coalesce(fcp_aliquota, 0) BETWEEN 0 AND 100
    AND coalesce(icms_st_aliquota, 0) BETWEEN 0 AND 100
    AND coalesce(icms_st_percentual_reducao_bc, 0) BETWEEN 0 AND 100
    AND coalesce(fcp_st_aliquota, 0) BETWEEN 0 AND 100
    AND coalesce(icms_st_mva, 0) >= 0
    AND coalesce(pis_aliquota, 0) BETWEEN 0 AND 100
    AND coalesce(cofins_aliquota, 0) BETWEEN 0 AND 100
    AND coalesce(ipi_aliquota, 0) BETWEEN 0 AND 100
  ),
  CONSTRAINT fiscal_matriz_regras_resultado_check CHECK (
    num_nonnulls(
      cfop, icms_cst_csosn, icms_modalidade_bc, icms_aliquota, icms_percentual_reducao_bc,
      icms_codigo_beneficio, icms_percentual_diferimento, icms_motivo_desoneracao, fcp_aliquota,
      icms_st_modalidade_bc, icms_st_mva, icms_st_aliquota, icms_st_percentual_reducao_bc,
      fcp_st_aliquota, pis_cst, pis_aliquota, cofins_cst, cofins_aliquota, ipi_cst, ipi_aliquota,
      cst_ibscbs, classificacao_ibscbs, informacao_adicional
    ) > 0
  )
);

COMMENT ON TABLE public.fiscal_matriz_regras IS
  'Matriz tributária por empresa. A regra mais específica vigente vence; empate de especificidade é conflito e bloqueia a emissão.';

CREATE INDEX IF NOT EXISTS fiscal_matriz_regras_empresa_idx
  ON public.fiscal_matriz_regras (empresa_id, ativo, vigencia_inicio);

-- Referências (grupo, produto, natureza) precisam ser da mesma empresa.
CREATE OR REPLACE FUNCTION public.fiscal_matriz_regras_validar_empresa()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.grupo_fiscal_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.grupos_fiscais g
    WHERE g.id = NEW.grupo_fiscal_id AND g.empresa_id = NEW.empresa_id
  ) THEN
    RAISE EXCEPTION 'Grupo fiscal de outra empresa na matriz tributária.' USING ERRCODE = '42501';
  END IF;

  IF NEW.produto_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.produtos p
    WHERE p.id = NEW.produto_id AND p.empresa_id = NEW.empresa_id
  ) THEN
    RAISE EXCEPTION 'Produto de outra empresa na matriz tributária.' USING ERRCODE = '42501';
  END IF;

  IF NEW.natureza_operacao_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.fiscal_naturezas_operacao n
    WHERE n.id = NEW.natureza_operacao_id AND n.empresa_id = NEW.empresa_id
  ) THEN
    RAISE EXCEPTION 'Natureza de operação de outra empresa na matriz tributária.' USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.empresa_id <> OLD.empresa_id THEN
      RAISE EXCEPTION 'A empresa de uma regra da matriz não pode ser alterada.' USING ERRCODE = '42501';
    END IF;
    NEW.versao := OLD.versao + 1;
    NEW.updated_at := now();
    NEW.created_at := OLD.created_at;
    NEW.created_by := OLD.created_by;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fiscal_matriz_regras_validar_empresa() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS fiscal_matriz_regras_validar_empresa ON public.fiscal_matriz_regras;
CREATE TRIGGER fiscal_matriz_regras_validar_empresa
  BEFORE INSERT OR UPDATE ON public.fiscal_matriz_regras
  FOR EACH ROW EXECUTE FUNCTION public.fiscal_matriz_regras_validar_empresa();

-- Histórico imutável: cada versão anterior fica guardada (o snapshot da emissão
-- referencia regra + versão).
CREATE TABLE IF NOT EXISTS public.fiscal_matriz_regras_historico (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  regra_id uuid NOT NULL REFERENCES public.fiscal_matriz_regras (id),
  empresa_id uuid NOT NULL REFERENCES public.empresas (id),
  versao integer NOT NULL,
  dados jsonb NOT NULL,
  arquivado_em timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fiscal_matriz_regras_historico_unica UNIQUE (regra_id, versao)
);

CREATE INDEX IF NOT EXISTS fiscal_matriz_regras_historico_empresa_idx
  ON public.fiscal_matriz_regras_historico (empresa_id, regra_id);

CREATE OR REPLACE FUNCTION public.fiscal_matriz_regras_arquivar_versao()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.fiscal_matriz_regras_historico (regra_id, empresa_id, versao, dados)
  VALUES (OLD.id, OLD.empresa_id, OLD.versao, to_jsonb(OLD))
  ON CONFLICT (regra_id, versao) DO NOTHING;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fiscal_matriz_regras_arquivar_versao() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS fiscal_matriz_regras_arquivar_versao ON public.fiscal_matriz_regras;
CREATE TRIGGER fiscal_matriz_regras_arquivar_versao
  AFTER UPDATE ON public.fiscal_matriz_regras
  FOR EACH ROW EXECUTE FUNCTION public.fiscal_matriz_regras_arquivar_versao();

-- ------------------------------------------------------------------ RLS e grants

ALTER TABLE public.fiscal_tabelas_versoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fiscal_regras_uf ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fiscal_aliquotas_icms_uf ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fiscal_mva ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fiscal_beneficios_uf ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fiscal_matriz_regras ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fiscal_matriz_regras_historico ENABLE ROW LEVEL SECURITY;

-- Tabelas oficiais: leitura para usuários autenticados (dado público de referência).
DROP POLICY IF EXISTS fiscal_tabelas_versoes_select ON public.fiscal_tabelas_versoes;
CREATE POLICY fiscal_tabelas_versoes_select ON public.fiscal_tabelas_versoes
  FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS fiscal_regras_uf_select ON public.fiscal_regras_uf;
CREATE POLICY fiscal_regras_uf_select ON public.fiscal_regras_uf
  FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS fiscal_aliquotas_icms_uf_select ON public.fiscal_aliquotas_icms_uf;
CREATE POLICY fiscal_aliquotas_icms_uf_select ON public.fiscal_aliquotas_icms_uf
  FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS fiscal_mva_select ON public.fiscal_mva;
CREATE POLICY fiscal_mva_select ON public.fiscal_mva
  FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS fiscal_beneficios_uf_select ON public.fiscal_beneficios_uf;
CREATE POLICY fiscal_beneficios_uf_select ON public.fiscal_beneficios_uf
  FOR SELECT TO authenticated USING (true);

-- Matriz: cada empresa só lê as próprias regras. Escrita só pelo servidor
-- (service_role), depois de sessão, vínculo, plano e permissão.
DROP POLICY IF EXISTS fiscal_matriz_regras_select ON public.fiscal_matriz_regras;
CREATE POLICY fiscal_matriz_regras_select ON public.fiscal_matriz_regras
  FOR SELECT TO authenticated USING (public.tem_acesso_empresa(empresa_id));
DROP POLICY IF EXISTS fiscal_matriz_regras_historico_select ON public.fiscal_matriz_regras_historico;
CREATE POLICY fiscal_matriz_regras_historico_select ON public.fiscal_matriz_regras_historico
  FOR SELECT TO authenticated USING (public.tem_acesso_empresa(empresa_id));

REVOKE ALL ON TABLE
  public.fiscal_tabelas_versoes,
  public.fiscal_regras_uf,
  public.fiscal_aliquotas_icms_uf,
  public.fiscal_mva,
  public.fiscal_beneficios_uf,
  public.fiscal_matriz_regras,
  public.fiscal_matriz_regras_historico
FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON TABLE
  public.fiscal_tabelas_versoes,
  public.fiscal_regras_uf,
  public.fiscal_aliquotas_icms_uf,
  public.fiscal_mva,
  public.fiscal_beneficios_uf,
  public.fiscal_matriz_regras,
  public.fiscal_matriz_regras_historico
TO authenticated;

-- Carga das tabelas oficiais: só insert (nova versão/vigência), nunca regravação.
GRANT SELECT, INSERT ON TABLE
  public.fiscal_tabelas_versoes,
  public.fiscal_regras_uf,
  public.fiscal_aliquotas_icms_uf,
  public.fiscal_mva,
  public.fiscal_beneficios_uf
TO service_role;
-- Encerrar vigência é a única alteração permitida.
GRANT UPDATE (vigencia_fim) ON TABLE
  public.fiscal_regras_uf,
  public.fiscal_aliquotas_icms_uf,
  public.fiscal_mva,
  public.fiscal_beneficios_uf
TO service_role;

-- Matriz: sem DELETE (regra sai por ativo = false ou vigência encerrada).
GRANT SELECT, INSERT, UPDATE ON TABLE public.fiscal_matriz_regras TO service_role;
GRANT SELECT ON TABLE public.fiscal_matriz_regras_historico TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
