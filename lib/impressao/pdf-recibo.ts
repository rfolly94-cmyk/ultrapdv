import type { LogoPdfRecibo } from "./logo-recibo";
import { prepararImagemPdf } from "./pdf-imagem";
import { montarPdf } from "./pdf-simples";
import type { BlocoRecibo } from "./recibo-layout";
import {
  baseDoTexto,
  inicioDoTexto,
  modulosQrRecibo,
  paginarRecibo,
  posicionarRecibo,
  textoImprimivelRecibo,
} from "./recibo-geometria";
import { dimensoesPapel } from "./dimensoes-papel";
import type { PapelImpressao } from "./tipos";

/** Literal PDF em WinAnsi: acentos do Latin-1 saem como no texto. */
function literalPdf(texto: string) {
  let saida = "";
  for (const caractere of textoImprimivelRecibo(texto)) {
    const codigo = caractere.charCodeAt(0);
    if (caractere === "\\" || caractere === "(" || caractere === ")") {
      saida += `\\${caractere}`;
    } else if (codigo > 126) {
      saida += `\\${codigo.toString(8).padStart(3, "0")}`;
    } else {
      saida += caractere;
    }
  }
  return saida;
}

const n = (valor: number) => (Math.round(valor * 100) / 100).toString();

/**
 * PDF do recibo comercial desenhado pela geometria compartilhada com a tela.
 * Página na largura nominal da bobina; texto só dentro da largura útil.
 */
export function gerarPdfRecibo(input: {
  papel: PapelImpressao;
  blocos: BlocoRecibo[];
  logo?: LogoPdfRecibo | null;
}): Uint8Array {
  const imagem = input.logo?.bytes
    ? prepararImagemPdf(input.logo.bytes, input.logo.mime)
    : null;
  const geometria = posicionarRecibo(input.blocos, input.papel, {
    logo: imagem ? { larguraPx: imagem.larguraPx, alturaPx: imagem.alturaPx } : null,
  });
  const dim = dimensoesPapel(input.papel);
  const margem = geometria.margemPt;
  const paginas = paginarRecibo(geometria);

  const streams = paginas.map((faixas) => {
    const conteudo = faixas.reduce((soma, faixa) => soma + faixa.altura, 0);
    const altura =
      input.papel === "a4"
        ? dim.alturaPt
        : Math.max(dim.alturaPt, Math.round((conteudo + margem * 2) * 10) / 10);
    const ops: string[] = [];
    let topoFaixa = altura - margem;
    let usaImagem = false;
    for (const faixa of faixas) {
      for (const elemento of faixa.elementos) {
        if (elemento.tipo === "texto") {
          if (!elemento.texto) continue;
          const y = topoFaixa - elemento.topo - baseDoTexto(elemento);
          ops.push(
            `BT /${elemento.negrito ? "F2" : "F1"} ${n(elemento.fontePt)} Tf 1 0 0 1 ${n(inicioDoTexto(elemento))} ${n(y)} Tm (${literalPdf(elemento.texto)}) Tj ET`
          );
        } else if (elemento.tipo === "traco") {
          const y = topoFaixa - elemento.y;
          ops.push(
            `q 0.6 w ${elemento.leve ? "[0.8 1.6]" : "[2 1.5]"} 0 d ${n(elemento.x1)} ${n(y)} m ${n(elemento.x2)} ${n(y)} l S Q`
          );
        } else if (elemento.tipo === "logo" && imagem) {
          usaImagem = true;
          const y = topoFaixa - elemento.topo - elemento.h;
          ops.push(`q ${n(elemento.w)} 0 0 ${n(elemento.h)} ${n(elemento.x)} ${n(y)} cm /Im1 Do Q`);
        } else if (elemento.tipo === "qr") {
          const { modulos, pretos } = modulosQrRecibo(elemento.url);
          const passo = elemento.lado / modulos;
          const topo = topoFaixa - elemento.topo;
          const quadrados = pretos.map(
            ([linha, coluna]) =>
              `${n(elemento.x + coluna * passo)} ${n(topo - (linha + 1) * passo)} ${n(passo)} ${n(passo)} re`
          );
          ops.push(`q 0 g ${quadrados.join(" ")} f Q`);
        }
      }
      topoFaixa -= faixa.altura;
    }
    return { conteudo: ops.join("\n"), altura, usaImagem };
  });

  const total = streams.length;
  const kids = streams.map((_, i) => `${3 + i} 0 R`).join(" ");
  const fonteRegular = 3 + 2 * total;
  const fonteNegrito = fonteRegular + 1;
  const imagemId = imagem ? fonteNegrito + 1 : 0;
  const objetos: Buffer[] = [
    Buffer.from("<< /Type /Catalog /Pages 2 0 R >>", "latin1"),
    Buffer.from(`<< /Type /Pages /Kids [${kids}] /Count ${total} >>`, "latin1"),
  ];
  streams.forEach((stream, i) => {
    const xobject = imagem && stream.usaImagem ? ` /XObject << /Im1 ${imagemId} 0 R >>` : "";
    objetos.push(
      Buffer.from(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${geometria.larguraPt} ${stream.altura}] /Contents ${3 + total + i} 0 R /Resources << /Font << /F1 ${fonteRegular} 0 R /F2 ${fonteNegrito} 0 R >>${xobject} >> >>`,
        "latin1"
      )
    );
  });
  for (const stream of streams) {
    objetos.push(
      Buffer.from(
        `<< /Length ${Buffer.byteLength(stream.conteudo, "latin1")} >>\nstream\n${stream.conteudo}\nendstream`,
        "latin1"
      )
    );
  }
  objetos.push(
    Buffer.from(
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
      "latin1"
    ),
    Buffer.from(
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
      "latin1"
    )
  );
  if (imagem) {
    objetos.push(imagem.objeto);
  }
  return montarPdf(objetos);
}
