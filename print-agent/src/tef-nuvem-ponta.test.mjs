import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign, verify, createPublicKey } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import { criarServidor } from "./server.mjs";

/**
 * Connector e motor reais, com uma maquininha de mentira. Nada fala com a PayGo.
 * Compile antes: dotnet build UltraPDV.TEF/tests/UltraPDV.TEF.HostSimulado -c Release
 */
const compilado = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../UltraPDV.TEF/tests/UltraPDV.TEF.HostSimulado/bin/Release/net8.0");
const pular = process.platform !== "win32" || !fs.existsSync(path.join(compilado, "UltraPDV.TEF.HostSimulado.exe")) ? "motor simulado não compilado" : false;
const ORIGEM = "https://ultrapdv.app";
const dispositivoId = randomUUID();
const empresas = [randomUUID(), randomUUID()];
const servidorUltra = generateKeyPairSync("ec", { namedCurve: "P-256" });
const kidServidor = idDaChave(servidorUltra.publicKey);
const anteriores = {};
let base, raiz, conector, url;
const chaves = {};

function idDaChave(publica) {
  return createHash("sha256").update(publica.export({ type: "spki", format: "der" })).digest("base64url");
}

const mensagem = (tipo, kid, corpo) => Buffer.from(`ultrapdv-tef-nuvem-v1\n${tipo}\n${kid}\n${corpo}`);

function ordem(corpo, { privada = servidorUltra.privateKey, kid = kidServidor } = {}) {
  const texto = Buffer.from(JSON.stringify(corpo)).toString("base64url");
  return { versao: 1, tipo: "autorizacao", kid, corpo: texto, assinatura: sign("sha256", mensagem("autorizacao", kid, texto), { key: privada, dsaEncoding: "ieee-p1363" }).toString("base64url") };
}

function abrir(envelope, tipo, chave) {
  assert.equal(envelope.tipo, tipo);
  assert.equal(envelope.kid, chave.chaveId);
  assert.equal(verify("sha256", mensagem(tipo, envelope.kid, envelope.corpo), { key: createPublicKey({ key: Buffer.from(chave.publica, "base64"), type: "spki", format: "der" }), dsaEncoding: "ieee-p1363" }, Buffer.from(envelope.assinatura, "base64url")), true);
  return JSON.parse(Buffer.from(envelope.corpo, "base64url").toString("utf8"));
}

async function pedir(corpo) {
  const resposta = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Origin: ORIGEM }, body: JSON.stringify(corpo) });
  return resposta.json();
}

const aleatorio = () => randomBytes(32).toString("base64url");

async function situacao(empresaId) {
  const nonce = aleatorio();
  const resposta = await pedir({ comando: "nuvem_situacao", empresaId, codigo: nonce, chaveId: chaves[empresaId].chaveId });
  assert.equal(resposta.ok, true, JSON.stringify(resposta));
  const lida = abrir(resposta.envelope, "situacao", chaves[empresaId]);
  assert.equal(lida.nonce, nonce);
  return lida;
}

async function montar(empresaId, extra = {}) {
  const { terminalId, desafio } = await situacao(empresaId);
  const operacaoId = randomUUID();
  const comando = extra.comando ?? "vender";
  const venda = comando === "vender" || comando === "vincular";
  const corpo = {
    operacaoId, comando, empresaId, terminalId, dispositivoId, chaveId: chaves[empresaId].chaveId, ambiente: "homologacao",
    valorCentavos: venda ? 1234 : 0, modalidade: venda ? "credito" : null, parcelas: 1,
    chave: venda ? `${operacaoId}:credito:1234` : `${{ administrar: "adm", instalar: "ins", modo_local: "loc", pinpad: "pin" }[comando]}:${operacaoId}`,
    vendaId: null, cnpj: "", ponto: "", servidor: "", servidorValidado: false, desafio, ...extra,
  };
  return { corpo, pedido: { comando: "nuvem_executar", empresaId, codigo: desafio, envelope: ordem(corpo) } };
}

async function resultado(empresaId, chave, ambiente = "homologacao") {
  const nonce = aleatorio();
  const resposta = await pedir({ comando: "nuvem_resultado", empresaId, codigo: nonce, chaveId: chaves[empresaId].chaveId, ambiente, chave });
  if (!resposta.ok) return resposta;
  const lido = abrir(resposta.envelope, "resultado", chaves[empresaId]);
  assert.equal(lido.nonce, nonce);
  return lido;
}

function cobrancas(empresaId, producao = false) {
  const pasta = path.join(raiz, empresaId.replace(/-/g, ""));
  return fs.readdirSync(pasta).filter((nome) => /^[0-9a-f]{32}$/.test(nome)).flatMap((terminal) => {
    const arquivo = path.join(pasta, terminal, ...(producao ? ["producao"] : []), "Data", "autorizador.json");
    return fs.existsSync(arquivo) ? JSON.parse(fs.readFileSync(arquivo, "utf8")) : [];
  });
}

before(async () => {
  if (pular) return;
  base = fs.mkdtempSync(path.join(os.tmpdir(), "ultrapdv-ponta-"));
  raiz = path.join(base, "tef-empresas");
  const motor = path.join(base, "motor");
  fs.cpSync(compilado, motor, { recursive: true });
  fs.writeFileSync(path.join(motor, "chaves-servidor.json"), JSON.stringify(["homologacao"].map((ambiente) => ({
    kid: kidServidor, ambiente, chavePublica: servidorUltra.publicKey.export({ type: "spki", format: "der" }).toString("base64"),
  }))));
  for (const [nome, valor] of Object.entries({ ULTRAPDV_TEF_RAIZ: raiz, ULTRAPDV_TEF_HOST: path.join(motor, "UltraPDV.TEF.HostSimulado.exe"), ULTRAPDV_TEF_SIMULA: "aprova" })) {
    anteriores[nome] = process.env[nome];
    process.env[nome] = valor;
  }
  conector = criarServidor({ obterDispositivoId: async () => dispositivoId });
  await new Promise((pronto) => conector.listen(0, "127.0.0.1", pronto));
  url = `http://127.0.0.1:${conector.address().port}/tef/csharp`;
  for (const empresaId of empresas) {
    const resposta = await pedir({ comando: "terminal_parear", empresaId, codigo: aleatorio(), operacao: "parear:" });
    assert.equal(resposta.ok, true, JSON.stringify(resposta));
    chaves[empresaId] = { chaveId: resposta.envelope.kid, publica: resposta.chavePublica };
  }
});

after(() => {
  if (pular) return;
  conector?.close();
  for (const [nome, valor] of Object.entries(anteriores)) {
    if (valor === undefined) delete process.env[nome];
    else process.env[nome] = valor;
  }
  // As chaves criadas aqui saem do Windows pelo nome que o próprio teste gerou.
  for (const arquivo of fs.readdirSync(path.join(base, "terminal-identidade"), { recursive: true }).map(String).filter((nome) => nome.endsWith(".json"))) {
    const { nome, protecao } = JSON.parse(fs.readFileSync(path.join(base, "terminal-identidade", arquivo), "utf8"));
    const provedor = protecao === "tpm" ? "Microsoft Platform Crypto Provider" : "Microsoft Software Key Storage Provider";
    try {
      execFileSync("certutil", ["-user", "-csp", provedor, "-delkey", nome], { stdio: "ignore" });
    } catch {
      console.error(`chave de teste não removida: ${nome}`);
    }
  }
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 10 });
});

const [empresaA, empresaB] = empresas;
const simular = (roteiro) => { process.env.ULTRAPDV_TEF_SIMULA = roteiro; };

test("venda autorizada é paga uma vez e o resultado sai assinado pelo computador", { skip: pular }, async () => {
  simular("aprova");
  const { corpo, pedido } = await montar(empresaA);
  const resposta = await pedir(pedido);
  assert.equal(resposta.pagamentoRecebido, true, JSON.stringify(resposta));
  const lido = abrir(resposta.envelope, "resultado", chaves[empresaA]);
  assert.deepEqual([lido.situacao, lido.valorCentavos, lido.pagamentoRecebido, lido.confirmacaoChamada, lido.nonce], ["confirmada", 1234, true, true, corpo.desafio]);
  assert.equal(lido.fiscal.rede, "SIMULADO");
  // A mesma ordem apresentada de novo não chega à maquininha.
  assert.equal((await pedir(pedido)).codigo, "desafio_invalido");
  // Nova ordem para a mesma cobrança encontra o journal e não cobra.
  const { desafio } = await situacao(empresaA);
  const repetida = await pedir({ comando: "nuvem_executar", empresaId: empresaA, codigo: desafio, envelope: ordem({ ...corpo, desafio }) });
  assert.equal(repetida.codigo, "duplicada");
  assert.equal(abrir(repetida.envelope, "resultado", chaves[empresaA]).situacao, "confirmada");
  assert.equal(cobrancas(empresaA).length, 1);
  assert.equal(cobrancas(empresaA)[0].TipoCartao, "1", "a biblioteca recebe crédito no código dela");
  // No modo nuvem o caminho sem ordem deixa de cobrar.
  assert.equal((await pedir({ comando: "vender", empresaId: empresaA, chave: `${randomUUID()}:credito:100`, valorCentavos: 100, modalidade: "credito" })).codigo, "AUTORIZACAO_OBRIGATORIA");
});

test("ordem adulterada, de outra chave, de outro ambiente ou de outra empresa não cobra", { skip: pular }, async () => {
  simular("aprova");
  const antes = cobrancas(empresaA).length;
  const intruso = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const casos = {
    assinatura: ({ corpo, pedido }) => ({ ...pedido, envelope: { ...pedido.envelope, corpo: ordem({ ...corpo, valorCentavos: 1, chave: `${corpo.operacaoId}:credito:1` }).corpo } }),
    chave: ({ corpo, pedido }) => ({ ...pedido, envelope: ordem(corpo, { privada: intruso.privateKey, kid: idDaChave(intruso.publicKey) }) }),
    ambiente: ({ corpo, pedido }) => ({ ...pedido, envelope: ordem({ ...corpo, ambiente: "producao" }) }),
    empresaId: ({ corpo, pedido }) => ({ ...pedido, envelope: ordem({ ...corpo, empresaId: empresaB }) }),
    dispositivoId: ({ corpo, pedido }) => ({ ...pedido, envelope: ordem({ ...corpo, dispositivoId: randomUUID() }) }),
    desafio: ({ corpo, pedido }) => ({ ...pedido, envelope: ordem({ ...corpo, desafio: aleatorio() }) }),
  };
  for (const [motivo, alterar] of Object.entries(casos)) {
    const resposta = await pedir(alterar(await montar(empresaA)));
    assert.equal(resposta.codigo, "autorizacao_recusada", motivo);
    assert.match(resposta.erro, new RegExp(`\\(${motivo}\\)`));
    assert.equal(resposta.envelope, undefined);
  }
  assert.equal(cobrancas(empresaA).length, antes);
});

test("queda antes da aprovação: a recuperação libera e nada foi cobrado", { skip: pular }, async () => {
  simular("queda_antes");
  const { corpo, pedido } = await montar(empresaA);
  const antes = cobrancas(empresaA).filter((item) => item.Estado === "confirmada").length;
  assert.equal((await pedir(pedido)).pagamentoRecebido, false);
  assert.equal((await resultado(empresaA, corpo.chave)).situacao, "executando");
  simular("aprova");
  assert.equal((await pedir({ comando: "recuperar_interrupcao", empresaId: empresaA, ambiente: 1 })).codigo, "recuperada_sem_cobranca");
  assert.equal((await resultado(empresaA, corpo.chave)).situacao, "interrompida");
  assert.equal(cobrancas(empresaA).filter((item) => item.Estado === "confirmada").length, antes);
});

test("queda depois da aprovação: a transação é desfeita, nunca cobrada em dobro", { skip: pular }, async () => {
  simular("queda_depois");
  const { corpo, pedido } = await montar(empresaA);
  assert.equal((await pedir(pedido)).pagamentoRecebido, false);
  assert.equal(cobrancas(empresaA).at(-1).Estado, "autorizada");
  simular("aprova");
  // A próxima venda recupera a anterior antes de cobrar.
  const seguinte = await montar(empresaA);
  assert.equal((await pedir(seguinte.pedido)).pagamentoRecebido, true);
  const lido = await resultado(empresaA, corpo.chave);
  assert.equal(lido.pagamentoRecebido, false);
  assert.equal(lido.situacao, "interrompida");
  assert.deepEqual(cobrancas(empresaA).slice(-2).map((item) => item.Estado), ["desfeita", "confirmada"]);
});

test("ausência só é atestada com a maquininha livre e cancela a ordem em aberto", { skip: pular }, async () => {
  simular("aprova");
  const aberta = await montar(empresaA);
  assert.equal((await resultado(empresaA, aberta.corpo.chave)).situacao, "sem_journal");
  assert.equal((await pedir(aberta.pedido)).codigo, "desafio_invalido");
  simular("lento");
  const lenta = await montar(empresaA);
  const cobrando = pedir(lenta.pedido);
  await new Promise((pronto) => setTimeout(pronto, 1200));
  assert.equal((await resultado(empresaA, `${randomUUID()}:pix:100`)).codigo, "motor_ocupado");
  assert.equal((await cobrando).pagamentoRecebido, true);
});

test("três operações ao mesmo tempo, em duas empresas: uma cobra e as outras são recusadas", { skip: pular }, async () => {
  simular("lento");
  const pedidos = [await montar(empresaA), await montar(empresaB), await montar(empresaA)];
  const antes = cobrancas(empresaA).length;
  const respostas = await Promise.all(pedidos.map((item) => pedir(item.pedido)));
  assert.equal(respostas.filter((item) => item.pagamentoRecebido).length, 1);
  assert.equal(respostas.filter((item) => item.codigo === "motor_ocupado").length, 2);
  assert.equal(cobrancas(empresaA).length + cobrancas(empresaB).length, antes + 1);
  simular("aprova");
  const depois = await montar(empresaB);
  assert.equal((await pedir(depois.pedido)).pagamentoRecebido, true);
  assert.ok(cobrancas(empresaB).length >= 1);
  assert.equal((await resultado(empresaB, pedidos[0].corpo.chave)).situacao, "sem_journal", "uma empresa não enxerga o journal da outra");
});

test("recusa, pergunta ao operador, vínculo e volta ao modo local", { skip: pular }, async () => {
  simular("recusa");
  const recusada = await montar(empresaB);
  assert.equal(abrir((await pedir(recusada.pedido)).envelope, "resultado", chaves[empresaB]).situacao, "recusada");
  simular("pergunta");
  const venda = await montar(empresaB);
  const captura = await pedir(venda.pedido);
  assert.equal(captura.fase, "captura");
  assert.equal(captura.envelope, undefined);
  const paga = await pedir({ comando: "responder", sessao: captura.sessao, valor: "1" });
  assert.equal(abrir(paga.envelope, "resultado", chaves[empresaB]).situacao, "confirmada", JSON.stringify(paga));
  const { desafio } = await situacao(empresaB);
  const vendaId = randomUUID();
  const vinculo = { ...venda.corpo, comando: "vincular", vendaId, desafio };
  const vinculada = await pedir({ comando: "nuvem_executar", empresaId: empresaB, codigo: desafio, envelope: ordem(vinculo) });
  assert.equal(abrir(vinculada.envelope, "resultado", chaves[empresaB]).vendaId, vendaId);
  const administrar = await montar(empresaB, { comando: "pinpad" });
  const execucao = abrir((await pedir(administrar.pedido)).envelope, "execucao", chaves[empresaB]);
  assert.deepEqual([execucao.comando, execucao.codigo, execucao.operacaoId], ["pinpad", "pinpad_ok", administrar.corpo.operacaoId]);
  const local = await montar(empresaB, { comando: "modo_local" });
  assert.equal((await pedir(local.pedido)).codigo, "modo_local");
  assert.equal(fs.existsSync(path.join(raiz, empresaB.replace(/-/g, ""), "modo-nuvem")), false);
  assert.equal(fs.existsSync(path.join(raiz, empresaA.replace(/-/g, ""), "modo-nuvem")), true);
});
