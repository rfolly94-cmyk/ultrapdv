-- Desfaz as migrations 20261230110000 e 20261230100000 (devolução de venda, NF-e
-- complementar e conferência do XML de IBS/CBS), só enquanto ninguém as usou.
-- NÃO é migration e não roda sozinho: exige autorização do responsável.
-- Normalmente é desnecessário: o código publicado antes delas convive com as duas.
-- Volte o site ANTES de rodar. Com qualquer devolução de mercadoria, NF-e de
-- devolução de venda ou NF-e complementar registrada, este script para e nada muda:
-- esses registros são prova comercial e fiscal.
-- Depois, retire as versões do histórico:
--   supabase migration repair --status reverted 20261230110000 20261230100000
-- Testado em banco local com a estrutura da produção: estrutura final idêntica à de antes.

BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  LOCK TABLE public.vendas_devolucoes_mercadoria, public.vendas_devolucoes_mercadoria_itens,
    public.fiscal_operacoes, public.vendas_devolucoes, public.estoque_movimentacoes IN SHARE ROW EXCLUSIVE MODE;
  IF EXISTS (SELECT 1 FROM public.vendas_devolucoes_mercadoria)
    OR EXISTS (SELECT 1 FROM public.vendas_devolucoes_mercadoria_itens)
    OR EXISTS (SELECT 1 FROM public.fiscal_operacoes WHERE tipo_operacao_interno IN ('devolucao_venda', 'complementar'))
    OR EXISTS (SELECT 1 FROM public.vendas_devolucoes WHERE origem = 'devolucao_mercadoria')
    OR EXISTS (SELECT 1 FROM public.estoque_movimentacoes WHERE tipo = 'DEVOLUCAO_VENDA') THEN
    RAISE EXCEPTION 'A devolução de mercadoria ou a NF-e complementar já foi usada. Mantenha as migrations e corrija para frente.';
  END IF;
END;
$$;

-- 20261230110000: a conferência do XML é só informativa.
ALTER TABLE public.fiscal_emissoes DROP COLUMN IF EXISTS conferencia_xml_ibscbs;

-- 20261230100000
DROP TRIGGER IF EXISTS vendas_trava_devolucao ON public.vendas;
DROP TRIGGER IF EXISTS vendas_itens_trava_devolucao ON public.vendas_itens;
DROP TRIGGER IF EXISTS estoque_movimentacoes_trava_devolucao ON public.estoque_movimentacoes;
DROP TRIGGER IF EXISTS trg_fiscal_operacoes_sincronizar_devolucao ON public.fiscal_operacoes;
DROP TRIGGER IF EXISTS trg_fiscal_operacoes_origem_mesma_empresa ON public.fiscal_operacoes;

DROP FUNCTION IF EXISTS public.srv_registrar_devolucao_mercadoria(uuid, uuid, uuid, uuid, jsonb, text, text, jsonb, boolean);
DROP FUNCTION IF EXISTS public.vendas_devolucao_pagamentos_disponiveis_interno(uuid, uuid);
DROP FUNCTION IF EXISTS public.vendas_devolucao_mercadoria_resumo_interno(uuid, uuid);
DROP FUNCTION IF EXISTS public.vendas_bloquear_apos_devolucao();
DROP FUNCTION IF EXISTS public.vendas_possui_devolucao_mercadoria_interno(uuid, uuid);
DROP FUNCTION IF EXISTS public.fiscal_operacoes_sincronizar_devolucao();
DROP FUNCTION IF EXISTS public.fiscal_operacoes_origem_mesma_empresa();

-- Definição de fiscal_operacoes_assert_mesma_empresa vigente antes da migration
-- (conferida na produção em 23/12/2026, md5 c693233f1919a67e362915d2302faad0).
CREATE OR REPLACE FUNCTION public.fiscal_operacoes_assert_mesma_empresa()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
declare
  v_empresa uuid;
  v_tipo text;
  v_ativo boolean;
  v_cliente_empresa uuid;
  v_vinculo public.fiscal_vinculos_transferencia%rowtype;
begin
  if tg_table_name = 'fiscal_operacoes' then
    if new.tipo_operacao_interno not in ('bonificacao', 'transferencia', 'venda') then
      raise exception 'Esta tabela aceita apenas bonificação, transferência ou venda.';
    end if;

    if new.tipo_operacao_interno in ('bonificacao', 'venda') then
      if new.destinatario_tipo is distinct from 'cliente' then
        raise exception 'Esta operação exige destinatário do tipo cliente.';
      end if;
      if new.destinatario_id is not null then
        select c.empresa_id into v_empresa
        from public.clientes c
        where c.id = new.destinatario_id;
        if v_empresa is distinct from new.empresa_id then
          raise exception 'O destinatário não pertence à empresa ativa.';
        end if;
      end if;
    end if;

    if new.tipo_operacao_interno = 'transferencia' then
      if new.destinatario_tipo is distinct from 'estabelecimento' then
        raise exception 'Transferência não aceita cliente comum como destino.';
      end if;
      if new.vinculo_transferencia_id is not null then
        select * into v_vinculo
        from public.fiscal_vinculos_transferencia v
        where v.id = new.vinculo_transferencia_id;
        if not found or v_vinculo.ativo is not true then
          raise exception 'Não foi possível confirmar que o estabelecimento de destino é elegível para transferência.';
        end if;
        if v_vinculo.empresa_origem_id is distinct from new.empresa_id then
          raise exception 'O vínculo de transferência não pertence à empresa de origem.';
        end if;
        if new.destino_empresa_id is distinct from v_vinculo.empresa_destino_id then
          raise exception 'O destino da transferência deve ser o estabelecimento do vínculo.';
        end if;
      end if;
    end if;

    if new.venda_id is not null then
      if new.tipo_operacao_interno is distinct from 'venda' then
        raise exception 'Somente operação de venda pode vincular uma venda comercial.';
      end if;
      select v.empresa_id into v_empresa
      from public.vendas v
      where v.id = new.venda_id;
      if v_empresa is distinct from new.empresa_id then
        raise exception 'A venda vinculada não pertence à empresa ativa.';
      end if;
    end if;

    if new.natureza_id is not null then
      select n.empresa_id, n.tipo_operacao_interno, n.ativo
        into v_empresa, v_tipo, v_ativo
      from public.fiscal_naturezas_operacao n
      where n.id = new.natureza_id;
      if v_empresa is distinct from new.empresa_id then
        raise exception 'A natureza de operação não pertence à empresa da operação fiscal.';
      end if;
      if v_tipo is distinct from new.tipo_operacao_interno then
        raise exception 'A natureza selecionada não pertence a esta operação.';
      end if;
      if v_ativo is not true then
        raise exception 'A natureza de operação precisa estar ativa.';
      end if;
    end if;
  end if;

  if tg_table_name = 'fiscal_operacoes_itens' then
    select o.empresa_id into v_empresa
    from public.fiscal_operacoes o
    where o.id = new.operacao_id;
    if v_empresa is distinct from new.empresa_id then
      raise exception 'O item deve pertencer à mesma empresa da operação fiscal.';
    end if;

    select p.empresa_id into v_empresa
    from public.produtos p
    where p.id = new.produto_id;
    if v_empresa is distinct from new.empresa_id then
      raise exception 'O produto não pertence à empresa da operação fiscal.';
    end if;

    if new.grupo_fiscal_id is not null then
      select g.empresa_id into v_empresa
      from public.grupos_fiscais g
      where g.id = new.grupo_fiscal_id;
      if v_empresa is distinct from new.empresa_id then
        raise exception 'O grupo fiscal do item não pertence à empresa da operação.';
      end if;
    end if;
  end if;

  return new;
end;
$function$;

DROP INDEX IF EXISTS public.ux_fiscal_operacoes_complementar_em_aberto;
DROP INDEX IF EXISTS public.ux_fiscal_operacoes_devolucao_mercadoria_ativa;
DROP INDEX IF EXISTS public.ux_estoque_mov_devolucao_venda_item;
DROP INDEX IF EXISTS public.ux_vendas_devolucoes_mercadoria_pagamento;
DROP INDEX IF EXISTS public.ix_vendas_devolucoes_pagamento_origem;

ALTER TABLE public.fiscal_operacoes
  DROP CONSTRAINT IF EXISTS fiscal_operacoes_devolucao_vinculo_check,
  DROP CONSTRAINT IF EXISTS fiscal_operacoes_documento_origem_check,
  DROP CONSTRAINT IF EXISTS fiscal_operacoes_tipo_check;
ALTER TABLE public.fiscal_operacoes ADD CONSTRAINT fiscal_operacoes_tipo_check CHECK (
  tipo_operacao_interno IN ('bonificacao', 'transferencia', 'venda')
);
ALTER TABLE public.fiscal_operacoes_itens
  DROP COLUMN IF EXISTS numero_item_origem,
  DROP COLUMN IF EXISTS venda_devolucao_item_id;
ALTER TABLE public.fiscal_operacoes
  DROP COLUMN IF EXISTS devolucao_mercadoria_id,
  DROP COLUMN IF EXISTS emissao_origem_id,
  DROP COLUMN IF EXISTS chave_documento_origem;

ALTER TABLE public.estoque_movimentacoes DROP CONSTRAINT IF EXISTS estoque_movimentacoes_tipo_check;
ALTER TABLE public.estoque_movimentacoes ADD CONSTRAINT estoque_movimentacoes_tipo_check CHECK (
  tipo IN (
    'ENTRADA', 'SAIDA', 'AJUSTE_POSITIVO', 'AJUSTE_NEGATIVO', 'VENDA', 'ESTORNO_EDICAO',
    'CANCELAMENTO_VENDA', 'DEVOLUCAO_FORNECEDOR', 'BONIFICACAO_SAIDA', 'TRANSFERENCIA_SAIDA',
    'TRANSFERENCIA_ENTRADA'
  )
);
ALTER TABLE public.estoque_movimentacoes DROP COLUMN IF EXISTS venda_devolucao_item_id;

ALTER TABLE public.vendas_devolucoes
  DROP CONSTRAINT IF EXISTS vendas_devolucoes_mercadoria_vinculo_check,
  DROP CONSTRAINT IF EXISTS vendas_devolucoes_origem_check;
ALTER TABLE public.vendas_devolucoes ADD CONSTRAINT vendas_devolucoes_origem_check CHECK (
  origem IN ('pagamento_venda', 'recebimento_carteira')
);
ALTER TABLE public.vendas_devolucoes
  DROP COLUMN IF EXISTS devolucao_mercadoria_id,
  DROP COLUMN IF EXISTS pagamento_origem_id;

DROP TABLE IF EXISTS public.vendas_devolucoes_mercadoria_itens;
DROP TABLE IF EXISTS public.vendas_devolucoes_mercadoria;

-- As linhas 'devolucao_venda' e 'complementar' de fiscal_tipos_operacao já
-- existiam antes da migration (disponivel = false) e ficam como estão.

NOTIFY pgrst, 'reload schema';

COMMIT;
