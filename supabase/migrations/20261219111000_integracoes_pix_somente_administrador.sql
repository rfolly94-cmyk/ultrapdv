-- Configuração PIX: somente o administrador da empresa grava direto no banco.
--
-- Antes, qualquer usuário com vínculo ativo podia trocar a chave PIX do recebedor pela API
-- do banco e desviar pagamentos, contornando a permissão exigida pela tela.
--
-- Usa a mesma regra já exigida para gravar as credenciais no cofre. A leitura não muda.
-- Nenhum dado é alterado: chaves, credenciais e modo ativo permanecem como estão.
-- Independe do código novo e das demais migrations da fase 1.

ALTER POLICY integracoes_pix_insert_empresa ON public.integracoes_pix
  WITH CHECK (public.eh_admin_empresa(empresa_id));

ALTER POLICY integracoes_pix_update_empresa ON public.integracoes_pix
  USING (public.eh_admin_empresa(empresa_id))
  WITH CHECK (public.eh_admin_empresa(empresa_id));

REVOKE INSERT, UPDATE, DELETE ON TABLE public.integracoes_pix FROM PUBLIC, anon;
REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.integracoes_pix FROM PUBLIC, anon, authenticated;
