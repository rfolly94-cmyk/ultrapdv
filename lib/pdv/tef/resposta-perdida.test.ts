import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { cobrarPeloMotorCsharp } from "./motor-csharp";
import { classificarFalhaConexao, respostaInconclusiva, respostaPerdida } from "./resposta-perdida";

const VENDA = "11111111-1111-4111-8111-111111111111:credito:1000";
const NEGA_COBRANCA = /Nenhuma cobrança foi iniciada|Nenhum pagamento foi recebido/i;

test("perder a resposta de uma operação financeira nunca nega a cobrança", () => {
  for (const comando of ["vender", "cancelar", "confirmar", "responder", "administrar", "recuperar_interrupcao"]) {
    const perdida = respostaPerdida({ comando, chave: VENDA, falha: "sem_resposta" });
    assert.equal(perdida.codigo, "resultado_desconhecido", comando);
    assert.doesNotMatch(perdida.erro, NEGA_COBRANCA, comando);
    assert.match(perdida.erro, /resultado financeiro/, comando);
  }
});

test("conexão recusada só nega a cobrança quando a operação ainda não tinha começado", () => {
  assert.equal(respostaPerdida({ comando: "vender", chave: VENDA, falha: "nao_conectou" }).codigo, "CONECTOR_INDISPONIVEL");
  assert.equal(respostaPerdida({ comando: "responder", chave: VENDA, falha: "nao_conectou" }).codigo, "resultado_desconhecido");
  assert.equal(respostaPerdida({ comando: "confirmar", chave: VENDA, falha: "nao_conectou" }).codigo, "resultado_desconhecido");
});

test("instalação e consulta perdidas não viram pendência financeira", () => {
  for (const [comando, chave] of [["instalar", ""], ["situacao", ""], ["responder", "11111111-1111-4111-8111-111111111111"], ["responder", "ins:1"]]) {
    const perdida = respostaPerdida({ comando, chave, falha: "sem_resposta" });
    assert.equal(perdida.codigo, "CONECTOR_SEM_RESPOSTA");
    assert.doesNotMatch(perdida.erro, NEGA_COBRANCA);
  }
});

test("só a recusa de conexão comprova que o pedido não saiu", () => {
  const recusada = Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
  const dupla = Object.assign(new TypeError("fetch failed"), { cause: { errors: [{ code: "ECONNREFUSED" }, { code: "ECONNREFUSED" }] } });
  const mista = Object.assign(new TypeError("fetch failed"), { cause: { errors: [{ code: "ECONNREFUSED" }, { code: "ECONNRESET" }] } });
  const caiu = Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
  assert.equal(classificarFalhaConexao(recusada), "nao_conectou");
  assert.equal(classificarFalhaConexao(dupla), "nao_conectou");
  assert.equal(classificarFalhaConexao(mista), "sem_resposta");
  assert.equal(classificarFalhaConexao(caiu), "sem_resposta");
  assert.equal(classificarFalhaConexao(new DOMException("tempo", "TimeoutError")), "sem_resposta");
});

test("corpo ausente e timeout do motor são inconclusivos", () => {
  assert.equal(respostaInconclusiva(null), true);
  assert.equal(respostaInconclusiva({ codigo: "MOTOR_TIMEOUT" }), true);
  assert.equal(respostaInconclusiva({ codigo: "transacao_recusada" }), false);
});

test("o navegador trata queda da conexão e corpo ilegível como resultado desconhecido", async (t) => {
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  for (const falso of [
    async () => { throw new DOMException("tempo", "TimeoutError"); },
    async () => new Response("<html>504</html>", { status: 504 }),
  ]) {
    globalThis.fetch = falso as typeof fetch;
    const resposta = await cobrarPeloMotorCsharp({ origem: "http://127.0.0.1:18181", comando: "vender", chave: VENDA, valorCentavos: 1000 });
    assert.equal(resposta.codigo, "resultado_desconhecido");
    assert.equal(resposta.pagamentoRecebido, false);
    assert.doesNotMatch(resposta.erro, NEGA_COBRANCA);
  }
});

test("as rotas do motor não negam a operação depois do envio", () => {
  const rota = readFileSync("app/api/pdv/tef/motor/route.ts", "utf8");
  const producao = readFileSync("app/api/pdv/tef/motor/producao/route.ts", "utf8");
  for (const fonte of [rota, producao]) {
    assert.match(fonte, /respostaPerdida\(/);
    assert.match(fonte, /respostaInconclusiva\(bruto\)/);
    assert.doesNotMatch(fonte, /O Connector não respondeu\. Nenhuma/);
  }
});
