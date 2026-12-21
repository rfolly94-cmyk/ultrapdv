import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import type { createClient } from "@/lib/supabase/server";
import {
  chaveCancelamentoValida,
  interpretarCancelamentos,
  type ComprovanteCancelamentoTef,
} from "@/lib/pdv/tef/comprovante-cancelamento";
import { carregarConfiguracaoMotor } from "@/lib/pdv/tef/politica-empresa-servidor";

type ClienteSessao = Awaited<ReturnType<typeof createClient>>;
type Ambiente = "homologacao" | "producao";

const TABELA = "tef_comprovantes_cancelamento";
const COLUNAS = "chave, requisicao, referencia, referencia_original, autorizacao_original, valor_centavos, concluido_em, venda_id, via_estabelecimento, via_cliente";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type Filtro = { chave?: string; vendaId?: string };

/** Sem a tabela (migration ainda não aplicada) a leitura volta vazia e vale o journal do computador. */
async function lerGuardados(cliente: ClienteSessao, empresaId: string, ambiente: Ambiente, filtro: Filtro): Promise<ComprovanteCancelamentoTef[]> {
  let consulta = cliente.from(TABELA).select(COLUNAS).eq("empresa_id", empresaId);
  if (filtro.chave) consulta = consulta.eq("chave", filtro.chave);
  else if (filtro.vendaId) consulta = consulta.eq("venda_id", filtro.vendaId);
  else consulta = consulta.eq("ambiente", ambiente);
  const { data, error } = await consulta.order("concluido_em", { ascending: false }).limit(50);
  if (error) return [];
  return interpretarCancelamentos((data ?? []).map((linha) => ({
    chave: linha.chave,
    requisicao: linha.requisicao,
    referencia: linha.referencia,
    referenciaOriginal: linha.referencia_original,
    autorizacaoOriginal: linha.autorizacao_original,
    valorCentavos: linha.valor_centavos,
    concluidoEm: linha.concluido_em,
    vendaId: linha.venda_id,
    viaEstabelecimento: linha.via_estabelecimento,
    viaCliente: linha.via_cliente,
  })));
}

/** Pede ao Connector os comprovantes já gravados. Não abre a PGWebLib nem fala com a PayGo. */
async function lerDoConnector(origem: string, empresaId: string, ambiente: Ambiente, filtro: Filtro) {
  try {
    const resposta = await fetch(new URL("/tef/csharp", origem), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        comando: "comprovantes_cancelamento",
        empresaId,
        ...(ambiente === "producao" ? { ambiente: 0, finalidade: "consulta_producao" } : { ambiente: 1 }),
        ...(filtro.chave ? { chave: filtro.chave } : {}),
        ...(filtro.vendaId ? { vendaId: filtro.vendaId } : {}),
      }),
      signal: AbortSignal.timeout(20000),
    });
    const corpo = (await resposta.json().catch(() => null)) as Record<string, unknown> | null;
    if (corpo?.codigo !== "comprovantes_cancelamento") {
      return { respondeu: false as const, terminalId: "", itens: [] };
    }
    return {
      respondeu: true as const,
      terminalId: typeof corpo.terminalId === "string" && UUID.test(corpo.terminalId) ? corpo.terminalId : "",
      itens: interpretarCancelamentos(corpo.cancelamentos),
    };
  } catch {
    return { respondeu: false as const, terminalId: "", itens: [] };
  }
}

/** O vínculo veio do computador: só vale se a venda for mesmo da empresa da sessão. */
async function manterVendasDaEmpresa(cliente: ClienteSessao, empresaId: string, itens: ComprovanteCancelamentoTef[]) {
  const ids = [...new Set(itens.flatMap((item) => (item.vendaId ? [item.vendaId] : [])))];
  if (ids.length === 0) return itens;
  const { data } = await cliente.from("vendas").select("id").eq("empresa_id", empresaId).in("id", ids);
  const proprias = new Set((data ?? []).map((venda) => String(venda.id)));
  return itens.map((item) => (item.vendaId && !proprias.has(item.vendaId) ? { ...item, vendaId: null } : item));
}

/** O texto original é gravado uma vez e não é regravado. Só o vínculo ausente pode ser completado. */
async function guardar(empresaId: string, ambiente: Ambiente, terminalId: string, itens: ComprovanteCancelamentoTef[]) {
  if (itens.length === 0 || !terminalId) return;
  try {
    const admin = createAdminClient();
    const { error } = await admin.from(TABELA).upsert(
      itens.map((item) => ({
        empresa_id: empresaId,
        terminal_id: terminalId,
        ambiente,
        chave: item.chave,
        venda_id: item.vendaId,
        requisicao: item.requisicao || null,
        referencia: item.referencia || null,
        referencia_original: item.referenciaOriginal || null,
        autorizacao_original: item.autorizacaoOriginal || null,
        valor_centavos: item.valorCentavos,
        via_estabelecimento: item.viaEstabelecimento || null,
        via_cliente: item.viaCliente || null,
        concluido_em: item.concluidoEm,
      })),
      { onConflict: "empresa_id,chave", ignoreDuplicates: true }
    );
    if (error) return;
    for (const item of itens) {
      if (!item.vendaId) continue;
      await admin.from(TABELA).update({ venda_id: item.vendaId }).eq("empresa_id", empresaId).eq("chave", item.chave).is("venda_id", null);
    }
  } catch {
    // O journal do computador continua sendo a fonte. A falha não muda o cancelamento nem impede a impressão.
  }
}

export async function consultarComprovantesCancelamento(input: {
  cliente: ClienteSessao;
  empresaId: string;
  origem: string | null;
  chave?: string;
  vendaId?: string;
}) {
  const config = await carregarConfiguracaoMotor(input.empresaId);
  const ambiente: Ambiente = config.ambiente === "producao" ? "producao" : "homologacao";
  const filtro: Filtro = {
    ...(chaveCancelamentoValida(input.chave) ? { chave: input.chave } : {}),
    ...(input.vendaId ? { vendaId: input.vendaId } : {}),
  };
  const guardados = await lerGuardados(input.cliente, input.empresaId, ambiente, filtro);
  if (config.transporte === "navegador") {
    // Pela nuvem o servidor não alcança o computador: o navegador completa a lista e nada é gravado sem prova.
    return { comprovantes: guardados, connector: false, lerNoNavegador: ambiente };
  }
  if (!input.origem || (filtro.chave && guardados.length > 0)) {
    return { comprovantes: guardados, connector: Boolean(input.origem) };
  }
  const local = await lerDoConnector(input.origem, input.empresaId, ambiente, filtro);
  const itens = await manterVendasDaEmpresa(input.cliente, input.empresaId, local.itens);
  const semVinculo = new Set(guardados.filter((item) => item.vendaId).map((item) => item.chave));
  await guardar(input.empresaId, ambiente, local.terminalId, itens.filter((item) => !semVinculo.has(item.chave)));
  const conhecidas = new Set(guardados.map((item) => item.chave));
  return {
    comprovantes: [...guardados, ...itens.filter((item) => !conhecidas.has(item.chave))].sort((a, b) => b.concluidoEm.localeCompare(a.concluidoEm)),
    connector: local.respondeu,
  };
}

/** Quais vendas são TEF e quais já oferecem a reimpressão, sem depender do computador. */
export async function situacaoTefDasVendas(cliente: ClienteSessao, empresaId: string, vendas: Array<{ id: string; status: string }>) {
  const tef = new Set<string>();
  const comComprovante = new Set<string>();
  const ids = vendas.map((venda) => venda.id);
  if (ids.length === 0) return { tef, comComprovante };
  const [fiscais, guardados] = await Promise.all([
    cliente.from("tef_motor_fiscal").select("venda_id").eq("empresa_id", empresaId).in("venda_id", ids),
    cliente.from(TABELA).select("venda_id").eq("empresa_id", empresaId).in("venda_id", ids),
  ]);
  for (const linha of fiscais.data ?? []) tef.add(String(linha.venda_id));
  for (const linha of guardados.data ?? []) comComprovante.add(String(linha.venda_id));
  for (const venda of vendas) {
    if (venda.status === "cancelada" && tef.has(venda.id)) comComprovante.add(venda.id);
  }
  return { tef, comComprovante };
}
