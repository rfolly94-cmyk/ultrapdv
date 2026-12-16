import assert from "node:assert/strict";
import { test } from "node:test";

import {
  dimensoesPapel,
  larguraTextoPt,
  linhasNoPapel,
  quebrarTextoNaLargura,
  separadorTermico,
} from "./dimensoes-papel";
import { linhasRelatorioPdf } from "./linhas-relatorio";
import { gerarPdfSimples } from "./pdf-simples";
import {
  larguraCharsRecibo,
  montarReciboVenda,
  reciboVendaExemplo,
  layoutReciboPadrao,
} from "./recibo-layout";

const PAPEIS = ["58mm", "80mm"] as const;

function literaisPdf(pdf: Uint8Array) {
  const texto = Buffer.from(pdf).toString("latin1");
  return [...texto.matchAll(/\((?:\\.|[^\\)])*\) Tj/g)].map((item) =>
    item[0].slice(1, -4).replace(/\\([()\\])/g, "$1")
  );
}

function caixasPdf(pdf: Uint8Array) {
  const texto = Buffer.from(pdf).toString("latin1");
  return [...texto.matchAll(/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map(
    (item) => ({
      largura: Number(item[1]),
      altura: Number(item[2]),
    })
  );
}

test("58 mm e 80 mm usam a largura útil da cabeça térmica", () => {
  const estreita = dimensoesPapel("58mm");
  const larga = dimensoesPapel("80mm");
  assert.equal(estreita.larguraPt, 164.4);
  assert.equal(estreita.larguraUtilPt, 130.4);
  assert.equal(estreita.fontePt, 7);
  assert.equal(larga.larguraPt, 226.8);
  assert.equal(larga.larguraUtilPt, 198.4);
  assert.equal(larga.fontePt, 8);
  assert.ok(estreita.larguraUtilPt < estreita.larguraPt);
  assert.ok(larga.larguraUtilPt < larga.larguraPt);
  assert.ok(larguraCharsRecibo("58mm") < larguraCharsRecibo("80mm"));
});

test("dígitos e valores monetários cabem na bobina", () => {
  for (const papel of PAPEIS) {
    const dim = dimensoesPapel(papel);
    const cheia = "0".repeat(dim.colunas);
    const estoura = "0".repeat(dim.colunas + 1);
    assert.ok(larguraTextoPt(cheia, dim.fontePt) <= dim.larguraUtilPt + 0.01);
    const quebrada = quebrarTextoNaLargura(
      estoura,
      dim.larguraUtilPt,
      dim.fontePt
    );
    assert.ok(quebrada.length > 1);
    assert.equal(quebrada.join(""), estoura);
    for (const linha of quebrada) {
      assert.ok(larguraTextoPt(linha, dim.fontePt) <= dim.larguraUtilPt + 0.01);
    }

    const valor = "TOTAL R$ 12.345.678,90";
    for (const linha of quebrarTextoNaLargura(
      valor,
      dim.larguraUtilPt,
      dim.fontePt
    )) {
      assert.ok(larguraTextoPt(linha, dim.fontePt) <= dim.larguraUtilPt + 0.01);
    }
    assert.match(
      quebrarTextoNaLargura(valor, dim.larguraUtilPt, dim.fontePt).join(" "),
      /12\.345\.678,90/
    );
  }
});

test("descrição longa e texto corrido não perdem caracteres", () => {
  const nome =
    "Pelicula de vidro temperado 3D para smartphone com borda curva e kit de aplicacao profissional ultra resistente";
  const palavra = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".repeat(8);
  for (const papel of PAPEIS) {
    const dim = dimensoesPapel(papel);
    const linhas = quebrarTextoNaLargura(nome, dim.larguraUtilPt, dim.fontePt);
    assert.ok(linhas.length > 1);
    assert.equal(linhas.join(" "), nome);
    for (const linha of linhas) {
      assert.ok(larguraTextoPt(linha, dim.fontePt) <= dim.larguraUtilPt + 0.01);
    }
    const larga = quebrarTextoNaLargura(
      palavra,
      dim.larguraUtilPt,
      dim.fontePt
    );
    assert.equal(larga.join(""), palavra);
    for (const linha of larga) {
      assert.ok(larguraTextoPt(linha, dim.fontePt) <= dim.larguraUtilPt + 0.01);
    }
    assert.ok(
      larguraTextoPt(separadorTermico(papel), dim.fontePt) <=
        dim.larguraUtilPt + 0.01
    );
  }
});

test("comprovante TEF conserva NSU, cartão e valor ao caber na bobina", () => {
  const via = [
    "VISA CREDITO",
    "ESTAB 123456789012345",
    "NSU 998877",
    "CARTAO ************1234",
    "VALOR R$ 1.234,56",
    "AUT 654321",
    "",
    "W".repeat(80),
  ];
  for (const papel of PAPEIS) {
    const dim = dimensoesPapel(papel);
    const linhas = linhasNoPapel(papel, via);
    const texto = linhas.join("\n");
    for (const token of [
      "VISA CREDITO",
      "123456789012345",
      "998877",
      "************1234",
      "1.234,56",
      "654321",
    ]) {
      assert.match(texto, new RegExp(token.replace(/[.*]/g, "\\$&")));
    }
    assert.equal(linhas.filter((linha) => linha === "").length, 1);
    assert.equal(linhas.join("").includes("W".repeat(80)), true);
    for (const linha of linhas) {
      assert.ok(
        larguraTextoPt(linha, dim.fontePt) <= dim.larguraUtilPt + 0.01,
        `${papel} ${linha}`
      );
    }
  }
});

test("PDF da bobina nasce na largura nominal e o texto fica na área útil", () => {
  const nome =
    "Capa silicone transparente com fecho magnetico e suporte para cartoes de credito e debito";
  for (const papel of PAPEIS) {
    const dim = dimensoesPapel(papel);
    const layout = layoutReciboPadrao();
    layout.papel = papel;
    const venda = reciboVendaExemplo();
    venda.itens[0].nome = nome;
    venda.total = 1234567.89;
    const montado = montarReciboVenda(venda, layout, { papel });
    const pdf = gerarPdfSimples({
      papel,
      linhas: montado.linhasPdf,
    });
    const caixas = caixasPdf(pdf);
    assert.ok(caixas.length >= 1);
    assert.equal(caixas[0].largura, dim.larguraPt);
    assert.ok(caixas[0].altura < 420);
    const literais = literaisPdf(pdf);
    assert.match(literais.join("\n"), /Pelicula|Capa silicone/);
    assert.match(literais.join("\n"), /1\.234\.567,89/);
    for (const linha of literais) {
      assert.ok(
        larguraTextoPt(linha, dim.fontePt) <= dim.larguraUtilPt + 0.05,
        linha
      );
    }
  }
});

test("relatório e fechamento quebram a linha larga nas duas bobinas", () => {
  const relatorio = linhasRelatorioPdf({
    empresaNome: "Loja do Rafael Com Nome Extenso Demais Para Uma Bobina",
    periodo: "01/11/2026 a 12/11/2026",
    relatorio: {
      titulo: "Vendas por forma de pagamento",
      vazio: "Sem dados",
      indicadores: [{ label: "Total recebido", valor: "R$ 98.765,43" }],
      colunas: ["Venda", "Cliente", "Forma", "Valor"],
      linhas: [
        {
          id: "1",
          celulas: [
            "1001",
            "Maria Aparecida dos Santos Oliveira",
            "Cartao de credito Visa parcelado",
            "R$ 1.234,56",
          ],
        },
      ],
      totalFiltrado: 1,
    },
  });
  const movimento = [
    "12/11/2026 14:32 | Venda | #1001 | Maria Aparecida dos Santos Oliveira | Cartao de credito Visa | R$ 1.234,56 | R$ 0,00 | R$ 1.234,56 | R$ 1.234,56 | R$ 0,00 | Operador do caixa",
  ];
  for (const papel of PAPEIS) {
    const dim = dimensoesPapel(papel);
    for (const origem of [relatorio, movimento]) {
      const linhas = linhasNoPapel(papel, origem);
      assert.match(linhas.join("\n"), /1\.234,56/);
      for (const linha of linhas) {
        assert.ok(larguraTextoPt(linha, dim.fontePt) <= dim.larguraUtilPt + 0.01);
      }
      const pdf = gerarPdfSimples({ papel, linhas: origem });
      assert.equal(caixasPdf(pdf)[0].largura, dim.larguraPt);
    }
  }
});
