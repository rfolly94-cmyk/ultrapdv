import { createHash } from "node:crypto";

/**
 * Importação segura das tabelas fiscais OFICIAIS de código (NCM, CEST, CFOP,
 * CST, CSOSN, cClassTrib, cBenef...).
 *
 * - Função pura: lê o arquivo, valida formato, códigos e vigências, calcula o
 *   SHA-256 do arquivo e devolve um plano. Nada é gravado aqui.
 * - A gravação é atômica, numa RPC exclusiva de service_role
 *   (`rpc_importar_tabela_oficial`): ou entra a versão inteira, ou nada.
 * - Versão é imutável: (tabela, versao) é único; corrigir = nova versão.
 * - Tabela oficial é REFERÊNCIA compartilhada. Ela nunca vira decisão
 *   tributária de uma empresa: quem decide é a matriz da própria empresa.
 * - Carga de produção exige arquivo identificado e hash; nada de dado
 *   fictício: carga de teste é marcada `ambiente_carga = 'teste'`.
 *
 * Alíquotas por UF, MVA, FCP e benefícios têm tabelas estruturadas próprias
 * (Fase 1) e não passam por este importador genérico.
 */

export const TABELAS_OFICIAIS_CODIGO = {
  ncm: { rotulo: "NCM", formato: /^\d{8}$/, exemplo: "85171231" },
  cest: { rotulo: "CEST", formato: /^\d{7}$/, exemplo: "2106400" },
  cfop: { rotulo: "CFOP", formato: /^[1-7]\d{3}$/, exemplo: "5102" },
  cst_icms: { rotulo: "CST do ICMS", formato: /^\d{2}$/, exemplo: "00" },
  csosn: { rotulo: "CSOSN", formato: /^\d{3}$/, exemplo: "102" },
  cst_pis_cofins: { rotulo: "CST de PIS/COFINS", formato: /^\d{2}$/, exemplo: "01" },
  cst_ipi: { rotulo: "CST do IPI", formato: /^\d{2}$/, exemplo: "50" },
  cst_ibscbs: { rotulo: "CST de IBS/CBS", formato: /^\d{3}$/, exemplo: "000" },
  cclasstrib: { rotulo: "cClassTrib", formato: /^\d{6}$/, exemplo: "000001" },
  cbenef: { rotulo: "cBenef", formato: /^[A-Z]{2}[A-Z0-9]{6}$/, exemplo: "SP070001" },
} as const;

export type TabelaOficialCodigo = keyof typeof TABELAS_OFICIAIS_CODIGO;

export const MAXIMO_REGISTROS_IMPORTACAO = 200_000;
export const MAXIMO_BYTES_IMPORTACAO = 30 * 1024 * 1024;

export type MetadadosImportacao = {
  tabela: string;
  versao: string;
  fonte: string;
  fonteUrl?: string | null;
  publicadoEm?: string | null;
  vigenciaInicio: string;
  vigenciaFim?: string | null;
  arquivoNome: string;
  /** Hash publicado pela fonte, quando houver: precisa conferir. */
  hashInformado?: string | null;
  ambienteCarga: "producao" | "teste";
  observacao?: string | null;
};

export type ItemImportacao = {
  codigo: string;
  descricao: string | null;
  dados: Record<string, string>;
  vigencia_inicio: string;
  vigencia_fim: string | null;
};

export type PlanoImportacao =
  | {
      ok: true;
      versao: {
        tabela: TabelaOficialCodigo;
        versao: string;
        fonte: string;
        fonte_url: string | null;
        publicado_em: string | null;
        vigencia_inicio: string;
        vigencia_fim: string | null;
        arquivo_nome: string;
        arquivo_tamanho_bytes: number;
        hash_sha256: string;
        ambiente_carga: "producao" | "teste";
        observacao: string | null;
      };
      itens: ItemImportacao[];
      avisos: string[];
    }
  | { ok: false; erros: string[]; avisos: string[]; hash_sha256: string | null };

const DATA = /^\d{4}-\d{2}-\d{2}$/;

function dataValida(valor: string) {
  if (!DATA.test(valor)) return false;
  const d = new Date(`${valor}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === valor;
}

export function sha256Hex(conteudo: Uint8Array | string) {
  return createHash("sha256").update(conteudo).digest("hex");
}

/** CSV com cabeçalho; separador ';' ou ','; aspas duplas com "" de escape. */
export function lerCsv(texto: string): { cabecalho: string[]; linhas: string[][] } {
  const semBom = texto.replace(/^﻿/, "");
  const primeira = semBom.split(/\r?\n/, 1)[0] ?? "";
  const separador = (primeira.match(/;/g)?.length ?? 0) >= (primeira.match(/,/g)?.length ?? 0) ? ";" : ",";
  const linhas: string[][] = [];
  let campo = "";
  let linha: string[] = [];
  let aspas = false;
  for (let i = 0; i < semBom.length; i++) {
    const c = semBom[i];
    if (aspas) {
      if (c === '"') {
        if (semBom[i + 1] === '"') {
          campo += '"';
          i++;
        } else aspas = false;
      } else campo += c;
      continue;
    }
    if (c === '"' && campo === "") aspas = true;
    else if (c === separador) {
      linha.push(campo);
      campo = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && semBom[i + 1] === "\n") i++;
      linha.push(campo);
      if (linha.some((v) => v.trim() !== "")) linhas.push(linha);
      linha = [];
      campo = "";
    } else campo += c;
  }
  linha.push(campo);
  if (linha.some((v) => v.trim() !== "")) linhas.push(linha);
  const [cabecalho = [], ...resto] = linhas;
  return { cabecalho: cabecalho.map((h) => h.trim().toLowerCase()), linhas: resto };
}

export function planejarImportacao(params: {
  metadados: MetadadosImportacao;
  conteudo: Uint8Array | string;
}): PlanoImportacao {
  const erros: string[] = [];
  const avisos: string[] = [];
  const m = params.metadados;
  const bytes = typeof params.conteudo === "string" ? Buffer.from(params.conteudo, "utf8") : params.conteudo;
  const hash = bytes.byteLength > 0 ? sha256Hex(bytes) : null;

  const tabela = String(m.tabela ?? "").trim() as TabelaOficialCodigo;
  const definicao = TABELAS_OFICIAIS_CODIGO[tabela];
  if (!definicao) erros.push(`Tabela "${m.tabela}" não é uma tabela oficial de código suportada.`);
  const versao = String(m.versao ?? "").trim();
  if (!/^[0-9A-Za-z._-]{1,40}$/.test(versao)) erros.push("Informe a versão (letras, números, ponto, hífen; até 40).");
  const fonte = String(m.fonte ?? "").trim();
  if (fonte.length < 3) erros.push("Informe a fonte oficial da tabela.");
  const fonteUrl = String(m.fonteUrl ?? "").trim() || null;
  if (fonteUrl && !/^https:\/\//.test(fonteUrl)) erros.push("O endereço da fonte precisa ser https.");
  const publicadoEm = String(m.publicadoEm ?? "").trim() || null;
  if (publicadoEm && !dataValida(publicadoEm)) erros.push("Data de publicação inválida (AAAA-MM-DD).");
  const vigenciaInicio = String(m.vigenciaInicio ?? "").trim();
  if (!dataValida(vigenciaInicio)) erros.push("Início de vigência inválido (AAAA-MM-DD).");
  const vigenciaFim = String(m.vigenciaFim ?? "").trim() || null;
  if (vigenciaFim && (!dataValida(vigenciaFim) || vigenciaFim < vigenciaInicio)) {
    erros.push("Fim de vigência inválido ou anterior ao início.");
  }
  const arquivoNome = String(m.arquivoNome ?? "").trim();
  if (!arquivoNome) erros.push("Informe o nome do arquivo oficial.");
  const ambiente = m.ambienteCarga === "teste" ? "teste" : m.ambienteCarga === "producao" ? "producao" : null;
  if (!ambiente) erros.push("Informe se a carga é de produção ou de teste.");

  if (bytes.byteLength === 0) erros.push("Arquivo vazio.");
  if (bytes.byteLength > MAXIMO_BYTES_IMPORTACAO) erros.push("Arquivo acima do limite de 30 MB.");
  const hashInformado = String(m.hashInformado ?? "").trim().toLowerCase();
  if (hashInformado) {
    if (!/^[0-9a-f]{64}$/.test(hashInformado)) erros.push("Hash informado não é um SHA-256 válido.");
    else if (hash !== hashInformado) erros.push("O SHA-256 do arquivo não confere com o hash informado: arquivo alterado ou errado.");
  } else if (ambiente === "producao") {
    avisos.push("A fonte não informou hash: o SHA-256 calculado do arquivo fica registrado como prova de integridade.");
  }

  if (erros.length > 0) return { ok: false, erros, avisos, hash_sha256: hash };

  let texto: string;
  try {
    texto = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, erros: ["O arquivo precisa estar em UTF-8."], avisos, hash_sha256: hash };
  }
  const { cabecalho, linhas } = lerCsv(texto);
  const iCodigo = cabecalho.indexOf("codigo");
  if (iCodigo < 0) {
    return { ok: false, erros: ['O cabeçalho precisa da coluna "codigo".'], avisos, hash_sha256: hash };
  }
  const iDescricao = cabecalho.indexOf("descricao");
  const iInicio = cabecalho.indexOf("vigencia_inicio");
  const iFim = cabecalho.indexOf("vigencia_fim");
  if (linhas.length === 0) erros.push("O arquivo não tem registros.");
  if (linhas.length > MAXIMO_REGISTROS_IMPORTACAO) erros.push(`Mais de ${MAXIMO_REGISTROS_IMPORTACAO} registros.`);

  const vistos = new Set<string>();
  const itens: ItemImportacao[] = [];
  for (const [n, linha] of linhas.entries()) {
    if (erros.length >= 50) {
      erros.push("Muitos erros; a conferência parou aqui.");
      break;
    }
    const numero = n + 2;
    if (linha.length !== cabecalho.length) {
      erros.push(`Linha ${numero}: ${linha.length} colunas, cabeçalho tem ${cabecalho.length}.`);
      continue;
    }
    const codigo = linha[iCodigo].trim().replace(/\./g, "");
    if (!definicao.formato.test(codigo)) {
      erros.push(`Linha ${numero}: código "${linha[iCodigo]}" fora do formato de ${definicao.rotulo} (ex.: ${definicao.exemplo}).`);
      continue;
    }
    const inicio = iInicio >= 0 && linha[iInicio].trim() ? linha[iInicio].trim() : vigenciaInicio;
    const fim = iFim >= 0 && linha[iFim].trim() ? linha[iFim].trim() : vigenciaFim;
    if (!dataValida(inicio) || (fim && (!dataValida(fim) || fim < inicio))) {
      erros.push(`Linha ${numero}: vigência inválida.`);
      continue;
    }
    if (inicio < vigenciaInicio) {
      erros.push(`Linha ${numero}: vigência do item começa antes da vigência da versão.`);
      continue;
    }
    const chave = `${codigo}|${inicio}`;
    if (vistos.has(chave)) {
      erros.push(`Linha ${numero}: código ${codigo} repetido na mesma vigência.`);
      continue;
    }
    vistos.add(chave);
    const dados: Record<string, string> = {};
    cabecalho.forEach((nome, i) => {
      if (i !== iCodigo && i !== iDescricao && i !== iInicio && i !== iFim && nome) {
        dados[nome] = linha[i].trim();
      }
    });
    itens.push({
      codigo,
      descricao: iDescricao >= 0 ? linha[iDescricao].trim().slice(0, 1000) || null : null,
      dados,
      vigencia_inicio: inicio,
      vigencia_fim: fim,
    });
  }

  if (erros.length > 0) return { ok: false, erros, avisos, hash_sha256: hash };

  return {
    ok: true,
    versao: {
      tabela,
      versao,
      fonte,
      fonte_url: fonteUrl,
      publicado_em: publicadoEm,
      vigencia_inicio: vigenciaInicio,
      vigencia_fim: vigenciaFim,
      arquivo_nome: arquivoNome.slice(0, 200),
      arquivo_tamanho_bytes: bytes.byteLength,
      hash_sha256: hash as string,
      ambiente_carga: ambiente as "producao" | "teste",
      observacao: String(m.observacao ?? "").trim().slice(0, 500) || null,
    },
    itens,
    avisos,
  };
}

type ClienteRpc = {
  rpc: (
    fn: string,
    args: Record<string, unknown>
  ) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>;
};

/** Grava o plano numa transação (RPC). Só com cliente service_role, depois de exigirMaster. */
export async function executarImportacao(
  cliente: ClienteRpc,
  plano: Extract<PlanoImportacao, { ok: true }>,
  usuarioId: string
): Promise<{ ok: true; versaoId: string } | { ok: false; erro: string }> {
  const { data, error } = await cliente.rpc("rpc_importar_tabela_oficial", {
    p_versao: { ...plano.versao, carregado_por: usuarioId },
    p_itens: plano.itens,
  });
  if (error) {
    if (error.code === "23505") {
      return { ok: false, erro: "Esta versão já foi importada. Versões são imutáveis: importe uma versão nova." };
    }
    return { ok: false, erro: "Não foi possível gravar a tabela oficial. Nada foi importado." };
  }
  return { ok: true, versaoId: String(data) };
}
