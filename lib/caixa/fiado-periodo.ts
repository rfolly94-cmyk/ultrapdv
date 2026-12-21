import "server-only";

import type { createAdminClient } from "@/lib/supabase/admin";
import type { createClient } from "@/lib/supabase/server";

import { atribuirFiadoAosCaixas } from "./historico";

type ClienteCaixa =
  | Awaited<ReturnType<typeof createClient>>
  | ReturnType<typeof createAdminClient>;

type CaixaJanela = {
  id: string;
  usuario_abertura_id: string;
  aberto_em: string;
  fechado_em: string | null;
  por_terminal?: boolean | null;
};

function numero(valor: unknown) {
  const n = Number(valor ?? 0);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

const LOTE_IDS = 200;

/**
 * Leitura à parte do livro do caixa: os totais do caixa nunca leem
 * `vendas_pagamentos`; só o fiado, que não entra no livro, vem daqui.
 *
 * Fiado de cada caixa, calculado pelo horário e pelo operador da venda: a
 * venda no fiado não entra no livro do caixa (ver `atribuirFiadoAosCaixas`).
 */
export async function carregarFiadoPorCaixa(
  supabase: ClienteCaixa,
  empresaId: string,
  caixas: CaixaJanela[]
) {
  if (caixas.length === 0) {
    return new Map<string, number>();
  }

  // Código gravado no pagamento: mudar o cadastro da forma depois não muda o histórico.
  const agora = new Date();
  const inicio = new Date(
    Math.min(...caixas.map((caixa) => Date.parse(String(caixa.aberto_em)) || agora.getTime()))
  );
  const { data: pagamentosBrutos } = await supabase
    .from("vendas_pagamentos")
    .select("venda_id, valor, empresa_id")
    .eq("empresa_id", empresaId)
    .eq("status", "confirmado")
    .eq("forma_pagamento_codigo", "FIADO")
    .gte("created_at", new Date(inicio.getTime() - 60 * 60 * 1000).toISOString())
    .limit(5000);
  const pagamentos = (pagamentosBrutos ?? []).filter(
    (linha) => String(linha.empresa_id) === empresaId
  );
  const idsVenda = [...new Set(pagamentos.map((linha) => String(linha.venda_id)))];
  const vendas = new Map<string, { usuarioId: string | null; finalizadaEm: string }>();
  for (let i = 0; i < idsVenda.length; i += LOTE_IDS) {
    const { data } = await supabase
      .from("vendas")
      .select("id, empresa_id, usuario_id, status, finalizada_at")
      .eq("empresa_id", empresaId)
      .eq("status", "finalizada")
      .in("id", idsVenda.slice(i, i + LOTE_IDS));
    for (const venda of data ?? []) {
      if (String(venda.empresa_id) !== empresaId || !venda.finalizada_at) {
        continue;
      }
      vendas.set(String(venda.id), {
        usuarioId: venda.usuario_id ? String(venda.usuario_id) : null,
        finalizadaEm: String(venda.finalizada_at),
      });
    }
  }

  return atribuirFiadoAosCaixas(
    caixas.map((caixa) => ({
      id: caixa.id,
      porTerminal: caixa.por_terminal === true,
      operadorId: String(caixa.usuario_abertura_id),
      abertoEm: String(caixa.aberto_em),
      fechadoEm: caixa.fechado_em ? String(caixa.fechado_em) : null,
    })),
    pagamentos.flatMap((linha) => {
      const venda = vendas.get(String(linha.venda_id));
      return venda
        ? [
            {
              vendaId: String(linha.venda_id),
              usuarioId: venda.usuarioId,
              finalizadaEm: venda.finalizadaEm,
              valor: numero(linha.valor),
            },
          ]
        : [];
    }),
    agora
  );
}


