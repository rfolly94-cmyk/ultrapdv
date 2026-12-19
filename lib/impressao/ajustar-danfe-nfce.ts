/**
 * Ajusta o PDF do DANFE NFC-e (gerado pela Geranet) à impressora térmica.
 *
 * A Geranet entrega uma página de 80 mm com desenho de 2 mm a 78 mm. A
 * cabeça térmica imprime 72 mm (576 pontos a 203 dpi) na bobina de 80 e
 * 48 mm (384 pontos) na de 58. Drivers como o da Bematech MP-4200 HS
 * declaram a bobina inteira como área imprimível (X=0, 80 mm): a cabeça
 * começa na origem e tudo além de 72 mm se perde — o corte à direita.
 *
 * Plano:
 * - página com a largura imprimível declarada pelo driver (informada pelo
 *   Connector), para o motor de impressão usar escala 1 e deslocamento 0;
 * - faixa útil = menor entre a área declarada e a largura da cabeça,
 *   a partir da origem da área imprimível;
 * - desenho da Geranet (sem as margens dela) redimensionado em escala
 *   uniforme para a faixa menos 1 mm de folga de cada lado, centralizado.
 *   Colunas, valores, chave de acesso e QR Code mantêm a proporção.
 *
 * Técnica: atualização incremental do PDF (ISO 32000-1, 7.5.6). Cada página
 * ganha nova MediaBox e o conteúdo original fica entre "q <matriz> cm" e
 * "Q". Nenhum dado fiscal é reescrito. Estrutura não suportada
 * (criptografia, xref em stream, página rotacionada) devolve o original:
 * a impressão nunca é bloqueada por este ajuste.
 */
import { inflateSync } from "node:zlib";

import { dimensoesPapel } from "./dimensoes-papel";

export type PapelTermico = "58mm" | "80mm";

export type ResultadoAjusteDanfe = {
  pdf: Buffer;
  ajustado: boolean;
  escala: number | null;
  /** Validação na resolução da impressora (faixa, conteúdo e margens). */
  pixels: MedidaPixels | null;
  motivo?: string;
};

type ObjetoPdf = {
  numero: number;
  geracao: number;
  dicionario: string;
};

const NUMERO = String.raw`-?(?:\d+\.?\d*|\.\d+)`;

function fmt(valor: number) {
  return (Math.round(valor * 10000) / 10000).toString();
}

/** Lê o dicionário "<< ... >>" a partir de `inicio`, com aninhamento. */
function lerDicionario(texto: string, inicio: number) {
  const abre = texto.indexOf("<<", inicio);
  if (abre < 0) return null;
  let profundidade = 0;
  for (let i = abre; i < texto.length - 1; i += 1) {
    const par = texto.slice(i, i + 2);
    if (par === "<<") {
      profundidade += 1;
      i += 1;
      continue;
    }
    if (par === ">>") {
      profundidade -= 1;
      i += 1;
      if (profundidade === 0) {
        return { texto: texto.slice(abre, i + 1), fim: i + 1 };
      }
    }
  }
  return null;
}

function listarObjetos(texto: string) {
  const objetos = new Map<number, ObjetoPdf>();
  const re = /(?:^|[\r\n\s])(\d+)\s+(\d+)\s+obj\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(texto))) {
    const inicio = m.index + m[0].length;
    const depois = texto.slice(inicio, inicio + 40).trimStart();
    if (!depois.startsWith("<<")) continue;
    const dic = lerDicionario(texto, inicio);
    if (!dic) continue;
    // A última definição prevalece (atualizações incrementais anteriores).
    objetos.set(Number(m[1]), {
      numero: Number(m[1]),
      geracao: Number(m[2]),
      dicionario: dic.texto,
    });
  }
  return objetos;
}

function caixa(dicionario: string, chave: string) {
  const m = dicionario.match(
    new RegExp(
      String.raw`/${chave}\s*\[\s*(${NUMERO})\s+(${NUMERO})\s+(${NUMERO})\s+(${NUMERO})\s*\]`
    )
  );
  if (!m) return null;
  const [x0, y0, x1, y1] = m.slice(1, 5).map(Number);
  if (![x0, y0, x1, y1].every(Number.isFinite) || x1 <= x0 || y1 <= y0) {
    return null;
  }
  return { x0, y0, x1, y1 };
}

function referencia(dicionario: string, chave: string) {
  const m = dicionario.match(new RegExp(String.raw`/${chave}\s+(\d+)\s+(\d+)\s+R`));
  return m ? { numero: Number(m[1]), geracao: Number(m[2]) } : null;
}

function conteudos(dicionario: string) {
  const ref = dicionario.match(/\/Contents\s+(\d+\s+\d+\s+R)/);
  if (ref) return { trecho: ref[0], refs: [ref[1]] };
  const arr = dicionario.match(/\/Contents\s*\[([^\]]*)\]/);
  if (!arr) return null;
  const refs = arr[1].match(/\d+\s+\d+\s+R/g) ?? [];
  return refs.length > 0 ? { trecho: arr[0], refs } : null;
}

function mediaBoxHerdada(
  pagina: ObjetoPdf,
  objetos: Map<number, ObjetoPdf>
) {
  let atual: ObjetoPdf | undefined = pagina;
  for (let i = 0; atual && i < 32; i += 1) {
    const mb = caixa(atual.dicionario, "MediaBox");
    if (mb) return mb;
    const pai = referencia(atual.dicionario, "Parent");
    atual = pai ? objetos.get(pai.numero) : undefined;
  }
  return null;
}

function semCaixasDeRecorte(dicionario: string) {
  return dicionario.replace(
    new RegExp(
      String.raw`/(?:CropBox|TrimBox|BleedBox|ArtBox)\s*\[[^\]]*\]`,
      "g"
    ),
    ""
  );
}

/** Largura que a cabeça térmica realmente imprime (576/384 pontos a 203 dpi). */
export const CABECA_TERMICA_MM: Record<PapelTermico, number> = {
  "80mm": 72,
  "58mm": 48,
};

/** Folga de cada lado, dentro da faixa da cabeça. */
export const FOLGA_LATERAL_MM = 1;

const MM_POR_PT = 25.4 / 72;

/**
 * Geometria do driver, informada pelo UltraPDV Connector (System.Drawing):
 * largura e início da área imprimível declarada e resolução horizontal.
 */
export type GeometriaImpressora = {
  imprimivelXmm?: number | null;
  imprimivelLarguraMm?: number | null;
  dpi?: number | null;
};

export type PlanoDanfeTermica = {
  /** Largura da página gerada = área imprimível declarada pelo driver. */
  paginaMm: number;
  /** Faixa que a cabeça imprime, a partir da origem da área imprimível. */
  faixaMm: number;
  dpi: number;
  faixaPx: number;
  origemDetectada: boolean;
};

function numeroEm(valor: unknown, min: number, max: number) {
  const n = Number(valor);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}

/**
 * Sem geometria (Connector antigo), assume o driver térmico típico que
 * declara a bobina inteira sem margem física (ex.: Bematech MP-4200 HS:
 * 80 mm, X=0, 203 dpi) — a cabeça começa na origem e imprime 72 mm.
 *
 * A página PDF tem exatamente a largura imprimível declarada. Assim o
 * motor de impressão usa escala 1 e deslocamento 0 em qualquer modo
 * (shrink/fit/noscale), e quem decide a posição é este plano.
 */
export function planoDanfeTermica(
  papel: PapelTermico,
  geometria?: GeometriaImpressora | null
): PlanoDanfeTermica {
  const nominal = dimensoesPapel(papel).nominalMm;
  const declarada = numeroEm(geometria?.imprimivelLarguraMm, 30, 120);
  const dpi = numeroEm(geometria?.dpi, 100, 1200) ?? 203;
  const paginaMm = declarada ?? nominal;
  const faixaMm = Math.min(paginaMm, CABECA_TERMICA_MM[papel]);
  return {
    paginaMm,
    faixaMm,
    dpi,
    faixaPx: Math.floor((faixaMm / 25.4) * dpi),
    origemDetectada: declarada != null,
  };
}

export type MedidaPixels = {
  dpi: number;
  faixaPx: number;
  conteudoPx: number;
  margemEsquerdaPx: number;
  margemDireitaPx: number;
};

function lerStream(texto: string, original: Buffer, numero: number, objetos: Map<number, ObjetoPdf>) {
  const re = new RegExp(String.raw`(?:^|[\r\n\s])${numero}\s+\d+\s+obj\b`, "g");
  let ultimo: RegExpExecArray | null = null;
  let m: RegExpExecArray | null;
  while ((m = re.exec(texto))) ultimo = m;
  if (!ultimo) return null;
  const dic = lerDicionario(texto, ultimo.index + ultimo[0].length);
  if (!dic) return null;
  const marca = texto.slice(dic.fim).match(/^\s*stream\r?\n/);
  if (!marca) return null;
  const inicio = dic.fim + marca[0].length;
  let comprimento = Number(dic.texto.match(/\/Length\s+(\d+)(?!\s+\d+\s+R)/)?.[1]);
  const indireto = dic.texto.match(/\/Length\s+(\d+)\s+\d+\s+R/);
  if (indireto) {
    const alvo = new RegExp(String.raw`(?:^|[\r\n\s])${indireto[1]}\s+\d+\s+obj\s+(\d+)`).exec(texto);
    comprimento = Number(alvo?.[1]);
  }
  if (!Number.isInteger(comprimento) || comprimento < 0) return null;
  let dados = original.subarray(inicio, inicio + comprimento);
  const filtro = dic.texto.match(/\/Filter\s*(\[[^\]]*\]|\/\w+)/)?.[1] ?? "";
  if (filtro) {
    if (!/^\/FlateDecode$|^\[\s*\/FlateDecode\s*\]$/.test(filtro.trim())) return null;
    try {
      dados = inflateSync(dados);
    } catch {
      return null;
    }
  }
  void objetos;
  return dados.toString("latin1");
}

/**
 * Faixa horizontal efetivamente desenhada (pt). A Geranet (FPDF) desenha os
 * separadores de margem a margem e alinha os valores na margem direita, que
 * é simétrica à esquerda. Sem coordenadas legíveis, usa a página inteira.
 */
export function faixaDesenhada(conteudo: string | null, x0: number, x1: number) {
  const xs: number[] = [];
  if (conteudo) {
    const n = String.raw`(-?\d+(?:\.\d+)?)`;
    for (const m of conteudo.matchAll(new RegExp(String.raw`${n}\s+${n}\s+Td\b`, "g"))) xs.push(Number(m[1]));
    for (const m of conteudo.matchAll(new RegExp(String.raw`${n}\s+${n}\s+[ml]\b`, "g"))) xs.push(Number(m[1]));
    for (const m of conteudo.matchAll(new RegExp(String.raw`${n}\s+${n}\s+${n}\s+${n}\s+re\b`, "g"))) {
      xs.push(Number(m[1]), Number(m[1]) + Number(m[3]));
    }
    for (const m of conteudo.matchAll(new RegExp(String.raw`${n}\s+${n}\s+${n}\s+${n}\s+${n}\s+${n}\s+cm\b`, "g"))) {
      xs.push(Number(m[5]), Number(m[5]) + Number(m[1]));
    }
  }
  const validos = xs.filter((x) => Number.isFinite(x) && x >= x0 - 0.01 && x <= x1 + 0.01);
  if (validos.length === 0) return { inicio: x0, fim: x1 };
  const inicio = Math.max(x0, Math.min(...validos));
  // Texto alinhado à direita termina na margem espelhada da esquerda.
  const fim = Math.min(x1, Math.max(Math.max(...validos), x1 - (inicio - x0)));
  return fim - inicio > (x1 - x0) * 0.3 ? { inicio, fim } : { inicio: x0, fim: x1 };
}

export function ajustarDanfeNfceALarguraUtil(
  original: Buffer,
  papel: PapelTermico,
  geometria?: GeometriaImpressora | null
): ResultadoAjusteDanfe {
  const manter = (motivo: string): ResultadoAjusteDanfe => ({
    pdf: original,
    ajustado: false,
    escala: null,
    pixels: null,
    motivo,
  });

  if (!Buffer.isBuffer(original) || original.subarray(0, 5).toString() !== "%PDF-") {
    return manter("pdf_invalido");
  }

  const texto = original.toString("latin1");
  const startxref = [...texto.matchAll(/startxref\s+(\d+)\s+%%EOF/g)].at(-1);
  const trailerPos = texto.lastIndexOf("trailer");
  if (!startxref || trailerPos < 0) return manter("xref_nao_suportado");

  const trailer = lerDicionario(texto, trailerPos);
  if (!trailer) return manter("trailer_invalido");
  if (/\/Encrypt\b/.test(trailer.texto)) return manter("pdf_criptografado");

  const tamanho = Number(trailer.texto.match(/\/Size\s+(\d+)/)?.[1]);
  const raiz = trailer.texto.match(/\/Root\s+\d+\s+\d+\s+R/)?.[0];
  const info = trailer.texto.match(/\/Info\s+\d+\s+\d+\s+R/)?.[0];
  if (!Number.isInteger(tamanho) || tamanho <= 0 || !raiz) {
    return manter("trailer_invalido");
  }

  const objetos = listarObjetos(texto);
  const paginas = [...objetos.values()].filter((obj) =>
    /\/Type\s*\/Page(?![a-zA-Z])/.test(obj.dicionario)
  );
  if (paginas.length === 0) return manter("sem_paginas");

  const plano = planoDanfeTermica(papel, geometria);
  const paginaPt = plano.paginaMm / MM_POR_PT;
  const faixaPt = plano.faixaMm / MM_POR_PT;
  const alvoPt = (plano.faixaMm - 2 * FOLGA_LATERAL_MM) / MM_POR_PT;
  const pxPorPt = plano.dpi / 72;

  const novos: { numero: number; geracao: number; corpo: string }[] = [];
  let proximo = tamanho;
  let menorEscala = Number.POSITIVE_INFINITY;
  let pixels: MedidaPixels | null = null;

  for (const pagina of paginas) {
    const rotacao = Number(pagina.dicionario.match(/\/Rotate\s+(-?\d+)/)?.[1] ?? 0);
    if (rotacao % 360 !== 0) return manter("pagina_rotacionada");

    const mb = mediaBoxHerdada(pagina, objetos);
    const cont = conteudos(pagina.dicionario);
    if (!mb || !cont) return manter("pagina_sem_moldura");

    const fluxo = cont.refs
      .map((ref) => lerStream(texto, original, Number(ref.split(/\s+/)[0]), objetos))
      .join("\n");
    const desenho = faixaDesenhada(fluxo || null, mb.x0, mb.x1);
    const larguraDesenho = desenho.fim - desenho.inicio;
    const altura = mb.y1 - mb.y0;

    // Escala uniforme: o desenho inteiro cabe na faixa da cabeça menos a folga.
    const escala = Math.min(1.25, alvoPt / larguraDesenho);
    menorEscala = Math.min(menorEscala, escala);

    // Centralizado na faixa da cabeça, que começa na origem da página.
    const esquerdaPt = (faixaPt - larguraDesenho * escala) / 2;
    const tx = esquerdaPt - desenho.inicio * escala;
    const ty = -mb.y0 * escala;
    const novaAltura = Math.ceil(altura * escala * 100) / 100;

    const conteudoPx = Math.round(larguraDesenho * escala * pxPorPt);
    const margemEsquerdaPx = Math.round(esquerdaPt * pxPorPt);
    const medida = {
      dpi: plano.dpi,
      faixaPx: plano.faixaPx,
      conteudoPx,
      margemEsquerdaPx,
      margemDireitaPx: plano.faixaPx - margemEsquerdaPx - conteudoPx,
    };
    if (!pixels || medida.conteudoPx > pixels.conteudoPx) pixels = medida;

    const prefixo = proximo++;
    const sufixo = proximo++;
    const abre = `q\n${fmt(escala)} 0 0 ${fmt(escala)} ${fmt(tx)} ${fmt(ty)} cm\n`;
    const fecha = "\nQ\n";
    novos.push({
      numero: prefixo,
      geracao: 0,
      corpo: `<< /Length ${abre.length} >>\nstream\n${abre}\nendstream`,
    });
    novos.push({
      numero: sufixo,
      geracao: 0,
      corpo: `<< /Length ${fecha.length} >>\nstream\n${fecha}\nendstream`,
    });

    let dic = semCaixasDeRecorte(pagina.dicionario);
    dic = dic.replace(
      cont.trecho,
      `/Contents [${prefixo} 0 R ${cont.refs.join(" ")} ${sufixo} 0 R]`
    );
    const moldura = `/MediaBox [0 0 ${fmt(paginaPt)} ${fmt(novaAltura)}]`;
    dic = caixa(dic, "MediaBox")
      ? dic.replace(/\/MediaBox\s*\[[^\]]*\]/, moldura)
      : dic.replace(/^<</, `<< ${moldura}`);
    novos.push({ numero: pagina.numero, geracao: pagina.geracao, corpo: dic });
  }

  const partes: string[] = [];
  let deslocamento = original.length;
  const anexar = (trecho: string) => {
    partes.push(trecho);
    deslocamento += Buffer.byteLength(trecho, "latin1");
  };

  anexar(texto.endsWith("\n") ? "" : "\n");
  const entradas: { numero: number; geracao: number; posicao: number }[] = [];
  for (const obj of novos) {
    entradas.push({ numero: obj.numero, geracao: obj.geracao, posicao: deslocamento });
    anexar(`${obj.numero} ${obj.geracao} obj\n${obj.corpo}\nendobj\n`);
  }

  const inicioXref = deslocamento;
  let xref = "xref\n";
  for (const e of entradas.sort((a, b) => a.numero - b.numero)) {
    xref += `${e.numero} 1\n${String(e.posicao).padStart(10, "0")} ${String(e.geracao).padStart(5, "0")} n\r\n`;
  }
  anexar(xref);
  anexar(
    `trailer\n<< /Size ${proximo} ${raiz}${info ? ` ${info}` : ""} /Prev ${startxref[1]} >>\nstartxref\n${inicioXref}\n%%EOF\n`
  );

  return {
    pdf: Buffer.concat([original, Buffer.from(partes.join(""), "latin1")]),
    ajustado: true,
    escala: menorEscala,
    pixels,
  };
}

/** Lê areaX/areaW (mm) e dpi da URL; valores fora da faixa são ignorados. */
export function geometriaDosParametros(params: URLSearchParams): GeometriaImpressora | null {
  const largura = numeroEm(params.get("areaW"), 30, 120);
  if (largura == null) return null;
  return {
    imprimivelXmm: numeroEm(params.get("areaX"), 0, 20),
    imprimivelLarguraMm: largura,
    dpi: numeroEm(params.get("dpi"), 100, 1200),
  };
}
