import { createHash } from "node:crypto";

import { abrirEnvelope } from "@/lib/pdv/tef/nuvem/envelope";
import { identificadorDaChave } from "@/lib/pdv/tef/nuvem/mensagens";

import type { EstadoTefTerminal, FinalidadeProva } from "./tipos";

/** Manter igual a UltraPDV.TEF/src/UltraPDV.TEF/Nuvem/ProvaTerminal.cs. */
export type EstadosTef = {
  ilegivel: boolean;
  executando: number;
  aguardandoConfirmacao: number;
  aguardandoDecisao: number;
  resultadoDesconhecido: number;
  administrativas: number;
  outras: number;
  pagamentosSemVenda: number;
};

export type ProvaTerminal = {
  desafio: string;
  operacao: string;
  empresaId: string;
  dispositivoId: string;
  origem: string;
  protecao: "tpm" | "software";
  eloAnterior: string | null;
  eloNovo: string;
  janelaSegundos: number;
  motorOcupado: boolean;
  terminalTef: "valido" | "ausente" | "ilegivel";
  homologacao: EstadosTef;
  producao: EstadosTef;
};

export type ProvaConferida =
  | { ok: true; prova: ProvaTerminal; chaveId: string }
  | { ok: false; motivo: string };

const CAMPOS =
  "desafio,dispositivoId,eloAnterior,eloNovo,empresaId,homologacao,janelaSegundos,motorOcupado,operacao,origem,producao,protecao,terminalTef";
const CONTAGENS = [
  "executando",
  "aguardandoConfirmacao",
  "aguardandoDecisao",
  "resultadoDesconhecido",
  "administrativas",
  "outras",
  "pagamentosSemVenda",
] as const;
const CAMPOS_ESTADOS = ["ilegivel", ...CONTAGENS].sort().join();
const ALEATORIO = /^[A-Za-z0-9_-]{43}$/;

const campos = (valor: object) => Object.keys(valor).sort().join();
const aleatorio = (valor: unknown) =>
  typeof valor === "string" && ALEATORIO.test(valor);

function estadosValidos(valor: unknown): valor is EstadosTef {
  if (!valor || typeof valor !== "object" || campos(valor) !== CAMPOS_ESTADOS) {
    return false;
  }
  const estados = valor as EstadosTef;
  return (
    typeof estados.ilegivel === "boolean" &&
    CONTAGENS.every(
      (nome) => Number.isInteger(estados[nome]) && estados[nome] >= 0
    )
  );
}

function provaValida(valor: Record<string, unknown>) {
  return (
    campos(valor) === CAMPOS &&
    (valor.protecao === "tpm" || valor.protecao === "software") &&
    (valor.eloAnterior === null || aleatorio(valor.eloAnterior)) &&
    aleatorio(valor.eloNovo) &&
    typeof valor.motorOcupado === "boolean" &&
    ["valido", "ausente", "ilegivel"].includes(String(valor.terminalTef)) &&
    estadosValidos(valor.homologacao) &&
    estadosValidos(valor.producao)
  );
}

export function operacaoDaProva(finalidade: FinalidadeProva, alvo: string | null) {
  return `${finalidade}:${alvo ?? ""}`;
}

/** O servidor guarda só o resumo; a prova seguinte precisa revelar o segredo. */
export function resumoDoElo(elo: string | null) {
  return elo === null
    ? null
    : createHash("sha256").update(elo, "ascii").digest("base64url");
}

/**
 * Confere a assinatura e se a resposta é exatamente a do desafio emitido.
 * `chave` é a do terminal no banco ou, só no pareamento, a apresentada agora:
 * nesse caso a assinatura prova a posse dela.
 */
export function conferirProva(
  envelope: unknown,
  chave: { id: string; publica: string },
  esperado: Pick<
    ProvaTerminal,
    "desafio" | "operacao" | "empresaId" | "origem" | "janelaSegundos"
  > & { dispositivoId?: string }
): ProvaConferida {
  if (identificadorDaChave(chave.publica) !== chave.id) {
    return { ok: false, motivo: "chave" };
  }
  const aberto = abrirEnvelope(envelope, "prova", (kid) =>
    kid === chave.id ? chave.publica : null
  );
  if (!aberto.ok) {
    return { ok: false, motivo: aberto.motivo };
  }
  if (!provaValida(aberto.corpo)) {
    return { ok: false, motivo: "conteudo" };
  }
  const prova = aberto.corpo as ProvaTerminal;
  for (const campo of Object.keys(esperado) as Array<keyof typeof esperado>) {
    if (esperado[campo] !== undefined && prova[campo] !== esperado[campo]) {
      return { ok: false, motivo: campo };
    }
  }
  return { ok: true, prova, chaveId: chave.id };
}

/** Só `livre` permite fechar. Dúvida nunca vira "sem pendência". */
export function estadoTefDaProva(prova: ProvaTerminal): EstadoTefTerminal {
  const ambientes = [prova.homologacao, prova.producao];
  if (
    prova.terminalTef === "ilegivel" ||
    ambientes.some((item) => item.ilegivel)
  ) {
    return "ilegivel";
  }
  if (prova.motorOcupado) {
    return "ocupado";
  }
  return ambientes.some((item) => CONTAGENS.some((nome) => item[nome] > 0))
    ? "pendente"
    : "livre";
}
