/**
 * Posição de cada texto do recibo comercial, em pontos (1/72 in).
 *
 * É a única fonte de geometria do recibo: o PDF enviado à impressora e a
 * pré-visualização da tela desenham a partir deste resultado. As larguras
 * são as da Helvetica (AFM Adobe), regular e negrito; a tela usa Arial, que
 * tem as mesmas larguras. Assim colunas, negrito e tamanho de fonte batem
 * entre tela e papel, e nada passa da largura útil da cabeça térmica.
 *
 * Sem dependências de Node: roda no navegador e no servidor.
 */
import QRCode from "qrcode";

import { caixaLogoTermica } from "./caixa-logo";
import { dimensoesPapel, LARGURAS_HELVETICA } from "./dimensoes-papel";
import type {
  AlinhamentoCelulaRecibo,
  BlocoRecibo,
  ColunaReciboBloco,
} from "./recibo-layout";
import type { PapelImpressao } from "./tipos";

/** Helvetica-Bold, ASCII 32–126 (AFM Adobe). */
const LARGURAS_HELVETICA_NEGRITO = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278,
  278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584,
  584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611,
  833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333,
  278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278,
  556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556,
  500, 389, 280, 389, 584,
];

/** Ascendente e descendente da Arial/Helvetica, em em: centra o texto na linha. */
const ASCENDENTE = 0.905;
const ALTURA_CONTEUDO = 1.117;

const TROCAS: Record<string, string> = {
  "–": "-",
  "—": "-",
  "‘": "'",
  "’": "'",
  "“": '"',
  "”": '"',
  "…": "...",
  "•": "-",
  "\t": " ",
};

/**
 * Texto como sai no papel: ASCII e Latin-1 (acentos) pela codificação
 * WinAnsi do PDF; o resto vira o caractere mais próximo ou "?".
 */
export function textoImprimivelRecibo(texto: string) {
  let saida = "";
  for (const caractere of String(texto ?? "")) {
    const codigo = caractere.charCodeAt(0);
    if ((codigo >= 32 && codigo <= 126) || (codigo >= 160 && codigo <= 255)) {
      saida += caractere;
      continue;
    }
    if (TROCAS[caractere]) {
      saida += TROCAS[caractere];
      continue;
    }
    const base = caractere.normalize("NFD").replace(/[̀-ͯ]/g, "");
    saida += /^[\x20-\x7E]$/.test(base) ? base : "?";
  }
  return saida;
}

function larguraCaractere(caractere: string, negrito: boolean) {
  const tabela = negrito ? LARGURAS_HELVETICA_NEGRITO : LARGURAS_HELVETICA;
  const codigo = caractere.charCodeAt(0);
  if (codigo >= 32 && codigo <= 126) {
    return tabela[codigo - 32];
  }
  // Letras acentuadas têm a largura da letra base; o resto usa uma largura
  // folgada, para nunca passar da área útil.
  const base = caractere.normalize("NFD").charAt(0);
  const baseCodigo = base.charCodeAt(0);
  if (base !== caractere && baseCodigo >= 65 && baseCodigo <= 122) {
    return tabela[baseCodigo - 32];
  }
  return negrito ? 889 : 834;
}

export function larguraTextoReciboPt(texto: string, fontePt: number, negrito = false) {
  let unidades = 0;
  for (const caractere of textoImprimivelRecibo(texto)) {
    unidades += larguraCaractere(caractere, negrito);
  }
  return (unidades / 1000) * fontePt;
}

function partirPalavra(palavra: string, larguraPt: number, fontePt: number, negrito: boolean) {
  const partes: string[] = [];
  let atual = "";
  for (const caractere of palavra) {
    const candidato = atual + caractere;
    if (!atual || larguraTextoReciboPt(candidato, fontePt, negrito) <= larguraPt + 0.01) {
      atual = candidato;
      continue;
    }
    partes.push(atual);
    atual = caractere;
  }
  if (atual) partes.push(atual);
  return partes;
}

/** Quebra por palavras na largura; palavra maior que a largura é partida, nunca cortada. */
export function quebrarTextoRecibo(
  texto: string,
  larguraPt: number,
  fontePt: number,
  negrito = false
) {
  const linhas: string[] = [];
  const cabe = (valor: string) =>
    larguraTextoReciboPt(valor, fontePt, negrito) <= larguraPt + 0.01;
  for (const paragrafo of textoImprimivelRecibo(texto).replace(/\r\n?/g, "\n").split("\n")) {
    // Só espaço comum separa palavras: o espaço fixo de "R$ 25,00" mantém o valor inteiro.
    const palavras = paragrafo.split(/[ \t]+/).filter(Boolean);
    if (palavras.length === 0) {
      linhas.push("");
      continue;
    }
    let atual = "";
    for (const palavra of palavras) {
      const candidato = atual ? `${atual} ${palavra}` : palavra;
      if (cabe(candidato)) {
        atual = candidato;
        continue;
      }
      if (atual) linhas.push(atual);
      atual = "";
      if (cabe(palavra)) {
        atual = palavra;
        continue;
      }
      const pedacos = partirPalavra(palavra, larguraPt, fontePt, negrito);
      linhas.push(...pedacos.slice(0, -1));
      atual = pedacos.at(-1) ?? "";
    }
    if (atual) linhas.push(atual);
  }
  return linhas.length > 0 ? linhas : [""];
}

export type TextoGeo = {
  tipo: "texto";
  /** Caixa do texto: início e largura, em pt a partir da borda da página. */
  x: number;
  largura: number;
  alinhamento: AlinhamentoCelulaRecibo;
  /** Topo da linha, relativo à faixa. */
  topo: number;
  alturaLinha: number;
  texto: string;
  negrito: boolean;
  fontePt: number;
};

export type ElementoGeo =
  | TextoGeo
  | { tipo: "traco"; x1: number; x2: number; y: number; leve: boolean }
  | { tipo: "logo"; x: number; topo: number; w: number; h: number }
  | { tipo: "qr"; x: number; topo: number; lado: number; url: string };

/** Faixa horizontal indivisível: a paginação nunca a corta ao meio. */
export type FaixaGeo = { altura: number; elementos: ElementoGeo[] };

export type GeometriaRecibo = {
  papel: PapelImpressao;
  larguraPt: number;
  margemPt: number;
  larguraUtilPt: number;
  fontePt: number;
  leadingPt: number;
  faixas: FaixaGeo[];
  alturaConteudoPt: number;
};

/** Distância do topo da linha até a linha de base do texto. */
export function baseDoTexto(texto: Pick<TextoGeo, "alturaLinha" | "fontePt">) {
  return (texto.alturaLinha - ALTURA_CONTEUDO * texto.fontePt) / 2 + ASCENDENTE * texto.fontePt;
}

/** x onde o texto começa, pela largura medida e pelo alinhamento da caixa. */
export function inicioDoTexto(texto: TextoGeo) {
  const largura = larguraTextoReciboPt(texto.texto, texto.fontePt, texto.negrito);
  if (texto.alinhamento === "direita") return texto.x + texto.largura - largura;
  if (texto.alinhamento === "centro") return texto.x + (texto.largura - largura) / 2;
  return texto.x;
}

type LarguraColunas = { larguras: number[]; empilhada: number | null };

/** Larguras das colunas de um grupo: iguais para todos os produtos. */
function larguraDasColunas(
  blocos: Extract<BlocoRecibo, { tipo: "celulas" }>[],
  util: number,
  fontePt: number,
  vao: number
): LarguraColunas {
  const modelo = blocos[0].colunas;
  const precisa = modelo.map((_, indice) =>
    Math.max(
      0,
      ...blocos.flatMap((bloco) =>
        (bloco.colunas[indice]?.linhas ?? []).map((linha) =>
          larguraTextoReciboPt(linha.texto, fontePt * (bloco.escala ?? 1), Boolean(linha.negrito))
        )
      )
    )
  );
  const minimoMeio = util * 0.3;
  const calcular = (ignorar: number | null, soNecessario: boolean) => {
    const larguras = modelo.map((coluna, indice) => {
      if (indice === ignorar || coluna.fracao === null) return 0;
      return soNecessario ? precisa[indice] : Math.max(coluna.fracao * util, precisa[indice]);
    });
    const ativas = modelo.filter((_, indice) => indice !== ignorar).length;
    const meio = util - larguras.reduce((soma, valor) => soma + valor, 0) - vao * (ativas - 1);
    return { larguras: modelo.map((coluna, indice) => (coluna.fracao === null ? meio : larguras[indice])), meio };
  };
  let tentativa = calcular(null, false);
  if (tentativa.meio >= minimoMeio) return { larguras: tentativa.larguras, empilhada: null };
  tentativa = calcular(null, true);
  if (tentativa.meio >= minimoMeio) return { larguras: tentativa.larguras, empilhada: null };
  const empilhavel = modelo.findIndex((coluna) => coluna.empilhavel);
  const ignorar = empilhavel >= 0 ? empilhavel : null;
  tentativa = calcular(ignorar, true);
  if (tentativa.meio >= minimoMeio) return { larguras: tentativa.larguras, empilhada: ignorar };
  // Ainda não cabe: o meio fica com o mínimo e as colunas fixas quebram.
  const fixas = modelo.filter((coluna, indice) => coluna.fracao !== null && indice !== ignorar).length;
  const ativas = modelo.length - (ignorar === null ? 0 : 1);
  const resto = Math.max(0, util - minimoMeio - vao * (ativas - 1));
  return {
    larguras: modelo.map((coluna, indice) =>
      indice === ignorar ? 0 : coluna.fracao === null ? minimoMeio : resto / Math.max(1, fixas)
    ),
    empilhada: ignorar,
  };
}

export function posicionarRecibo(
  blocos: BlocoRecibo[],
  papel: PapelImpressao,
  opcoes?: { logo?: { larguraPx: number; alturaPx: number } | null }
): GeometriaRecibo {
  const dim = dimensoesPapel(papel);
  const margem = dim.margemPt;
  const util = dim.larguraUtilPt;
  const faixas: FaixaGeo[] = [];
  const vao = dim.fontePt * 0.75;

  const grupos = new Map<string, Extract<BlocoRecibo, { tipo: "celulas" }>[]>();
  for (const bloco of blocos) {
    if (bloco.tipo !== "celulas") continue;
    grupos.set(bloco.grupo, [...(grupos.get(bloco.grupo) ?? []), bloco]);
  }
  const colunasDoGrupo = new Map<string, LarguraColunas>();
  for (const [grupo, lista] of grupos) {
    colunasDoGrupo.set(grupo, larguraDasColunas(lista, util, dim.fontePt, vao));
  }

  const texto = (
    valor: string,
    x: number,
    largura: number,
    alinhamento: AlinhamentoCelulaRecibo,
    topo: number,
    fontePt: number,
    negrito: boolean
  ): TextoGeo => ({
    tipo: "texto",
    x,
    largura,
    alinhamento,
    topo,
    alturaLinha: dim.leadingPt * (fontePt / dim.fontePt),
    texto: valor,
    negrito,
    fontePt,
  });

  for (const bloco of blocos) {
    if (bloco.tipo === "sep") {
      faixas.push({
        altura: dim.leadingPt,
        elementos: [
          { tipo: "traco", x1: margem, x2: margem + util, y: dim.leadingPt / 2, leve: Boolean(bloco.leve) },
        ],
      });
      continue;
    }
    if (bloco.tipo === "espaco") {
      faixas.push({ altura: dim.leadingPt * bloco.linhas, elementos: [] });
      continue;
    }
    if (bloco.tipo === "logo") {
      if (!opcoes?.logo) continue;
      const caixa = caixaLogoTermica({
        papel,
        larguraPx: opcoes.logo.larguraPx,
        alturaPx: opcoes.logo.alturaPx,
        larguraPagina: dim.larguraPt,
        margem,
        alinhamento: bloco.alinhamento,
        tamanho: bloco.tamanho,
      });
      faixas.push({
        altura: caixa.h + 4,
        elementos: [{ tipo: "logo", x: caixa.x, topo: 0, w: caixa.w, h: caixa.h }],
      });
      continue;
    }
    if (bloco.tipo === "qr") {
      const lado = Math.min(util * 0.5, 84);
      faixas.push({
        altura: lado + 4,
        elementos: [{ tipo: "qr", x: margem + (util - lado) / 2, topo: 2, lado, url: bloco.url }],
      });
      continue;
    }

    const fonte = dim.fontePt * (bloco.escala ?? 1);
    const linha = dim.leadingPt * (bloco.escala ?? 1);

    if (bloco.tipo === "linha") {
      for (const parte of quebrarTextoRecibo(bloco.texto, util, fonte, Boolean(bloco.destaque))) {
        faixas.push({
          altura: linha,
          elementos: [
            texto(parte, margem, util, bloco.alinhamento, 0, fonte, Boolean(bloco.destaque)),
          ],
        });
      }
      continue;
    }

    if (bloco.tipo === "par") {
      const negritoValor = Boolean(bloco.negritoValor);
      const negritoRotulo = Boolean(bloco.negritoRotulo);
      const larguraValor = bloco.valor
        ? larguraTextoReciboPt(bloco.valor, fonte, negritoValor)
        : 0;
      const espacoRotulo = bloco.valor ? util - larguraValor - vao : util;
      const elementos: ElementoGeo[] = [];
      let topo = 0;
      if (espacoRotulo >= util * 0.35 || !bloco.rotulo) {
        const linhas = bloco.rotulo
          ? quebrarTextoRecibo(bloco.rotulo, espacoRotulo, fonte, negritoRotulo)
          : [];
        linhas.forEach((parte, indice) => {
          elementos.push(texto(parte, margem, espacoRotulo, "esquerda", indice * linha, fonte, negritoRotulo));
        });
        if (bloco.valor) {
          for (const parte of quebrarTextoRecibo(bloco.valor, util, fonte, negritoValor)) {
            elementos.push(texto(parte, margem, util, "direita", topo, fonte, negritoValor));
            topo += linha;
          }
        }
        topo = Math.max(topo, linhas.length * linha);
      } else {
        // O valor não deixa espaço para a descrição: valor na linha de baixo.
        for (const parte of quebrarTextoRecibo(bloco.rotulo, util, fonte, negritoRotulo)) {
          elementos.push(texto(parte, margem, util, "esquerda", topo, fonte, negritoRotulo));
          topo += linha;
        }
        for (const parte of quebrarTextoRecibo(bloco.valor, util, fonte, negritoValor)) {
          elementos.push(texto(parte, margem, util, "direita", topo, fonte, negritoValor));
          topo += linha;
        }
      }
      faixas.push({ altura: Math.max(linha, topo), elementos });
      continue;
    }

    // Células de um produto.
    const medidas = colunasDoGrupo.get(bloco.grupo)!;
    const colunasAtivas = bloco.colunas
      .map((coluna, indice) => ({ coluna, indice, largura: medidas.larguras[indice] }))
      .filter(({ indice }) => indice !== medidas.empilhada);
    let x = margem;
    const montadas = colunasAtivas.map(({ coluna, largura }) => {
      const linhas = coluna.linhas.flatMap((item) =>
        quebrarTextoRecibo(item.texto, largura, fonte, Boolean(item.negrito)).map((parte) => ({
          texto: parte,
          negrito: Boolean(item.negrito),
        }))
      );
      const resultado = { coluna, x, largura, linhas };
      x += largura + vao;
      return resultado;
    });
    const alturaFaixa = Math.max(linha, ...montadas.map((item) => item.linhas.length * linha));
    const elementos: ElementoGeo[] = [];
    for (const item of montadas) {
      const inicio = item.coluna.vertical === "base" ? alturaFaixa - item.linhas.length * linha : 0;
      item.linhas.forEach((parte, indice) => {
        elementos.push(
          texto(parte.texto, item.x, item.largura, item.coluna.alinhamento, inicio + indice * linha, fonte, parte.negrito)
        );
      });
    }
    let altura = alturaFaixa;
    if (medidas.empilhada !== null) {
      const coluna: ColunaReciboBloco | undefined = bloco.colunas[medidas.empilhada];
      for (const item of coluna?.linhas ?? []) {
        for (const parte of quebrarTextoRecibo(item.texto, util, fonte, Boolean(item.negrito))) {
          elementos.push(texto(parte, margem, util, "direita", altura, fonte, Boolean(item.negrito)));
          altura += linha;
        }
      }
    }
    faixas.push({ altura, elementos });
  }

  return {
    papel,
    larguraPt: dim.larguraPt,
    margemPt: margem,
    larguraUtilPt: util,
    fontePt: dim.fontePt,
    leadingPt: dim.leadingPt,
    faixas,
    alturaConteudoPt: faixas.reduce((soma, faixa) => soma + faixa.altura, 0),
  };
}

/** Páginas: a bobina corta a cada ~80 linhas, como antes; o A4 na altura da folha. */
export function paginarRecibo(geometria: GeometriaRecibo) {
  const dim = dimensoesPapel(geometria.papel);
  const limite =
    geometria.papel === "a4" ? dim.alturaPt - dim.margemPt * 2 : dim.leadingPt * 80;
  const paginas: FaixaGeo[][] = [[]];
  let usado = 0;
  for (const faixa of geometria.faixas) {
    if (usado > 0 && usado + faixa.altura > limite) {
      paginas.push([]);
      usado = 0;
    }
    paginas[paginas.length - 1].push(faixa);
    usado += faixa.altura;
  }
  return paginas;
}

/** Matriz do QR, com 1 módulo de margem, como na tela. */
export function modulosQrRecibo(url: string) {
  const qr = QRCode.create(url, { errorCorrectionLevel: "M" });
  const tamanho = qr.modules.size;
  const pretos: Array<[number, number]> = [];
  for (let linha = 0; linha < tamanho; linha += 1) {
    for (let coluna = 0; coluna < tamanho; coluna += 1) {
      if (qr.modules.get(linha, coluna)) pretos.push([linha + 1, coluna + 1]);
    }
  }
  return { modulos: tamanho + 2, pretos };
}

