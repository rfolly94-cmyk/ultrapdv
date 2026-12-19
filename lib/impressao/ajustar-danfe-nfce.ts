/**
 * Ajusta o PDF do DANFE NFC-e (gerado pela Geranet) à bobina térmica.
 *
 * A Geranet entrega uma página de 80 mm com conteúdo até 2 mm da borda
 * (≈76 mm). A cabeça térmica de 80 mm imprime ≈72 mm e a de 58 mm ≈48 mm;
 * como muitos drivers declaram a bobina inteira como área imprimível, o
 * "shrink" do motor de impressão não reduz nada e a lateral direita
 * (valores, chave de acesso) sai cortada.
 *
 * Aqui a página é reenquadrada na mesma geometria do recibo comercial
 * (dimensoes-papel.ts): largura nominal do papel, com todo o conteúdo
 * original dentro da largura útil (70 mm ou 46 mm), centralizado e em
 * escala uniforme. É vetorial: textos, chave e QR Code mantêm a proporção
 * e nenhum dado do documento fiscal é alterado — só a moldura da página.
 *
 * Técnica: atualização incremental do PDF (ISO 32000-1, 7.5.6). Cada
 * página ganha nova MediaBox e o conteúdo original passa a ficar entre
 * "q <escala> cm" e "Q". O conteúdo original não é reescrito.
 *
 * Se a estrutura não for a esperada (criptografia, xref em stream, página
 * rotacionada etc.), devolve o PDF original sem alteração: a impressão
 * nunca é bloqueada por este ajuste.
 */
import { dimensoesPapel } from "./dimensoes-papel";

export type PapelTermico = "58mm" | "80mm";

export type ResultadoAjusteDanfe = {
  pdf: Buffer;
  ajustado: boolean;
  escala: number | null;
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

export function escalaDanfeNoPapel(larguraPaginaPt: number, papel: PapelTermico) {
  const util = dimensoesPapel(papel).larguraUtilPt;
  return Math.min(1, util / larguraPaginaPt);
}

export function ajustarDanfeNfceALarguraUtil(
  original: Buffer,
  papel: PapelTermico
): ResultadoAjusteDanfe {
  const manter = (motivo: string): ResultadoAjusteDanfe => ({
    pdf: original,
    ajustado: false,
    escala: null,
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

  const dim = dimensoesPapel(papel);
  const novos: { numero: number; geracao: number; corpo: string }[] = [];
  let proximo = tamanho;
  let menorEscala = 1;

  for (const pagina of paginas) {
    const rotacao = Number(pagina.dicionario.match(/\/Rotate\s+(-?\d+)/)?.[1] ?? 0);
    if (rotacao % 360 !== 0) return manter("pagina_rotacionada");

    const mb = mediaBoxHerdada(pagina, objetos);
    const cont = conteudos(pagina.dicionario);
    if (!mb || !cont) return manter("pagina_sem_moldura");

    const largura = mb.x1 - mb.x0;
    const altura = mb.y1 - mb.y0;
    const escala = escalaDanfeNoPapel(largura, papel);
    menorEscala = Math.min(menorEscala, escala);

    const novaLargura = dim.larguraPt;
    const novaAltura = Math.ceil(altura * escala * 100) / 100;
    const tx = (novaLargura - largura * escala) / 2 - mb.x0 * escala;
    const ty = -mb.y0 * escala;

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
    const moldura = `/MediaBox [0 0 ${fmt(novaLargura)} ${fmt(novaAltura)}]`;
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
  };
}
