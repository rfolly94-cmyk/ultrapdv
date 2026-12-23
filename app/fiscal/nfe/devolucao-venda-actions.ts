"use server";

import { revalidatePath } from "next/cache";

import { createClient } from "@/lib/supabase/server";
import { registroPertenceAEmpresaAtiva } from "@/lib/empresa/assert-registro-empresa-ativa";
import { exigirEmpresaOperacional } from "@/lib/assinatura/exigir-empresa-operacional";
import { capturaErroAutorizacaoFiscal, exigirEmissaoNfe } from "@/lib/fiscal/acesso-operacao";
import { decodificarArquivoFiscal } from "@/lib/fiscal/documento-fiscal";
import { parseDocumentoFiscalProprio } from "@/lib/fiscal/entrada/parse-xml-nfe";
import {
  associarItensVendaAoXml,
  origemDoItemXml,
  precoUnitarioComplemento,
} from "@/lib/fiscal/nfe55/devolucao-venda";
import { camposCabecalhoParaSnapshot } from "@/lib/fiscal/nfe55/cabecalho-fiscal";
import { mesclarSnapshotOperacao } from "@/lib/fiscal/nfe55/pagamentos-rascunho";
import { totalItemNfe } from "@/lib/fiscal/nfe55/item-comercial";
import {
  resolverDestinatarioFiscalDaOrigem,
  snapshotDestinatarioParaPersistir,
} from "@/lib/fiscal/destinatario/resolver-destinatario-fiscal";
import { escolherNaturezaParaTipoOperacao } from "@/lib/fiscal/operacoes/resolver-natureza";
import type { NaturezaOperacaoFiscal } from "@/lib/fiscal/operacoes/catalogo";

/**
 * Gera o rascunho da NF-e de devolução de venda (a partir de uma devolução
 * registrada) e da NF-e complementar de valor (a partir de uma NF-e autorizada).
 * Os itens espelham a nota original; nada aqui movimenta estoque ou financeiro.
 */

type Resultado =
  | { ok: true; operacaoId: string; mensagem?: string }
  | { ok: false; erro: string };

function texto(valor: unknown) {
  return String(valor ?? "").trim();
}

function somenteDigitos(valor: unknown) {
  return texto(valor).replace(/\D/g, "");
}

function mensagemErro(error: unknown, fallback: string) {
  const authz = capturaErroAutorizacaoFiscal(error);
  if (authz) return authz.mensagem;
  return error instanceof Error && error.message ? error.message : fallback;
}

async function contexto(origem: string) {
  const supabase = await createClient();
  const { data: claimsData, error } = await supabase.auth.getClaims();
  if (error || !claimsData?.claims?.sub) {
    throw new Error("Sessão expirada. Entre novamente.");
  }
  const { data: vinculo } = await supabase
    .from("usuarios_empresas")
    .select("empresa_id")
    .eq("usuario_id", String(claimsData.claims.sub))
    .eq("principal", true)
    .eq("ativo", true)
    .maybeSingle();
  if (!vinculo) {
    throw new Error("Nenhuma empresa ativa nesta sessão.");
  }
  const empresaId = String(vinculo.empresa_id);
  // Mesma porta da emissão de NF-e: recurso "nfe" e permissão emitir_nfe.
  await exigirEmissaoNfe({ empresaId, origem });
  await exigirEmpresaOperacional(empresaId);
  return { supabase, empresaId, usuarioId: String(claimsData.claims.sub) };
}

type Supabase = Awaited<ReturnType<typeof createClient>>;

async function carregarNotaOriginal(supabase: Supabase, empresaId: string, emissaoId: string) {
  const { data: emissao } = await supabase
    .from("fiscal_emissoes")
    .select("id, empresa_id, modelo, status, chave_acesso, xml_hex, origem_tipo, origem_id")
    .eq("id", emissaoId)
    .eq("empresa_id", empresaId)
    .maybeSingle();
  if (!emissao || !registroPertenceAEmpresaAtiva(emissao, empresaId)) {
    return { ok: false as const, erro: "Nota original não encontrada nesta empresa." };
  }
  if (emissao.status !== "autorizada") {
    return { ok: false as const, erro: "A nota original precisa estar autorizada." };
  }
  const chave = somenteDigitos(emissao.chave_acesso);
  const xml = decodificarArquivoFiscal(texto(emissao.xml_hex), "xml");
  if (!xml || chave.length !== 44) {
    return {
      ok: false as const,
      erro: "O XML autorizado da nota original não está armazenado. Reconcilie a nota antes de gerar a devolução ou o complemento.",
    };
  }
  try {
    const documento = parseDocumentoFiscalProprio(xml.toString("utf8"));
    if (documento.chaveAcesso !== chave) {
      return { ok: false as const, erro: "O XML armazenado não corresponde à chave da nota original." };
    }
    return { ok: true as const, emissao, chave, documento };
  } catch (error) {
    return { ok: false as const, erro: mensagemErro(error, "Não foi possível ler o XML da nota original.") };
  }
}

async function carregarNatureza(
  supabase: Supabase,
  empresaId: string,
  tipo: "devolucao_venda" | "complementar"
) {
  const { data } = await supabase
    .from("fiscal_naturezas_operacao")
    .select("id, empresa_id, tipo_operacao_interno, descricao, tp_nf, fin_nfe, padrao, ativo")
    .eq("empresa_id", empresaId)
    .eq("tipo_operacao_interno", tipo);
  return escolherNaturezaParaTipoOperacao({
    empresaIdAtiva: empresaId,
    tipoOperacaoInterno: tipo,
    naturezas: (data ?? []) as NaturezaOperacaoFiscal[],
  });
}

async function snapshotDestinatario(supabase: Supabase, empresaId: string, clienteId: string, tipo: string) {
  const { data: cliente } = await supabase
    .from("clientes")
    .select("id, empresa_id, contribuinte_icms, consumidor_final, indicador_ie_destinatario")
    .eq("id", clienteId)
    .eq("empresa_id", empresaId)
    .maybeSingle();
  if (!cliente || !registroPertenceAEmpresaAtiva(cliente, empresaId)) {
    return null;
  }
  const destinatario = resolverDestinatarioFiscalDaOrigem({
    modelo: "55",
    tipoOperacaoInterno: tipo,
    origemVenda: "nfe_manual",
    contribuinteIcms: Boolean(cliente.contribuinte_icms),
    indicadorIeCadastro: cliente.indicador_ie_destinatario ? String(cliente.indicador_ie_destinatario) : null,
    consumidorFinalCadastro: cliente.consumidor_final,
  });
  return snapshotDestinatarioParaPersistir({
    consumidorFinal: destinatario.consumidorFinal === "1",
    origem: "operacao",
    indicadorIe: destinatario.indicadorIEdestinatario,
  });
}

type ItemOperacaoNovo = {
  produto_id: string;
  quantidade: number;
  valor_unitario: number;
  valor_total: number;
  grupo_fiscal_id: string | null;
  numero_item_origem: number;
  venda_devolucao_item_id: string | null;
  snapshot_fiscal: Record<string, unknown>;
};

async function gravarOperacao(params: {
  supabase: Supabase;
  empresaId: string;
  usuarioId: string;
  tipo: "devolucao_venda" | "complementar";
  natureza: NaturezaOperacaoFiscal;
  clienteId: string;
  snapshotDestinatario: Record<string, unknown>;
  emissaoOrigemId: string;
  chaveOrigem: string;
  devolucaoId: string | null;
  vinculo: Record<string, unknown>;
  itens: ItemOperacaoNovo[];
}): Promise<Resultado> {
  const { supabase, empresaId } = params;
  const { data: operacao, error } = await supabase
    .from("fiscal_operacoes")
    .insert({
      empresa_id: empresaId,
      tipo_operacao_interno: params.tipo,
      destinatario_tipo: "cliente",
      destinatario_id: params.clienteId,
      natureza_id: params.natureza.id,
      natureza_descricao: params.natureza.descricao,
      tp_nf: params.natureza.tp_nf,
      fin_nfe: params.natureza.fin_nfe,
      status: "rascunho",
      devolucao_mercadoria_id: params.devolucaoId,
      emissao_origem_id: params.emissaoOrigemId,
      chave_documento_origem: params.chaveOrigem,
      snapshot_fiscal: mesclarSnapshotOperacao(null, {
        natureza_id: params.natureza.id,
        ...camposCabecalhoParaSnapshot({ tpNf: params.natureza.tp_nf, finNfe: params.natureza.fin_nfe }),
        ...params.snapshotDestinatario,
        documento_original: {
          ...params.vinculo,
          emissao_id: params.emissaoOrigemId,
          chave_acesso: params.chaveOrigem,
          gerado_por: params.usuarioId,
          gerado_em: new Date().toISOString(),
        },
      }),
    })
    .select("id")
    .single();
  if (error || !operacao) {
    if (error?.code === "23505") {
      return {
        ok: false,
        erro:
          params.tipo === "complementar"
            ? "Já existe uma NF-e complementar desta nota em preparação ou em transmissão. Conclua ou cancele aquela antes de gerar outra."
            : "Já existe uma NF-e em preparação para esta devolução.",
      };
    }
    return { ok: false, erro: error?.message ?? "Não foi possível criar a NF-e." };
  }
  const operacaoId = String(operacao.id);
  const { error: erroItens } = await supabase.from("fiscal_operacoes_itens").insert(
    params.itens.map((item) => ({ empresa_id: empresaId, operacao_id: operacaoId, ...item }))
  );
  if (erroItens) {
    // Sem itens a operação não serve: cancela o rascunho (a devolução volta a pendente).
    await supabase.from("fiscal_operacoes").update({ status: "cancelada" }).eq("id", operacaoId).eq("empresa_id", empresaId);
    return { ok: false, erro: `Não foi possível gravar os itens da NF-e: ${erroItens.message}` };
  }
  return { ok: true, operacaoId };
}

export async function gerarNfeDevolucaoVendaAction(input: { devolucaoId: string }): Promise<Resultado> {
  try {
    const { supabase, empresaId, usuarioId } = await contexto("nfe-devolucao-venda");
    const { data: devolucao } = await supabase
      .from("vendas_devolucoes_mercadoria")
      .select("id, empresa_id, venda_id, cliente_id, emissao_origem_id, chave_documento_origem, situacao_fiscal, fiscal_operacao_id")
      .eq("id", texto(input.devolucaoId))
      .eq("empresa_id", empresaId)
      .maybeSingle();
    if (!devolucao || !registroPertenceAEmpresaAtiva(devolucao, empresaId)) {
      return { ok: false, erro: "Devolução não encontrada nesta empresa." };
    }
    if (devolucao.situacao_fiscal === "nao_exigida" || !devolucao.emissao_origem_id) {
      return { ok: false, erro: "Esta venda não tem nota fiscal autorizada: a devolução não exige NF-e." };
    }
    if (devolucao.situacao_fiscal !== "pendente" && devolucao.fiscal_operacao_id) {
      return { ok: true, operacaoId: String(devolucao.fiscal_operacao_id), mensagem: "A NF-e desta devolução já existe." };
    }
    if (!devolucao.cliente_id) {
      return {
        ok: false,
        erro: "A NF-e de devolução precisa do cliente identificado (destinatário). Esta venda não tem cliente vinculado; consulte a contabilidade sobre a devolução de consumidor não identificado.",
      };
    }

    const nota = await carregarNotaOriginal(supabase, empresaId, String(devolucao.emissao_origem_id));
    if (!nota.ok) return nota;
    if (nota.chave !== somenteDigitos(devolucao.chave_documento_origem)) {
      return { ok: false, erro: "A nota original mudou desde o registro da devolução." };
    }

    const [{ data: itensDevolucao }, { data: itensVenda }] = await Promise.all([
      supabase
        .from("vendas_devolucoes_mercadoria_itens")
        .select("id, venda_item_id, quantidade")
        .eq("empresa_id", empresaId)
        .eq("devolucao_id", devolucao.id),
      supabase
        .from("vendas_itens")
        .select("id, empresa_id, produto_id, produto_codigo, quantidade, valor_unitario, grupo_fiscal_id")
        .eq("empresa_id", empresaId)
        .eq("venda_id", devolucao.venda_id),
    ]);
    if (!itensDevolucao?.length || !itensVenda?.length) {
      return { ok: false, erro: "Itens da devolução não encontrados." };
    }
    const associacao = associarItensVendaAoXml(
      itensVenda.map((item) => ({
        vendaItemId: String(item.id),
        produtoCodigo: texto(item.produto_codigo),
        quantidade: Number(item.quantidade),
        valorUnitario: Number(item.valor_unitario),
      })),
      nota.documento.itens
    );
    if (!associacao.ok) return associacao;
    const vendaItemPorId = new Map(itensVenda.map((item) => [String(item.id), item]));

    const itens: ItemOperacaoNovo[] = [];
    for (const devolvido of itensDevolucao) {
      const itemVenda = vendaItemPorId.get(String(devolvido.venda_item_id));
      const itemXml = associacao.associacao.get(String(devolvido.venda_item_id));
      if (!itemVenda || !itemXml || !itemVenda.produto_id) {
        return { ok: false, erro: "Item devolvido sem correspondência na nota original." };
      }
      const quantidade = Number(devolvido.quantidade);
      const valorUnitario = Math.round(Number(itemXml.valorUnitario) * 10000) / 10000;
      itens.push({
        produto_id: String(itemVenda.produto_id),
        quantidade,
        valor_unitario: valorUnitario,
        valor_total: totalItemNfe(quantidade, valorUnitario),
        grupo_fiscal_id: itemVenda.grupo_fiscal_id ? String(itemVenda.grupo_fiscal_id) : null,
        numero_item_origem: itemXml.numeroItem,
        venda_devolucao_item_id: String(devolvido.id),
        snapshot_fiscal: { origem_nota: origemDoItemXml(nota.chave, itemXml) },
      });
    }

    const natureza = await carregarNatureza(supabase, empresaId, "devolucao_venda");
    if (!natureza.ok) return { ok: false, erro: natureza.mensagem };
    const destinatario = await snapshotDestinatario(supabase, empresaId, String(devolucao.cliente_id), "devolucao_venda");
    if (!destinatario) return { ok: false, erro: "Cliente da venda não encontrado nesta empresa." };

    const resultado = await gravarOperacao({
      supabase,
      empresaId,
      usuarioId,
      tipo: "devolucao_venda",
      natureza: natureza.natureza,
      clienteId: String(devolucao.cliente_id),
      snapshotDestinatario: destinatario,
      emissaoOrigemId: String(nota.emissao.id),
      chaveOrigem: nota.chave,
      devolucaoId: String(devolucao.id),
      vinculo: { devolucao_id: String(devolucao.id), venda_id: String(devolucao.venda_id), modelo: nota.documento.modelo },
      itens,
    });
    if (resultado.ok) {
      revalidatePath(`/vendas/${devolucao.venda_id}`);
      revalidatePath("/fiscal/nfe");
    }
    return resultado;
  } catch (error) {
    return { ok: false, erro: mensagemErro(error, "Não foi possível gerar a NF-e de devolução.") };
  }
}

export type ItemNotaOriginalParaComplemento = {
  numeroItem: number;
  codigo: string;
  descricao: string;
  quantidade: number;
  valorTotal: number;
  cfop: string;
};

/** Itens da NF-e autorizada, para a tela da NF-e complementar. */
export async function carregarItensNotaParaComplementoAction(input: {
  emissaoId: string;
}): Promise<{ ok: true; chave: string; itens: ItemNotaOriginalParaComplemento[] } | { ok: false; erro: string }> {
  try {
    const { supabase, empresaId } = await contexto("nfe-complementar-itens");
    const nota = await carregarNotaOriginal(supabase, empresaId, texto(input.emissaoId));
    if (!nota.ok) return nota;
    if (nota.documento.modelo !== "55") {
      return { ok: false, erro: "NF-e complementar só referencia NF-e modelo 55." };
    }
    return {
      ok: true,
      chave: nota.chave,
      itens: nota.documento.itens.map((item) => ({
        numeroItem: item.numeroItem,
        codigo: item.codigoFornecedor,
        descricao: item.descricao,
        quantidade: item.quantidade,
        valorTotal: item.valorTotal,
        cfop: item.cfop,
      })),
    };
  } catch (error) {
    return { ok: false, erro: mensagemErro(error, "Não foi possível ler a nota original.") };
  }
}

/**
 * NF-e complementar (finNFe 2; Ato Conjunto RFB/CGIBS 12/2026, art. 5º, I):
 * acréscimo de valor por erro de preço ou de quantidade, com o mesmo
 * destinatário, CFOP e tributação da nota original. Sem quantidade, o item
 * repete a quantidade original (complemento de preço). Complemento só de
 * imposto (art. 5º, II) não é emitido aqui: exige item sem valor de produto,
 * ainda não confirmado na API da GeraNet, e orientação da contabilidade.
 * Não movimenta estoque nem financeiro.
 */
export async function gerarNfeComplementarAction(input: {
  emissaoId: string;
  itens: Array<{ numeroItem: number; valor: number; quantidade?: number | null }>;
  motivo: string;
}): Promise<Resultado> {
  try {
    const { supabase, empresaId, usuarioId } = await contexto("nfe-complementar");
    const motivo = texto(input.motivo);
    if (motivo.length < 15) {
      return { ok: false, erro: "Descreva o motivo do complemento (mínimo de 15 caracteres)." };
    }
    const pedidos = (Array.isArray(input.itens) ? input.itens : [])
      .map((item) => ({
        numeroItem: Number(item.numeroItem),
        valor: Math.round(Number(item.valor) * 100) / 100,
        quantidade: item.quantidade == null || String(item.quantidade).trim() === "" ? null : Number(item.quantidade),
      }))
      .filter((item) => item.valor > 0);
    if (pedidos.length === 0) {
      return { ok: false, erro: "Informe o valor a complementar em pelo menos um item." };
    }
    if (new Set(pedidos.map((item) => item.numeroItem)).size !== pedidos.length) {
      return { ok: false, erro: "Item repetido no complemento." };
    }
    if (pedidos.some((item) => item.quantidade !== null && !(Number.isFinite(item.quantidade) && item.quantidade > 0))) {
      return { ok: false, erro: "A quantidade a complementar precisa ser maior que zero, ou fique em branco para complementar só o preço." };
    }

    const nota = await carregarNotaOriginal(supabase, empresaId, texto(input.emissaoId));
    if (!nota.ok) return nota;
    if (nota.documento.modelo !== "55") {
      return { ok: false, erro: "NF-e complementar só referencia NF-e modelo 55." };
    }
    if (nota.documento.finalidade !== "1") {
      return { ok: false, erro: "Só NF-e normal (finalidade 1) recebe complemento por esta tela." };
    }

    // Destinatário e produtos da nota original: a NF-e tem de ter vindo de uma
    // venda ou de uma operação desta empresa.
    let clienteId: string | null = null;
    let produtoPorCodigo = new Map<string, { id: string; grupo_fiscal_id: string | null }>();
    const origemTipo = texto(nota.emissao.origem_tipo);
    const origemId = texto(nota.emissao.origem_id);
    if (origemTipo === "venda") {
      const [{ data: venda }, { data: itensVenda }] = await Promise.all([
        supabase.from("vendas").select("id, empresa_id, cliente_id").eq("id", origemId).eq("empresa_id", empresaId).maybeSingle(),
        supabase
          .from("vendas_itens")
          .select("produto_id, produto_codigo, grupo_fiscal_id")
          .eq("empresa_id", empresaId)
          .eq("venda_id", origemId),
      ]);
      clienteId = venda?.cliente_id ? String(venda.cliente_id) : null;
      produtoPorCodigo = new Map(
        (itensVenda ?? [])
          .filter((item) => item.produto_id)
          .map((item) => [
            texto(item.produto_codigo),
            { id: String(item.produto_id), grupo_fiscal_id: item.grupo_fiscal_id ? String(item.grupo_fiscal_id) : null },
          ])
      );
    } else if (origemTipo === "operacao_fiscal") {
      const [{ data: operacaoOrigem }, { data: itensOperacao }] = await Promise.all([
        supabase
          .from("fiscal_operacoes")
          .select("id, empresa_id, destinatario_tipo, destinatario_id, tipo_operacao_interno")
          .eq("id", origemId)
          .eq("empresa_id", empresaId)
          .maybeSingle(),
        supabase
          .from("fiscal_operacoes_itens")
          .select("produto_id, grupo_fiscal_id, produtos(codigo)")
          .eq("empresa_id", empresaId)
          .eq("operacao_id", origemId),
      ]);
      if (operacaoOrigem?.destinatario_tipo === "cliente" && operacaoOrigem.destinatario_id) {
        clienteId = String(operacaoOrigem.destinatario_id);
      }
      produtoPorCodigo = new Map(
        (itensOperacao ?? []).map((item) => {
          const produto = item.produtos as unknown as { codigo?: string | null } | null;
          return [
            texto(produto?.codigo),
            { id: String(item.produto_id), grupo_fiscal_id: item.grupo_fiscal_id ? String(item.grupo_fiscal_id) : null },
          ];
        })
      );
    } else {
      return { ok: false, erro: "Esta NF-e não veio de uma venda ou operação do sistema; o complemento não pode ser montado." };
    }
    if (!clienteId) {
      return { ok: false, erro: "A NF-e original não tem cliente cadastrado como destinatário." };
    }

    const itens: ItemOperacaoNovo[] = [];
    for (const pedido of pedidos) {
      const itemXml = nota.documento.itens.find((item) => item.numeroItem === pedido.numeroItem);
      if (!itemXml) {
        return { ok: false, erro: `O item ${pedido.numeroItem} não existe na nota original.` };
      }
      const produto = produtoPorCodigo.get(texto(itemXml.codigoFornecedor));
      if (!produto) {
        return { ok: false, erro: `Produto do item ${pedido.numeroItem} não encontrado no cadastro desta empresa.` };
      }
      if (!(Number(itemXml.quantidade) > 0)) {
        return { ok: false, erro: `O item ${pedido.numeroItem} da nota original não tem quantidade.` };
      }
      const quantidade = pedido.quantidade ?? Number(itemXml.quantidade);
      if (precoUnitarioComplemento(pedido.valor, quantidade) === null) {
        return {
          ok: false,
          erro: `O complemento de ${pedido.valor.toFixed(2)} não se divide exatamente pela quantidade ${quantidade} do item ${pedido.numeroItem}.`,
        };
      }
      itens.push({
        produto_id: produto.id,
        quantidade,
        valor_unitario: Math.round((pedido.valor / quantidade) * 10000) / 10000,
        // O complemento exato fica em valor_total; o unitário de 4 casas é só referência.
        valor_total: pedido.valor,
        grupo_fiscal_id: produto.grupo_fiscal_id,
        numero_item_origem: itemXml.numeroItem,
        venda_devolucao_item_id: null,
        snapshot_fiscal: {
          origem_nota: origemDoItemXml(nota.chave, itemXml),
          valor_complementar: pedido.valor,
          quantidade_complementar: pedido.quantidade,
        },
      });
    }

    const natureza = await carregarNatureza(supabase, empresaId, "complementar");
    if (!natureza.ok) return { ok: false, erro: natureza.mensagem };
    const destinatario = await snapshotDestinatario(supabase, empresaId, clienteId, "complementar");
    if (!destinatario) return { ok: false, erro: "Cliente da nota original não encontrado nesta empresa." };

    const resultado = await gravarOperacao({
      supabase,
      empresaId,
      usuarioId,
      tipo: "complementar",
      natureza: natureza.natureza,
      clienteId,
      snapshotDestinatario: destinatario,
      emissaoOrigemId: String(nota.emissao.id),
      chaveOrigem: nota.chave,
      devolucaoId: null,
      vinculo: { motivo, origem_tipo: origemTipo, origem_id: origemId },
      itens,
    });
    if (resultado.ok) {
      revalidatePath("/fiscal/nfe");
    }
    return resultado;
  } catch (error) {
    return { ok: false, erro: mensagemErro(error, "Não foi possível gerar a NF-e complementar.") };
  }
}
