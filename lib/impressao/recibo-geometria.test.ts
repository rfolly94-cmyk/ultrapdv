import assert from "node:assert/strict";
import { test } from "node:test";

import { fonte } from "@/lib/multiempresa/fonte";
import { dimensoesPapel } from "./dimensoes-papel";
import { gerarPdfRecibo } from "./pdf-recibo";
import {
  baseDoTexto,
  inicioDoTexto,
  larguraTextoReciboPt,
  paginarRecibo,
  posicionarRecibo,
  textoImprimivelRecibo,
  type TextoGeo,
} from "./recibo-geometria";
import {
  layoutReciboPadrao,
  montarReciboVenda,
  reciboVendaExemplo,
  sanitizarLayoutRecibo,
  type FonteItensRecibo,
  type ModeloItensRecibo,
  type ReciboLayoutConfig,
  type ReciboVendaCompleto,
} from "./recibo-layout";

const PAPEIS = ["58mm", "80mm"] as const;
const MODELOS: ModeloItensRecibo[] = ["atual", "colunas", "compacto"];
const FONTES: FonteItensRecibo[] = ["pequena", "normal", "grande"];

/** Venda difícil: descrição longa, avulso sem código, quantidades e valores altos. */
function vendaDificil(): ReciboVendaCompleto {
  const dados = reciboVendaExemplo();
  dados.itens.push(
    {
      codigo: "",
      nome: "Item avulso: capa silicone transparente com fecho magnético e suporte para cartões de crédito e débito",
      quantidade: 1.5,
      valorUnitario: 1234567.89,
      desconto: 10,
      total: 1851841.83,
    },
    {
      codigo: "7891234567890",
      nome: "Cabo USB-C",
      quantidade: 120,
      valorUnitario: 1.99,
      desconto: 0,
      total: 238.8,
    }
  );
  dados.total = 1852170.63;
  dados.valorProdutos = 1852185.63;
  return dados;
}

function layoutCom(alterar: (layout: ReciboLayoutConfig) => void) {
  const layout = layoutReciboPadrao();
  alterar(layout);
  return layout;
}

function textos(geometria: ReturnType<typeof posicionarRecibo>) {
  let topoFaixa = 0;
  const saida: Array<TextoGeo & { topoAbs: number; inicio: number; fim: number; faixa: number }> = [];
  geometria.faixas.forEach((faixa, indice) => {
    for (const elemento of faixa.elementos) {
      if (elemento.tipo !== "texto" || !elemento.texto) continue;
      const inicio = inicioDoTexto(elemento);
      saida.push({
        ...elemento,
        topoAbs: topoFaixa + elemento.topo,
        inicio,
        fim: inicio + larguraTextoReciboPt(elemento.texto, elemento.fontePt, elemento.negrito),
        faixa: indice,
      });
    }
    topoFaixa += faixa.altura;
  });
  return saida;
}

test("modelo atual continua o padrão e configuração antiga continua válida", () => {
  const padrao = layoutReciboPadrao();
  assert.equal(padrao.itens.modelo, "atual");
  assert.equal(padrao.itens.mostrarCabecalho, false);
  assert.equal(padrao.itens.descricaoNegrito, true);
  assert.equal(padrao.itens.totalNegrito, false);
  assert.equal(padrao.itens.fonte, "normal");
  assert.equal(padrao.totais.alinhamento, "atual");
  assert.equal(padrao.totais.totalNegrito, true);
  assert.equal(padrao.totais.totalFonte, "normal");

  // Layout gravado antes desta versão: sem os campos novos.
  const antigo = sanitizarLayoutRecibo({
    versao: 1,
    papel: "58mm",
    itens: { codigo: true, quantidade: true, valorUnitario: false, descontoItem: true, totalItem: true },
    totais: { subtotal: false, desconto: true, acrescimo: true, totalFinal: true },
  });
  assert.equal(antigo.ok, true);
  if (!antigo.ok) return;
  assert.equal(antigo.valor.itens.modelo, "atual");
  assert.equal(antigo.valor.itens.codigo, true);
  assert.equal(antigo.valor.itens.valorUnitario, false);
  assert.equal(antigo.valor.totais.subtotal, false);
  assert.equal(antigo.valor.totais.alinhamento, "atual");

  const texto = montarReciboVenda(reciboVendaExemplo(), padrao).linhasPdf.join("\n");
  assert.match(texto, /1 x R\$\s45,00 R\$\s40,00/);
  assert.match(texto, /TOTAL R\$\s90,00/);
});

test("valores fora da lista voltam ao padrão e larguras ficam nos limites", () => {
  const sanitizado = sanitizarLayoutRecibo({
    versao: 1,
    itens: {
      modelo: "<script>",
      fonte: "gigante",
      espacamento: 7,
      larguraCodigo: 999,
      larguraTotal: -5,
      alinhamentoCodigo: "direita",
      alinhamentoValores: "meio",
      textoCabecalho: "<b>Produto</b>\nQtd ".repeat(10),
    },
    totais: { alinhamento: "diagonal", totalFonte: "enorme", totalNegrito: "sim" },
  });
  assert.equal(sanitizado.ok, true);
  if (!sanitizado.ok) return;
  const { itens, totais } = sanitizado.valor;
  assert.equal(itens.modelo, "atual");
  assert.equal(itens.fonte, "normal");
  assert.equal(itens.espacamento, "nenhum");
  assert.equal(itens.larguraCodigo, 35);
  assert.equal(itens.larguraTotal, 15);
  assert.equal(itens.alinhamentoCodigo, "esquerda");
  assert.equal(itens.alinhamentoValores, "direita");
  assert.ok(itens.textoCabecalho.length <= 48);
  assert.doesNotMatch(itens.textoCabecalho, /[<>\n]/);
  assert.equal(totais.alinhamento, "atual");
  assert.equal(totais.totalFonte, "normal");
  assert.equal(totais.totalNegrito, true);
});

test("nenhum texto sai da largura útil nem se sobrepõe, em todos os modelos", () => {
  for (const papel of PAPEIS) {
    const dim = dimensoesPapel(papel);
    for (const modelo of MODELOS) {
      for (const fonteItens of FONTES) {
        for (const colunasTotais of [false, true]) {
          const layout = layoutCom((l) => {
            l.papel = papel;
            l.itens.modelo = modelo;
            l.itens.fonte = fonteItens;
            l.itens.codigo = true;
            l.itens.mostrarCabecalho = true;
            l.itens.separador = true;
            l.itens.espacamento = "pequeno";
            l.itens.totalNegrito = true;
            l.totais.alinhamento = colunasTotais ? "colunas" : "atual";
            l.totais.totalFonte = "extra";
          });
          const montado = montarReciboVenda(vendaDificil(), layout, { papel });
          const geometria = posicionarRecibo(montado.blocos, papel);
          const lista = textos(geometria);
          const caso = `${papel} ${modelo} ${fonteItens} ${colunasTotais}`;
          for (const item of lista) {
            assert.ok(item.inicio >= dim.margemPt - 0.01, `${caso}: ${item.texto}`);
            assert.ok(item.fim <= dim.margemPt + dim.larguraUtilPt + 0.01, `${caso}: ${item.texto}`);
          }
          for (let i = 0; i < lista.length; i += 1) {
            for (let j = i + 1; j < lista.length; j += 1) {
              const a = lista[i];
              const b = lista[j];
              const mesmaAltura =
                a.topoAbs < b.topoAbs + b.alturaLinha - 0.01 &&
                b.topoAbs < a.topoAbs + a.alturaLinha - 0.01;
              const cruzam = a.inicio < b.fim - 0.01 && b.inicio < a.fim - 0.01;
              assert.ok(!(mesmaAltura && cruzam), `${caso}: "${a.texto}" x "${b.texto}"`);
            }
          }
          // Nada se perde: valores e descrições estão inteiros no recibo.
          const corrido = lista.map((item) => item.texto).join(" ");
          assert.match(corrido, /1\.851\.841,83/, caso);
          assert.match(corrido, /1\.852\.170,63/, caso);
          assert.match(corrido, /fecho/, caso);
          assert.match(corrido, /7891234567890|789123456789/, caso);
        }
      }
    }
  }
});

test("modelo em colunas reproduz a disposição da referência", () => {
  const layout = layoutCom((l) => {
    l.itens.modelo = "colunas";
    l.itens.codigo = true;
    l.itens.mostrarCabecalho = true;
    l.itens.totalNegrito = true;
  });
  const dados = reciboVendaExemplo();
  dados.itens[1].nome = "Capa silicone transparente com fecho magnético e suporte para cartões";
  const montado = montarReciboVenda(dados, layout, { papel: "80mm" });
  const lista = textos(posicionarRecibo(montado.blocos, "80mm"));
  const dim = dimensoesPapel("80mm");

  const cabecalho = lista.find((item) => item.texto === "Descrição / Qtd X Unitário");
  assert.ok(cabecalho, "cabeçalho padrão do modelo");

  const codigo = lista.find((item) => item.texto === "002")!;
  const quantidade = lista.find((item) => item.texto === "2x")!;
  const descricao = lista.filter((item) => /Capa|cartões|magnético/.test(item.texto));
  const unitario = lista.find((item) => item.texto === "R$ 25,00")!;
  const total = lista.find((item) => item.texto === "R$ 50,00")!;

  assert.ok(codigo && quantidade && unitario && total);
  // Esquerda: código e, abaixo, a quantidade com "x".
  assert.ok(quantidade.topoAbs > codigo.topoAbs);
  assert.ok(Math.abs(quantidade.inicio - codigo.inicio) < 0.01);
  // Centro: descrição quebrada em mais de uma linha e unitário abaixo dela.
  assert.ok(descricao.length >= 2, "descrição longa quebra dentro da coluna");
  assert.ok(descricao.every((item) => item.negrito));
  assert.ok(descricao.every((item) => item.inicio > codigo.fim));
  assert.ok(unitario.topoAbs > Math.max(...descricao.map((item) => item.topoAbs)));
  // Direita: total encostado à direita, em negrito, na altura do unitário.
  assert.ok(total.negrito);
  assert.ok(Math.abs(total.fim - (dim.margemPt + dim.larguraUtilPt)) < 0.01);
  assert.ok(Math.abs(total.topoAbs - unitario.topoAbs) < 0.01);
  assert.ok(total.inicio > Math.max(...descricao.map((item) => item.fim)));
});

test("valor que não cabe ao lado desce para a linha de baixo, sem cortar", () => {
  const layout = layoutCom((l) => {
    l.itens.modelo = "colunas";
    l.itens.codigo = true;
    l.itens.fonte = "grande";
    l.itens.larguraCodigo = 35;
    l.itens.totalNegrito = true;
  });
  const dados = reciboVendaExemplo();
  dados.itens = [
    { codigo: "7891234567890123", nome: "Produto", quantidade: 99999, valorUnitario: 99999999.99, desconto: 0, total: 9999899999000.01 },
  ];
  const montado = montarReciboVenda(dados, layout, { papel: "58mm" });
  const lista = textos(posicionarRecibo(montado.blocos, "58mm"));
  const dim = dimensoesPapel("58mm");
  for (const item of lista) {
    assert.ok(item.fim <= dim.margemPt + dim.larguraUtilPt + 0.01, item.texto);
  }
  assert.ok(lista.some((item) => item.texto.includes("9.999.899.999.000,01")));
});

test("totais em colunas: descrição à esquerda, valor à direita, total em destaque", () => {
  const layout = layoutCom((l) => {
    l.totais.alinhamento = "colunas";
    l.totais.totalNegrito = true;
    l.totais.totalFonte = "grande";
  });
  const dados = reciboVendaExemplo();
  const montado = montarReciboVenda(dados, layout, { papel: "80mm" });
  const lista = textos(posicionarRecibo(montado.blocos, "80mm"));
  const dim = dimensoesPapel("80mm");
  const direita = dim.margemPt + dim.larguraUtilPt;

  const rotulo = lista.find((item) => item.texto === "TOTAL")!;
  const valor = lista.find((item) => item.texto === "R$ 90,00" && item.faixa === rotulo.faixa)!;
  assert.ok(rotulo.negrito && valor.negrito);
  assert.equal(rotulo.fontePt, dim.fontePt * 1.25);
  assert.ok(Math.abs(rotulo.inicio - dim.margemPt) < 0.01);
  assert.ok(Math.abs(valor.fim - direita) < 0.01);
  assert.equal(rotulo.topoAbs, valor.topoAbs);

  const subtotal = lista.find((item) => item.texto === "Subtotal")!;
  const valorSubtotal = lista.find((item) => item.faixa === subtotal.faixa && item !== subtotal)!;
  assert.equal(valorSubtotal.texto, "R$ 95,00");
  // Só apresentação: os números são os da venda.
  assert.equal(dados.total, 90);
  assert.equal(dados.valorProdutos, 95);
});

test("modelo compacto gasta menos papel que o atual", () => {
  const dados = vendaDificil();
  const altura = (modelo: ModeloItensRecibo) => {
    const layout = layoutCom((l) => {
      l.itens.modelo = modelo;
    });
    return posicionarRecibo(montarReciboVenda(dados, layout, { papel: "80mm" }).blocos, "80mm")
      .alturaConteudoPt;
  };
  assert.ok(altura("compacto") < altura("atual"));
});

test("PDF usa a mesma geometria: negrito, acentos e página na largura da bobina", () => {
  const layout = layoutCom((l) => {
    l.itens.modelo = "colunas";
    l.itens.totalNegrito = true;
    l.totais.alinhamento = "colunas";
  });
  const dados = reciboVendaExemplo();
  dados.itens[0].nome = "Película ação";
  for (const papel of PAPEIS) {
    const montado = montarReciboVenda(dados, layout, { papel });
    const pdf = Buffer.from(gerarPdfRecibo({ papel, blocos: montado.blocos })).toString("latin1");
    const dim = dimensoesPapel(papel);
    assert.ok(pdf.startsWith("%PDF-"));
    assert.match(pdf, new RegExp(`/MediaBox \\[0 0 ${dim.larguraPt} `));
    assert.match(pdf, /\/BaseFont \/Helvetica-Bold \/Encoding \/WinAnsiEncoding/);
    assert.match(pdf, /\/BaseFont \/Helvetica \/Encoding \/WinAnsiEncoding/);
    // "Película ação" com í, ç e ã em WinAnsi.
    assert.match(pdf, /Pel\\355cula a\\347\\343o/);
    assert.match(pdf, /\/F2 /);
    // Cada texto desenhado começa dentro da margem.
    for (const [, x] of pdf.matchAll(/1 0 0 1 ([\d.]+) [\d.]+ Tm/g)) {
      assert.ok(Number(x) >= dim.margemPt - 0.01, x);
    }
  }
  assert.equal(textoImprimivelRecibo("Água — “ok” ✓"), 'Água - "ok" ?');
});

test("paginação não corta um produto ao meio", () => {
  const dados = reciboVendaExemplo();
  dados.itens = Array.from({ length: 60 }, (_, i) => ({
    codigo: String(i),
    nome: `Produto ${i} com descrição que ocupa duas linhas na bobina estreita`,
    quantidade: 1,
    valorUnitario: 10,
    desconto: 0,
    total: 10,
  }));
  const layout = layoutCom((l) => {
    l.itens.modelo = "colunas";
  });
  const geometria = posicionarRecibo(montarReciboVenda(dados, layout, { papel: "58mm" }).blocos, "58mm");
  const paginas = paginarRecibo(geometria);
  assert.ok(paginas.length > 1);
  assert.equal(
    paginas.reduce((soma, pagina) => soma + pagina.length, 0),
    geometria.faixas.length
  );
  const texto = { alturaLinha: 9, fontePt: 7 };
  assert.ok(baseDoTexto(texto) > 0 && baseDoTexto(texto) < texto.alturaLinha);
});

test("impressão automática, manual, teste e reimpressão usam o mesmo gerador e a tela a mesma geometria", () => {
  for (const arquivo of [
    "app/api/impressao/recibo/[id]/route.ts",
    "app/configuracoes/impressao/recibo-actions.ts",
  ]) {
    const src = fonte(arquivo);
    assert.match(src, /montarReciboVenda/, arquivo);
    assert.match(src, /blocos: montado\.blocos/, arquivo);
    assert.match(src, /gerarPdfReciboEmpresa/, arquivo);
  }
  assert.match(fonte("lib/impressao/gerar-pdf-recibo.ts"), /gerarPdfRecibo\(/);
  assert.match(fonte("lib/impressao/pdf-recibo.ts"), /posicionarRecibo\(/);
  assert.match(fonte("components/impressao/recibo-termico.tsx"), /posicionarRecibo\(/);
  // Recibo comercial apenas: NFC-e, DANFE e comprovantes TEF não usam este gerador.
  for (const arquivo of [
    "lib/impressao/comprovantes-tef.ts",
    "lib/impressao/recibo-apresentacao-fiscal.ts",
  ]) {
    assert.doesNotMatch(fonte(arquivo), /pdf-recibo|recibo-geometria/, arquivo);
  }
});

test("logo entra no PDF novo na posição do bloco, com a mesma caixa da tela", async () => {
  const { crc32, deflateSync } = await import("node:zlib");
  const bloco = (tipo: string, dados: Buffer) => {
    const tamanho = Buffer.alloc(4);
    tamanho.writeUInt32BE(dados.length);
    const corpo = Buffer.concat([Buffer.from(tipo, "latin1"), dados]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(corpo) >>> 0);
    return Buffer.concat([tamanho, corpo, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(4, 0);
  ihdr.writeUInt32BE(2, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const linhas = Buffer.concat([0, 1].map(() => Buffer.from([0, ...Array(12).fill(0)])));
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    bloco("IHDR", ihdr),
    bloco("IDAT", deflateSync(linhas)),
    bloco("IEND", Buffer.alloc(0)),
  ]);
  const dados = reciboVendaExemplo();
  dados.empresa.logoEmpresaUrl = "https://proj.supabase.co/storage/v1/object/public/logos-empresas/a/logo.png";
  const layout = layoutCom((l) => {
    l.itens.modelo = "colunas";
  });
  const montado = montarReciboVenda(dados, layout, { papel: "80mm" });
  assert.ok(montado.blocos.some((item) => item.tipo === "logo"));
  const pdf = Buffer.from(
    gerarPdfRecibo({ papel: "80mm", blocos: montado.blocos, logo: { bytes: png, mime: "image/png" } })
  ).toString("latin1");
  assert.match(pdf, /\/Im1 Do/);
  assert.match(pdf, /\/Subtype \/Image/);
  const geometria = posicionarRecibo(montado.blocos, "80mm", { logo: { larguraPx: 4, alturaPx: 2 } });
  assert.ok(geometria.faixas.some((faixa) => faixa.elementos.some((item) => item.tipo === "logo")));
});
