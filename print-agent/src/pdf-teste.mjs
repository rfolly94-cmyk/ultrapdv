function escapar(texto) {
  return String(texto ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)")
    .replace(/[^\x20-\x7E]/g, "?");
}

function pontosDeMm(mm) {
  return Math.round((mm * 72) / 25.4 * 10) / 10;
}

function geometria(papel) {
  if (papel === "a4") {
    return { largura: 595, altura: 842, margem: 48, fonte: 11, leading: 15 };
  }
  if (papel === "58mm") {
    const largura = pontosDeMm(58);
    const util = pontosDeMm(46);
    return {
      largura,
      altura: 0,
      margem: Math.round(((largura - util) / 2) * 10) / 10,
      fonte: 7,
      leading: 9,
      util,
    };
  }
  const largura = pontosDeMm(80);
  const util = pontosDeMm(70);
  return {
    largura,
    altura: 0,
    margem: Math.round(((largura - util) / 2) * 10) / 10,
    fonte: 8,
    leading: 10,
    util,
  };
}

function quebrarConservador(texto, util, fonte) {
  const maximo = Math.max(8, Math.floor(util / (fonte * 0.56)));
  const bruto = String(texto ?? "");
  if (bruto.length <= maximo) {
    return [bruto];
  }
  const linhas = [];
  let atual = "";
  for (const palavra of bruto.split(/\s+/)) {
    const candidato = atual ? `${atual} ${palavra}` : palavra;
    if (candidato.length <= maximo) {
      atual = candidato;
      continue;
    }
    if (atual) {
      linhas.push(atual);
    }
    let resto = palavra;
    while (resto.length > maximo) {
      linhas.push(resto.slice(0, maximo));
      resto = resto.slice(maximo);
    }
    atual = resto;
  }
  if (atual) {
    linhas.push(atual);
  }
  return linhas.length > 0 ? linhas : [""];
}

function papelRotulo(papel) {
  if (papel === "a4") {
    return "A4";
  }
  if (papel === "58mm") {
    return "58 mm";
  }
  return "80 mm";
}

export function gerarPdfTesteConector({
  porta,
  versao,
  impressora,
  papel,
  agora = new Date(),
} = {}) {
  const pagina = geometria(papel);
  const fonte = pagina.fonte;
  const margem = pagina.margem;
  const leading = pagina.leading;
  const data = new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(agora);

  const linhas = [
    "ULTRAPDV",
    "TESTE DE IMPRESSAO",
    "",
    "Conector funcionando corretamente.",
    "",
    `Versao: ${versao || "-"}`,
    `Porta: ${porta ?? "-"}`,
    `Impressora: ${impressora || "-"}`,
    `Papel: ${papelRotulo(papel)}`,
    `Data/hora: ${data}`,
    "",
    "--------------------------------",
    "UltraPDV Conector",
  ];
  const desenhadas = linhas.flatMap((linha) =>
    quebrarConservador(linha, pagina.util ?? pagina.largura - margem * 2, fonte)
  );
  const altura = Math.max(
    pagina.altura || 0,
    Math.round((margem * 2 + Math.max(1, desenhadas.length) * leading) * 10) / 10
  );
  let y = altura - margem - fonte;

  const ops = ["BT", `/F1 ${fonte} Tf`];
  for (const linha of desenhadas) {
    ops.push(
      `1 0 0 1 ${margem} ${y.toFixed(1)} Tm (${escapar(linha)}) Tj`
    );
    y -= leading;
  }
  ops.push("ET");
  const stream = ops.join("\n");
  const objetos = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pagina.largura} ${altura}] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>`,
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];

  let corpo = "%PDF-1.4\n";
  const offsets = [0];
  for (let i = 0; i < objetos.length; i += 1) {
    offsets.push(Buffer.byteLength(corpo));
    corpo += `${i + 1} 0 obj\n${objetos[i]}\nendobj\n`;
  }
  const startxref = Buffer.byteLength(corpo);
  corpo += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objetos.length; i += 1) {
    corpo += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  corpo += `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${startxref}\n%%EOF\n`;
  return Buffer.from(corpo, "latin1");
}
