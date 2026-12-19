"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { formatarDataHoraGeranet } from "@/lib/fiscal/geranet/data-hora";
import { baseTributariaDoItem } from "@/lib/fiscal/motor-tributario/base-tributaria";
import {
  carregarRegrasMatrizEmpresa,
  carregarTpRegimeIbscbsEmpresa,
  erroTabelaMatrizAusente,
} from "@/lib/fiscal/motor-tributario/carregar-regras";
import { validarFormularioRegra } from "@/lib/fiscal/motor-tributario/formulario-regra";
import { detectarConflitosMatriz } from "@/lib/fiscal/motor-tributario/resolver-regras";
import { simularTributacao, type ResultadoSimulacao } from "@/lib/fiscal/motor-tributario/simulador";
import type { Crt, RegraMatrizTributaria } from "@/lib/fiscal/motor-tributario/tipos";
import { parsePerfilIpi } from "@/lib/fiscal/ipi";
import { ErroPermissao } from "@/lib/permissoes/erro";
import { exigirPermissao } from "@/lib/permissoes/exigir-permissao";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const BASE = "/configuracoes/fiscal/matriz";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MENSAGEM_SEM_MATRIZ =
  "A matriz tributária ainda não está habilitada neste ambiente (migration pendente). Nada foi gravado.";

function irComErro(mensagem: string): never {
  redirect(`${BASE}?erro=${encodeURIComponent(mensagem)}`);
}

function irComSucesso(mensagem: string): never {
  redirect(`${BASE}?sucesso=${encodeURIComponent(mensagem)}`);
}

/** Sessão → vínculo principal ativo → permissão. A empresa vem da sessão. */
async function contexto(acao: "acessar" | "configurar_fiscal") {
  const supabase = await createClient();
  const { data: claimsData, error: authError } = await supabase.auth.getClaims();
  if (authError || !claimsData?.claims?.sub) {
    return { ok: false as const, erro: "Não autenticado." };
  }
  const usuarioId = String(claimsData.claims.sub);
  const { data: vinculo } = await supabase
    .from("usuarios_empresas")
    .select("empresa_id")
    .eq("usuario_id", usuarioId)
    .eq("principal", true)
    .eq("ativo", true)
    .maybeSingle();
  if (!vinculo?.empresa_id) {
    return { ok: false as const, erro: "Nenhuma empresa ativa encontrada." };
  }
  try {
    await exigirPermissao({ modulo: "fiscal", acao });
  } catch (error) {
    if (error instanceof ErroPermissao) return { ok: false as const, erro: error.message };
    throw error;
  }
  return { ok: true as const, supabase, usuarioId, empresaId: String(vinculo.empresa_id) };
}

function entradaDoForm(formData: FormData) {
  const entrada: Record<string, string> = {};
  for (const [chave, valor] of formData.entries()) {
    if (typeof valor === "string") entrada[chave] = valor;
  }
  return entrada;
}

export async function salvarRegraMatriz(formData: FormData) {
  const ctx = await contexto("configurar_fiscal");
  if (!ctx.ok) irComErro(ctx.erro);

  const validado = validarFormularioRegra(entradaDoForm(formData));
  if (!validado.ok) irComErro(validado.erros.join(" "));

  const id = String(formData.get("id") ?? "").trim();
  if (id && !UUID.test(id)) irComErro("Regra inválida.");

  const admin = createAdminClient();

  // Conflito (mesmos critérios, vigências sobrepostas, resultados diferentes)
  // é recusado aqui; na emissão ele também bloquearia.
  let regras: RegraMatrizTributaria[];
  try {
    regras = (await carregarRegrasMatrizEmpresa(admin as never, ctx.empresaId)).regras;
  } catch {
    irComErro("Não foi possível ler a matriz tributária.");
  }
  const candidata = {
    ...(regras.find((r) => r.id === id) ?? {}),
    ...validado.dados,
    id: id || "nova",
    empresa_id: ctx.empresaId,
    ativo: true,
    versao: 1,
  } as RegraMatrizTributaria;
  const conflitos = detectarConflitosMatriz([...regras.filter((r) => r.id !== id), candidata]).filter((c) =>
    c.regras.includes(candidata.id)
  );
  if (conflitos.length > 0) {
    const outra = regras.find((r) => conflitos[0].regras.includes(r.id) && r.id !== candidata.id);
    irComErro(
      `Conflito com a regra "${outra?.nome ?? "existente"}" no campo ${conflitos[0].campo}: mesmos critérios e vigência sobreposta. Ajuste a vigência ou os critérios.`
    );
  }

  if (id) {
    const { data: atual, error: erroAtual } = await admin
      .from("fiscal_matriz_regras")
      .select("id, versao")
      .eq("id", id)
      .eq("empresa_id", ctx.empresaId)
      .maybeSingle();
    if (erroAtual) irComErro(erroTabelaMatrizAusente(erroAtual) ? MENSAGEM_SEM_MATRIZ : "Não foi possível ler a regra.");
    if (!atual) irComErro("Regra não encontrada nesta empresa.");
    const { error } = await admin
      .from("fiscal_matriz_regras")
      .update({
        ...validado.dados,
        versao: Number(atual.versao) + 1,
        updated_at: new Date().toISOString(),
        updated_by: ctx.usuarioId,
      })
      .eq("id", id)
      .eq("empresa_id", ctx.empresaId)
      .eq("versao", atual.versao);
    if (error) irComErro(erroTabelaMatrizAusente(error) ? MENSAGEM_SEM_MATRIZ : `Não foi possível salvar: ${error.message}`);
  } else {
    const { error } = await admin.from("fiscal_matriz_regras").insert({
      ...validado.dados,
      empresa_id: ctx.empresaId,
      created_by: ctx.usuarioId,
      updated_by: ctx.usuarioId,
    });
    if (error) irComErro(erroTabelaMatrizAusente(error) ? MENSAGEM_SEM_MATRIZ : `Não foi possível salvar: ${error.message}`);
  }

  revalidatePath(BASE);
  irComSucesso(
    ["Regra salva. Documentos já autorizados não mudam.", ...validado.avisos].join(" ")
  );
}

export async function alternarRegraMatriz(formData: FormData) {
  const ctx = await contexto("configurar_fiscal");
  if (!ctx.ok) irComErro(ctx.erro);
  const id = String(formData.get("id") ?? "").trim();
  const ativo = String(formData.get("ativo") ?? "") === "true";
  if (!UUID.test(id)) irComErro("Regra inválida.");

  const admin = createAdminClient();
  const { data: atual, error: erroAtual } = await admin
    .from("fiscal_matriz_regras")
    .select("id, versao")
    .eq("id", id)
    .eq("empresa_id", ctx.empresaId)
    .maybeSingle();
  if (erroAtual) irComErro(erroTabelaMatrizAusente(erroAtual) ? MENSAGEM_SEM_MATRIZ : "Não foi possível ler a regra.");
  if (!atual) irComErro("Regra não encontrada nesta empresa.");
  const { error } = await admin
    .from("fiscal_matriz_regras")
    .update({ ativo, versao: Number(atual.versao) + 1, updated_at: new Date().toISOString(), updated_by: ctx.usuarioId })
    .eq("id", id)
    .eq("empresa_id", ctx.empresaId);
  if (error) irComErro(`Não foi possível alterar a regra: ${error.message}`);
  revalidatePath(BASE);
  irComSucesso(ativo ? "Regra ativada." : "Regra desativada. Ela deixa de valer para as próximas emissões.");
}

export type EntradaSimulacao = {
  produtoId: string;
  modelo: "55" | "65";
  ufDestino: string;
  indicadorIe: "1" | "2" | "9";
  consumidorFinal: boolean;
  naturezaOperacaoId?: string | null;
  finalidade?: string;
  dataEmissao?: string;
  quantidade: string;
  valorUnitario: string;
  desconto?: string;
  frete?: string;
  difal?: { aliquotaInterestadual: string; aliquotaInternaDestino: string; aliquotaFcpDestino?: string; metodo: "base_unica" | "base_dupla" } | null;
};

/** Simulação só leitura, com os dados da empresa da sessão (RLS + filtro explícito). */
export async function simularTributacaoAction(
  entrada: EntradaSimulacao
): Promise<{ ok: true; resultado: ResultadoSimulacao } | { ok: false; erro: string }> {
  const ctx = await contexto("acessar");
  if (!ctx.ok) return { ok: false, erro: ctx.erro };
  const { supabase, empresaId } = ctx;

  const produtoId = String(entrada?.produtoId ?? "");
  if (!UUID.test(produtoId)) return { ok: false, erro: "Escolha um produto." };
  const natureza = entrada.naturezaOperacaoId && UUID.test(entrada.naturezaOperacaoId) ? entrada.naturezaOperacaoId : null;

  const [fiscal, produto, produtoFiscal] = await Promise.all([
    supabase
      .from("empresas_fiscal")
      .select("empresa_id, codigo_regime_tributario, uf, ambiente, fuso_horario, perfil_ipi")
      .eq("empresa_id", empresaId)
      .maybeSingle(),
    supabase
      .from("produtos")
      .select("id, empresa_id, nome, grupo_fiscal_id, codigo_barras, tipo_item, ativo")
      .eq("empresa_id", empresaId)
      .eq("id", produtoId)
      .maybeSingle(),
    supabase
      .from("produtos_fiscal")
      .select("produto_id, empresa_id, ncm, cest, origem_produto")
      .eq("empresa_id", empresaId)
      .eq("produto_id", produtoId)
      .maybeSingle(),
  ]);
  if (fiscal.error || produto.error || produtoFiscal.error) return { ok: false, erro: "Não foi possível ler os dados fiscais." };
  if (!fiscal.data) return { ok: false, erro: "Conclua a configuração fiscal da empresa." };
  if (!produto.data) return { ok: false, erro: "Produto não encontrado nesta empresa." };

  const grupo = produto.data.grupo_fiscal_id
    ? await supabase
        .from("grupos_fiscais")
        .select("*")
        .eq("empresa_id", empresaId)
        .eq("id", produto.data.grupo_fiscal_id)
        .maybeSingle()
    : { data: null, error: null };
  if (grupo.error) return { ok: false, erro: "Não foi possível ler o grupo fiscal." };

  let regras: RegraMatrizTributaria[];
  let tpRegimeIbscbs: string | null;
  try {
    [{ regras }, tpRegimeIbscbs] = await Promise.all([
      carregarRegrasMatrizEmpresa(supabase as never, empresaId),
      carregarTpRegimeIbscbsEmpresa(supabase as never, empresaId),
    ]);
  } catch {
    return { ok: false, erro: "Não foi possível ler a matriz tributária." };
  }

  let dataEmissao = String(entrada.dataEmissao ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dataEmissao)) {
    try {
      dataEmissao = formatarDataHoraGeranet(new Date(), String(fiscal.data.fuso_horario ?? "")).slice(0, 10);
    } catch {
      return { ok: false, erro: "Fuso horário fiscal inválido." };
    }
  }
  const finalidade = ["1", "2", "3", "4", "5", "6"].includes(String(entrada.finalidade)) ? String(entrada.finalidade) : "1";
  const perfilIpi = parsePerfilIpi(fiscal.data.perfil_ipi);

  const resultado = simularTributacao({
    contexto: {
      empresaId,
      crt: Number(fiscal.data.codigo_regime_tributario) as Crt,
      ufEmitente: String(fiscal.data.uf ?? "").toUpperCase(),
      modelo: entrada.modelo === "65" ? "65" : "55",
      tipoNota: "1",
      finalidade: finalidade as "1",
      naturezaOperacaoId: natureza,
      dataEmissao,
      ambiente: Number(fiscal.data.ambiente) === 1 ? "1" : "2",
      tpRegimeIbscbs,
      ipiIndustrial: perfilIpi === "INDUSTRIAL" || perfilIpi === "EQUIPARADO_INDUSTRIAL",
      destinatario: {
        uf: String(entrada.ufDestino ?? "").toUpperCase() || String(fiscal.data.uf ?? "").toUpperCase(),
        indicadorIe: ["1", "2", "9"].includes(entrada.indicadorIe) ? entrada.indicadorIe : "9",
        consumidorFinal: entrada.consumidorFinal === true,
      },
    },
    item: {
      indice: 1,
      produtoId,
      descricao: String(produto.data.nome ?? ""),
      base: baseTributariaDoItem({
        grupo: grupo.data,
        fiscalProduto: produtoFiscal.data,
        produto: produto.data,
      }),
      quantidade: entrada.quantidade,
      valorUnitario: entrada.valorUnitario,
      desconto: entrada.desconto || 0,
      frete: entrada.frete || 0,
    },
    regras,
    difal: entrada.difal ?? null,
  });
  return { ok: true, resultado };
}
