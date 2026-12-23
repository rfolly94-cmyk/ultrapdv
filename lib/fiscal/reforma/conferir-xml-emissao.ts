import type { SupabaseClient } from "@supabase/supabase-js";

import { decodificarArquivoFiscal } from "@/lib/fiscal/documento-fiscal";

import { validarXmlIbscbs, type DivergenciaXml } from "./validar-xml-ibscbs";

/**
 * Conferência do XML autorizado com as regras de IBS/CBS (NT 2025.002 e
 * NT 2026.005). Só lê o XML e grava o resultado para a tela: nunca muda o
 * status da emissão, nunca transmite nem reenvia. Uma nota autorizada com
 * divergência continua autorizada; a correção, se cabível, é carta de correção,
 * NF-e complementar ou orientação da contabilidade.
 */

export const VERSAO_CONFERENCIA_XML = "ibscbs-2026.005-v1";
const MAX_DIVERGENCIAS = 50;

export type ConferenciaXmlIbscbs = {
  versao: string;
  conferida_em: string;
  ok: boolean;
  divergencias: DivergenciaXml[];
};

export function conferirXmlIbscbs(xmlOuHex: string | null | undefined, agora = new Date()): ConferenciaXmlIbscbs | null {
  const bruto = String(xmlOuHex ?? "").trim();
  if (!bruto) return null;
  const buffer = decodificarArquivoFiscal(bruto, "xml");
  if (!buffer) return null;
  const xml = buffer.toString("utf8");
  // Só nota (NFe/nfeProc); eventos e inutilizações ficam de fora.
  if (!/<(?:[\w.-]+:)?infNFe\b/.test(xml)) return null;
  const resultado = validarXmlIbscbs(xml);
  return {
    versao: VERSAO_CONFERENCIA_XML,
    conferida_em: agora.toISOString(),
    ok: resultado.ok,
    divergencias: resultado.divergencias.slice(0, MAX_DIVERGENCIAS),
  };
}

/** Grava a conferência na emissão. Não lança: falha aqui não afeta a emissão. */
export async function registrarConferenciaXmlEmissao(params: {
  admin: SupabaseClient;
  empresaId: string;
  emissaoId: string | null | undefined;
  xml: string | null | undefined;
}) {
  try {
    const emissaoId = String(params.emissaoId ?? "").trim();
    if (!emissaoId) return null;
    const conferencia = conferirXmlIbscbs(params.xml);
    if (!conferencia) return null;
    const { error } = await params.admin
      .from("fiscal_emissoes")
      .update({ conferencia_xml_ibscbs: conferencia })
      .eq("id", emissaoId)
      .eq("empresa_id", params.empresaId);
    if (error) {
      console.error("Conferência do XML de IBS/CBS não gravada:", error.message);
      return null;
    }
    return conferencia;
  } catch (erro) {
    console.error("Conferência do XML de IBS/CBS falhou:", erro instanceof Error ? erro.message : "erro desconhecido");
    return null;
  }
}

export function lerConferenciaXmlIbscbs(valor: unknown): ConferenciaXmlIbscbs | null {
  if (!valor || typeof valor !== "object") return null;
  const v = valor as Partial<ConferenciaXmlIbscbs>;
  if (typeof v.ok !== "boolean" || !Array.isArray(v.divergencias)) return null;
  return {
    versao: String(v.versao ?? ""),
    conferida_em: String(v.conferida_em ?? ""),
    ok: v.ok,
    divergencias: v.divergencias as DivergenciaXml[],
  };
}
