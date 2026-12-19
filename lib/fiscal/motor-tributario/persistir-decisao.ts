/**
 * Gravação da decisão fiscal por documento (tabela fiscal_decisoes_tributarias,
 * migration 20261218160000). Linhas são imutáveis: cada decisão nova ou
 * alteração vira uma linha; nada é atualizado nem apagado.
 *
 * - Primeira emissão do documento: grava a decisão como "vigente".
 * - Nova tentativa com a mesma decisão (hash igual): segue.
 * - Decisão diferente da vigente: grava "pendente_revalidacao" com as
 *   diferenças e BLOQUEIA, salvo quando o operador confirma explicitamente a
 *   revalidação (então grava nova "vigente" que substitui a anterior).
 * - Tabela ausente (migration não aplicada): não bloqueia; devolve aviso.
 *
 * O cliente recebido deve ser o admin já restrito à empresa da sessão; toda
 * consulta e gravação filtra por empresa_id.
 */

import { erroTabelaMatrizAusente } from "./carregar-regras";
import { verificarDecisao, type DecisaoFiscal } from "./decisao-fiscal";

type Resposta<T> = PromiseLike<{ data: T | null; error: { code?: string; message?: string } | null }>;

/* eslint-disable @typescript-eslint/no-explicit-any */
export type ClienteDecisao = {
  from: (tabela: "fiscal_decisoes_tributarias") => any;
};
/* eslint-enable @typescript-eslint/no-explicit-any */

export type ResultadoRegistroDecisao =
  | { ok: true; situacao: "nova" | "igual" | "revalidada" | "indisponivel"; aviso?: string }
  | { ok: false; situacao: "pendente_revalidacao"; mensagem: string; diferencas: string[] };

type LinhaDecisao = { id: string; hash: string; decisao: DecisaoFiscal; status: string };

export async function registrarDecisaoFiscal(
  cliente: ClienteDecisao,
  p: {
    empresaId: string;
    chaveDocumento: string;
    modelo: "55" | "65";
    decisao: DecisaoFiscal;
    usuarioId?: string | null;
    revalidacaoConfirmada?: boolean;
  },
  tentativa = 1
): Promise<ResultadoRegistroDecisao> {
  if (!p.empresaId || !p.chaveDocumento) throw new Error("Empresa ou documento não identificado para a decisão fiscal.");

  const consulta = (await (cliente
    .from("fiscal_decisoes_tributarias")
    .select("id, hash, decisao, status")
    .eq("empresa_id", p.empresaId)
    .eq("chave_documento", p.chaveDocumento)
    .eq("status", "vigente")
    .order("criado_em", { ascending: false })
    .limit(1) as Resposta<LinhaDecisao[]>));

  if (consulta.error) {
    if (erroTabelaMatrizAusente(consulta.error)) {
      return {
        ok: true,
        situacao: "indisponivel",
        aviso: "Decisão fiscal não gravada: a tabela fiscal_decisoes_tributarias ainda não existe (migration pendente).",
      };
    }
    throw new Error(`Não foi possível consultar a decisão fiscal: ${consulta.error.message ?? "erro"}`);
  }

  const vigente = consulta.data?.[0] ?? null;
  const verificacao = verificarDecisao({ gravada: vigente?.decisao ?? null, atual: p.decisao, documentoAutorizado: false });

  if (verificacao.situacao === "igual") return { ok: true, situacao: "igual" };

  const inserir = async (status: "vigente" | "pendente_revalidacao", diferencas: string[]) => {
    const r = (await (cliente.from("fiscal_decisoes_tributarias").insert({
      empresa_id: p.empresaId,
      chave_documento: p.chaveDocumento,
      modelo: p.modelo,
      versao_motor: p.decisao.versao_motor,
      hash: p.decisao.hash,
      decisao: p.decisao,
      status,
      diferencas,
      substitui_id: vigente?.id ?? null,
      criado_por: p.usuarioId ?? null,
    }) as Resposta<unknown>));
    if (r.error && r.error.code !== "23505") {
      throw new Error(`Não foi possível gravar a decisão fiscal: ${r.error.message ?? "erro"}`);
    }
    return r.error?.code === "23505";
  };

  if (verificacao.situacao === "nova") {
    // Duas tentativas simultâneas (ex.: dois caixas): o índice único deixa
    // só uma decisão inicial. Quem perdeu compara com a que ficou gravada.
    if ((await inserir("vigente", [])) && tentativa === 1) {
      return registrarDecisaoFiscal(cliente, p, 2);
    }
    return { ok: true, situacao: "nova" };
  }

  const diferencas = verificacao.situacao === "alterada" ? verificacao.diferencas : [];
  if (p.revalidacaoConfirmada) {
    await inserir("vigente", diferencas);
    return { ok: true, situacao: "revalidada" };
  }
  await inserir("pendente_revalidacao", diferencas);
  return {
    ok: false,
    situacao: "pendente_revalidacao",
    diferencas,
    mensagem:
      `A tributação deste documento mudou desde a primeira tentativa de emissão (${diferencas.slice(0, 6).join("; ")}${diferencas.length > 6 ? "; …" : ""}). ` +
      "A alteração foi registrada. Confira a nova tributação e confirme a revalidação para emitir. Nenhum número foi reservado.",
  };
}
