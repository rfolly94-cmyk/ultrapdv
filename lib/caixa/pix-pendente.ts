import "server-only";

import { consultarCobrancaPix } from "@/lib/pagamentos/pix/geranet";
import { createAdminClient } from "@/lib/supabase/admin";

const ESPERA_MAXIMA_MS = 8000;

/**
 * Pergunta ao provedor o desfecho das cobranças PIX ainda pendentes do caixa.
 * Só consulta: quem decide se o caixa pode ser encerrado é o banco, e a cobrança
 * que continuar sem resposta segue impedindo. Quem chama valida sessão e empresa.
 */
export async function consultarPixPendenteDoCaixa(empresaId: string, caixaId: string) {
  const { data } = await createAdminClient()
    .from("cobrancas_pix")
    .select("id")
    .eq("empresa_id", empresaId)
    .eq("caixa_id", caixaId)
    .eq("status", "pendente")
    .is("venda_id", null)
    .limit(10);
  if (!data?.length) {
    return;
  }
  const consultas = Promise.allSettled(
    data.map((linha) =>
      consultarCobrancaPix({ empresaId, cobrancaId: String(linha.id) })
    )
  );
  let relogio: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    consultas,
    new Promise((resolver) => {
      relogio = setTimeout(resolver, ESPERA_MAXIMA_MS);
    }),
  ]);
  clearTimeout(relogio);
}
