import { NextRequest, NextResponse } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rpcServidor } from "@/lib/supabase/rpc-servidor";
import { autorizarOperacao, recusaDoComputador } from "@/lib/terminais/autorizacao";
import { exigirOperacaoCaixa } from "@/lib/caixa/acesso-operacao";
import { controleCaixaAtivo } from "@/lib/caixa/controle-servidor";
import { buscarCaixaAbertoEmpresa } from "@/lib/caixa/sessao-aberta";
import { exigirOperacaoVenda, respostaNegacaoVenda } from "@/lib/vendas/acesso-operacao";
import { fatorRateioVenda, lerPedidoDevolucao, valorDevolucaoItem } from "@/lib/vendas/devolucao";

/**
 * Devolução total ou parcial de mercadoria vendida.
 * GET: o que ainda pode ser devolvido e como o valor volta ao cliente.
 * POST: registra a devolução (estoque, carteira, crédito ou restituição) numa
 * única transação. A NF-e de devolução é gerada depois, pela tela da venda.
 */

type RouteContext = { params: Promise<{ id: string }> };

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status });
}

// Mesma lista da RPC: documento em trânsito bloqueia a devolução até a reconciliação.
const STATUS_FISCAL_EM_PROCESSAMENTO = new Set([
  "reservada",
  "enviando",
  "aguardando_reconciliacao",
  "aguardando_transmissao_contingencia",
  "transmitindo_contingencia",
]);

async function contexto(origem: string) {
  const supabase = await createClient();
  const { data: claimsData, error: authError } = await supabase.auth.getClaims();
  if (authError || !claimsData?.claims?.sub) {
    return { erro: json({ ok: false, erro: "Não autenticado." }, 401) };
  }
  const { data: vinculo, error: vinculoError } = await supabase
    .from("usuarios_empresas")
    .select("empresa_id, usuario_id")
    .eq("usuario_id", String(claimsData.claims.sub))
    .eq("principal", true)
    .eq("ativo", true)
    .maybeSingle();
  if (vinculoError || !vinculo) {
    return { erro: json({ ok: false, erro: "Empresa ativa não encontrada." }, 403) };
  }
  try {
    await exigirOperacaoVenda({ empresaId: String(vinculo.empresa_id), acao: "devolver", origem });
  } catch (error) {
    const negacao = respostaNegacaoVenda(error);
    if (negacao) return { erro: negacao };
    throw error;
  }
  return {
    empresaId: String(vinculo.empresa_id),
    usuarioId: String(vinculo.usuario_id),
    claims: claimsData.claims,
  };
}

/** Tirar dinheiro do caixa exige a permissão do Caixa e caixa aberto, além da de devolver. */
async function podeEntregarDinheiro(empresaId: string) {
  const admin = createAdminClient();
  if (!(await controleCaixaAtivo(admin, empresaId))) {
    return true;
  }
  try {
    await exigirOperacaoCaixa({ empresaId, acao: "movimentar", origem: "api/vendas/devolucao" });
  } catch (error) {
    if (respostaNegacaoVenda(error)) return false;
    throw error;
  }
  return Boolean(await buscarCaixaAbertoEmpresa(admin, empresaId, { semAviso: true }));
}

export async function GET(_request: NextRequest, context: RouteContext) {
  const { id: vendaId } = await context.params;
  const ctx = await contexto("api/vendas/devolucao");
  if ("erro" in ctx) return ctx.erro;
  const admin = createAdminClient();

  const { data: venda, error: vendaError } = await admin
    .from("vendas")
    .select("id, numero, status, cliente_id, valor_total, frete")
    .eq("empresa_id", ctx.empresaId)
    .eq("id", vendaId)
    .maybeSingle();
  if (vendaError || !venda) {
    return json({ ok: false, erro: "Venda não encontrada." }, 404);
  }
  if (venda.status !== "finalizada") {
    return json({ ok: false, erro: "Só venda finalizada pode ter devolução." }, 409);
  }

  const [itensRes, devolvidosRes, canceladosRes, pagamentosRes, tituloRes, emissoesRes] = await Promise.all([
    admin
      .from("vendas_itens")
      .select("id, produto_id, produto_nome, unidade_medida, quantidade, valor_unitario, valor_total, origem_item")
      .eq("empresa_id", ctx.empresaId)
      .eq("venda_id", vendaId)
      .order("id"),
    admin
      .from("vendas_devolucoes_mercadoria_itens")
      .select("venda_item_id, quantidade, valor_total")
      .eq("empresa_id", ctx.empresaId)
      .eq("venda_id", vendaId),
    admin
      .from("estoque_movimentacoes")
      .select("venda_item_id")
      .eq("empresa_id", ctx.empresaId)
      .eq("venda_id", vendaId)
      .eq("tipo", "CANCELAMENTO_VENDA"),
    admin.rpc("vendas_devolucao_pagamentos_disponiveis_interno", {
      p_empresa_id: ctx.empresaId,
      p_venda_id: vendaId,
    }),
    admin
      .from("carteira_cliente_titulos")
      .select("id, valor_aberto, status")
      .eq("empresa_id", ctx.empresaId)
      .eq("venda_id", vendaId)
      .limit(2),
    admin
      .from("fiscal_emissoes")
      .select("modelo, numero, serie, status, chave_acesso")
      .eq("empresa_id", ctx.empresaId)
      .eq("origem_tipo", "venda")
      .eq("origem_id", vendaId),
  ]);
  const falhou = [itensRes, devolvidosRes, canceladosRes, pagamentosRes, tituloRes, emissoesRes].find((r) => r.error);
  if (falhou?.error) {
    return json({ ok: false, erro: "Não foi possível carregar os dados da devolução." }, 500);
  }

  const itens = itensRes.data ?? [];
  const somaItens = itens.reduce((total, item) => total + Number(item.valor_total ?? 0), 0);
  const fator = fatorRateioVenda({
    valorTotal: Number(venda.valor_total ?? 0),
    frete: Number(venda.frete ?? 0),
    somaItens,
  });
  const cancelados = new Set((canceladosRes.data ?? []).map((linha) => String(linha.venda_item_id)));
  const jaDevolvido = new Map<string, { quantidade: number; valor: number }>();
  for (const linha of devolvidosRes.data ?? []) {
    const atual = jaDevolvido.get(String(linha.venda_item_id)) ?? { quantidade: 0, valor: 0 };
    atual.quantidade += Number(linha.quantidade ?? 0);
    atual.valor += Number(linha.valor_total ?? 0);
    jaDevolvido.set(String(linha.venda_item_id), atual);
  }

  const emissoes = emissoesRes.data ?? [];
  const emProcessamento = emissoes.some((emissao) => STATUS_FISCAL_EM_PROCESSAMENTO.has(String(emissao.status)));
  const autorizada = emissoes.find((emissao) => emissao.status === "autorizada") ?? null;
  const titulos = tituloRes.data ?? [];
  if (titulos.length > 1) {
    return json({ ok: false, erro: "Foram encontrados múltiplos títulos de carteira para esta venda." }, 409);
  }
  const pagamentos = (pagamentosRes.data ?? []) as Array<{
    pagamento_id: string;
    forma_nome: string | null;
    forma_tipo: string | null;
    afeta_caixa_fisico: boolean;
    disponivel: number;
  }>;

  return json({
    ok: true,
    preflight: {
      venda_id: venda.id,
      numero: venda.numero,
      cliente_identificado: Boolean(venda.cliente_id),
      permite_credito: Boolean(venda.cliente_id),
      frete_nao_restituido: Number(venda.frete ?? 0),
      itens: itens.map((item) => {
        const ja = jaDevolvido.get(String(item.id)) ?? { quantidade: 0, valor: 0 };
        const quantidadeVendida = Number(item.quantidade ?? 0);
        return {
          venda_item_id: item.id,
          produto_nome: item.produto_nome,
          unidade: item.unidade_medida,
          quantidade_vendida: quantidadeVendida,
          quantidade_devolvida: ja.quantidade,
          quantidade_disponivel: cancelados.has(String(item.id)) ? 0 : Math.max(quantidadeVendida - ja.quantidade, 0),
          cancelado: cancelados.has(String(item.id)),
          movimenta_estoque: Boolean(item.produto_id) && String(item.origem_item ?? "produto") !== "avulso",
          valor_total_linha: Number(item.valor_total ?? 0),
          valor_ja_devolvido: Number(ja.valor.toFixed(2)),
          // Valor para devolver tudo o que resta desta linha.
          valor_restante: valorDevolucaoItem({
            valorTotalLinha: Number(item.valor_total ?? 0),
            fator,
            quantidadeVendida,
            quantidadeJaDevolvida: ja.quantidade,
            valorJaDevolvido: ja.valor,
            quantidade: Math.max(quantidadeVendida - ja.quantidade, 0),
          }),
        };
      }),
      fator,
      pagamentos: pagamentos.map((pagamento) => ({
        pagamento_id: pagamento.pagamento_id,
        forma: pagamento.forma_nome ?? pagamento.forma_tipo ?? "Pagamento",
        dinheiro: Boolean(pagamento.afeta_caixa_fisico),
        disponivel: Number(pagamento.disponivel ?? 0),
      })),
      fiado_aberto: Number(titulos[0]?.valor_aberto ?? 0),
      possui_fiado: titulos.length > 0,
      pode_entregar_dinheiro:
        pagamentos.some((pagamento) => pagamento.afeta_caixa_fisico) && (await podeEntregarDinheiro(ctx.empresaId)),
      fiscal: {
        bloqueado: emProcessamento,
        exige_nfe_devolucao: Boolean(autorizada),
        modelo: autorizada?.modelo ?? null,
        numero: autorizada?.numero ?? null,
        serie: autorizada?.serie ?? null,
      },
    },
  });
}

export async function POST(request: NextRequest, context: RouteContext) {
  const { id: vendaId } = await context.params;
  const ctx = await contexto("api/vendas/devolucao");
  if ("erro" in ctx) return ctx.erro;

  let corpo: Record<string, unknown>;
  try {
    corpo = await request.json();
  } catch {
    return json({ ok: false, erro: "JSON inválido." }, 400);
  }
  const lido = lerPedidoDevolucao(corpo);
  if (!lido.ok) return json({ ok: false, erro: lido.erro }, 400);
  const pedido = lido.pedido;

  if (pedido.dinheiroEntregue && !(await podeEntregarDinheiro(ctx.empresaId))) {
    return json(
      {
        ok: false,
        erro: "Para entregar o dinheiro agora é preciso caixa aberto e permissão de movimentar o caixa. Registre sem marcar a entrega; a restituição fica pendente no Caixa.",
      },
      409
    );
  }

  // A assinatura do terminal cobre exatamente o que foi enviado (e a venda).
  const { assinatura, ...dadosAssinados } = corpo;
  const autorizacao = await autorizarOperacao({
    claims: ctx.claims,
    empresaId: ctx.empresaId,
    tipo: "devolver",
    alvo: pedido.idempotencyKey,
    dados: { ...dadosAssinados, vendaId },
    assinatura,
  });
  if (!autorizacao.ok) {
    return json(autorizacao, 409);
  }

  const { data, error } = await rpcServidor(
    ctx.usuarioId,
    "rpc_registrar_devolucao_mercadoria",
    {
      p_empresa_id: ctx.empresaId,
      p_venda_id: vendaId,
      p_idempotency_key: pedido.idempotencyKey,
      p_itens: pedido.itens,
      p_motivo: pedido.motivo,
      p_destino: pedido.destino,
      p_restituicoes: pedido.restituicoes,
      p_devolver_dinheiro: pedido.dinheiroEntregue,
    },
    autorizacao.cabecalhos
  );
  if (error) {
    return json({ ok: false, erro: error.message, codigo: recusaDoComputador(error) }, 422);
  }
  return json({ ok: true, resultado: data });
}
