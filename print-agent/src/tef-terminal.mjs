import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX32 = /^[0-9a-f]{32}$/i;

function formatarGuid(hex) {
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`.toLowerCase();
}

function terminaisComDados(raiz, empresa, fsApi) {
  const encontrados = new Set();
  for (const base of [raiz, path.join(raiz, "producao"), path.join(raiz, "producao", "configuracao")]) {
    let entradas;
    try {
      entradas = fsApi.readdirSync(path.join(base, empresa), { withFileTypes: true });
    } catch (error) {
      if (error?.code === "ENOENT") continue;
      return null;
    }
    for (const entrada of entradas) {
      if (entrada.isDirectory() && HEX32.test(entrada.name)) encontrados.add(formatarGuid(entrada.name));
    }
  }
  return [...encontrados];
}

/**
 * O terminal identifica a pasta dos journals. Trocar de terminal esconde pendências financeiras,
 * então só há terminal novo quando está comprovado que não existe dado de nenhum outro.
 */
export function lerTerminalEmpresa(raiz, empresaId, fsApi = fs) {
  const base = path.resolve(raiz);
  const empresa = String(empresaId).replace(/-/g, "");
  let lido = true;
  try {
    const salvo = JSON.parse(fsApi.readFileSync(path.join(base, empresa, "terminal.json"), "utf8"));
    if (UUID.test(salvo?.terminalId ?? "")) {
      return { estado: "valido", terminalId: salvo.terminalId };
    }
  } catch (error) {
    lido = error instanceof SyntaxError || error?.code === "ENOENT";
  }
  const terminais = terminaisComDados(base, empresa, fsApi);
  if (terminais?.length === 1) {
    return { estado: "valido", terminalId: terminais[0] };
  }
  if (!lido || terminais === null || terminais.length > 1) {
    return { estado: "ilegivel", terminalId: null };
  }
  return { estado: "ausente", terminalId: null };
}

export function obterTerminalEmpresa(raiz, empresaId, { fsApi = fs, criarId = randomUUID } = {}) {
  const atual = lerTerminalEmpresa(raiz, empresaId, fsApi);
  if (atual.estado === "valido") return atual.terminalId;
  if (atual.estado === "ilegivel") throw new Error("TERMINAL_ILEGIVEL");
  const terminalId = criarId();
  const pasta = path.resolve(raiz, String(empresaId).replace(/-/g, ""));
  const arquivo = path.join(pasta, "terminal.json");
  const temporario = `${arquivo}.${terminalId}.tmp`;
  fsApi.mkdirSync(pasta, { recursive: true });
  fsApi.writeFileSync(temporario, JSON.stringify({ terminalId }), { flush: true });
  fsApi.renameSync(temporario, arquivo);
  return terminalId;
}
