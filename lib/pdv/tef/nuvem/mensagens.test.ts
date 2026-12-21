import assert from "node:assert/strict";
import { generateKeyPairSync, type KeyObject } from "node:crypto";
import test from "node:test";
import { fonte } from "../../../multiempresa/fonte";
import { abrirEnvelope, assinarEnvelope, type TipoEnvelope } from "./envelope";
import {
  assinarAutorizacao,
  autorizacaoValida,
  chaveDaOperacaoNuvem,
  conferirExecucao,
  conferirResultado,
  estadoComprovado,
  identificadorDaChave,
  type AutorizacaoNuvem,
  type ExecucaoNuvem,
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
  dispositivoId: dispositivo,
  chaveId: aleatorio,
  ambiente: "homologacao",
  valorCentavos: 12345,
  modalidade: "credito",
  parcelas: 1,
  chave,
  vendaId: null,
  cnpj: "11222333000181",
  ponto: "",
  servidor: "",
  servidorValidado: false,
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
  cancelada: false,
  nativo: true,
  vendaId: null,
  journalEm: "2026-12-16T13:00:00.1234567Z",
  fiscal: { autorizacao: "A1", bandeiraNome: "VISA", rede: "REDE", instituicao: null, cnpjCredenciadora: null, cnpjRecebedor: null, parcelas: 1 },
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
  const doTerminal = vetores.casos.find((caso) => caso.nome === "resultado no formato atual")?.envelope as { kid: string };
  assert.equal(conferirResultado(doTerminal, { chaveId: doTerminal.kid, chavePublica: vetores.chaves.terminalAtual }, esperado).ok, true);
  // O formato antigo, sem o cancelamento e sem os dados fiscais, continua assinado, mas não é mais aceito.
  const antigo = vetores.casos[1].envelope as { kid: string };
  assert.deepEqual(conferirResultado(antigo, { chaveId: antigo.kid, chavePublica: vetores.chaves.terminal }, esperado), { ok: false, motivo: "conteudo" });
});

test("só se assina autorização coerente", () => {
  const { privateKey } = par();
  assert.equal(assinarAutorizacao(autorizacao, "srv", privateKey).versao, 1);
  for (const mudanca of [
    { valorCentavos: 1 }, { valorCentavos: 0 }, { valorCentavos: 123.45 }, { modalidade: "debito" }, { comando: "recuperar" },
    { comando: "vincular" }, { comando: "administrar" }, { vendaId: empresa }, { ambiente: "Producao" }, { parcelas: 0 },
    { chave: chaveDaOperacaoNuvem(empresa, "credito", 12345) }, { desafio: "curto" }, { extra: true },
    { ponto: "P1" }, { servidor: "pos.exemplo.com.br:17500" }, { servidorValidado: true }, { cnpj: "1" }, { dispositivoId: "" }, { chaveId: "curta" },
  ]) {
    assert.equal(autorizacaoValida({ ...autorizacao, ...mudanca }), false, JSON.stringify(mudanca));
  }
  assert.throws(() => assinarAutorizacao({ ...autorizacao, valorCentavos: 1 }, "srv", privateKey), /AUTORIZACAO_INVALIDA/);
  assert.equal(autorizacaoValida({ ...autorizacao, comando: "vincular", vendaId: empresa }), true);
  assert.equal(autorizacaoValida({ ...autorizacao, comando: "administrar", valorCentavos: 0, modalidade: null, chave: `adm:${operacao}` }), true);
  const instalar = { ...autorizacao, comando: "instalar", valorCentavos: 0, modalidade: null, chave: `ins:${operacao}` };
  assert.equal(autorizacaoValida(instalar), false, "instalação sem ponto de captura");
  assert.equal(autorizacaoValida({ ...instalar, ponto: "P1", servidor: "pos.exemplo.com.br:17500" }), true);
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
  assert.equal(estado({ ...semPagamento, situacao: "registrada" }), "nao_efetivada", "anotada e nunca levada à biblioteca");
  assert.equal(estado({ ...semPagamento, situacao: "cancelada", cancelada: true }), "confirmada");
  assert.equal(estado({ ...semPagamento, situacao: "cancelada", cancelada: true, nativo: false }), "desconhecida");
  assert.equal(estado({ ...semPagamento, situacao: "sem_journal", journalEm: null }), "expirada");
  for (const situacao of ["executando", "aguardando_confirmacao", "resultado_desconhecido", "simulada_sem_pagamento", "estado_novo"]) {
    assert.equal(estado({ ...semPagamento, situacao }), "desconhecida", situacao);
  }
});

test("o retorno de uma ordem sem valor só vale para a ordem, o computador e a chave corretos", () => {
  const { privateKey, publicKey } = par();
  const publica = spki(publicKey);
  const cadastro = { chaveId: identificadorDaChave(publica), chavePublica: publica };
  const corpo: ExecucaoNuvem = {
    empresaId: empresa, terminalId: terminal, dispositivoId: dispositivo, ambiente: "homologacao", operacaoId: operacao, comando: "pinpad",
    codigo: "pinpad_ok", codigoNativo: 0, nativo: true, servidorValidado: false, vendaCancelada: null, nonce: aleatorio,
  };
  const assinar = (dados: Record<string, unknown>, privada = privateKey, tipo: TipoEnvelope = "execucao") =>
    assinarEnvelope({ tipo, kid: cadastro.chaveId, corpo: dados, chavePrivada: privada });
  assert.equal(conferirExecucao(assinar(corpo), cadastro, corpo).ok, true);
  assert.deepEqual(conferirExecucao(assinar(corpo, par().privateKey), cadastro, corpo), { ok: false, motivo: "assinatura" });
  assert.equal(conferirExecucao(assinar(corpo, privateKey, "resultado"), cadastro, corpo).ok, false);
  const outro = "55555555-5555-4555-8555-555555555555";
  for (const [campo, valor] of [
    ["empresaId", outro], ["terminalId", outro], ["dispositivoId", outro], ["ambiente", "producao"],
    ["operacaoId", outro], ["comando", "instalar"], ["nonce", "b".repeat(43)],
  ] as const) {
    assert.deepEqual(conferirExecucao(assinar(corpo), cadastro, { ...corpo, [campo]: valor } as ExecucaoNuvem), { ok: false, motivo: campo });
  }
  for (const mudanca of [{ extra: 1 }, { codigo: null }, { codigoNativo: 1.5 }, { servidorValidado: "sim" }]) {
    assert.deepEqual(conferirExecucao(assinar({ ...corpo, ...mudanca }), cadastro, corpo), { ok: false, motivo: "conteudo" });
  }
});

test("chave de outra curva é recusada", () => {
  const p384 = generateKeyPairSync("ec", { namedCurve: "P-384" });
  assert.throws(() => assinarEnvelope({ tipo: "resultado", kid: "x", corpo: {}, chavePrivada: p384.privateKey }), /CHAVE_INVALIDA/);
});
