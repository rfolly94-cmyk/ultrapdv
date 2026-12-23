-- Conferência do XML autorizado com as regras de IBS/CBS (NT 2025.002 e
-- NT 2026.005), gravada pelo servidor depois da emissão e da reconciliação.
-- Só registro para a tela e para a contabilidade: não muda status, não
-- bloqueia, não provoca reenvio. Nota autorizada continua autorizada.

ALTER TABLE public.fiscal_emissoes
  ADD COLUMN IF NOT EXISTS conferencia_xml_ibscbs jsonb NULL;

COMMENT ON COLUMN public.fiscal_emissoes.conferencia_xml_ibscbs IS
  'Resultado da conferência do XML de IBS/CBS ({versao, conferida_em, ok, divergencias[]}). Informativo; nunca dispara reenvio.';

NOTIFY pgrst, 'reload schema';
