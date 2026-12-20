-- Formas de pagamento: somente o administrador da empresa cadastra e altera.
--
-- Antes, qualquer usuário com vínculo ativo podia gravar direto pela API do banco. Mudar
-- permite_troco, permite_fiado, movimenta_caixa ou afeta_caixa_fisico altera o cálculo do
-- caixa, o fiado e o documento fiscal das próximas vendas.
--
-- Usa a mesma regra que já valia para a exclusão (eh_admin_empresa). A leitura não muda.
-- Nenhuma tela grava nesta tabela: o cadastro inicial é feito por função interna do banco.
-- Independe do código novo e das demais migrations da fase 1.

ALTER POLICY usuario_cadastra_formas_pagamento ON public.formas_pagamento
  WITH CHECK (public.eh_admin_empresa(empresa_id));

ALTER POLICY usuario_edita_formas_pagamento ON public.formas_pagamento
  USING (public.eh_admin_empresa(empresa_id))
  WITH CHECK (public.eh_admin_empresa(empresa_id));

REVOKE INSERT, UPDATE, DELETE ON TABLE public.formas_pagamento FROM PUBLIC, anon;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.formas_pagamento FROM PUBLIC, anon, authenticated;
