import { descobrirUltraPdvConector, fetchLocalConector } from "@/lib/impressao/descobrir";
import type { SituacaoNuvem } from "@/lib/pdv/tef/nuvem/mensagens";
import type { CaixaPareado } from "@/lib/pdv/tef/nuvem/pareamento-servidor";

/** O navegador só transporta mensagens. Quem decide e confere é o servidor. */
const RECURSO_PAREAMENTO = "tef-nuvem-pareamento-v1";
const PERMISSAO_NEGADA =
  "O navegador bloqueou o acesso ao UltraPDV Connector deste computador. Clique no ícone ao lado do endereço do site, permita o acesso à rede local e tente de novo.";
const CONECTOR_ANTIGO = "O UltraPDV Connector deste computador ainda não faz pareamento. Atualize o Connector e tente de novo.";

type Falha = { ok: false; codigo?: string; erro: string };
export type SituacaoCaixa = { ok: true; caixa: CaixaPareado; situacao: Pick<SituacaoNuvem, "homologacao" | "producao"> };

async function lerJson<T>(resposta: Response): Promise<T | Falha> {
  const corpo = (await resposta.json().catch(() => null)) as (T & { ok?: boolean; codigo?: unknown; erro?: unknown }) | null;
  if (corpo?.ok === true) return corpo;
  return {
    ok: false,
    codigo: typeof corpo?.codigo === "string" ? corpo.codigo : undefined,
    erro: typeof corpo?.erro === "string" ? corpo.erro : "Não houve resposta válida. Nada foi alterado.",
  };
}

async function servidor<T>(rota: "pareamento" | "situacao", metodo: string, corpo?: object): Promise<T | Falha> {
  try {
    return await lerJson<T>(await fetch(`/api/pdv/tef/nuvem/${rota}`, {
      method: metodo,
      cache: "no-store",
      ...(corpo ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) } : {}),
    }));
  } catch {
    return { ok: false, erro: "O UltraPDV não respondeu. Verifique a internet e tente de novo." };
  }
}

async function acessoLocalNegado() {
  for (const name of ["loopback-network", "local-network-access"]) {
    try {
      if ((await navigator.permissions.query({ name: name as PermissionName })).state === "denied") return true;
    } catch {
      // Navegador sem esta permissão.
    }
  }
  return false;
}

/** Deve partir de um clique: é nesta chamada que o navegador pede a permissão de rede local. */
async function localizarConector(): Promise<{ ok: true; origem: string } | Falha> {
  const local = await descobrirUltraPdvConector();
  if (!local.ok) return { ok: false, erro: (await acessoLocalNegado()) ? PERMISSAO_NEGADA : local.erro };
  if (!local.saude.recursos?.includes(RECURSO_PAREAMENTO)) return { ok: false, codigo: "CONECTOR_ANTIGO", erro: CONECTOR_ANTIGO };
  return { ok: true, origem: local.origem };
}

async function conector<T>(origem: string, corpo: object): Promise<T | Falha> {
  try {
    return await lerJson<T>(await fetchLocalConector(`${origem}/tef/csharp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(25_000),
    }));
  } catch {
    return { ok: false, erro: "O UltraPDV Connector não respondeu. Nada foi alterado." };
  }
}

export const listarCaixas = () => servidor<{ ok: true; caixas: CaixaPareado[] }>("pareamento", "GET");
export const revogarCaixa = (terminalId: string) => servidor<{ ok: true }>("pareamento", "DELETE", { terminalId });

export async function parearEsteComputador(nome: string): Promise<{ ok: true; terminalId: string } | Falha> {
  const local = await localizarConector();
  if (!local.ok) return local;
  const inicio = await servidor<{ ok: true; codigo: string; empresaId: string }>("pareamento", "POST");
  if (!inicio.ok) return inicio;
  const prova = await conector<{ ok: true; envelope: unknown; chavePublica: string }>(local.origem, {
    comando: "nuvem_parear",
    empresaId: inicio.empresaId,
    codigo: inicio.codigo,
  });
  if (!prova.ok) return prova;
  return servidor("pareamento", "PUT", { codigo: inicio.codigo, chavePublica: prova.chavePublica, envelope: prova.envelope, nome });
}

export async function consultarEsteCaixa(): Promise<SituacaoCaixa | Falha> {
  const local = await localizarConector();
  if (!local.ok) return local;
  const inicio = await servidor<{ ok: true; desafio: string; empresaId: string }>("situacao", "POST");
  if (!inicio.ok) return inicio;
  const prova = await conector<{ ok: true; envelope: unknown }>(local.origem, {
    comando: "nuvem_situacao",
    empresaId: inicio.empresaId,
    codigo: inicio.desafio,
  });
  if (!prova.ok) return prova;
  return servidor<SituacaoCaixa>("situacao", "PUT", { desafio: inicio.desafio, envelope: prova.envelope });
}
