import { NextRequest, NextResponse } from "next/server";

import { aplicarCors, respostaOptions } from "@/lib/api/cors-mobile";
import { rpcEstornarCarteiraPorControle } from "@/lib/caixa/controle";
import { controleCaixaAtivo } from "@/lib/caixa/controle-servidor";
import { mensagemErroCaixaOperacao } from "@/lib/caixa/mensagens";
import {
  exigirOperacaoCarteira,
  respostaNegacaoCarteira,
} from "@/lib/carteira/acesso-operacao";
import { obterClaimsSessao } from "@/lib/supabase/claims";
import { rpcServidor } from "@/lib/supabase/rpc-servidor";
import {
  autorizarOperacao,
  recusaDoComputador,
} from "@/lib/terminais/autorizacao";
import { createClient } from "@/lib/supabase/server";

type Context = {
  params: Promise<{
    id: string;
  }>;
};

function resposta(body: unknown, status = 200) {
  return aplicarCors(NextResponse.json(body, { status }), "POST, OPTIONS");
}

export async function OPTIONS() {
  return respostaOptions("POST, OPTIONS");
}

export async function POST(request: NextRequest, context: Context) {
  const { id: clienteId } = await context.params;
  const supabase = await createClient();

  const { data: claimsData, error: authError } =
    await obterClaimsSessao(supabase);

  if (authError || !claimsData?.claims?.sub) {
    return resposta({ ok: false, erro: "Não autenticado." }, 401);
  }

  const { data: vinculo, error: vinculoError } = await supabase
    .from("usuarios_empresas")
    .select("empresa_id")
    .eq("usuario_id", String(claimsData.claims.sub))
    .eq("principal", true)
    .eq("ativo", true)
    .maybeSingle();

  if (vinculoError || !vinculo) {
    return resposta(
      { ok: false, erro: "Empresa ativa não encontrada." },
      403
    );
  }

  try {
    await exigirOperacaoCarteira({
      empresaId: String(vinculo.empresa_id),
      acao: "receber_carteira",
      origem: "POST /api/clientes/[id]/carteira/estornar-recebimento",
    });
  } catch (error) {
    const negacao = respostaNegacaoCarteira(error);
    if (negacao) {
      return negacao;
    }
    throw error;
  }

  const { data: cliente, error: clienteError } = await supabase
    .from("clientes")
    .select("id")
    .eq("empresa_id", vinculo.empresa_id)
    .eq("id", clienteId)
    .maybeSingle();

  if (clienteError || !cliente) {
    return resposta({ ok: false, erro: "Cliente não encontrado." }, 404);
  }

  let body: {
    recebimento_id?: string;
    motivo?: string;
    confirmar_fiscal_comercial?: boolean;
    assinatura?: unknown;
  };

  try {
    body = await request.json();
  } catch {
    return resposta({ ok: false, erro: "JSON inválido." }, 400);
  }

  const recebimentoId = String(body.recebimento_id ?? "").trim();
  const motivo = String(body.motivo ?? "").trim();

  if (!recebimentoId) {
    return resposta({ ok: false, erro: "Recebimento inválido." }, 400);
  }

  if (motivo.length < 5) {
    return resposta(
      { ok: false, erro: "Informe o motivo com pelo menos 5 caracteres." },
      400
    );
  }

  const { data: recebimento } = await supabase
    .from("carteira_cliente_recebimentos")
    .select("id")
    .eq("empresa_id", vinculo.empresa_id)
    .eq("cliente_id", clienteId)
    .eq("id", recebimentoId)
    .maybeSingle();

  if (!recebimento) {
    return resposta({ ok: false, erro: "Recebimento não encontrado." }, 404);
  }

  const { assinatura, ...dadosAssinados } = body;
  const autorizacao = await autorizarOperacao({
    claims: claimsData.claims,
    empresaId: String(vinculo.empresa_id),
    tipo: "estornar",
    alvo: recebimentoId,
    dados: { ...dadosAssinados, clienteId },
    assinatura,
  });
  if (!autorizacao.ok) {
    return resposta(autorizacao, 409);
  }

  const controleAtivo = await controleCaixaAtivo(
    supabase,
    String(vinculo.empresa_id)
  );
  const rpcEstornar = rpcEstornarCarteiraPorControle(controleAtivo);

  const { data, error } = await rpcServidor(
    String(claimsData.claims.sub),
    rpcEstornar,
    {
      p_empresa_id: vinculo.empresa_id,
      p_cliente_id: clienteId,
      p_recebimento_id: recebimentoId,
      p_motivo: motivo,
    },
    autorizacao.cabecalhos
  );

  if (error) {
    return resposta(
      {
        ok: false,
        erro: mensagemErroCaixaOperacao(error.message) || error.message,
        codigo: recusaDoComputador(error),
      },
      422
    );
  }

  return resposta({ ok: true, resultado: data });
}
