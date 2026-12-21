import type { PapelImpressao } from "./tipos";

/**
 * Geometria única das impressões.
 *
 * A página PDF usa a largura nominal do papel, em pontos (1 pt = 1/72 in).
 * O texto fica na largura útil: a faixa que a cabeça térmica realmente
 * imprime, com 1 mm de folga além da margem física típica a 203 dpi.
 *
 * 58 mm: 384 dots = 48,0 mm imprimíveis → útil 46 mm.
 * 80 mm: 576 dots = 72,1 mm imprimíveis → útil 70 mm.
 *
 * A fonte é a maior que ainda coloca uma linha de dígitos dentro dessa
 * faixa. Helvetica é proporcional; a quebra usa a largura real do glifo,
 * não uma largura fixa em pixels.
 */

export const PONTOS_POR_MM = 72 / 25.4;

const LARGURA_DIGITO = 556;

/**
 * Avanço horizontal da Helvetica (AFM Adobe), em milésimos de em,
 * para os caracteres ASCII 32–126. O PDF desenha o restante como "?".
 */
export const LARGURAS_HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278,
  278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584,
  584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556,
  833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278,
  278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 278, 278,
  500, 278, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500,
  500, 334, 260, 334, 584,
];

export function pontosDeMm(mm: number) {
  return Math.round(mm * PONTOS_POR_MM * 10) / 10;
}

export type DimensoesPapel = {
  papel: PapelImpressao;
  nominalMm: number;
  utilMm: number;
  larguraPt: number;
  alturaPt: number;
  margemPt: number;
  larguraUtilPt: number;
  fontePt: number;
  leadingPt: number;
  colunas: number;
};

function dimensoesTermica(
  papel: "58mm" | "80mm",
  nominalMm: number,
  utilMm: number,
  fontePt: number,
  leadingPt: number
): DimensoesPapel {
  const larguraPt = pontosDeMm(nominalMm);
  const larguraUtilPt = pontosDeMm(utilMm);
  const margemPt = Math.round(((larguraPt - larguraUtilPt) / 2) * 10) / 10;
  const digito = (LARGURA_DIGITO / 1000) * fontePt;
  return {
    papel,
    nominalMm,
    utilMm,
    larguraPt,
    alturaPt: pontosDeMm(30),
    margemPt,
    larguraUtilPt,
    fontePt,
    leadingPt,
    colunas: Math.max(16, Math.floor(larguraUtilPt / digito)),
  };
}

export function dimensoesPapel(papel: PapelImpressao): DimensoesPapel {
  if (papel === "58mm") {
    return dimensoesTermica("58mm", 58, 46, 7, 9);
  }
  if (papel === "80mm") {
    return dimensoesTermica("80mm", 80, 70, 8, 10);
  }
  const larguraPt = 595;
  const margemPt = 48;
  const fontePt = 11;
  return {
    papel: "a4",
    nominalMm: 210,
    utilMm: 176,
    larguraPt,
    alturaPt: 842,
    margemPt,
    larguraUtilPt: larguraPt - margemPt * 2,
    fontePt,
    leadingPt: 15,
    colunas: Math.max(
      16,
      Math.floor((larguraPt - margemPt * 2) / ((LARGURA_DIGITO / 1000) * fontePt))
    ),
  };
}

export function colunasPapel(papel: PapelImpressao) {
  return dimensoesPapel(papel).colunas;
}

/**
 * A fonte do PDF simples só desenha ASCII. Acento vira a letra sem acento e
 * o espaço especial do valor em reais ("R$ 50,00") vira espaço comum; o resto
 * fora do ASCII continua como "?".
 */
export function textoDesenhadoNoPdf(texto: string) {
  return String(texto ?? "")
    .replace(/[\u00A0\u202F\u2007\u2009]/g, " ")
    .replace(/[\u2013\u2014]/g, "-")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7E]/g, "?");
}

export function larguraTextoPt(texto: string, fontePt: number) {
  const desenhado = textoDesenhadoNoPdf(texto);
  let unidades = 0;
  for (let i = 0; i < desenhado.length; i += 1) {
    const codigo = desenhado.charCodeAt(i) - 32;
    unidades += LARGURAS_HELVETICA[codigo] ?? LARGURA_DIGITO;
  }
  return (unidades / 1000) * fontePt;
}

function partirTrechoLargo(trecho: string, larguraPt: number, fontePt: number) {
  const partes: string[] = [];
  let atual = "";
  for (const caractere of trecho) {
    const candidato = atual + caractere;
    if (
      atual.length === 0 ||
      larguraTextoPt(candidato, fontePt) <= larguraPt + 0.01
    ) {
      atual = candidato;
      continue;
    }
    partes.push(atual);
    atual = caractere;
  }
  if (atual) {
    partes.push(atual);
  }
  return partes;
}

/**
 * Quebra o texto na largura útil sem descartar caracteres.
 * Uma linha que já cabe é preservada, inclusive os espaços de alinhamento.
 */
export function quebrarTextoNaLargura(
  texto: string,
  larguraPt: number,
  fontePt: number
) {
  const bruto = String(texto ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const linhas: string[] = [];
  for (const paragrafo of bruto.split("\n")) {
    if (!paragrafo) {
      linhas.push("");
      continue;
    }
    if (larguraTextoPt(paragrafo, fontePt) <= larguraPt + 0.01) {
      linhas.push(paragrafo);
      continue;
    }
    const palavras = paragrafo.split(/\s+/).filter(Boolean);
    let atual = "";
    for (const palavra of palavras) {
      const candidato = atual ? `${atual} ${palavra}` : palavra;
      if (larguraTextoPt(candidato, fontePt) <= larguraPt + 0.01) {
        atual = candidato;
        continue;
      }
      if (atual) {
        linhas.push(atual);
        atual = "";
      }
      if (larguraTextoPt(palavra, fontePt) <= larguraPt + 0.01) {
        atual = palavra;
        continue;
      }
      const pedacos = partirTrechoLargo(palavra, larguraPt, fontePt);
      linhas.push(...pedacos.slice(0, -1));
      atual = pedacos.at(-1) ?? "";
    }
    if (atual) {
      linhas.push(atual);
    }
  }
  return linhas.length > 0 ? linhas : [""];
}

export function separadorTermico(papel: "58mm" | "80mm") {
  const dim = dimensoesPapel(papel);
  let linha = "";
  while (larguraTextoPt(`${linha}-`, dim.fontePt) <= dim.larguraUtilPt + 0.01) {
    linha += "-";
  }
  return linha || "-";
}

export function aplicarPapelNaUrl(url: string, papel: string) {
  const hash = url.indexOf("#");
  const semHash = hash >= 0 ? url.slice(0, hash) : url;
  const sufixo = hash >= 0 ? url.slice(hash) : "";
  const interrogacao = semHash.indexOf("?");
  const caminho = interrogacao >= 0 ? semHash.slice(0, interrogacao) : semHash;
  const params = new URLSearchParams(
    interrogacao >= 0 ? semHash.slice(interrogacao + 1) : ""
  );
  params.set("papel", papel);
  return `${caminho}?${params.toString()}${sufixo}`;
}

export function linhasNoPapel(papel: PapelImpressao, linhas: string[]) {
  const dim = dimensoesPapel(papel);
  return linhas
    .flatMap((linha) =>
      quebrarTextoNaLargura(linha, dim.larguraUtilPt, dim.fontePt)
    )
    .slice(0, 1000);
}
