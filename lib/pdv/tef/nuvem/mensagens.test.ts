import assert from "node:assert/strict";
import { generateKeyPairSync, type KeyObject } from "node:crypto";
import test from "node:test";
import { fonte } from "../../../multiempresa/fonte";
import { abrirEnvelope, assinarEnvelope, type TipoEnvelope } from "./envelope";
import {
  assinarAutorizacao,
  autorizacaoValida,
  chaveDaOperacaoNuvem,
  conferirPareamento,
  conferirResultado,
  estadoComprovado,
  identificadorDaChave,
  type AutorizacaoNuvem,
  type ResultadoNuvem,
} from "./mensagens";

const empresa = "11111111-1111-4111-8111-111111111111";
const terminal = "22222222-2222-4222-8222-222222222222";
const dispositivo = "33333333-3333-4333-8333-333333333333";
const operacao = "44444444-4444-4444-8444-444444444444";
const aleatorio = "a".repeat(43);
const chave = chaveDaOperacaoNuvem(operacao, "credito", 12345);

const par = () => generateKeyPairSync("ec", { namedCurve: "P-256" });
const spki = (publica: KeyObject) => publica.export({ format: "der", type: "spki" }).toString("base64");

const autorizacao: AutorizacaoNuvem = {
  operacaoId: operacao,
  comando: "vender",
  empresaId: empresa,
  terminalId: terminal,
  ambiente: "homologacao",
  valorCentavos: 12345,
  modalidade: "credito",
  parcelas: 1,
  chave,
  vendaId: null,
  desafio: aleatorio,
};

const resultado: ResultadoNuvem = {
  empresaId: empresa,
  terminalId: terminal,
  dispositivoId: dispositivo,
  ambiente: "homologacao",
  chave,
  situacao: "confirmada",
  valorCentavos: 12345,
  pagamentoRecebido: true,
  confirmacaoChamada: true,
  nativo: true,
  vendaId: null,
  journalEm: "2026-12-16T13:00:00.1234567Z",
  nonce: aleatorio,
};

const esperado = { empresaId: empresa, terminalId: terminal, dispositivoId: dispositivo, ambiente: "homologacao" as const, chave, valorCentavos: 12345, nonce: aleatorio };

test("os vetores comuns conferem como no C#", () => {
  const vetores = JSON.parse(fonte("UltraPDV.TEF/vetores/tef-nuvem-v1.json")) as {
    chaves: Record<string, string>;
    casos: Array<{ nome: string; chave: string; tipo: TipoEnvelope; motivo: string; envelope: unknown; texto: string | null }>;
  };
  assert.ok(vetores.casos.length >= 9);
  for (const caso of vetores.casos) {
    const aberto = abrirEnvelope(caso.envelope, caso.tipo, () => vetores.chaves[caso.chave]);
    assert.equal(aberto.ok ? "" : aberto.motivo, caso.motivo, caso.nome);
    if (aberto.ok) assert.deepEqual(aberto.corpo, JSON.parse(String(caso.texto)), caso.nome);
  }
  const doMotor = vetores.casos[1].envelope as { kid: string };
  assert.equal(conferirResultado(doMotor, { chaveId: doMotor.kid, chavePublica: vetores.chaves.terminal }, esperado).ok, true);
});

test("só se assina autorização coerente", () => {
  const { privateKey } = par();
  assert.equal(assinarAutorizacao(autorizacao, "srv", privateKey).versao, 1);
  for (const mudanca of [
    { valorCentavos: 1 }, { valorCentavos: 0 }, { valorCentavos: 123.45 }, { modalidade: "debito" }, { comando: "recuperar" },
    { comando: "vincular" }, { comando: "administrar" }, { vendaId: empresa }, { ambiente: "Producao" }, { parcelas: 0 },
    { chave: chaveDaOperacaoNuvem(empresa, "credito", 12345) }, { desafio: "curto" }, { extra: true },
  ]) {
    assert.equal(autorizacaoValida({ ...autorizacao, ...mudanca }), false, JSON.stringify(mudanca));
  }
  assert.throws(() => assinarAutorizacao({ ...autorizacao, valorCentavos: 1 }, "srv", privateKey), /AUTORIZACAO_INVALIDA/);
  assert.equal(autorizacaoValida({ ...autorizacao, comando: "vincular", vendaId: empresa }), true);
  assert.equal(autorizacaoValida({ ...autorizacao, comando: "administrar", valorCentavos: 0, modalidade: null, chave: `adm:${operacao}` }), true);
});

test("o resultado só vale para a mesma empresa, terminal, ambiente, chave, valor e consulta", () => {
  const { privateKey, publicKey } = par();
  const publica = spki(publicKey);
  const cadastro = { chaveId: identificadorDaChave(publica), chavePublica: publica };
  const envelope = assinarEnvelope({ tipo: "resultado", kid: cadastro.chaveId, corpo: resultado, chavePrivada: privateKey });
  assert.equal(conferirResultado(envelope, cadastro, esperado).ok, true);
  const outro = "55555555-5555-4555-8555-555555555555";
  for (const [campo, valor] of [
    ["empresaId", outro], ["terminalId", outro], ["dispositivoId", outro], ["ambiente", "producao"],
    ["chave", chaveDaOperacaoNuvem(outro, "credito", 12345)], ["valorCentavos", 99], ["nonce", "b".repeat(43)],
  ] as const) {
    const conferido = conferirResultado(envelope, cadastro, { ...esperado, [campo]: valor } as typeof esperado);
    assert.deepEqual(conferido, { ok: false, motivo: campo });
  }
  const intruso = spki(par().publicKey);
  assert.deepEqual(conferirResultado(envelope, { chaveId: cadastro.chaveId, chavePublica: intruso }, esperado), { ok: false, motivo: "assinatura" });
  assert.deepEqual(conferirResultado(envelope, { chaveId: identificadorDaChave(intruso), chavePublica: intruso }, esperado), { ok: false, motivo: "chave" });
});

test("somente estados comprovados encerram a operação", () => {
  const estado = (mudanca: Partial<ResultadoNuvem>) => estadoComprovado({ ...resultado, ...mudanca });
  const semPagamento = { pagamentoRecebido: false, confirmacaoChamada: false };
  assert.equal(estado({}), "confirmada");
  assert.equal(estado({ nativo: false }), "desconhecida");
  assert.equal(estado({ pagamentoRecebido: false }), "desconhecida");
  assert.equal(estado({ ...semPagamento, situacao: "recusada" }), "nao_efetivada");
  assert.equal(estado({ situacao: "interrompida", pagamentoRecebido: false, confirmacaoChamada: true }), "nao_efetivada");
  assert.equal(estado({ situacao: "recusada" }), "desconhecida");
  assert.equal(estado({ ...semPagamento, situacao: "sem_journal", journalEm: null }), "expirada");
  for (const situacao of ["executando", "aguardando_confirmacao", "resultado_desconhecido", "registrada", "simulada_sem_pagamento", "estado_novo"]) {
    assert.equal(estado({ ...semPagamento, situacao }), "desconhecida", situacao);
  }
});

test("o pareamento exige posse da chave, a empresa da sessão e o código emitido", () => {
  const { privateKey, publicKey } = par();
  const publica = spki(publicKey);
  const corpo = { codigo: aleatorio, empresaId: empresa, terminalId: terminal, dispositivoId: dispositivo, chavePublica: publica };
  const assinar = (dados: Record<string, unknown>, privada = privateKey) =>
    assinarEnvelope({ tipo: "pareamento", kid: identificadorDaChave(publica), corpo: dados, chavePrivada: privada });
  const pedido = { empresaId: empresa, codigo: aleatorio };
  assert.equal(conferirPareamento(assinar(corpo), publica, pedido).ok, true);
  assert.deepEqual(conferirPareamento(assinar(corpo, par().privateKey), publica, pedido), { ok: false, motivo: "assinatura" });
  assert.deepEqual(conferirPareamento(assinar(corpo), publica, { ...pedido, empresaId: terminal }), { ok: false, motivo: "empresaId" });
  assert.deepEqual(conferirPareamento(assinar(corpo), publica, { ...pedido, codigo: "b".repeat(43) }), { ok: false, motivo: "codigo" });
  assert.deepEqual(conferirPareamento(assinar({ ...corpo, chavePublica: spki(par().publicKey) }), publica, pedido), { ok: false, motivo: "chave" });
});

test("chave de outra curva é recusada", () => {
  const p384 = generateKeyPairSync("ec", { namedCurve: "P-384" });
  assert.throws(() => assinarEnvelope({ tipo: "resultado", kid: "x", corpo: {}, chavePrivada: p384.privateKey }), /CHAVE_INVALIDA/);
});
