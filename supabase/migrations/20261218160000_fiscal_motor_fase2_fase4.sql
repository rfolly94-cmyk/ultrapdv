-- Motor fiscal: Fases 2 e 4.
--
-- 1. empresas_fiscal.tp_regime_ibscbs (grupo nfe.empresa da Geranet, enum 1–4).
-- 2. Matriz tributária: parâmetros de cálculo (desoneração, pauta, MVA
--    ajustada, crédito do Simples, monofásico, exclusão do ICMS da base de
--    PIS/COFINS) e da Reforma (IBS/CBS, reduções, gTribSN, cAtivSN e os
--    marcadores que hoje BLOQUEIAM: IS, diferimento e crédito presumido).
-- 3. Tabelas oficiais: metadados de versão (publicação, vigência, arquivo e
--    integridade) e uma tabela genérica de itens versionados. SEM DADOS: a
--    carga é feita pelo importador a partir do arquivo oficial.
-- 4. Decisão fiscal congelada por documento (fiscal_decisoes_tributarias):
--    imutável, uma linha por decisão; mudança relevante gera nova linha.
--
-- Não altera dados existentes nem documentos emitidos. Tudo aditivo; colunas
-- novas são nulas (nulo = mantém a regra base), então o comportamento atual
-- das empresas não muda até alguém configurar uma regra.

BEGIN;

-- ------------------------------------------------------------ empresa: IBS/CBS

ALTER TABLE public.empresas_fiscal
  ADD COLUMN IF NOT EXISTS tp_regime_ibscbs text;

ALTER TABLE public.empresas_fiscal
  DROP CONSTRAINT IF EXISTS empresas_fiscal_tp_regime_ibscbs_check;
ALTER TABLE public.empresas_fiscal
  ADD CONSTRAINT empresas_fiscal_tp_regime_ibscbs_check CHECK (
    tp_regime_ibscbs IS NULL OR tp_regime_ibscbs IN ('1', '2', '3', '4')
  );

-- CRT 4 (MEI, Simples Nacional) e coerência com tpRegimeIBSCBS (NT 2026.005):
-- 1 só para CRT 1 ou 2 (opção pelo regime regular); 2, 3 e 4 só para CRT 3
-- com opção pendente pelo Simples. A restrição antiga (1, 2, 3) bloqueava o MEI.
DO $crt$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'empresas_fiscal'
       AND column_name = 'codigo_regime_tributario'
  ) THEN
    ALTER TABLE public.empresas_fiscal DROP CONSTRAINT IF EXISTS empresas_fiscal_crt_valido;
    ALTER TABLE public.empresas_fiscal ADD CONSTRAINT empresas_fiscal_crt_valido CHECK (
      codigo_regime_tributario IS NULL OR codigo_regime_tributario IN (1, 2, 3, 4)
    );
    ALTER TABLE public.empresas_fiscal DROP CONSTRAINT IF EXISTS empresas_fiscal_tp_regime_crt_check;
    ALTER TABLE public.empresas_fiscal ADD CONSTRAINT empresas_fiscal_tp_regime_crt_check CHECK (
      tp_regime_ibscbs IS NULL
      OR (tp_regime_ibscbs = '1' AND codigo_regime_tributario IN (1, 2))
      OR (tp_regime_ibscbs IN ('2', '3', '4') AND codigo_regime_tributario = 3)
    );
  END IF;
END
$crt$;

COMMENT ON COLUMN public.empresas_fiscal.tp_regime_ibscbs IS
  'Regime de IBS/CBS informado à Geranet (nfe.empresa.tpRegimeIBSCBS, enum 1–4 da OpenAPI). Nulo = não informado.';

-- --------------------------------------------------------- matriz: parâmetros

ALTER TABLE public.fiscal_matriz_regras
  ADD COLUMN IF NOT EXISTS icms_desoneracao_metodo text,
  ADD COLUMN IF NOT EXISTS icms_deduz_desoneracao boolean,
  ADD COLUMN IF NOT EXISTS icms_st_ajustar_mva boolean,
  ADD COLUMN IF NOT EXISTS icms_st_valor_pauta numeric(15,4),
  ADD COLUMN IF NOT EXISTS credito_sn_aliquota numeric(7,4),
  ADD COLUMN IF NOT EXISTS icms_monofasico_ad_rem numeric(15,4),
  ADD COLUMN IF NOT EXISTS pis_cofins_excluir_icms_base boolean,
  ADD COLUMN IF NOT EXISTS aliquota_ibs_uf numeric(7,4),
  ADD COLUMN IF NOT EXISTS aliquota_ibs_municipio numeric(7,4),
  ADD COLUMN IF NOT EXISTS aliquota_cbs numeric(7,4),
  ADD COLUMN IF NOT EXISTS percentual_reducao_ibs_uf numeric(7,4),
  ADD COLUMN IF NOT EXISTS percentual_reducao_ibs_municipio numeric(7,4),
  ADD COLUMN IF NOT EXISTS percentual_reducao_cbs numeric(7,4),
  ADD COLUMN IF NOT EXISTS c_ativ_sn text,
  ADD COLUMN IF NOT EXISTS ibs_sn_aliquota numeric(7,4),
  ADD COLUMN IF NOT EXISTS cbs_sn_aliquota numeric(7,4),
  ADD COLUMN IF NOT EXISTS imposto_seletivo_aplicavel boolean,
  ADD COLUMN IF NOT EXISTS ibscbs_percentual_diferimento numeric(7,4),
  ADD COLUMN IF NOT EXISTS ibscbs_credito_presumido_codigo text;

ALTER TABLE public.fiscal_matriz_regras
  DROP CONSTRAINT IF EXISTS fiscal_matriz_regras_fase2_check;
ALTER TABLE public.fiscal_matriz_regras
  ADD CONSTRAINT fiscal_matriz_regras_fase2_check CHECK (
    (icms_desoneracao_metodo IS NULL OR icms_desoneracao_metodo IN ('por_fora', 'por_dentro'))
    AND (c_ativ_sn IS NULL OR c_ativ_sn IN ('01', '02', '03', '04', '90'))
    AND (ibscbs_credito_presumido_codigo IS NULL OR ibscbs_credito_presumido_codigo ~ '^\d{1,3}$')
    AND coalesce(icms_st_valor_pauta, 0) >= 0
    AND coalesce(icms_monofasico_ad_rem, 0) >= 0
    AND coalesce(credito_sn_aliquota, 0) BETWEEN 0 AND 100
    AND coalesce(aliquota_ibs_uf, 0) BETWEEN 0 AND 100
    AND coalesce(aliquota_ibs_municipio, 0) BETWEEN 0 AND 100
    AND coalesce(aliquota_cbs, 0) BETWEEN 0 AND 100
    AND coalesce(percentual_reducao_ibs_uf, 0) BETWEEN 0 AND 100
    AND coalesce(percentual_reducao_ibs_municipio, 0) BETWEEN 0 AND 100
    AND coalesce(percentual_reducao_cbs, 0) BETWEEN 0 AND 100
    AND coalesce(ibs_sn_aliquota, 0) BETWEEN 0 AND 100
    AND coalesce(cbs_sn_aliquota, 0) BETWEEN 0 AND 100
    AND coalesce(ibscbs_percentual_diferimento, 0) BETWEEN 0 AND 100
  );

-- Uma regra precisa definir ao menos um resultado (inclui as colunas novas).
ALTER TABLE public.fiscal_matriz_regras
  DROP CONSTRAINT IF EXISTS fiscal_matriz_regras_resultado_check;
ALTER TABLE public.fiscal_matriz_regras
  ADD CONSTRAINT fiscal_matriz_regras_resultado_check CHECK (
    num_nonnulls(
      cfop, icms_cst_csosn, icms_modalidade_bc, icms_aliquota, icms_percentual_reducao_bc,
      icms_codigo_beneficio, icms_percentual_diferimento, icms_motivo_desoneracao, fcp_aliquota,
      icms_st_modalidade_bc, icms_st_mva, icms_st_aliquota, icms_st_percentual_reducao_bc,
      fcp_st_aliquota, pis_cst, pis_aliquota, cofins_cst, cofins_aliquota, ipi_cst, ipi_aliquota,
      cst_ibscbs, classificacao_ibscbs, informacao_adicional,
      icms_desoneracao_metodo, icms_deduz_desoneracao, icms_st_ajustar_mva, icms_st_valor_pauta,
      credito_sn_aliquota, icms_monofasico_ad_rem, pis_cofins_excluir_icms_base,
      aliquota_ibs_uf, aliquota_ibs_municipio, aliquota_cbs, percentual_reducao_ibs_uf,
      percentual_reducao_ibs_municipio, percentual_reducao_cbs, c_ativ_sn, ibs_sn_aliquota,
      cbs_sn_aliquota, imposto_seletivo_aplicavel, ibscbs_percentual_diferimento,
      ibscbs_credito_presumido_codigo
    ) > 0
  );

COMMENT ON COLUMN public.fiscal_matriz_regras.imposto_seletivo_aplicavel IS
  'Marcador: o item sofre Imposto Seletivo. A API da Geranet não tem o grupo IS; enquanto não tiver, a emissão é bloqueada.';
COMMENT ON COLUMN public.fiscal_matriz_regras.ibscbs_percentual_diferimento IS
  'Diferimento de IBS/CBS. Grupo ainda não homologado no motor: a emissão é bloqueada.';
COMMENT ON COLUMN public.fiscal_matriz_regras.ibscbs_credito_presumido_codigo IS
  'Crédito presumido de IBS/CBS. Grupo ainda não homologado no motor: a emissão é bloqueada.';

-- --------------------------------------------------- tabelas oficiais: versões

ALTER TABLE public.fiscal_tabelas_versoes
  ADD COLUMN IF NOT EXISTS publicado_em date,
  ADD COLUMN IF NOT EXISTS vigencia_fim date,
  ADD COLUMN IF NOT EXISTS arquivo_nome text,
  ADD COLUMN IF NOT EXISTS arquivo_tamanho_bytes bigint,
  ADD COLUMN IF NOT EXISTS total_registros integer,
  ADD COLUMN IF NOT EXISTS ambiente_carga text NOT NULL DEFAULT 'producao';

ALTER TABLE public.fiscal_tabelas_versoes
  DROP CONSTRAINT IF EXISTS fiscal_tabelas_versoes_tabela_check;
ALTER TABLE public.fiscal_tabelas_versoes
  ADD CONSTRAINT fiscal_tabelas_versoes_tabela_check CHECK (
    tabela IN (
      'regras_uf', 'aliquotas_icms_uf', 'mva', 'beneficios_uf', 'cclasstrib', 'ncm', 'cest',
      'cfop', 'cst_icms', 'csosn', 'cst_pis_cofins', 'cst_ipi', 'cst_ibscbs', 'cbenef',
      'aliquotas_interestaduais', 'fcp'
    )
  );

ALTER TABLE public.fiscal_tabelas_versoes
  DROP CONSTRAINT IF EXISTS fiscal_tabelas_versoes_fase4_check;
ALTER TABLE public.fiscal_tabelas_versoes
  ADD CONSTRAINT fiscal_tabelas_versoes_fase4_check CHECK (
    (vigencia_fim IS NULL OR vigencia_fim >= vigencia_inicio)
    AND (arquivo_tamanho_bytes IS NULL OR arquivo_tamanho_bytes > 0)
    AND (total_registros IS NULL OR total_registros >= 0)
    -- Carga de teste nunca convive com produção na mesma tabela global.
    AND ambiente_carga IN ('producao', 'teste')
    -- Carga oficial exige integridade do arquivo.
    AND (ambiente_carga = 'teste' OR (hash_sha256 IS NOT NULL AND arquivo_nome IS NOT NULL))
  );

-- --------------------------------------------- tabelas oficiais: itens (global)

CREATE TABLE IF NOT EXISTS public.fiscal_tabelas_oficiais_itens (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  versao_id uuid NOT NULL REFERENCES public.fiscal_tabelas_versoes (id),
  tabela text NOT NULL,
  codigo text NOT NULL,
  descricao text,
  dados jsonb NOT NULL DEFAULT '{}'::jsonb,
  vigencia_inicio date NOT NULL,
  vigencia_fim date,
  CONSTRAINT fiscal_tabelas_oficiais_itens_unica UNIQUE (versao_id, codigo, vigencia_inicio),
  CONSTRAINT fiscal_tabelas_oficiais_itens_codigo_check CHECK (codigo ~ '^[0-9A-Za-z.]{1,20}$'),
  CONSTRAINT fiscal_tabelas_oficiais_itens_vigencia_check CHECK (vigencia_fim IS NULL OR vigencia_fim >= vigencia_inicio),
  CONSTRAINT fiscal_tabelas_oficiais_itens_dados_check CHECK (jsonb_typeof(dados) = 'object')
);

COMMENT ON TABLE public.fiscal_tabelas_oficiais_itens IS
  'Itens das tabelas oficiais (NCM, CEST, CFOP, CST, CSOSN, cClassTrib, cBenef...). Referência compartilhada: NÃO é decisão tributária de nenhuma empresa.';

CREATE INDEX IF NOT EXISTS fiscal_tabelas_oficiais_itens_busca_idx
  ON public.fiscal_tabelas_oficiais_itens (tabela, codigo, vigencia_inicio);

-- A tabela do item tem de ser a da versão (evita item de NCM em versão de CFOP).
CREATE OR REPLACE FUNCTION public.fiscal_tabelas_oficiais_itens_validar()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tabela text;
BEGIN
  SELECT v.tabela INTO v_tabela FROM public.fiscal_tabelas_versoes AS v WHERE v.id = NEW.versao_id;
  IF v_tabela IS NULL OR v_tabela <> NEW.tabela THEN
    RAISE EXCEPTION 'Item de tabela oficial incompatível com a versão informada.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fiscal_tabelas_oficiais_itens_validar() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS fiscal_tabelas_oficiais_itens_validar ON public.fiscal_tabelas_oficiais_itens;
CREATE TRIGGER fiscal_tabelas_oficiais_itens_validar
  BEFORE INSERT OR UPDATE ON public.fiscal_tabelas_oficiais_itens
  FOR EACH ROW EXECUTE FUNCTION public.fiscal_tabelas_oficiais_itens_validar();

-- Carga atômica de uma versão: ou entra a versão inteira, ou nada.
CREATE OR REPLACE FUNCTION public.rpc_importar_tabela_oficial(p_versao jsonb, p_itens jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
  v_total integer;
BEGIN
  IF jsonb_typeof(p_versao) <> 'object' OR jsonb_typeof(p_itens) <> 'array' THEN
    RAISE EXCEPTION 'Carga de tabela oficial inválida.' USING ERRCODE = '22023';
  END IF;
  v_total := jsonb_array_length(p_itens);
  IF v_total = 0 THEN
    RAISE EXCEPTION 'Carga de tabela oficial sem registros.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.fiscal_tabelas_versoes (
    tabela, versao, fonte, fonte_url, hash_sha256, vigencia_inicio, vigencia_fim, publicado_em,
    arquivo_nome, arquivo_tamanho_bytes, total_registros, ambiente_carga, observacao, carregado_por
  ) VALUES (
    p_versao->>'tabela',
    p_versao->>'versao',
    p_versao->>'fonte',
    nullif(p_versao->>'fonte_url', ''),
    nullif(p_versao->>'hash_sha256', ''),
    (p_versao->>'vigencia_inicio')::date,
    nullif(p_versao->>'vigencia_fim', '')::date,
    nullif(p_versao->>'publicado_em', '')::date,
    nullif(p_versao->>'arquivo_nome', ''),
    nullif(p_versao->>'arquivo_tamanho_bytes', '')::bigint,
    v_total,
    coalesce(nullif(p_versao->>'ambiente_carga', ''), 'producao'),
    nullif(p_versao->>'observacao', ''),
    nullif(p_versao->>'carregado_por', '')::uuid
  )
  RETURNING id INTO v_id;

  INSERT INTO public.fiscal_tabelas_oficiais_itens (versao_id, tabela, codigo, descricao, dados, vigencia_inicio, vigencia_fim)
  SELECT
    v_id,
    p_versao->>'tabela',
    i->>'codigo',
    nullif(i->>'descricao', ''),
    coalesce(i->'dados', '{}'::jsonb),
    coalesce(nullif(i->>'vigencia_inicio', '')::date, (p_versao->>'vigencia_inicio')::date),
    nullif(i->>'vigencia_fim', '')::date
  FROM jsonb_array_elements(p_itens) AS i;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_importar_tabela_oficial(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_importar_tabela_oficial(jsonb, jsonb) TO service_role;

-- ------------------------------------------------- decisão fiscal por documento

CREATE TABLE IF NOT EXISTS public.fiscal_decisoes_tributarias (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas (id),
  chave_documento text NOT NULL,
  modelo text NOT NULL,
  versao_motor integer NOT NULL,
  hash text NOT NULL,
  decisao jsonb NOT NULL,
  status text NOT NULL,
  diferencas jsonb NOT NULL DEFAULT '[]'::jsonb,
  substitui_id uuid REFERENCES public.fiscal_decisoes_tributarias (id),
  criado_por uuid,
  criado_em timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fiscal_decisoes_tributarias_modelo_check CHECK (modelo IN ('55', '65')),
  CONSTRAINT fiscal_decisoes_tributarias_status_check CHECK (status IN ('vigente', 'pendente_revalidacao')),
  CONSTRAINT fiscal_decisoes_tributarias_hash_check CHECK (hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT fiscal_decisoes_tributarias_chave_check CHECK (length(btrim(chave_documento)) BETWEEN 1 AND 120),
  CONSTRAINT fiscal_decisoes_tributarias_json_check CHECK (
    jsonb_typeof(decisao) = 'object' AND jsonb_typeof(diferencas) = 'array'
  )
);

COMMENT ON TABLE public.fiscal_decisoes_tributarias IS
  'Decisão tributária congelada na primeira tentativa de emissão (chave de idempotência do documento). Imutável: uma revalidação confirmada cria nova linha vigente que aponta a anterior.';

CREATE INDEX IF NOT EXISTS fiscal_decisoes_tributarias_doc_idx
  ON public.fiscal_decisoes_tributarias (empresa_id, chave_documento, status, criado_em DESC);

-- Só uma decisão inicial por documento (corrida entre duas tentativas).
CREATE UNIQUE INDEX IF NOT EXISTS fiscal_decisoes_tributarias_inicial_unica
  ON public.fiscal_decisoes_tributarias (empresa_id, chave_documento)
  WHERE status = 'vigente' AND substitui_id IS NULL;

-- A mesma divergência pendente não se repete a cada tentativa.
CREATE UNIQUE INDEX IF NOT EXISTS fiscal_decisoes_tributarias_pendente_unica
  ON public.fiscal_decisoes_tributarias (empresa_id, chave_documento, hash)
  WHERE status = 'pendente_revalidacao';

-- Imutável e sem troca de empresa: substitui_id precisa ser do mesmo documento.
CREATE OR REPLACE FUNCTION public.fiscal_decisoes_tributarias_proteger()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Decisão fiscal registrada é imutável.' USING ERRCODE = '42501';
  END IF;
  IF NEW.substitui_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.fiscal_decisoes_tributarias AS d
    WHERE d.id = NEW.substitui_id
      AND d.empresa_id = NEW.empresa_id
      AND d.chave_documento = NEW.chave_documento
  ) THEN
    RAISE EXCEPTION 'A decisão substituída precisa ser do mesmo documento e empresa.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fiscal_decisoes_tributarias_proteger() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS fiscal_decisoes_tributarias_proteger ON public.fiscal_decisoes_tributarias;
CREATE TRIGGER fiscal_decisoes_tributarias_proteger
  BEFORE INSERT OR UPDATE OR DELETE ON public.fiscal_decisoes_tributarias
  FOR EACH ROW EXECUTE FUNCTION public.fiscal_decisoes_tributarias_proteger();

-- ------------------------------------------------------------------ RLS e grants

ALTER TABLE public.fiscal_tabelas_oficiais_itens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fiscal_decisoes_tributarias ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS fiscal_tabelas_oficiais_itens_select ON public.fiscal_tabelas_oficiais_itens;
CREATE POLICY fiscal_tabelas_oficiais_itens_select ON public.fiscal_tabelas_oficiais_itens
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS fiscal_decisoes_tributarias_select ON public.fiscal_decisoes_tributarias;
CREATE POLICY fiscal_decisoes_tributarias_select ON public.fiscal_decisoes_tributarias
  FOR SELECT TO authenticated USING (public.tem_acesso_empresa(empresa_id));

REVOKE ALL ON TABLE
  public.fiscal_tabelas_oficiais_itens,
  public.fiscal_decisoes_tributarias
FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON TABLE public.fiscal_tabelas_oficiais_itens, public.fiscal_decisoes_tributarias TO authenticated;

-- Carga oficial: só insert; encerrar vigência é a única alteração.
GRANT SELECT, INSERT ON TABLE public.fiscal_tabelas_oficiais_itens TO service_role;
GRANT UPDATE (vigencia_fim) ON TABLE public.fiscal_tabelas_oficiais_itens TO service_role;
GRANT UPDATE (vigencia_fim) ON TABLE public.fiscal_tabelas_versoes TO service_role;

-- Decisões: o servidor (depois de sessão e guards) só insere e lê.
GRANT SELECT, INSERT ON TABLE public.fiscal_decisoes_tributarias TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
