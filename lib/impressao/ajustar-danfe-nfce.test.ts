import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  ajustarDanfeNfceALarguraUtil,
  escalaDanfeNoPapel,
} from "./ajustar-danfe-nfce";
import { dimensoesPapel } from "./dimensoes-papel";
import { urlDanfeImpressao } from "./regras";

/**
 * PDF mínimo no formato do DANFE NFC-e da Geranet (FPDF): página de 80 mm,
 * conteúdo de 2 mm a 78 mm, valores alinhados à direita e QR Code central.
 */
function pdfGeranet(opcoes: { trailerExtra?: string; paginaExtra?: string } = {}) {
  const conteudo = [
    "BT /F1 7.00 Tf ET",
    "BT 7.09 400 Td (CODIGO DESCRICAO QTDE UN VL UNIT VL TOTAL) Tj ET",
    "BT 204.12 380 Td (1,00) Tj ET",
    "BT 18.03 360 Td (5126 1042 7417 5400 0142 6500 1000 0000 5113 1676 1845) Tj ET",
    "5.67 350 m 221.10 350 l S",
    "41.85 186.87 143.07 -143.07 re f",
  ].join("\n");
  const objetos = [
    `1 0 obj\n<</Type /Pages\n/Kids [3 0 R ]\n/Count 1\n/MediaBox [0 0 595.28 841.89]\n>>\nendobj\n`,
    `2 0 obj\n<<\n/Font << /F1 5 0 R >>\n>>\nendobj\n`,
    `3 0 obj\n<</Type /Page\n/Parent 1 0 R\n/MediaBox [0 0 226.771653543307 450.615748031496]\n/Resources 2 0 R${opcoes.paginaExtra ?? ""}\n/Contents 4 0 R>>\nendobj\n`,
    `4 0 obj\n<</Length ${conteudo.length}>>\nstream\n${conteudo}\nendstream\nendobj\n`,
    `5 0 obj\n<</Type /Font /BaseFont /Helvetica /Subtype /Type1>>\nendobj\n`,
    `6 0 obj\n<</Type /Catalog /Pages 1 0 R>>\nendobj\n`,
  ];
  let corpo = "%PDF-1.3\n";
  const offsets: number[] = [];
  for (const obj of objetos) {
    offsets.push(corpo.length);
    corpo += obj;
  }
  const xref = corpo.length;
  corpo += `xref\n0 7\n0000000000 65535 f \n${offsets
    .map((o) => `${String(o).padStart(10, "0")} 00000 n \n`)
    .join("")}`;
  corpo += `trailer\n<<\n/Size 7\n/Root 6 0 R${opcoes.trailerExtra ?? ""}\n>>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(corpo, "latin1");
}

function ultimaPagina(pdf: Buffer) {
  const texto = pdf.toString("latin1");
  const inicio = texto.lastIndexOf("3 0 obj");
  return texto.slice(inicio, texto.indexOf("endobj", inicio));
}

function cm(pdf: Buffer) {
  const m = pdf
    .toString("latin1")
    .match(/q\n([\d.]+) 0 0 ([\d.]+) ([\d.-]+) ([\d.-]+) cm/);
  assert.ok(m, "matriz de escala presente");
  return { s: Number(m[1]), sy: Number(m[2]), tx: Number(m[3]), ty: Number(m[4]) };
}

for (const papel of ["80mm", "58mm"] as const) {
  test(`DANFE NFC-e ${papel}: página na largura nominal e conteúdo inteiro na largura útil`, () => {
    const original = pdfGeranet();
    const r = ajustarDanfeNfceALarguraUtil(original, papel);
    const dim = dimensoesPapel(papel);

    assert.equal(r.ajustado, true);
    // Atualização incremental: o documento original fica intacto no início.
    assert.ok(r.pdf.subarray(0, original.length).equals(original));

    const pagina = ultimaPagina(r.pdf);
    const mb = pagina.match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/);
    assert.ok(mb);
    assert.equal(Number(mb[1]), dim.larguraPt);

    const { s, sy, tx } = cm(r.pdf);
    assert.equal(s, sy, "escala uniforme: QR Code e textos mantêm a proporção");
    assert.equal(r.escala, escalaDanfeNoPapel(226.771653543307, papel));

    // Toda a página original (0..226,77 pt) cai dentro da faixa útil centrada.
    const esquerda = tx;
    const direita = tx + 226.771653543307 * s;
    assert.ok(esquerda >= dim.margemPt - 0.01, `margem esquerda ${esquerda}`);
    assert.ok(direita <= dim.margemPt + dim.larguraUtilPt + 0.01, `borda direita ${direita}`);
    assert.ok(Math.abs(esquerda - (dim.larguraPt - direita)) < 0.01, "centralizado");

    // Último valor à direita (termina em 221,10 pt) e chave de acesso completa.
    assert.ok(tx + 221.1 * s < dim.margemPt + dim.larguraUtilPt);
    // QR Code: centro do QR coincide com o centro do papel.
    const centroQr = tx + (41.85 + 143.07 / 2) * s;
    assert.ok(Math.abs(centroQr - dim.larguraPt / 2) < 0.5);

    assert.match(pagina, /\/Contents \[7 0 R 4 0 R 8 0 R\]/);
  });
}

test("xref e startxref da atualização apontam para os objetos certos", () => {
  const r = ajustarDanfeNfceALarguraUtil(pdfGeranet(), "80mm");
  const texto = r.pdf.toString("latin1");
  const xref = texto.lastIndexOf("\nxref\n") + 1;
  assert.equal(Number(texto.match(/startxref\n(\d+)\n%%EOF\n$/)?.[1]), xref);
  const entradas = [...texto.slice(xref).matchAll(/(\d+) 1\n(\d{10}) 00000 n\r\n/g)];
  assert.equal(entradas.length, 3);
  for (const [, numero, posicao] of entradas) {
    assert.ok(texto.startsWith(`${numero} 0 obj`, Number(posicao)));
  }
  assert.match(texto.slice(xref), /\/Size 9 \/Root 6 0 R \/Prev \d+/);
  const abre = texto.match(/7 0 obj\n<< \/Length (\d+) >>\nstream\n([\s\S]*?)\nendstream/);
  assert.ok(abre);
  assert.equal(abre[2].length, Number(abre[1]));
});

test("caixas de recorte antigas são removidas", () => {
  const r = ajustarDanfeNfceALarguraUtil(
    pdfGeranet({ paginaExtra: "\n/CropBox [0 0 226.77 450.61]" }),
    "58mm"
  );
  assert.equal(r.ajustado, true);
  assert.doesNotMatch(ultimaPagina(r.pdf), /CropBox/);
});

test("estrutura não suportada devolve o PDF original sem bloquear a impressão", () => {
  const criptografado = pdfGeranet({ trailerExtra: "\n/Encrypt 9 0 R" });
  const r1 = ajustarDanfeNfceALarguraUtil(criptografado, "80mm");
  assert.equal(r1.ajustado, false);
  assert.equal(r1.pdf, criptografado);

  const rotacionado = pdfGeranet({ paginaExtra: "\n/Rotate 90" });
  assert.equal(ajustarDanfeNfceALarguraUtil(rotacionado, "80mm").ajustado, false);

  const semTrailer = Buffer.from(
    pdfGeranet().toString("latin1").replace("trailer", "xxxxxxx"),
    "latin1"
  );
  assert.equal(ajustarDanfeNfceALarguraUtil(semTrailer, "80mm").ajustado, false);

  const naoPdf = Buffer.from("não é pdf");
  assert.equal(ajustarDanfeNfceALarguraUtil(naoPdf, "80mm").pdf, naoPdf);
});

test("página já estreita não é ampliada, só centralizada", () => {
  const estreita = Buffer.from(
    pdfGeranet().toString("latin1").replace("226.771653543307", "120.00000000000"),
    "latin1"
  );
  const r = ajustarDanfeNfceALarguraUtil(estreita, "80mm");
  assert.equal(r.escala, 1);
  assert.ok(Math.abs(cm(r.pdf).tx - (dimensoesPapel("80mm").larguraPt - 120) / 2) < 0.001);
});

test("URL do DANFE leva o papel só para bobina térmica", () => {
  assert.equal(urlDanfeImpressao("abc", "80mm"), "/api/impressao/danfe/abc?papel=80mm");
  assert.equal(urlDanfeImpressao("abc", "58mm"), "/api/impressao/danfe/abc?papel=58mm");
  assert.equal(urlDanfeImpressao("abc", "a4"), "/api/impressao/danfe/abc");
  assert.equal(urlDanfeImpressao("abc", null), "/api/impressao/danfe/abc");
});

test("impressão automática e reimpressões enviam o papel do computador", () => {
  const ler = (caminho: string) => readFileSync(caminho, "utf8");
  assert.match(
    ler("lib/impressao/executar-cliente.ts"),
    /urlDanfeImpressao\(destino\.emissaoId, config\.papel\)/
  );
  for (const arquivo of [
    "components/vendas/documento-fiscal-botoes.tsx",
    "components/vendas/vendas-lista.tsx",
  ]) {
    assert.match(ler(arquivo), /urlDanfeImpressao\(emissaoId, modelo === "65" \? papel : null\)/);
  }
  const rota = ler("app/api/impressao/danfe/[id]/route.ts");
  assert.match(rota, /emissao\.modelo !== "55" && \(papel === "58mm" \|\| papel === "80mm"\)/);
  assert.match(rota, /ajustarDanfeNfceALarguraUtil\(documento\.buffer, papel\)/);
  // O recibo comercial não passa por este ajuste.
  assert.doesNotMatch(ler("app/api/impressao/recibo/[id]/route.ts"), /ajustarDanfe/);
});
