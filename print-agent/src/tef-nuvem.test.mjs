import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { criarExclusividadeMotor, precisaDaBiblioteca } from "./tef-exclusividade.mjs";
import { criarDesafios, envelopeDaResposta, exigeOrdemAssinada, prepararPedidoNuvem, PRAZO_DESAFIO_MS, respostaNuvem } from "./tef-nuvem.mjs";

const empresaId = "11111111-1111-4111-8111-111111111111";
const outraEmpresa = "22222222-2222-4222-8222-222222222222";
const dispositivoId = "33333333-3333-4333-8333-333333333333";
const codigo = "a".repeat(43);
const chaveId = "k".repeat(43);
const envelope = { versao: 1, tipo: "autorizacao", kid: "k", corpo: "Y29ycG8", assinatura: "x".repeat(86) };

function comRaiz(fn, { pareado = true } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "ultrapdv-nuvem-"));
  const raiz = path.join(base, "tef-empresas");
  fs.mkdirSync(raiz);
  if (pareado) {
    const pasta = path.join(base, "terminal-identidade", empresaId.replace(/-/g, ""));
    fs.mkdirSync(pasta, { recursive: true });
    fs.writeFileSync(path.join(pasta, `${chaveId}.json`), "{}");
  }
  try {
    fn(raiz);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
}

const contexto = (raiz, extra) => ({ raiz, dispositivoId, motorOcupado: false, desafios: criarDesafios(), ...extra });

test("computador sem pareamento não cria terminal; o pareado cria e mantém o mesmo", () => {
  const situacao = { comando: "nuvem_situacao", empresaId, codigo, chaveId };
  comRaiz((raiz) => {
    assert.equal(prepararPedidoNuvem(situacao, contexto(raiz)).resposta.codigo, "terminal_nao_pareado");
    assert.deepEqual(fs.readdirSync(raiz), []);
  }, { pareado: false });
  comRaiz((raiz) => {
    const { terminalId } = prepararPedidoNuvem(situacao, contexto(raiz)).pedido;
    assert.equal(prepararPedidoNuvem(situacao, contexto(raiz)).pedido.terminalId, terminalId);
  });
});

test("o navegador não escolhe terminal, dispositivo, pasta nem dados de cobrança", () => comRaiz((raiz) => {
  const { pedido } = prepararPedidoNuvem(
    { comando: "nuvem_situacao", empresaId, codigo, chaveId, terminalId: dispositivoId, dispositivoId: empresaId, raizJournals: "C:\\outra", valorCentavos: 100, chave: "x", desafio: codigo },
    contexto(raiz),
  );
  assert.deepEqual(Object.keys(pedido).sort(), ["chaveId", "codigo", "comando", "desafio", "dispositivoId", "empresaId", "motorOcupado", "raizIdentidade", "raizJournals", "terminalId"]);
  assert.equal(pedido.raizJournals, raiz);
  assert.equal(pedido.dispositivoId, dispositivoId);
  assert.notEqual(pedido.terminalId, dispositivoId);
  assert.notEqual(pedido.desafio, codigo);
}));

test("pedido malformado é recusado sem tocar no disco", () => comRaiz((raiz) => {
  for (const corpo of [
    null, { empresaId: "..", codigo, chaveId }, { empresaId, codigo: "curto", chaveId }, { empresaId, codigo: [codigo], chaveId },
    { empresaId, codigo, chaveId: "../fora" },
    { comando: "nuvem_executar", empresaId, codigo }, { comando: "nuvem_executar", empresaId, codigo, envelope: { ...envelope, versao: 2 } },
    { comando: "nuvem_resultado", empresaId, codigo, chaveId, ambiente: "teste", chave: "x" },
    { comando: "nuvem_resultado", empresaId, codigo, chaveId, ambiente: "homologacao", chave: "..\\x" },
  ]) {
    assert.equal(prepararPedidoNuvem({ comando: "nuvem_situacao", ...corpo }, contexto(raiz)).ok, false);
  }
  assert.equal(prepararPedidoNuvem({ comando: "nuvem_situacao", empresaId, codigo, chaveId }, contexto(raiz, { dispositivoId: "" })).ok, false);
  assert.deepEqual(fs.readdirSync(raiz), []);
}));

test("cada desafio vale uma vez, por dois minutos, para uma empresa", () => {
  let agora = 1000;
  const desafios = criarDesafios({ agora: () => agora });
  const primeiro = desafios.criar(empresaId);
  assert.equal(desafios.consumir(empresaId, primeiro), true);
  assert.equal(desafios.consumir(empresaId, primeiro), false);
  const alheio = desafios.criar(empresaId);
  assert.equal(desafios.consumir(outraEmpresa, alheio), false);
  assert.equal(desafios.consumir(empresaId, alheio), false, "apresentado à empresa errada, deixa de valer");
  const vencido = desafios.criar(empresaId);
  agora += PRAZO_DESAFIO_MS;
  assert.equal(desafios.consumir(empresaId, vencido), false);
  const [meu, outro] = [desafios.criar(empresaId), desafios.criar(outraEmpresa)];
  desafios.invalidar(empresaId);
  assert.equal(desafios.consumir(empresaId, meu), false);
  assert.equal(desafios.consumir(outraEmpresa, outro), true);
});

test("pedir o resultado invalida as ordens em aberto da empresa", () => comRaiz((raiz) => {
  const desafios = criarDesafios();
  const { desafio } = prepararPedidoNuvem({ comando: "nuvem_situacao", empresaId, codigo, chaveId }, contexto(raiz, { desafios })).pedido;
  assert.equal(prepararPedidoNuvem({ comando: "nuvem_resultado", empresaId, codigo, chaveId, ambiente: "homologacao", chave: `${empresaId}:pix:100` }, contexto(raiz, { desafios })).ok, true);
  assert.equal(prepararPedidoNuvem({ comando: "nuvem_executar", empresaId, codigo: desafio, envelope }, contexto(raiz, { desafios })).resposta.codigo, "desafio_invalido");
}));

test("no modo nuvem o caminho antigo não cobra, mas ainda recupera e consulta", () => comRaiz((raiz) => {
  assert.equal(exigeOrdemAssinada(raiz, empresaId, "vender"), false);
  const pasta = path.join(raiz, empresaId.replace(/-/g, ""));
  fs.mkdirSync(pasta);
  fs.writeFileSync(path.join(pasta, "modo-nuvem"), "1");
  for (const comando of ["vender", "cancelar", "administrar", "instalar", "configurar", "pinpad", "vincular"]) {
    assert.equal(exigeOrdemAssinada(raiz, empresaId.toUpperCase(), comando), true, comando);
    assert.equal(exigeOrdemAssinada(raiz, outraEmpresa, comando), false);
  }
  for (const comando of ["recuperar_interrupcao", "situacao", "pendencias", "comprovantes_cancelamento", "responder"]) {
    assert.equal(exigeOrdemAssinada(raiz, empresaId, comando), false, comando);
  }
}));

test("sem envelope completo a resposta é falha e nunca indica pagamento", () => {
  for (const bruto of [null, {}, { codigo: "situacao_assinada", pagamentoRecebido: true, envelope: { versao: 1 } }]) {
    const resposta = respostaNuvem(bruto);
    assert.equal(resposta.ok, false);
    assert.equal(resposta.pagamentoRecebido, false);
    assert.deepEqual(envelopeDaResposta(bruto), {});
  }
  assert.deepEqual(respostaNuvem({ codigo: "x", envelope: { ...envelope, extra: 1 } }).envelope, envelope);
});

test("só uma operação usa a maquininha; tela abandonada é encerrada e libera", async () => {
  const sessoes = new Map();
  let agora = 0;
  const exclusividade = criarExclusividadeMotor(sessoes, { agora: () => agora, encerramentoMs: 10 });
  assert.deepEqual(await Promise.all([exclusividade.reservar(), exclusividade.reservar()]), [true, false]);
  const escritas = [];
  const child = Object.assign(new EventEmitter(), { stdin: { write: (texto) => escritas.push(JSON.parse(texto)) }, kill() { this.morto = true; } });
  sessoes.set("s", { id: "s", exclusiva: true, capturaDesde: null, child });
  exclusividade.liberar();
  agora = 10 ** 9;
  assert.equal(await exclusividade.reservar(), false, "motor trabalhando nunca é interrompido");
  sessoes.get("s").capturaDesde = agora - 60_000;
  assert.equal(await exclusividade.reservar(), false, "operador ainda pode estar digitando");
  sessoes.get("s").capturaDesde = agora - 121_000;
  assert.equal(await exclusividade.reservar(), true);
  assert.deepEqual(escritas, [{ valor: "", cancelar: true }]);
  assert.equal(child.morto, true);
  assert.equal(sessoes.size, 0);
  assert.equal(precisaDaBiblioteca("comando_novo"), true);
  assert.equal(precisaDaBiblioteca("situacao"), false);
});
