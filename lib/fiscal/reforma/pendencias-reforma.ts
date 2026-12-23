/**
 * Pendências da Reforma Tributária por empresa, para avisar o administrador
 * ANTES da vigência legal. Só leitura e só aviso: nada aqui bloqueia venda
 * nem emissão. O bloqueio, quando existe, acontece na emissão e apenas a
 * partir da data em que a regra passa a valer.
 *
 * Como detecta: roda a mesma pré-validação da NFC-e do PDV (motor tributário
 * real, com matriz e grupo fiscal) na data de vigência de cada regime e mostra
 * só o que falharia ali e não falhava na véspera, ou seja, o que a vigência
 * muda. Os produtos são agrupados pelo que
 * a matriz usa para escolher regras (grupo, NCM, CEST e origem).
 *
 * Limite conhecido: avalia a NFC-e (modelo 65, operação interna, consumidor
 * final). Regras da matriz só de NF-e ou interestaduais não entram aqui.
 */

import {
  preValidarTributacaoVendaPdv,
  type DadosEmpresaFiscalPdv,
  type GrupoCarregado,
  type ProdutoCarregado,
  type ProdutoFiscalCarregado,
} from "@/lib/fiscal/motor-tributario/pre-validar-venda";
import type { RegraMatrizTributaria } from "@/lib/fiscal/motor-tributario/tipos";
import { ufDispensaInutilizacao } from "@/lib/fiscal/geranet/classificar-inutilizacao";
import { avaliarStatusFiscalProduto, type GrupoFiscalResumo } from "@/lib/fiscal/status-fiscal-produto";

import { aliquotaLegalNaData } from "./aliquotas-ibscbs";
import { IMPOSTO_SELETIVO_CAMPOS_PRODUCAO, IMPOSTO_SELETIVO_REGRAS_PRODUCAO, linhasNcmIs } from "./imposto-seletivo";
import { PIS_COFINS_OMISSIVEL_DESDE } from "./pis-cofins-2027";
import { vigenciaIbscbsDoCrt } from "./vigencias-ibscbs";

/**
 * bloqueando: a vigência já começou e notas estão sendo recusadas.
 * configuracao: cadastro incompleto que já impede a nota hoje (não é da Reforma).
 * prazo: precisa ser configurado antes da vigência.
 * informativo: mudança automática ou ponto a conferir.
 */
export type GravidadePendencia = "bloqueando" | "configuracao" | "prazo" | "informativo";

export type PendenciaReforma = {
  id: string;
  gravidade: GravidadePendencia;
  titulo: string;
  detalhe: string;
  /** AAAA-MM-DD a partir do qual a regra vale; null = sem data. */
  prazo: string | null;
  acao: { rotulo: string; href: string } | null;
  /** Outros destinos de correção, quando o problema está em mais de uma tela. */
  acoesExtras?: { rotulo: string; href: string }[];
  /** Problemas listados no mesmo cartão. */
  itens?: string[];
  /** Até 5 produtos de exemplo. */
  produtos?: string[];
  /** Total de produtos afetados (os exemplos são só uma amostra). */
  totalProdutos?: number;
};

export type ResultadoPendenciasReforma = {
  pendencias: PendenciaReforma[];
  /** Data local usada na avaliação (AAAA-MM-DD). */
  hoje: string;
  produtosAvaliados: number;
  /** Mais produtos ativos do que o limite lido. */
  amostraParcial: boolean;
};

export const LINK_MATRIZ = "/configuracoes/fiscal/matriz";
export const LINK_GRUPOS = "/produtos/grupos-fiscais";
export const LINK_EMPRESA_FISCAL = "/configuracoes/fiscal";
export const LINK_PRODUTOS_PENDENTES = "/produtos?filtro=fiscal_pendente";

const DIA_MS = 86_400_000;

function texto(v: unknown) {
  return String(v ?? "").trim();
}

export function dataBr(data: string) {
  return data.split("-").reverse().join("/");
}

/** Dias corridos entre duas datas AAAA-MM-DD (negativo se `ate` já passou). */
export function diasAte(hoje: string, ate: string) {
  return Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${hoje}T00:00:00Z`)) / DIA_MS);
}

/** Meio-dia local da data: evita trocar de dia em qualquer fuso brasileiro. */
function instanteDaData(data: string) {
  return new Date(`${data}T15:00:00Z`);
}

/** Tira o prefixo "Item N (descrição): " para juntar o mesmo problema de produtos diferentes. */
function separarItem(mensagem: string) {
  const m = /^Item (\d+)(?: \(([^)]*)\))?: ([\s\S]*)$/.exec(mensagem);
  return m ? { indice: Number(m[1]), descricao: m[2] ?? "", problema: m[3]! } : { indice: 0, descricao: "", problema: mensagem };
}

const ACAO_GRUPOS = { rotulo: "Abrir grupos fiscais", href: LINK_GRUPOS };
const ACAO_MATRIZ = { rotulo: "Abrir matriz tributária", href: LINK_MATRIZ };

/** O problema se corrige no grupo fiscal (e não na matriz)? */
function problemaDoGrupo(problema: string) {
  return /cClassTrib|CST IBS\/CBS|grupo fiscal/i.test(problema);
}

function plural(n: number, um: string, varios: string) {
  return `${n} ${n === 1 ? um : varios}`;
}

/**
 * Produtos ativos que já hoje não podem sair em nota (sem grupo fiscal, sem
 * NCM válido ou com grupo incompleto). Mesmo critério do selo "Fiscal pendente"
 * da lista de produtos. Nada é preenchido automaticamente.
 */
function pendenciaCadastroProdutos(
  produtos: readonly (ProdutoCarregado & { nome?: string | null })[],
  fiscais: ReadonlyMap<string, ProdutoFiscalCarregado>,
  grupos: ReadonlyMap<string, GrupoCarregado>,
  hoje: string
): PendenciaReforma | null {
  let semGrupo = 0;
  let semNcm = 0;
  let grupoIncompleto = 0;
  const nomes: string[] = [];
  for (const p of produtos) {
    if (p.ativo === false) continue;
    const grupo = p.grupo_fiscal_id ? grupos.get(p.grupo_fiscal_id) ?? null : null;
    const status = avaliarStatusFiscalProduto({
      ncm: fiscais.get(p.id)?.ncm ?? null,
      grupo: grupo as GrupoFiscalResumo | null,
      hoje,
    });
    if (status.ok) continue;
    nomes.push(texto(p.nome) || "Produto sem nome");
    if (!grupo) semGrupo += 1;
    else if (status.motivos.some((m) => !/^NCM/.test(m))) grupoIncompleto += 1;
    if (status.motivos.some((m) => /^NCM/.test(m))) semNcm += 1;
  }
  if (nomes.length === 0) return null;
  const itens = [
    semGrupo ? `${plural(semGrupo, "produto", "produtos")} sem grupo fiscal` : null,
    semNcm ? `${plural(semNcm, "produto", "produtos")} sem NCM válido (8 dígitos)` : null,
    grupoIncompleto ? `${plural(grupoIncompleto, "produto", "produtos")} com grupo fiscal inativo ou incompleto (CFOP, ICMS ou PIS/COFINS)` : null,
  ].filter((x): x is string => Boolean(x));
  return {
    id: "produtos-sem-configuracao-fiscal",
    gravidade: "configuracao",
    titulo: "Produtos sem configuração fiscal",
    detalhe: `${plural(nomes.length, "produto ativo não pode", "produtos ativos não podem")} sair em nota fiscal hoje. Cada produto precisa ser conferido e configurado; o UltraPDV não preenche NCM, CST nem alíquotas automaticamente.`,
    prazo: null,
    acao: { rotulo: "Ver produtos pendentes", href: LINK_PRODUTOS_PENDENTES },
    acoesExtras: grupoIncompleto ? [ACAO_GRUPOS] : undefined,
    itens,
    produtos: nomes.slice(0, 5),
    totalProdutos: nomes.length,
  };
}

type Representante = { produtoId: string; descricao: string; chave: string; ncm: string };

/** Um produto por combinação que a matriz distingue; produto com regra própria fica sozinho. */
function representantes(
  produtos: readonly (ProdutoCarregado & { nome?: string | null })[],
  fiscais: ReadonlyMap<string, ProdutoFiscalCarregado>,
  regras: readonly RegraMatrizTributaria[]
) {
  const comRegraPropria = new Set(regras.map((r) => texto(r.produto_id)).filter(Boolean));
  const grupos = new Map<string, { rep: Representante; nomes: string[] }>();
  for (const p of produtos) {
    if (p.ativo === false) continue;
    const f = fiscais.get(p.id);
    const ncm = texto(f?.ncm).replace(/\D/g, "");
    const chave = comRegraPropria.has(p.id)
      ? `produto:${p.id}`
      : [texto(p.grupo_fiscal_id), ncm, texto(f?.cest).replace(/\D/g, ""), texto(f?.origem_produto)].join("|");
    const nome = texto(p.nome) || "Produto sem nome";
    const atual = grupos.get(chave);
    if (atual) atual.nomes.push(nome);
    else grupos.set(chave, { rep: { produtoId: p.id, descricao: nome, chave, ncm }, nomes: [nome] });
  }
  return [...grupos.values()];
}

export function avaliarPendenciasReforma(p: {
  empresa: DadosEmpresaFiscalPdv;
  produtos: readonly (ProdutoCarregado & { nome?: string | null })[];
  produtosFiscal: readonly ProdutoFiscalCarregado[];
  grupos: readonly GrupoCarregado[];
  regras: readonly RegraMatrizTributaria[];
  /** Hoje, AAAA-MM-DD na data local da empresa. */
  hoje: string;
  amostraParcial?: boolean;
}): ResultadoPendenciasReforma {
  const pendencias: PendenciaReforma[] = [];
  const crt = Number(p.empresa.crt);
  const uf = texto(p.empresa.uf).toUpperCase();
  const empresaId = texto(p.empresa.empresaId);

  if (![1, 2, 3, 4].includes(crt) || uf.length !== 2) {
    pendencias.push({
      id: "empresa-sem-regime",
      gravidade: "prazo",
      titulo: "Regime tributário ou UF não informados",
      detalhe:
        "Sem o regime (CRT) e a UF da empresa não é possível saber quais regras da Reforma Tributária se aplicam a partir de 2027.",
      prazo: "2027-01-01",
      acao: { rotulo: "Abrir configuração fiscal", href: LINK_EMPRESA_FISCAL },
    });
    return { pendencias, hoje: p.hoje, produtosAvaliados: 0, amostraParcial: Boolean(p.amostraParcial) };
  }

  const daEmpresa = <T extends { empresa_id?: string | null }>(lista: readonly T[]) =>
    lista.filter((r) => !r.empresa_id || r.empresa_id === empresaId);
  const produtos = daEmpresa(p.produtos);
  const fiscais = new Map(daEmpresa(p.produtosFiscal).map((f) => [f.produto_id, f]));
  const reps = representantes(produtos, fiscais, p.regras);

  // ---- 0. Cadastro incompleto que já impede a nota hoje
  const cadastro = pendenciaCadastroProdutos(produtos, fiscais, new Map(daEmpresa(p.grupos).map((g) => [g.id, g])), p.hoje);
  if (cadastro) pendencias.push(cadastro);

  // ---- 1. O que o motor recusaria na data de vigência do regime
  const marco =
    crt === 3
      ? "2027-01-01"
      : crt === 1 || crt === 2
        ? vigenciaIbscbsDoCrt(crt as 1 | 2, undefined, "65").inicio
        : null;
  if (marco && reps.length > 0) {
    const validar = (data: string) =>
      preValidarTributacaoVendaPdv({
        empresa: p.empresa,
        itens: reps.map((r) => ({ produtoId: r.rep.produtoId, descricao: r.rep.descricao })),
        produtos,
        produtosFiscal: [...fiscais.values()],
        grupos: p.grupos,
        regras: p.regras,
        agora: instanteDaData(data),
      });
    const naData = validar(marco);
    const vespera = new Date(Date.parse(`${marco}T00:00:00Z`) - DIA_MS).toISOString().slice(0, 10);
    const jaFalhavaAntes = new Set(validar(vespera).impeditivos);
    const porProblema = new Map<string, string[]>();
    for (const msg of naData.impeditivos) {
      if (jaFalhavaAntes.has(msg)) continue;
      const { indice, problema } = separarItem(msg);
      const nomes = indice > 0 ? reps[indice - 1]?.nomes ?? [] : [];
      porProblema.set(problema, [...(porProblema.get(problema) ?? []), ...nomes]);
    }
    // Um cartão por regime, com todos os problemas listados.
    if (porProblema.size > 0) {
      const passou = p.hoje >= marco;
      const problemas = [...porProblema.keys()];
      const unicos = [...new Set([...porProblema.values()].flat())];
      const naMatriz = problemas.some((x) => !problemaDoGrupo(x));
      const noGrupo = problemas.some(problemaDoGrupo);
      pendencias.push({
        id: `motor-${marco}`,
        gravidade: passou ? "bloqueando" : "prazo",
        titulo:
          crt === 3
            ? "IBS/CBS de 2027 incompleto no regime normal"
            : "IBS/CBS do Simples Nacional incompleto",
        detalhe: `${unicos.length ? `${plural(unicos.length, "produto afetado", "produtos afetados")}. ` : ""}${
          passou ? "A NFC-e desses produtos está sendo recusada." : `A partir de ${dataBr(marco)} a NFC-e desses produtos será recusada; até lá as vendas seguem normalmente.`
        }`,
        prazo: marco,
        acao: naMatriz ? ACAO_MATRIZ : ACAO_GRUPOS,
        acoesExtras: naMatriz && noGrupo ? [ACAO_GRUPOS] : undefined,
        itens: problemas,
        produtos: unicos.slice(0, 5),
        totalProdutos: unicos.length,
      });
    }
  }

  // ---- 2. CBS de 2027 sem valor oficial (regime normal)
  if (crt === 3) {
    const cbs = aliquotaLegalNaData("cbs", "2027-01-01");
    if (cbs && cbs.aliquota === null && !pendencias.some((x) => x.id.startsWith("motor-") && (x.itens ?? []).some((i) => /CBS/.test(i)))) {
      pendencias.push({
        id: "cbs-2027-sem-tabela-oficial",
        gravidade: "informativo",
        titulo: "CBS de 2027 sem tabela oficial",
        detalhe:
          "A alíquota da CBS para 2027 ainda não foi publicada na tabela oficial do Portal da NF-e. O UltraPDV usa a alíquota cadastrada pela empresa na matriz tributária; confira o valor com a contabilidade.",
        prazo: "2027-01-01",
        acao: { rotulo: "Abrir matriz tributária", href: LINK_MATRIZ },
      });
    }
  }

  // ---- 3. Imposto Seletivo: produtos com NCM da tabela oficial
  if (crt !== 4 && p.hoje < IMPOSTO_SELETIVO_REGRAS_PRODUCAO) {
    const sujeitos = reps
      .filter((r) => linhasNcmIs(r.rep.ncm, IMPOSTO_SELETIVO_REGRAS_PRODUCAO).length > 0)
      .flatMap((r) => r.nomes);
    if (sujeitos.length > 0) {
      pendencias.push({
        id: "imposto-seletivo-ncm",
        gravidade: "informativo",
        titulo: "Produtos com NCM do Imposto Seletivo",
        detalhe: `${sujeitos.length} produto${sujeitos.length > 1 ? "s têm" : " tem"} NCM na tabela do Imposto Seletivo. Os campos entram em produção em ${dataBr(IMPOSTO_SELETIVO_CAMPOS_PRODUCAO)} e as regras de validação em ${dataBr(IMPOSTO_SELETIVO_REGRAS_PRODUCAO)}. Confirme com a contabilidade se a empresa é contribuinte (fabricante ou importador). O envio do imposto ainda depende da GeraNet.`,
        prazo: IMPOSTO_SELETIVO_CAMPOS_PRODUCAO,
        acao: null,
        produtos: [...new Set(sujeitos)].slice(0, 5),
      });
    }
  }

  // ---- 4. Mudanças automáticas, só para informar
  if (crt !== 4 && p.hoje < "2027-02-01") {
    pendencias.push({
      id: "pis-cofins-2027",
      gravidade: "informativo",
      titulo: "PIS e COFINS saem das notas em 2027",
      detalhe: `A partir de ${dataBr(PIS_COFINS_OMISSIVEL_DESDE)} as notas deixam de levar PIS e COFINS, substituídos pela CBS. O UltraPDV faz isso sozinho; devoluções de notas de 2026 mantêm os dois.`,
      prazo: PIS_COFINS_OMISSIVEL_DESDE,
      acao: null,
    });
  }
  if (ufDispensaInutilizacao(uf, p.hoje)) {
    pendencias.push({
      id: "inutilizacao-encerrada",
      gravidade: "informativo",
      titulo: `A SEFAZ de ${uf} não recebe mais inutilização`,
      detalhe:
        "Desde 11/11/2026 a inutilização de numeração foi encerrada nesta UF (NT 2023.002). Combine com a contabilidade como registrar números não usados.",
      prazo: null,
      acao: null,
    });
  }

  const ordem: Record<GravidadePendencia, number> = { bloqueando: 0, configuracao: 1, prazo: 2, informativo: 3 };
  pendencias.sort((a, b) => ordem[a.gravidade] - ordem[b.gravidade] || texto(a.prazo).localeCompare(texto(b.prazo)));
  return { pendencias, hoje: p.hoje, produtosAvaliados: reps.length, amostraParcial: Boolean(p.amostraParcial) };
}

/** Só as que pedem ação do administrador (para o painel inicial). */
export function pendenciasAcionaveis(r: ResultadoPendenciasReforma) {
  return r.pendencias.filter((x) => x.gravidade !== "informativo");
}
