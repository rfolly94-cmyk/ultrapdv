import { spawn } from "node:child_process";

/**
 * Geometria real da impressora, como o driver do Windows a declara
 * (System.Drawing.Printing): largura do papel, início e largura da área
 * imprimível e resolução horizontal. O servidor usa estes valores para
 * dimensionar e centralizar o DANFE NFC-e na faixa que a cabeça imprime.
 *
 * O nome da impressora vai por variável de ambiente, nunca interpolado no
 * script PowerShell.
 */
const SCRIPT =
  "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Drawing; " +
  "$ps = New-Object System.Drawing.Printing.PrinterSettings; " +
  "$ps.PrinterName = $env:ULTRAPDV_IMPRESSORA; " +
  "if (-not $ps.IsValid) { throw 'Impressora invalida' }; " +
  "$pg = $ps.DefaultPageSettings; " +
  "[pscustomobject]@{ papel = $pg.PaperSize.Width; x = $pg.PrintableArea.X; " +
  "largura = $pg.PrintableArea.Width; dpi = $pg.PrinterResolution.X } | ConvertTo-Json -Compress";

const CENTESIMOS_POLEGADA_EM_MM = 0.254;
const CACHE_MS = 5 * 60 * 1000;
const cache = new Map();

function arredondar(valor) {
  return Math.round(valor * 100) / 100;
}

/** Converte a saída do PowerShell (1/100 pol.) em milímetros validados. */
export function interpretarGeometria(saida, impressora) {
  let bruto;
  try {
    bruto = JSON.parse(String(saida ?? "").trim() || "null");
  } catch {
    return null;
  }
  if (!bruto || typeof bruto !== "object") return null;
  const papel = Number(bruto.papel) * CENTESIMOS_POLEGADA_EM_MM;
  const x = Number(bruto.x) * CENTESIMOS_POLEGADA_EM_MM;
  const largura = Number(bruto.largura) * CENTESIMOS_POLEGADA_EM_MM;
  const dpi = Number(bruto.dpi);
  if (!Number.isFinite(largura) || largura < 30 || largura > 120) return null;
  return {
    impressora,
    papelLarguraMm: Number.isFinite(papel) && papel > 0 ? arredondar(papel) : null,
    imprimivelXmm: Number.isFinite(x) && x >= 0 && x <= 20 ? arredondar(x) : 0,
    imprimivelLarguraMm: arredondar(largura),
    dpi: Number.isFinite(dpi) && dpi >= 100 && dpi <= 1200 ? Math.round(dpi) : null,
  };
}

function executarPowerShell(impressora) {
  return new Promise((resolve, reject) => {
    const filho = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", SCRIPT],
      {
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, ULTRAPDV_IMPRESSORA: impressora },
      }
    );
    let saida = "";
    filho.stdout.on("data", (d) => {
      saida += d.toString("utf8");
    });
    const timer = setTimeout(() => filho.kill(), 8000);
    filho.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    filho.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(saida);
      else reject(new Error(`Geometria indisponível (${code}).`));
    });
  });
}

export async function obterGeometriaImpressora(
  impressora,
  { executar = executarPowerShell, agora = Date.now } = {}
) {
  const guardado = cache.get(impressora);
  if (guardado && agora() - guardado.em < CACHE_MS) return guardado.geometria;
  const geometria = interpretarGeometria(await executar(impressora), impressora);
  if (geometria) cache.set(impressora, { geometria, em: agora() });
  return geometria;
}

export function limparCacheGeometria() {
  cache.clear();
}

export { SCRIPT as SCRIPT_GEOMETRIA_PARA_TESTES };
