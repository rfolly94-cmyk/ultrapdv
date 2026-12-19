"use server";

import { obterIdentidadeEmpresaSessao } from "@/lib/empresa/identidade-sessao";
import {
  normalizarItensPreValidacao,
  preValidarCarrinhoPdvNoServidor,
  type ResultadoPreValidacaoTributacaoPdv,
} from "@/lib/fiscal/motor-tributario/pre-validar-carrinho-servidor";
import type { ItemPdvParaValidar } from "@/lib/fiscal/motor-tributario/pre-validar-venda";
import { exigirOperacaoPdv, resultadoNegacaoPdv } from "@/lib/pdv/acesso-operacao";
import { createClient } from "@/lib/supabase/server";

export type { ResultadoPreValidacaoTributacaoPdv };

/**
 * Pré-validação da tributação do carrinho, antes da cobrança (tela do PDV).
 *
 * Só leitura. A empresa vem da sessão; os ids de produto do navegador são
 * apenas filtro e são conferidos contra a empresa ativa. Só se aplica
 * quando a empresa emite NFC-e automaticamente no PDV (decisão do servidor).
 * O bloqueio efetivo da cobrança é repetido no servidor em
 * `validarVendaPdvAntesDaCobranca` (TEF e PIX integrado).
 */
export async function preValidarTributacaoPdvAction(
  entrada: ItemPdvParaValidar[]
): Promise<ResultadoPreValidacaoTributacaoPdv> {
  const identidade = await obterIdentidadeEmpresaSessao();
  if (!identidade?.empresaId) {
    return { ok: false, aplicavel: false, erro: "Não autenticado." };
  }
  const empresaId = identidade.empresaId;

  try {
    await exigirOperacaoPdv({
      empresaId,
      acao: "finalizar_venda",
      origem: "preValidarTributacaoPdvAction",
    });
  } catch (error) {
    const negacao = resultadoNegacaoPdv(error);
    if (negacao) return { ok: false, aplicavel: false, erro: negacao.erro };
    throw error;
  }

  const itens = normalizarItensPreValidacao(entrada);
  if (itens.length === 0) {
    return { ok: true, aplicavel: false };
  }

  const supabase = await createClient();
  return preValidarCarrinhoPdvNoServidor(supabase, empresaId, itens);
}
