import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";
import { fonte } from "../../../multiempresa/fonte";
import { criarDesafioConsulta, desafioConsultaValido } from "./desafio-consulta";
import { assinarEnvelope } from "./envelope";
import { conferirSituacao, identificadorDaChave, type SituacaoNuvem } from "./mensagens";

const empresaId = "11111111-1111-4111-8111-111111111111";
const terminalId = "22222222-2222-4222-8222-222222222222";
const dispositivoId = "33333333-3333-4333-8333-333333333333";
const nonce = "a".repeat(43);
const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const chavePublica = publicKey.export({ format: "der", type: "spki" }).toString("base64");
const terminal = { chaveId: identificadorDaChave(chavePublica), chavePublica };
const vazio = { pontoInstalado: false, instalacao: null, pendencia: null, pagamentosSemVenda: 0 };
const situacao: SituacaoNuvem = { empresaId, terminalId, dispositivoId, homologacao: vazio, producao: { ...vazio, pendencia: "executando" }, motorOcupado: false, desafio: "d".repeat(43), nonce };
const esperado = { empresaId, dispositivoId, nonce };
const assinar = (corpo: object, tipo: "situacao" | "resultado" = "situacao") =>
  assinarEnvelope({ tipo, kid: terminal.chaveId, corpo: corpo as Record<string, unknown>, chavePrivada: privateKey });

test("situação assinada só vale para a empresa, o computador e a consulta corretos", () => {
  const aceita = conferirSituacao(assinar(situacao), terminal, esperado);
  assert.ok(aceita.ok && aceita.valor.producao.pendencia === "executando");
  // O terminal do Connector vem assinado; o banco é que confere a qual ponto de captura ele pertence.
  assert.equal(aceita.valor.terminalId, terminalId);
  for (const campo of ["empresaId", "dispositivoId", "nonce"] as const) {
    assert.deepEqual(conferirSituacao(assinar(situacao), terminal, { ...esperado, [campo]: "outro" }), { ok: false, motivo: campo });
  }
  assert.equal(conferirSituacao(assinar(situacao, "resultado"), terminal, esperado).ok, false);
  for (const corpo of [{ ...situacao, extra: 1 }, { ...situacao, producao: null }, { ...situacao, producao: { ...vazio, pendencia: "nova" } }, { ...situacao, terminalId: "1" }, { ...situacao, motorOcupado: null }, { ...situacao, desafio: "curto" }]) {
    assert.deepEqual(conferirSituacao(assinar(corpo), terminal, esperado), { ok: false, motivo: "conteudo" });
  }
});

test("o desafio da consulta vence e pertence a um usuário e a uma empresa", () => {
  const base = { segredo: "teste", usuarioId: terminalId, empresaId, agora: 1_800_000_000_000 };
  const desafio = criarDesafioConsulta(base);
  assert.match(desafio, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(desafio, criarDesafioConsulta(base));
  assert.equal(desafioConsultaValido(desafio, base), true);
  for (const troca of [{ agora: base.agora + 60_000 }, { agora: base.agora - 1 }, { usuarioId: empresaId }, { empresaId: terminalId }, { segredo: "outro" }, { segredo: "" }]) {
    assert.equal(desafioConsultaValido(desafio, { ...base, ...troca }), false, JSON.stringify(troca));
  }
  assert.equal(desafioConsultaValido(nonce, base), false);
});

test("toda rota do TEF na nuvem passa pelo controle de acesso e nenhuma recebe a empresa do navegador", () => {
  for (const rota of ["situacao", "ordem", "resultado", "pagamentos", "configuracao"]) {
    const codigo = fonte(`app/api/pdv/tef/nuvem/${rota}/route.ts`);
    const metodos = codigo.match(/export async function (GET|POST|PUT|DELETE)\(/g) ?? [];
    assert.equal(codigo.match(/await acessoNuvem\(/g)?.length, metodos.length);
    assert.doesNotMatch(codigo, /empresaId|empresa_id/);
  }
});
