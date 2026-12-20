import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import { assinarEnvelope } from "@/lib/pdv/tef/nuvem/envelope";
import { identificadorDaChave } from "@/lib/pdv/tef/nuvem/mensagens";

import {
  conferirProva,
  estadoTefDaProva,
  resumoDoElo,
  type EstadosTef,
  type ProvaTerminal,
} from "./prova";

const { publicKey, privateKey } = generateKeyPairSync("ec", {
  namedCurve: "P-256",
});
const publica = publicKey
  .export({ format: "der", type: "spki" })
  .toString("base64");
const chave = { id: identificadorDaChave(publica), publica };
const LIVRE: EstadosTef = {
  ilegivel: false,
  executando: 0,
  aguardandoConfirmacao: 0,
  aguardandoDecisao: 0,
  resultadoDesconhecido: 0,
  administrativas: 0,
  outras: 0,
  pagamentosSemVenda: 0,
};
const esperado = {
  desafio: "a".repeat(43),
  operacao: "fechar:44444444-4444-4444-8444-444444444444",
  empresaId: "11111111-1111-4111-8111-111111111111",
  dispositivoId: "33333333-3333-4333-8333-333333333333",
  origem: "https://ultrapdv.app",
  janelaSegundos: 3600,
};
const prova: ProvaTerminal = {
  ...esperado,
  protecao: "tpm",
  eloAnterior: "b".repeat(43),
  eloNovo: "c".repeat(43),
  motorOcupado: false,
  terminalTef: "valido",
  homologacao: LIVRE,
  producao: LIVRE,
};
const assinar = (
  corpo: object = prova,
  tipo: "prova" | "situacao" = "prova",
  kid = chave.id
) =>
  assinarEnvelope({
    tipo,
    kid,
    corpo: corpo as Record<string, unknown>,
    chavePrivada: privateKey,
  });

test("a prova só vale para o desafio, a operação, a empresa, o computador e o site", () => {
  assert.equal(conferirProva(assinar(), chave, esperado).ok, true);
  for (const campo of Object.keys(esperado) as Array<keyof typeof esperado>) {
    assert.deepEqual(
      conferirProva(assinar(), chave, { ...esperado, [campo]: "outro" }),
      { ok: false, motivo: campo }
    );
  }
});

test("assinatura de outra chave, de outro tipo ou alterada é recusada", () => {
  const outra = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey
    .export({ format: "der", type: "spki" })
    .toString("base64");
  const motivo = (
    envelope: unknown,
    usada = chave
  ) => {
    const saida = conferirProva(envelope, usada, esperado);
    return saida.ok ? "aceita" : saida.motivo;
  };
  assert.equal(
    motivo(assinar(), { id: identificadorDaChave(outra), publica: outra }),
    "chave"
  );
  // Chave pública trocada no cadastro não passa com o identificador antigo.
  assert.equal(motivo(assinar(), { id: chave.id, publica: outra }), "chave");
  assert.equal(motivo(assinar(prova, "situacao")), "tipo");
  const livre = assinar();
  const ocupada = assinar({ ...prova, motorOcupado: true });
  assert.equal(motivo({ ...ocupada, corpo: livre.corpo }), "assinatura");
  assert.equal(motivo(null), "formato");
  assert.equal(motivo({ ok: true, livre: true }), "formato");
});

test("campo ausente, sobrando ou fora do formato é recusado", () => {
  const recusas: object[] = [
    { ...prova, extra: 1 },
    { ...prova, motorOcupado: undefined },
    { ...prova, motorOcupado: "false" },
    { ...prova, protecao: "nenhuma" },
    { ...prova, eloNovo: "curto" },
    { ...prova, terminalTef: "outro" },
    { ...prova, producao: null },
    { ...prova, producao: { ...LIVRE, executando: -1 } },
    { ...prova, producao: { ...LIVRE, executando: undefined } },
  ];
  for (const corpo of recusas) {
    assert.deepEqual(conferirProva(assinar(corpo), chave, esperado), {
      ok: false,
      motivo: "conteudo",
    });
  }
});

test("só sem nenhuma pendência, nos dois ambientes, o TEF está livre", () => {
  assert.equal(estadoTefDaProva(prova), "livre");
  assert.equal(estadoTefDaProva({ ...prova, terminalTef: "ausente" }), "livre");
  assert.equal(estadoTefDaProva({ ...prova, motorOcupado: true }), "ocupado");
  assert.equal(
    estadoTefDaProva({ ...prova, terminalTef: "ilegivel", motorOcupado: true }),
    "ilegivel"
  );
  for (const ambiente of ["homologacao", "producao"] as const) {
    assert.equal(
      estadoTefDaProva({ ...prova, [ambiente]: { ...LIVRE, ilegivel: true } }),
      "ilegivel"
    );
    for (const campo of Object.keys(LIVRE).filter((nome) => nome !== "ilegivel")) {
      assert.equal(
        estadoTefDaProva({ ...prova, [ambiente]: { ...LIVRE, [campo]: 1 } }),
        "pendente",
        campo
      );
    }
  }
});

test("a prova gerada pelo motor C# confere e revela o elo anterior", () => {
  const vetor = JSON.parse(
    readFileSync("UltraPDV.TEF/vetores/terminal-prova-v1.json", "utf8")
  );
  const motor = {
    id: identificadorDaChave(vetor.chavePublica),
    publica: vetor.chavePublica,
  };
  const comum = { empresaId: esperado.empresaId, origem: esperado.origem };
  const pareamento = conferirProva(vetor.pareamento, motor, {
    ...comum,
    desafio: "a".repeat(43),
    operacao: "parear:",
    janelaSegundos: 0,
  });
  const fechamento = conferirProva(vetor.fechamento, motor, {
    ...comum,
    desafio: "b".repeat(43),
    operacao: esperado.operacao,
    janelaSegundos: 3600,
  });
  assert.ok(pareamento.ok && fechamento.ok);
  assert.equal(pareamento.prova.eloAnterior, null);
  assert.equal(
    resumoDoElo(fechamento.prova.eloAnterior),
    pareamento.prova.eloNovo
  );
  assert.equal(resumoDoElo(null), null);
});
