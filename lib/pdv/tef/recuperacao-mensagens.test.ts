import assert from "node:assert/strict";
import test from "node:test";
import { mensagemRecuperacao, recuperacaoLiberouTerminal } from "./recuperacao-mensagens";

test("as mensagens de recuperação não anunciam cobrança quando a biblioteca não autorizou", () => {
  assert.match(mensagemRecuperacao("recuperada_sem_cobranca"), /Não houve cobrança/);
  assert.match(mensagemRecuperacao("desfeita_energia"), /Terminal liberado/);
  assert.match(mensagemRecuperacao("resultado_desconhecido"), /Tentar recuperação novamente/);
  assert.equal(recuperacaoLiberouTerminal("resultado_desconhecido"), false);
  assert.equal(recuperacaoLiberouTerminal("recuperada_sem_cobranca"), true);
});
