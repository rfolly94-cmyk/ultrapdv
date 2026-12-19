import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { deflateSync } from "node:zlib";

import {
  ajustarDanfeNfceALarguraUtil,
  faixaDesenhada,
  FOLGA_LATERAL_MM,
  geometriaDosParametros,
  planoDanfeTermica,
} from "./ajustar-danfe-nfce";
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

const PT_POR_MM = 72 / 25.4;
// Faixa desenhada pela Geranet: separadores de 5,67 a 221,10 pt.
const DESENHO = { inicio: 5.67, fim: 221.1 };

const CENARIOS = [
  // Medida real deste computador: driver declara a bobina inteira, X=0.
  { nome: "Bematech MP-4200 HS (80 mm)", papel: "80mm", geo: { imprimivelXmm: 0, imprimivelLarguraMm: 79.95, dpi: 203 }, paginaMm: 79.95, faixaMm: 72, faixaPx: 575 },
  // Connector antigo: assume o mesmo driver típico (página nominal, cabeça na origem).
  { nome: "sem geometria (80 mm)", papel: "80mm", geo: null, paginaMm: 80, faixaMm: 72, faixaPx: 575 },
  // Driver que já declara só a faixa da cabeça (ex.: X=4 mm, 72 mm, 180 dpi).
  { nome: "driver com margem física (80 mm)", papel: "80mm", geo: { imprimivelXmm: 4, imprimivelLarguraMm: 72, dpi: 180 }, paginaMm: 72, faixaMm: 72, faixaPx: 510 },
  { nome: "bobina 58 mm", papel: "58mm", geo: { imprimivelXmm: 0, imprimivelLarguraMm: 58, dpi: 203 }, paginaMm: 58, faixaMm: 48, faixaPx: 383 },
] as const;

for (const c of CENARIOS) {
  test(`DANFE NFC-e ${c.nome}: página = área imprimível, desenho centrado na faixa da cabeça`, () => {
    const original = pdfGeranet();
    const r = ajustarDanfeNfceALarguraUtil(original, c.papel, c.geo);
    assert.equal(r.ajustado, true);
    // Atualização incremental: o documento original fica intacto no início.
    assert.ok(r.pdf.subarray(0, original.length).equals(original));

    const plano = planoDanfeTermica(c.papel, c.geo);
    assert.equal(plano.paginaMm, c.paginaMm);
    assert.equal(plano.faixaMm, c.faixaMm);
    assert.equal(plano.faixaPx, c.faixaPx);

    const pagina = ultimaPagina(r.pdf);
    const mb = pagina.match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/);
    assert.ok(mb);
    assert.ok(Math.abs(Number(mb[1]) - c.paginaMm * PT_POR_MM) < 0.01, "largura = área imprimível declarada");

    const { s, sy, tx } = cm(r.pdf);
    assert.equal(s, sy, "escala uniforme: colunas, QR Code e textos mantêm a proporção");

    // Desenho inteiro dentro da faixa da cabeça, com 1 mm de folga, centrado.
    const faixaPt = c.faixaMm * PT_POR_MM;
    const esquerda = tx + DESENHO.inicio * s;
    const direita = tx + DESENHO.fim * s;
    assert.ok(Math.abs(esquerda - FOLGA_LATERAL_MM * PT_POR_MM) < 0.05, `margem esquerda ${esquerda}`);
    assert.ok(Math.abs(faixaPt - direita - FOLGA_LATERAL_MM * PT_POR_MM) < 0.05, `margem direita ${faixaPt - direita}`);

    // QR Code centralizado na faixa (o centro físico da bobina).
    const centroQr = tx + (41.85 + 143.07 / 2) * s;
    assert.ok(Math.abs(centroQr - faixaPt / 2) < 0.5);

    // Validação em pixels na resolução da impressora.
    assert.ok(r.pixels);
    assert.equal(r.pixels.faixaPx, c.faixaPx);
    assert.ok(r.pixels.conteudoPx + r.pixels.margemEsquerdaPx + r.pixels.margemDireitaPx === c.faixaPx);
    assert.ok(Math.abs(r.pixels.margemEsquerdaPx - r.pixels.margemDireitaPx) <= 1, "margens iguais em pixels");
    assert.ok(r.pixels.margemEsquerdaPx >= 6 && r.pixels.margemEsquerdaPx <= 9, "margem mínima, sem excesso");

    assert.match(pagina, /\/Contents \[7 0 R 4 0 R 8 0 R\]/);
  });
}

test("Bematech 80 mm: 559 de 575 pontos, 8 de margem de cada lado", () => {
  const r = ajustarDanfeNfceALarguraUtil(pdfGeranet(), "80mm", { imprimivelXmm: 0, imprimivelLarguraMm: 79.95, dpi: 203 });
  assert.deepEqual(r.pixels, { dpi: 203, faixaPx: 575, conteudoPx: 559, margemEsquerdaPx: 8, margemDireitaPx: 8 });
  assert.ok(Math.abs((r.escala ?? 0) - 0.9211) < 0.001);
});

test("margens próprias da Geranet são aproveitadas (faixa desenhada)", () => {
  const g = faixaDesenhada("BT 7.09 400 Td (x) Tj ET\n5.67 350 m 221.10 350 l S", 0, 226.77);
  assert.equal(g.inicio, 5.67);
  assert.ok(Math.abs(g.fim - 221.1) < 0.001);
  // Texto alinhado à direita termina na margem espelhada.
  const f = faixaDesenhada("BT 7.09 400 Td (x) Tj ET\nBT 204.12 380 Td (1,00) Tj ET", 0, 226.77);
  assert.equal(f.inicio, 7.09);
  assert.ok(Math.abs(f.fim - (226.77 - 7.09)) < 0.001);
  // Sem coordenadas legíveis: página inteira.
  assert.deepEqual(faixaDesenhada(null, 0, 226.77), { inicio: 0, fim: 226.77 });
});

test("conteúdo comprimido (FlateDecode) também é medido", () => {
  const base = pdfGeranet().toString("latin1");
  const bruto = base.match(/4 0 obj\n<<\/Length \d+>>\nstream\n([\s\S]*?)\nendstream/);
  assert.ok(bruto);
  const comprimido = deflateSync(Buffer.from(bruto[1], "latin1")).toString("latin1");
  const pdf = Buffer.from(
    base.replace(bruto[0], `4 0 obj\n<</Filter /FlateDecode /Length ${comprimido.length}>>\nstream\n${comprimido}\nendstream`),
    "latin1"
  );
  const r = ajustarDanfeNfceALarguraUtil(pdf, "80mm", null);
  assert.equal(r.pixels?.conteudoPx, 559);
});

test("geometria da URL é validada", () => {
  assert.equal(geometriaDosParametros(new URLSearchParams("papel=80mm")), null);
  assert.deepEqual(geometriaDosParametros(new URLSearchParams("areaW=79.95&areaX=0&dpi=203")), {
    imprimivelXmm: 0,
    imprimivelLarguraMm: 79.95,
    dpi: 203,
  });
  assert.equal(geometriaDosParametros(new URLSearchParams("areaW=210")), null);
  assert.equal(geometriaDosParametros(new URLSearchParams("areaW=72&dpi=5"))?.dpi, null);
});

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

test("URL do DANFE leva o papel só para bobina térmica", () => {
  assert.equal(urlDanfeImpressao("abc", "80mm"), "/api/impressao/danfe/abc?papel=80mm");
  assert.equal(urlDanfeImpressao("abc", "58mm"), "/api/impressao/danfe/abc?papel=58mm");
  assert.equal(urlDanfeImpressao("abc", "a4"), "/api/impressao/danfe/abc");
  assert.equal(urlDanfeImpressao("abc", null), "/api/impressao/danfe/abc");
});

test("URL leva a geometria detectada pelo Connector", () => {
  assert.equal(
    urlDanfeImpressao("abc", "80mm", { imprimivelXmm: 0, imprimivelLarguraMm: 79.95, dpi: 203 }),
    "/api/impressao/danfe/abc?papel=80mm&areaW=79.95&areaX=0.00&dpi=203"
  );
  assert.equal(urlDanfeImpressao("abc", "a4", { imprimivelLarguraMm: 200 }), "/api/impressao/danfe/abc");
});

test("impressão automática e reimpressões consultam a geometria antes do DANFE", () => {
  const ler = (caminho: string) => readFileSync(caminho, "utf8");
  const automatica = ler("lib/impressao/executar-cliente.ts");
  assert.match(automatica, /urlDanfeParaImprimir\(\{[\s\S]*?papel: config\.papel,[\s\S]*?impressora: config\.impressoraNome/);
  for (const arquivo of [
    "components/vendas/documento-fiscal-botoes.tsx",
    "components/vendas/vendas-lista.tsx",
  ]) {
    assert.match(ler(arquivo), /url: await urlDanfeParaImprimir\(\{[\s\S]*?impressora: destino\.impressora/);
  }
  const cliente = ler("lib/impressao/danfe-impressao-cliente.ts");
  assert.match(cliente, /consultarGeometriaImpressoraAgente\(input\.impressora\)/);
  assert.match(cliente, /input\.modelo === "55" \|\| !termica/);
  const rota = ler("app/api/impressao/danfe/[id]/route.ts");
  assert.match(rota, /emissao\.modelo !== "55" && \(papel === "58mm" \|\| papel === "80mm"\)/);
  assert.match(rota, /geometriaDosParametros\(params\)/);
  // O recibo comercial e o TEF não passam por este ajuste.
  assert.doesNotMatch(ler("app/api/impressao/recibo/[id]/route.ts"), /ajustarDanfe|geometria/i);
});
