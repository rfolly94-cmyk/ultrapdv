import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";

const ABERTOS = new Set(["executando", "resultado_desconhecido", "aguardando_confirmacao"]);

export function listarPedidosRecuperacao(raiz, { lerDiretorio = readdirSync, lerArquivo = readFileSync, existe = existsSync } = {}) {
  const pedidos = [];
  if (!existe(raiz)) return pedidos;
  for (const empresa of subpastas(raiz, lerDiretorio)) {
    const pastaEmpresa = path.join(raiz, empresa);
    for (const terminal of subpastas(pastaEmpresa, lerDiretorio)) {
      const pasta = path.join(pastaEmpresa, terminal);
      const journals = path.join(pasta, "journals");
      const empresaId = formatarGuid(empresa);
      const terminalId = formatarGuid(terminal);
      if (existe(journals) && existe(path.join(pasta, "Data"))) {
        pedidos.push({ comando: "recuperar_interrupcao", empresaId, terminalId, ambiente: 1 });
      }
      // O motor grava a produção em {raiz}/producao/{empresa}/{terminal}/journals.
      const journalsProducao = path.join(raiz, "producao", empresa, terminal, "journals");
      if (
        existe(path.join(pasta, "producao", "Data")) &&
        [journalsProducao, journals].some((origem) => existe(origem) && temJournalDeProducaoAberto(origem, lerDiretorio, lerArquivo))
      ) {
        pedidos.push({
          comando: "recuperar_interrupcao",
          empresaId,
          terminalId,
          ambiente: 0,
          finalidade: "consulta_producao",
        });
      }
    }
  }
  return pedidos;
}

function subpastas(pasta, lerDiretorio) {
  try {
    return lerDiretorio(pasta, { withFileTypes: true })
      .filter((entrada) => entrada.isDirectory() && /^[0-9a-f]{32}$/i.test(entrada.name))
      .map((entrada) => entrada.name);
  } catch {
    // uma pasta sem leitura não pode derrubar o arranque nem as demais empresas
    return [];
  }
}

function temJournalDeProducaoAberto(pasta, lerDiretorio, lerArquivo) {
  let nomes = [];
  try {
    nomes = lerDiretorio(pasta);
  } catch {
    return false;
  }
  for (const entrada of nomes) {
    const nome = typeof entrada === "string" ? entrada : entrada?.name;
    if (!String(nome).endsWith(".json")) continue;
    try {
      const journal = JSON.parse(lerArquivo(path.join(pasta, nome), "utf8"));
      if (journal?.AmbienteOperacao === "producao" && ABERTOS.has(journal?.Status) && (journal?.Operacao === "venda" || journal?.Operacao === "cancelamento")) {
        return true;
      }
    } catch {
      // journal ilegível permanece no disco e não autoriza a sonda de produção
    }
  }
  return false;
}

function formatarGuid(hex) {
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
