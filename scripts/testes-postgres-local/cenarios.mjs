// Cenários de concorrência, duplicidade, isolamento, rastreabilidade e rollback
// da devolução de mercadoria e da NF-e complementar, contra o PostgreSQL local
// de regressão. Rode antes: node scripts/testes-postgres-local/preparar.mjs
// Cada cenário usa uma cópia limpa de ultrapdv_regressao_seed, apagada no fim.
//
//   node scripts/testes-postgres-local/cenarios.mjs            # todos
//   node scripts/testes-postgres-local/cenarios.mjs S11 S16    # só os indicados
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { H, ENV as env, bin, exigirBinarios, migrationsPosteriores } from "./preparar.mjs";

exigirBinarios();
const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, "../..");
const MODELO = "ultrapdv_regressao_seed";
const SOMENTE = process.argv.slice(2);

const A = "'e000000a-0000-4000-8000-00000000000a'";
const BE = "'e000000b-0000-4000-8000-00000000000b'";
const U1 = "'a0000000-0000-4000-8000-000000000001'";
const U2 = "'a0000000-0000-4000-8000-000000000002'";
const U3 = "'a0000000-0000-4000-8000-000000000003'";
const UB = "'b0000000-0000-4000-8000-000000000001'";
const P1 = "d000000a-0000-4000-8000-000000000001";
const P2 = "d000000a-0000-4000-8000-000000000002";
const CA = "'c000000a-0000-4000-8000-000000000001'";

function psql(db, sql, { delay = 0 } = {}) {
  return new Promise((resolve) => {
    setTimeout(() => {
      const t0 = Date.now();
      const p = spawn(bin("psql"), [...H, "-d", db, "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-f", "-"], { env });
      let out = "", err = "";
      p.stdout.on("data", (d) => (out += d));
      p.stderr.on("data", (d) => (err += d));
      p.on("close", (code) => resolve({ code, out: out.trim(), err: err.trim(), ms: Date.now() - t0 }));
      p.stdin.end(sql);
    }, delay);
  });
}
async function q(db, sql) {
  const r = await psql(db, sql);
  if (r.code !== 0) throw new Error(`SQL falhou: ${r.err}\n${sql}`);
  return r.out;
}
async function json(db, expr) {
  return JSON.parse(await q(db, `select (${expr})::text;`));
}
const foto = (db, emp = A) => json(db, `teste.foto(${emp})`);

let n = 0;
function novoBanco() {
  const db = `cen_${process.pid}_${++n}`;
  execFileSync(bin("createdb"), [...H, "-T", MODELO, db], { env });
  return db;
}
function dropBanco(db) {
  try { execFileSync(bin("dropdb"), [...H, "--if-exists", "--force", db], { env }); } catch {}
}

const resultados = [];
function confere(cenario, descricao, ok, detalhe = "") {
  resultados.push({ cenario, descricao, ok: !!ok, detalhe });
  console.log(`${ok ? "OK  " : "FALHOU"} [${cenario}] ${descricao}${!ok && detalhe ? ` -> ${detalhe}` : ""}`);
}
const msg = (r) => (r.err.match(/ERROR:\s+(.*)/) || [, r.err])[1] ?? "";
const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const uuid = () => crypto.randomUUID();

const itens = (...pares) => `'${JSON.stringify(pares.map(([p, qt]) => ({ produto_id: p, quantidade: qt })))}'`;
const pags = (...pares) => `'${JSON.stringify(pares)}'`;
const devItens = (...pares) => `'${JSON.stringify(pares)}'`;
async function abrirCaixa(db, u = U1) {
  return q(db, `select public.srv_abrir_caixa(${u}, 100, 'teste');`);
}
async function venda(db, itensSql, pagsSql, { u = U1, cliente = "null", troco = 0, pre = "" } = {}) {
  return q(db, `${pre} select teste.venda(${u}, ${A}, ${itensSql}, ${pagsSql}, ${cliente}, ${troco});`);
}
const devSql = (venda, chave, itensSql, { u = U1, destino = "DEVOLUCAO", devolver = true, rest = "[]", emp = A } = {}) =>
  `select teste.dev(${u}, ${emp}, '${venda}', '${chave}', ${itensSql}, '${destino}', ${devolver}, '${rest}');`;
const transacao = (corpo, sleep = 0) => `begin; ${corpo} ${sleep ? `select pg_sleep(${sleep});` : ""} commit;`;

async function cenario(nome, fn) {
  if (SOMENTE.length && !SOMENTE.includes(nome.split(" ")[0])) return;
  const db = novoBanco();
  try {
    await fn(db, nome);
  } catch (e) {
    confere(nome, "execução do cenário", false, e.message.slice(0, 500));
  } finally {
    dropBanco(db);
  }
}

// ---------------------------------------------------------------------------
await cenario("S1 parcial e total", async (db, c) => {
  await abrirCaixa(db);
  const f0 = await foto(db);
  const v = await venda(db, itens([P1, 3], [P2, 2]), pags(["DINHEIRO", 80]));
  const v2 = await venda(db, itens([P1, 1]), pags(["DINHEIRO", 10]));
  const fv = await foto(db);
  confere(c, "venda baixa o estoque (P1 96, P2 98) e lança R$ 90 no caixa",
    fv.estoque.P1 === 96 && fv.estoque.P2 === 98 && fv.caixa["1:venda"] === 90, JSON.stringify(fv));
  const k1 = uuid();
  const d1 = await psql(db, devSql(v, k1, devItens([P1, 1])));
  const r1 = JSON.parse(d1.out || "{}");
  confere(c, "devolução parcial (1 de 3) aceita, R$ 10", d1.code === 0 && r1.valor_total === 10 && r1.valor_restituicao === 10, d1.err);
  const f1 = await foto(db);
  confere(c, "parcial: estoque P1 +1, caixa -10, restituição registrada 10",
    f1.estoque.P1 === 97 && f1.caixa["1:estorno_venda"] === -10 && f1.restituicoes.registrada === 10 && f1.mov_estoque === fv.mov_estoque + 1, JSON.stringify(f1));
  const rep = await psql(db, devSql(v, k1, devItens([P1, 1])));
  const rr = JSON.parse(rep.out || "{}");
  const frep = await foto(db);
  confere(c, "repetir a mesma chave devolve o resultado gravado sem movimentar", rep.code === 0 && rr.reutilizada === true && igual(frep, f1), rep.err || rep.out);
  const outra = await psql(db, devSql(v2, k1, devItens([P1, 1])));
  confere(c, "mesma chave em outra venda é recusada", outra.code !== 0 && /outra venda/.test(msg(outra)), msg(outra));
  const d2 = await psql(db, devSql(v, uuid(), devItens([P1, 2], [P2, 2])));
  confere(c, "devolução do restante (total) aceita, R$ 70", d2.code === 0 && JSON.parse(d2.out).valor_total === 70, d2.err);
  const d3 = await psql(db, devSql(v, uuid(), devItens([P1, 1])));
  confere(c, "nova devolução além do vendido é recusada", d3.code !== 0 && /supera o saldo/.test(msg(d3)), msg(d3));
  const f2 = await foto(db);
  confere(c, "total: estoque igual ao anterior à venda (exceto venda 2), caixa -80, 2 devoluções",
    f2.estoque.P1 === f0.estoque.P1 - 1 && f2.estoque.P2 === f0.estoque.P2 && f2.caixa["1:estorno_venda"] === -80 &&
    f2.restituicoes.registrada === 80 && f2.devolucoes_merc === 2 && f2.devolucoes_merc_valor === 80, JSON.stringify(f2));
  const canc = await psql(db, `select public.srv_cancelar_venda_comercial(${U1}, ${A}, '${v}', 'cancelamento de teste', 'DEVOLUCAO', false);`);
  confere(c, "venda com devolução não pode ser cancelada", canc.code !== 0 && /devolu/.test(msg(canc)), msg(canc));
  const f3 = await foto(db);
  confere(c, "tentativa de cancelamento não muda nada", igual(f3, f2));
});

// ---------------------------------------------------------------------------
await cenario("S2 simultâneas mesma venda", async (db, c) => {
  await abrirCaixa(db);
  const v = await venda(db, itens([P1, 3]), pags(["DINHEIRO", 30]));
  const f0 = await foto(db);
  const [a, b] = await Promise.all([
    psql(db, transacao(devSql(v, uuid(), devItens([P1, 3])), 1.5)),
    psql(db, transacao(devSql(v, uuid(), devItens([P1, 3]))), { delay: 300 }),
  ]);
  const oks = [a, b].filter((r) => r.code === 0).length;
  confere(c, "duas devoluções totais simultâneas: só uma é aceita", oks === 1, `${msg(a)} | ${msg(b)}`);
  confere(c, "a segunda esperou a primeira terminar (trava)", b.ms > 1000, `segunda levou ${b.ms} ms`);
  confere(c, "a recusada informa o saldo esgotado", /supera o saldo/.test(msg(b)), msg(b));
  const f1 = await foto(db);
  confere(c, "estoque volta só 3 unidades e o caixa sai só R$ 30",
    f1.estoque.P1 === f0.estoque.P1 + 3 && f1.caixa["1:estorno_venda"] === -30 && f1.devolucoes_merc === 1, JSON.stringify(f1));
});

await cenario("S3 rajada de 10 devoluções", async (db, c) => {
  await abrirCaixa(db);
  const v = await venda(db, itens([P1, 3]), pags(["DINHEIRO", 30]));
  const f0 = await foto(db);
  const rs = await Promise.all(Array.from({ length: 10 }, () => psql(db, transacao(devSql(v, uuid(), devItens([P1, 1])), 0.2))));
  const oks = rs.filter((r) => r.code === 0).length;
  const erros = [...new Set(rs.filter((r) => r.code !== 0).map(msg))];
  confere(c, "10 pedidos de 1 unidade sobre 3 vendidas: exatamente 3 aceitos", oks === 3, `aceitos ${oks}; erros: ${erros.join(" / ")}`);
  confere(c, "nenhum impasse (deadlock) entre as sessões", !rs.some((r) => /deadlock/i.test(r.err)), erros.join(" / "));
  const f1 = await foto(db);
  confere(c, "estoque +3, caixa -30, 3 devoluções",
    f1.estoque.P1 === f0.estoque.P1 + 3 && f1.caixa["1:estorno_venda"] === -30 && f1.devolucoes_merc === 3, JSON.stringify(f1));
});

await cenario("S4 mesma chave simultânea", async (db, c) => {
  await abrirCaixa(db);
  const v = await venda(db, itens([P1, 3]), pags(["DINHEIRO", 30]));
  const f0 = await foto(db);
  const k = uuid();
  const [a, b] = await Promise.all([
    psql(db, transacao(devSql(v, k, devItens([P1, 1])), 1.5)),
    psql(db, transacao(devSql(v, k, devItens([P1, 1]))), { delay: 300 }),
  ]);
  const ra = JSON.parse(a.out || "{}"), rb = JSON.parse(b.out || "{}");
  confere(c, "dois envios com a mesma chave: ambos respondem com a mesma devolução",
    a.code === 0 && b.code === 0 && ra.devolucao_id === rb.devolucao_id && rb.reutilizada === true, `${a.err} ${b.err}`);
  const f1 = await foto(db);
  confere(c, "só uma devolução e um movimento", f1.devolucoes_merc === 1 && f1.estoque.P1 === f0.estoque.P1 + 1 && f1.caixa["1:estorno_venda"] === -10, JSON.stringify(f1));
});

// ---------------------------------------------------------------------------
await cenario("S5 devolução antes do cancelamento", async (db, c) => {
  await abrirCaixa(db);
  const v = await venda(db, itens([P1, 3]), pags(["DINHEIRO", 30]));
  const f0 = await foto(db);
  const [a, b] = await Promise.all([
    psql(db, transacao(devSql(v, uuid(), devItens([P1, 1])), 1.5)),
    psql(db, `select public.srv_cancelar_venda_comercial(${U1}, ${A}, '${v}', 'cancelamento simultâneo', 'DEVOLUCAO', true);`, { delay: 300 }),
  ]);
  confere(c, "devolução aceita; cancelamento simultâneo recusado", a.code === 0 && b.code !== 0, `${msg(a)} | ${msg(b)}`);
  confere(c, "o cancelamento esperou a devolução", b.ms > 1000, `${b.ms} ms`);
  const f1 = await foto(db);
  confere(c, "venda segue finalizada; estoque +1; caixa -10; nada do cancelamento",
    f1.vendas.finalizada === 1 && !f1.vendas.cancelada && f1.estoque.P1 === f0.estoque.P1 + 1 && f1.caixa["1:estorno_venda"] === -10, JSON.stringify(f1));
});

await cenario("S6 cancelamento antes da devolução", async (db, c) => {
  await abrirCaixa(db);
  const v = await venda(db, itens([P1, 3]), pags(["DINHEIRO", 30]));
  const f0 = await foto(db);
  const [a, b] = await Promise.all([
    psql(db, transacao(`select public.srv_cancelar_venda_comercial(${U1}, ${A}, '${v}', 'cancelamento simultâneo', 'DEVOLUCAO', true);`, 1.5)),
    psql(db, transacao(devSql(v, uuid(), devItens([P1, 1]))), { delay: 300 }),
  ]);
  confere(c, "cancelamento aceito; devolução simultânea recusada", a.code === 0 && b.code !== 0 && /finalizada/.test(msg(b)), `${msg(a)} | ${msg(b)}`);
  const f1 = await foto(db);
  confere(c, "estoque volta 3 (pelo cancelamento) e nenhuma devolução de mercadoria",
    f1.estoque.P1 === f0.estoque.P1 + 3 && f1.devolucoes_merc === 0 && f1.vendas.cancelada === 1, JSON.stringify(f1));
});

// ---------------------------------------------------------------------------
const edicao = (v, itemId, qtd, valor) =>
  `select public.srv_editar_venda_pdv(${U1}, ${A}, '${v}', null, 0, 0, '${JSON.stringify([{ venda_item_id: itemId, produto_id: P1, quantidade: qtd, valor_unitario: 10 }])}', '${JSON.stringify([{ forma_pagamento_id: "__F__", valor, quantidade_parcelas: 1, indicador_pagamento: "0" }])}'::jsonb);`;
async function edSql(db, v, qtd, valor) {
  const item = await q(db, `select teste.item('${v}', '${P1}');`);
  const forma = await q(db, `select teste.forma(${A}, 'DINHEIRO');`);
  return edicao(v, item, qtd, valor).replace("__F__", forma);
}
await cenario("S7 devolução antes da edição", async (db, c) => {
  await abrirCaixa(db);
  const v = await venda(db, itens([P1, 3]), pags(["DINHEIRO", 30]));
  const ed = await edSql(db, v, 2, 20);
  const f0 = await foto(db);
  const [a, b] = await Promise.all([
    psql(db, transacao(devSql(v, uuid(), devItens([P1, 1])), 1.5)),
    psql(db, ed, { delay: 300 }),
  ]);
  confere(c, "devolução aceita; edição simultânea recusada", a.code === 0 && b.code !== 0 && /editada|devolu/.test(msg(b)), `${msg(a)} | ${msg(b)}`);
  const f1 = await foto(db);
  confere(c, "estoque +1 e caixa -10, sem efeito da edição", f1.estoque.P1 === f0.estoque.P1 + 1 && f1.caixa["1:estorno_venda"] === -10 && !f1.caixa["1:ajuste_venda"], JSON.stringify(f1));
});

await cenario("S8 edição antes da devolução", async (db, c) => {
  await abrirCaixa(db);
  const v = await venda(db, itens([P1, 3]), pags(["DINHEIRO", 30]));
  const ed = await edSql(db, v, 2, 20);
  const itemAntigo = await q(db, `select teste.item('${v}', '${P1}');`);
  const [a, b] = await Promise.all([
    psql(db, transacao(ed, 1.5)),
    psql(db, transacao(devSql(v, uuid(), devItens([itemAntigo, 3]))), { delay: 300 }),
  ]);
  confere(c, "edição aceita; devolução pelo item antigo recusada", a.code === 0 && b.code !== 0, `${msg(a)} | ${msg(b)}`);
  const f1 = await foto(db);
  confere(c, "estoque reflete só a edição (100 - 2) e não há devolução", f1.estoque.P1 === 98 && f1.devolucoes_merc === 0, JSON.stringify(f1));
  const d = await psql(db, devSql(v, uuid(), devItens([P1, 3])));
  confere(c, "depois da edição, devolver 3 de 2 é recusado", d.code !== 0 && /supera o saldo/.test(msg(d)), msg(d));
  const d2 = await psql(db, devSql(v, uuid(), devItens([P1, 2])));
  confere(c, "depois da edição, devolver as 2 restantes é aceito", d2.code === 0, msg(d2));
  const f2 = await foto(db);
  confere(c, "estoque volta a 100", f2.estoque.P1 === 100, JSON.stringify(f2));
});

// ---------------------------------------------------------------------------
const receber = (valor) =>
  `select public.srv_receber_carteira_com_caixa(${U1}, ${A}, ${CA}, teste.forma(${A}, 'DINHEIRO'), 'TOTAL', ${valor}, '[]', 'recebimento de teste', gen_random_uuid());`;
await cenario("S9 recebimento de fiado antes da devolução", async (db, c) => {
  await abrirCaixa(db);
  const v = await venda(db, itens([P1, 3]), pags(["FIADO", 30]), { cliente: CA });
  const f0 = await foto(db);
  confere(c, "venda fiado cria R$ 30 em aberto", f0.fiado_aberto === 30, JSON.stringify(f0));
  const [a, b] = await Promise.all([
    psql(db, transacao(receber(30), 1.5)),
    psql(db, transacao(devSql(v, uuid(), devItens([P1, 3]), { destino: "DEVOLUCAO" })), { delay: 300 }),
  ]);
  confere(c, "recebimento aceito; devolução em dinheiro de fiado recebido é recusada (não houve pagamento direto na venda)",
    a.code === 0 && b.code !== 0 && /cr[eé]dito/i.test(msg(b)), `${msg(a)} | ${msg(b)}`);
  const d = await psql(db, devSql(v, uuid(), devItens([P1, 3]), { destino: "CREDITO", devolver: false }));
  const f1 = await foto(db);
  confere(c, "devolução como crédito: crédito R$ 30, fiado zerado, caixa +30 pelo recebimento",
    d.code === 0 && f1.creditos === 30 && f1.fiado_aberto === 0 && f1.caixa["1:recebimento_carteira"] === 30 && f1.estoque.P1 === f0.estoque.P1 + 3, `${msg(d)} ${JSON.stringify(f1)}`);
});

await cenario("S10 devolução antes do recebimento de fiado", async (db, c) => {
  await abrirCaixa(db);
  const v = await venda(db, itens([P1, 3]), pags(["FIADO", 30]), { cliente: CA });
  const [a, b] = await Promise.all([
    psql(db, transacao(devSql(v, uuid(), devItens([P1, 1]), { destino: "CREDITO", devolver: false }), 1.5)),
    psql(db, transacao(receber(30)), { delay: 300 }),
  ]);
  const ra = JSON.parse(a.out || "{}");
  confere(c, "devolução de 1 abate R$ 10 do fiado, sem crédito", a.code === 0 && ra.valor_abatido_carteira === 10 && ra.valor_credito === 0, a.err || a.out);
  const f1 = await foto(db);
  confere(c, "recebimento simultâneo do total: recusado ou limitado ao saldo de R$ 20, nunca R$ 30",
    (b.code !== 0 && !f1.caixa["1:recebimento_carteira"]) || (b.code === 0 && f1.caixa["1:recebimento_carteira"] === 20), `${msg(b)} ${JSON.stringify(f1)}`);
  confere(c, "fiado em aberto + recebido + abatido = R$ 30", f1.fiado_aberto + (f1.caixa["1:recebimento_carteira"] ?? 0) + 10 === 30 && f1.saldo_clientes === f1.fiado_aberto, JSON.stringify(f1));
  const d = await psql(db, devSql(v, uuid(), devItens([P1, 2]), { destino: "CREDITO", devolver: false }));
  const f2 = await foto(db);
  confere(c, "devolver o resto depois do recebimento vira crédito do que foi pago", d.code === 0 && f2.fiado_aberto === 0 && f2.creditos === (f1.caixa["1:recebimento_carteira"] ?? 0), `${msg(d)} ${JSON.stringify(f2)}`);
});

// ---------------------------------------------------------------------------
await cenario("S11 caixas independentes", async (db, c) => {
  const T1 = uuid(), T2 = uuid(), T3 = uuid(), S1 = uuid(), S2 = uuid(), S3 = uuid(), K1 = uuid(), K2 = uuid(), K3 = uuid();
  await q(db, `insert into public.caixa_configuracoes(empresa_id, controle_caixa_ativo, caixa_por_terminal) values (${A}, true, true);
    select teste.criar_terminal(${A}, '${T1}', 1, ${U2}, '${S1}', '${K1}');
    select teste.criar_terminal(${A}, '${T2}', 2, ${U3}, '${S2}', '${K2}');
    select teste.criar_terminal(${A}, '${T3}', 3, ${U1}, '${S3}', '${K3}');`);
  const t1 = `select teste.terminal('${T1}', '${S1}', '${K1}');`;
  const t2 = `select teste.terminal('${T2}', '${S2}', '${K2}');`;
  const t3 = `select teste.terminal('${T3}', '${S3}', '${K3}');`;
  await q(db, `select teste.terminal_abrir('${T1}', '${S1}', '${K1}', ${U2}); select public.srv_abrir_caixa(${U2}, 100, 'T1');`);
  await q(db, `select teste.terminal_abrir('${T2}', '${S2}', '${K2}', ${U3}); select public.srv_abrir_caixa(${U3}, 50, 'T2');`);
  const v1 = await venda(db, itens([P1, 3]), pags(["DINHEIRO", 30]), { u: U2, pre: t1 });
  const v2 = await venda(db, itens([P2, 2]), pags(["DINHEIRO", 50]), { u: U3, pre: t2 });
  const f0 = await foto(db);
  confere(c, "cada terminal tem o próprio caixa com a própria venda", f0.caixa["1:venda"] === 30 && f0.caixa["2:venda"] === 50, JSON.stringify(f0.caixa));
  const [a, b] = await Promise.all([
    psql(db, transacao(`${t1} ${devSql(v1, uuid(), devItens([P1, 1]), { u: U2 })}`, 1)),
    psql(db, transacao(`${t2} ${devSql(v2, uuid(), devItens([P2, 1]), { u: U3 })}`, 1)),
  ]);
  confere(c, "devoluções simultâneas em caixas diferentes: ambas aceitas", a.code === 0 && b.code === 0, `${msg(a)} | ${msg(b)}`);
  const f1 = await foto(db);
  confere(c, "o dinheiro sai de cada caixa certo (caixa 1 -10, caixa 2 -25)", f1.caixa["1:estorno_venda"] === -10 && f1.caixa["2:estorno_venda"] === -25, JSON.stringify(f1.caixa));
  const kCruz = uuid();
  const cruz = await psql(db, `${t2} ${devSql(v1, kCruz, devItens([P1, 1]), { u: U3 })}`);
  const f2 = await foto(db);
  const rastro = JSON.parse(await q(db, `select jsonb_build_object(
      'criado_por', d.criado_por, 'terminal', d.terminal_id, 'caixa_terminal', c.terminal_id, 'caixa_operador', c.usuario_abertura_id,
      'venda', d.venda_id, 'venda_numero', d.venda_numero, 'valor', d.valor_total,
      'mov_usuario', m.usuario_id, 'mov_caixa', m.caixa_id, 'mov_venda', m.venda_id, 'mov_venda_numero', m.venda_numero, 'mov_saida', m.saida,
      'mov_original_caixa', (select mo.caixa_id from public.caixa_movimentacoes mo where mo.id = m.estorno_de_id),
      'restituicao_registrada_por', vd.registrado_por, 'restituicao_criada_por', vd.criado_por,
      'estoque_usuario', em.usuario_id, 'estoque_qtd', em.quantidade)::text
    from public.vendas_devolucoes_mercadoria d
    join public.caixas c on c.id = d.caixa_id
    join public.vendas_devolucoes vd on vd.devolucao_mercadoria_id = d.id
    join public.caixa_movimentacoes m on m.id = vd.movimento_id
    join public.vendas_devolucoes_mercadoria_itens di on di.devolucao_id = d.id
    join public.estoque_movimentacoes em on em.id = di.estoque_movimentacao_id
    where d.idempotency_key = '${kCruz}';`));
  const caixa1 = await q(db, `select id from public.caixas where terminal_id='${T1}';`);
  const u3 = U3.replace(/'/g, ""), u2 = U2.replace(/'/g, "");
  confere(c, "rastreio: devolução guarda operador (3), terminal 2 e o caixa do terminal 2",
    rastro.criado_por === u3 && rastro.terminal === T2 && rastro.caixa_terminal === T2 && rastro.caixa_operador === u3, JSON.stringify(rastro));
  confere(c, "rastreio: lançamento no caixa 2 com operador, valor e a venda original (id e número)",
    rastro.mov_usuario === u3 && rastro.mov_saida === 10 && rastro.mov_venda === v1 && rastro.mov_venda_numero === rastro.venda_numero && rastro.valor === 10, JSON.stringify(rastro));
  confere(c, "rastreio: o lançamento aponta o recebimento original, que ficou no caixa 1",
    rastro.mov_original_caixa === caixa1 && rastro.mov_caixa !== caixa1, JSON.stringify(rastro));
  confere(c, "rastreio: restituição e estoque registrados em nome do operador 3",
    rastro.restituicao_registrada_por === u3 && rastro.restituicao_criada_por === u3 && rastro.estoque_usuario === u3 && rastro.estoque_qtd === 1, JSON.stringify(rastro));
  const vendaOrig = await q(db, `select (select count(*) from public.caixa_movimentacoes m join public.caixas c on c.id=m.caixa_id where m.venda_id='${v1}' and m.tipo='venda' and c.terminal_id='${T1}' and m.usuario_id='${u2}')`);
  confere(c, "rastreio: a venda original continua no caixa 1 em nome do operador 2", vendaOrig === "1", vendaOrig);
  confere(c, "operador do terminal 2 devolvendo venda do terminal 1: dinheiro sai do caixa dele (2), o caixa 1 não muda",
    cruz.code === 0 && f2.caixa["1:estorno_venda"] === -10 && f2.caixa["2:estorno_venda"] === -35, `${msg(cruz)} ${JSON.stringify(f2.caixa)}`);
  const semCaixa = await psql(db, `${t3} ${devSql(v1, uuid(), devItens([P1, 1]), { u: U1 })}`);
  const f3 = await foto(db);
  confere(c, "terminal sem caixa aberto: entrega de dinheiro recusada e nada gravado", semCaixa.code !== 0 && /caixa aberto/.test(msg(semCaixa)) && igual(f3, f2), msg(semCaixa));
  const semTerminal = await psql(db, `select teste.sem_terminal(); ${devSql(v1, uuid(), devItens([P1, 1]), { u: U2 })}`);
  confere(c, "sem a prova do terminal a devolução é recusada", semTerminal.code !== 0 && /computador/.test(msg(semTerminal)), msg(semTerminal));
  const alheio = await psql(db, `${t1} ${devSql(v1, uuid(), devItens([P1, 1]), { u: U3 })}`);
  confere(c, "usuário usando a credencial de terminal de outro operador é recusado", alheio.code !== 0, msg(alheio));
  const nonce = await q(db, `select teste.nonce();`);
  const hdr = `select set_config('request.headers', '{"x-ultrapdv-operacao":"${K1}:${nonce}","x-ultrapdv-terminal":"${T1}:${S1}"}', false);`;
  const kSem = uuid();
  const ok1 = await psql(db, `${hdr} ${devSql(v1, kSem, devItens([P1, 1]), { u: U2, devolver: false })}`);
  const semDinheiro = await q(db, `select coalesce(terminal_id::text,'-')||'|'||coalesce(caixa_id::text,'-')||'|'||criado_por from public.vendas_devolucoes_mercadoria where idempotency_key='${kSem}';`);
  confere(c, "rastreio: devolução sem entrega de dinheiro ainda guarda terminal e operador (sem caixa)", semDinheiro === `${T1}|-|${u2}`, semDinheiro);
  const rep = await psql(db, `${hdr} ${devSql(v1, uuid(), devItens([P1, 1]), { u: U2, devolver: false })}`);
  confere(c, "a mesma assinatura de operação não serve duas vezes", ok1.code === 0 && rep.code !== 0, `${msg(ok1)} | ${msg(rep)}`);
  const f4 = await foto(db);
  confere(c, "ao final: estoque P1 = 97 + 3 devolvidas (100) e P2 = 99", f4.estoque.P1 === 100 && f4.estoque.P2 === 99, JSON.stringify(f4.estoque));
});

// ---------------------------------------------------------------------------
await cenario("S12 isolamento e permissões", async (db, c) => {
  await abrirCaixa(db);
  const v = await venda(db, itens([P1, 3]), pags(["DINHEIRO", 30]));
  const vOutra = await venda(db, itens([P2, 1]), pags(["DINHEIRO", 25]));
  await q(db, devSql(v, uuid(), devItens([P1, 1])));
  const fa = await foto(db), fb = await foto(db, BE);
  const x1 = await psql(db, devSql(v, uuid(), devItens([P1, 1]), { u: UB }));
  confere(c, "usuário da empresa B pedindo pela empresa A: recusado", x1.code !== 0 && /sess[aã]o n[aã]o confere/.test(msg(x1)), msg(x1));
  const x2 = await psql(db, devSql(v, uuid(), devItens([P1, 1]), { u: UB, emp: BE, devolver: false }));
  confere(c, "empresa B pedindo venda da empresa A: venda não encontrada", x2.code !== 0 && /n[aã]o encontrada/.test(msg(x2)), msg(x2));
  const itemOutra = await q(db, `select teste.item('${vOutra}', '${P2}');`);
  const x3 = await psql(db, devSql(v, uuid(), devItens([itemOutra, 1])));
  confere(c, "item de outra venda: recusado", x3.code !== 0 && /n[aã]o pertence/.test(msg(x3)), msg(x3));
  const x4 = await psql(db, devSql(v, uuid(), devItens([P1, 0])));
  const x5 = await psql(db, devSql(v, uuid(), devItens([P1, -1])));
  confere(c, "quantidade zero ou negativa: recusada", x4.code !== 0 && x5.code !== 0, `${msg(x4)} | ${msg(x5)}`);
  const x6 = await psql(db, devSql(v, uuid(), devItens([P1, 1], [P1, 1])));
  confere(c, "mesmo item repetido no pedido: recusado", x6.code !== 0 && /mais de uma vez/.test(msg(x6)), msg(x6));
  const x7 = await psql(db, `select public.srv_registrar_devolucao_mercadoria(${U1}, ${A}, '${v}', null, '[]', 'motivo de teste', 'DEVOLUCAO', '[]', false);`);
  confere(c, "sem chave de idempotência: recusado", x7.code !== 0 && /idempot/.test(msg(x7)), msg(x7));
  const x8 = await psql(db, `select public.srv_registrar_devolucao_mercadoria(${U1}, ${A}, '${v}', gen_random_uuid(), '[]', 'ab', 'DEVOLUCAO', '[]', false);`);
  confere(c, "motivo curto: recusado", x8.code !== 0 && /motivo/.test(msg(x8)), msg(x8));
  await q(db, `update public.usuarios_empresas set ativo=false where usuario_id=${U2};`);
  const x9 = await psql(db, devSql(v, uuid(), devItens([P1, 1]), { u: U2 }));
  confere(c, "vínculo inativo com a empresa: recusado", x9.code !== 0, msg(x9));
  await q(db, `update public.usuarios set ativo=false where id=${U3};`);
  const x10 = await psql(db, devSql(v, uuid(), devItens([P1, 1]), { u: U3 }));
  confere(c, "usuário inativo: recusado", x10.code !== 0 && /autenticado/.test(msg(x10)), msg(x10));
  confere(c, "nenhuma tentativa recusada alterou as empresas A e B", igual(await foto(db), fa) && igual(await foto(db, BE), fb));

  for (const papel of ["anon", "authenticated"]) {
    const r = await psql(db, `set role ${papel}; select set_config('request.jwt.claim.sub', ${U1.replace(/'/g, "'")}, false); ${devSql(v, uuid(), devItens([P1, 1]))}`);
    confere(c, `papel ${papel} não executa a função de devolução (só o servidor)`, r.code !== 0 && /permission denied|permiss/.test(r.err), msg(r));
    for (const fn of ["vendas_devolucao_mercadoria_resumo_interno", "vendas_devolucao_pagamentos_disponiveis_interno", "vendas_possui_devolucao_mercadoria_interno"]) {
      const r2 = await psql(db, `set role ${papel}; select public.${fn}(${A}, '${v}');`);
      confere(c, `papel ${papel} não executa ${fn}`, r2.code !== 0 && /permission denied/.test(r2.err), msg(r2));
    }
  }
  const rls = async (u) => q(db, `begin; set local role authenticated; select set_config('request.jwt.claim.sub', '${u.replace(/'/g, "")}', true); select set_config('request.jwt.claims', '{"sub":"${u.replace(/'/g, "")}","role":"authenticated"}', true); select (select count(*) from public.vendas_devolucoes_mercadoria)||'/'||(select count(*) from public.vendas_devolucoes_mercadoria_itens); rollback;`);
  const vA = await rls(U1), vB = await rls(UB);
  confere(c, "RLS: usuário da empresa A vê a devolução da A", vA.split("\n").pop() === "1/1", vA);
  confere(c, "RLS: usuário da empresa B não vê nada da A", vB.split("\n").pop() === "0/0", vB);
  const w = await psql(db, `begin; set local role authenticated; select set_config('request.jwt.claim.sub', '${U1.replace(/'/g, "")}', true); insert into public.vendas_devolucoes_mercadoria(empresa_id, venda_id, idempotency_key, motivo, destino) values (${A}, '${v}', gen_random_uuid(), 'gravação direta', 'DEVOLUCAO'); commit;`);
  confere(c, "navegador não grava devolução direto na tabela", w.code !== 0, msg(w));
});

// ---------------------------------------------------------------------------
await cenario("S13 falhas e rollback", async (db, c) => {
  await abrirCaixa(db);
  const v = await venda(db, itens([P1, 3], [P2, 2]), pags(["DINHEIRO", 80]));
  const f0 = await foto(db);
  const conta = () => q(db, `select (select count(*) from public.vendas_devolucoes_mercadoria)||'/'||(select count(*) from public.vendas_devolucoes_mercadoria_itens)||'/'||(select count(*) from public.vendas_devolucoes)||'/'||(select count(*) from public.estoque_movimentacoes)||'/'||(select count(*) from public.caixa_movimentacoes)||'/'||(select count(*) from public.terminais_operacoes);`);
  const c0 = await conta();

  // a) estoque do segundo item some: o primeiro item não pode ficar devolvido
  await q(db, `alter table public.estoque_atual disable trigger user; create table teste.bkp as select * from public.estoque_atual where produto_id='${P2}'; delete from public.estoque_atual where produto_id='${P2}';`);
  const a = await psql(db, devSql(v, uuid(), devItens([P1, 1], [P2, 1])));
  await q(db, `insert into public.estoque_atual select * from teste.bkp; alter table public.estoque_atual enable trigger user;`);
  confere(c, "falha no 2º item (estoque ausente): erro e nenhum resto gravado", a.code !== 0 && igual(await foto(db), f0) && (await conta()) === c0, `${msg(a)}`);

  // b) falha forçada no último passo (lançamento da restituição)
  const trava = (tabela) => `create or replace function teste.falha() returns trigger language plpgsql as $$ begin raise exception 'falha simulada em %', tg_table_name; end $$;
    create trigger zz_falha before insert on public.${tabela} for each row execute function teste.falha();`;
  for (const tabela of ["vendas_devolucoes", "caixa_movimentacoes", "estoque_movimentacoes", "carteira_cliente_movimentacoes"]) {
    await q(db, trava(tabela));
    const r = await psql(db, devSql(v, uuid(), devItens([P1, 1], [P2, 1])));
    await q(db, `drop trigger zz_falha on public.${tabela};`);
    if (tabela === "carteira_cliente_movimentacoes") {
      confere(c, `venda sem fiado não toca a carteira (trava em ${tabela} não dispara)`, r.code === 0, msg(r));
      continue;
    }
    confere(c, `falha simulada ao gravar ${tabela}: rollback integral`, r.code !== 0 && /falha simulada/.test(msg(r)) && igual(await foto(db), f0) && (await conta()) === c0, msg(r));
  }
  const fApos = await foto(db);
  const cApos = await conta();

  // c) conexão derrubada antes do commit
  const k = uuid();
  const [lenta, kill] = await Promise.all([
    psql(db, `select set_config('application_name', 'devolucao_lenta', false); begin; ${devSql(v, k, devItens([P1, 1]))} select pg_sleep(5); commit;`),
    psql(db, `select pg_sleep(1.5); select pg_terminate_backend(pid) from pg_stat_activity where application_name='devolucao_lenta';`),
  ]);
  confere(c, "conexão derrubada no meio da transação: nada gravado", lenta.code !== 0 && kill.out.includes("t") && igual(await foto(db), fApos) && (await conta()) === cApos, lenta.err.slice(0, 200));
  const depois = await psql(db, devSql(v, k, devItens([P1, 1])));
  confere(c, "a mesma chave volta a funcionar depois da queda (não ficou presa)", depois.code === 0 && JSON.parse(depois.out).reutilizada === false, msg(depois));

  // d) divisão manual da restituição errada
  const pag = await q(db, `select id from public.vendas_pagamentos where venda_id='${v}' limit 1;`);
  const f1 = await foto(db);
  const r1 = await psql(db, devSql(v, uuid(), devItens([P1, 1]), { rest: JSON.stringify([{ pagamento_id: pag, valor: 5 }]) }));
  const r2 = await psql(db, devSql(v, uuid(), devItens([P1, 1]), { rest: JSON.stringify([{ pagamento_id: uuid(), valor: 10 }]) }));
  confere(c, "divisão da restituição com soma errada ou pagamento alheio: recusada sem gravar", r1.code !== 0 && r2.code !== 0 && igual(await foto(db), f1), `${msg(r1)} | ${msg(r2)}`);

  // e) crédito sem cliente identificado
  const r3 = await psql(db, devSql(v, uuid(), devItens([P1, 1]), { destino: "CREDITO", devolver: false }));
  confere(c, "crédito sem cliente identificado: recusado sem gravar", r3.code !== 0 && /cliente identificado/.test(msg(r3)) && igual(await foto(db), f1), msg(r3));
});

// ---------------------------------------------------------------------------
async function emissao(db, v, status, chave = null, modelo = "65", emp = A) {
  return q(db, `insert into public.fiscal_emissoes(empresa_id, modelo, serie, numero, ambiente, chave_idempotencia, origem_tipo, origem_id, codigo_numerico, status, chave_acesso, autorizada_at)
    values (${emp}, '${modelo}', 1, (select coalesce(max(numero),0)+1 from public.fiscal_emissoes), 2, gen_random_uuid(), 'venda', ${v ? `'${v}'` : "null"}, '12345678', '${status}', ${chave ? `'${chave}'` : "null"}, ${status === "autorizada" ? "now()" : "null"}) returning id;`);
}
const CHAVE = "35261211111111000191650010000000011123456780";
await cenario("S14 documento fiscal da venda", async (db, c) => {
  await abrirCaixa(db);
  for (const st of ["reservada", "enviando", "aguardando_reconciliacao", "aguardando_transmissao_contingencia", "transmitindo_contingencia"]) {
    const v = await venda(db, itens([P1, 1]), pags(["DINHEIRO", 10]));
    await emissao(db, v, st);
    const r = await psql(db, devSql(v, uuid(), devItens([P1, 1])));
    confere(c, `NFC-e em "${st}": devolução bloqueada`, r.code !== 0 && /processamento/.test(msg(r)), msg(r));
  }
  const v1 = await venda(db, itens([P1, 1]), pags(["DINHEIRO", 10]));
  await emissao(db, v1, "autorizada", null);
  const r1 = await psql(db, devSql(v1, uuid(), devItens([P1, 1])));
  confere(c, "nota autorizada sem chave de acesso: devolução bloqueada", r1.code !== 0 && /chave de acesso/.test(msg(r1)), msg(r1));
  const v2 = await venda(db, itens([P1, 2]), pags(["DINHEIRO", 20]));
  const e2 = await emissao(db, v2, "autorizada", CHAVE);
  const r2 = await psql(db, devSql(v2, uuid(), devItens([P1, 1])));
  const j2 = JSON.parse(r2.out || "{}");
  confere(c, "nota autorizada com chave: devolução aceita e fica pendente de NF-e de devolução", r2.code === 0 && j2.situacao_fiscal === "pendente", r2.out || msg(r2));
  const ref = await q(db, `select emissao_origem_id||'|'||chave_documento_origem from public.vendas_devolucoes_mercadoria where venda_id='${v2}';`);
  confere(c, "a devolução guarda a referência à nota original (id e chave)", ref === `${e2}|${CHAVE}`, ref);
  const v3 = await venda(db, itens([P1, 1]), pags(["DINHEIRO", 10]));
  await emissao(db, v3, "rejeitada");
  const r3 = await psql(db, devSql(v3, uuid(), devItens([P1, 1])));
  confere(c, "nota rejeitada não bloqueia e não é referência", r3.code === 0 && JSON.parse(r3.out).situacao_fiscal === "nao_exigida", r3.out || msg(r3));

  // NF-e de devolução: uma viva por devolução; cancelada libera outra; não movimenta estoque
  const dev = await q(db, `select id from public.vendas_devolucoes_mercadoria where venda_id='${v2}';`);
  const nova = (status = "rascunho") => `insert into public.fiscal_operacoes(empresa_id, tipo_operacao_interno, destinatario_tipo, destinatario_id, status, devolucao_mercadoria_id, emissao_origem_id, chave_documento_origem)
     values (${A}, 'devolucao_venda', 'cliente', ${CA}, '${status}', '${dev}', '${e2}', '${CHAVE}') returning id;`;
  const o1 = await psql(db, nova());
  const o2 = await psql(db, nova());
  confere(c, "NF-e de devolução: a segunda para a mesma devolução é recusada", o1.code === 0 && o2.code !== 0 && /duplicate key|duplicad/.test(o2.err), `${msg(o1)} | ${msg(o2)}`);
  const sit1 = await q(db, `select situacao_fiscal from public.vendas_devolucoes_mercadoria where id='${dev}';`);
  confere(c, "a devolução passa a 'em_emissao' quando a NF-e é criada", sit1 === "em_emissao", sit1);
  await q(db, `update public.fiscal_operacoes set status='cancelada' where id='${o1.out}';`);
  const sit2 = await q(db, `select situacao_fiscal from public.vendas_devolucoes_mercadoria where id='${dev}';`);
  const o3 = await psql(db, nova());
  confere(c, "cancelada a NF-e, a devolução volta a 'pendente' e outra pode ser criada", sit2 === "pendente" && o3.code === 0, `${sit2} ${msg(o3)}`);
  const est = await psql(db, `update public.fiscal_operacoes set saida_estoque_processada_at=now() where id='${o3.out}';`);
  confere(c, "NF-e de devolução não pode marcar saída de estoque", est.code !== 0, msg(est));
});

await cenario("S15 NF-e complementar duplicada", async (db, c) => {
  const eA = await emissao(db, null, "autorizada", CHAVE, "55");
  const eB = await emissao(db, null, "autorizada", CHAVE.replace("11111111", "22222222"), "55", BE);
  const comp = (emp, e, chave, status = "rascunho") => `insert into public.fiscal_operacoes(empresa_id, tipo_operacao_interno, destinatario_tipo, destinatario_id, status, emissao_origem_id, chave_documento_origem)
     values (${emp}, 'complementar', 'cliente', ${emp === A ? CA : "'c000000b-0000-4000-8000-000000000001'"}, '${status}', '${e}', '${chave}') returning id;`;
  const [a, b] = await Promise.all([
    psql(db, transacao(comp(A, eA, CHAVE), 1.5)),
    psql(db, transacao(comp(A, eA, CHAVE)), { delay: 300 }),
  ]);
  confere(c, "duas complementares simultâneas da mesma nota: só uma gravada", (a.code === 0) !== (b.code === 0) && /duplicate key/.test(a.err + b.err), `${msg(a)} | ${msg(b)}`);
  const id1 = (a.code === 0 ? a : b).out;
  for (const st of ["pronta_para_verificacao", "pronta_para_emissao", "enviando", "aguardando_reconciliacao"]) {
    await q(db, `update public.fiscal_operacoes set status='${st}' where id='${id1}';`);
    const r = await psql(db, comp(A, eA, CHAVE));
    confere(c, `com a complementar em "${st}", outra é recusada`, r.code !== 0, msg(r));
  }
  await q(db, `update public.fiscal_operacoes set status='autorizada' where id='${id1}';`);
  const r2 = await psql(db, comp(A, eA, CHAVE));
  confere(c, "depois de autorizada, uma nova complementar da mesma nota é aceita", r2.code === 0, msg(r2));
  const r3 = await psql(db, comp(A, eB, CHAVE.replace("11111111", "22222222")));
  confere(c, "complementar da empresa A sobre nota da empresa B: recusada", r3.code !== 0 && /origem/.test(msg(r3)), msg(r3));
  const r4 = await psql(db, comp(A, eA, "123"));
  confere(c, "complementar com chave da nota original divergente/inválida: recusada", r4.code !== 0, msg(r4));
  const r5 = await psql(db, `insert into public.fiscal_operacoes(empresa_id, tipo_operacao_interno, destinatario_tipo, destinatario_id, status) values (${A}, 'complementar', 'cliente', ${CA}, 'rascunho');`);
  confere(c, "complementar sem nota de origem: recusada", r5.code !== 0, msg(r5));
  const r6 = await psql(db, `update public.fiscal_operacoes set recebimento_processado_at=now() where id='${r2.out}';`);
  const r7 = await psql(db, `update public.fiscal_operacoes set saida_estoque_processada_at=now() where id='${r2.out}';`);
  confere(c, "complementar não pode marcar recebimento nem saída de estoque", r6.code !== 0 && r7.code !== 0, `${msg(r6)} | ${msg(r7)}`);
  const f = await foto(db);
  confere(c, "complementares não movimentaram estoque, caixa nem carteira", f.mov_estoque === 0 && igual(f.caixa, {}) && f.fiado_aberto === 0, JSON.stringify(f));
  await q(db, `update public.fiscal_operacoes set status='autorizada' where id='${r2.out}';`);
  const [x, y] = await Promise.all([
    psql(db, transacao(comp(BE, eB, CHAVE.replace("11111111", "22222222")), 1)),
    psql(db, transacao(comp(A, eA, CHAVE)), { delay: 200 }),
  ]);
  confere(c, "complementares de empresas diferentes não se bloqueiam", x.code === 0 && y.code === 0, `${msg(x)} | ${msg(y)}`);
});

// ---------------------------------------------------------------------------
const REVERTER = path.join(RAIZ, "sql", "reverter_devolucao_venda_mercadoria.sql");
const ESTRUTURA = fs.readFileSync(path.join(AQUI, "extrair-estrutura.sql"), "utf8");
async function estrutura(db) {
  const linhas = JSON.parse((await q(db, ESTRUTURA)).split("\n").find((l) => l.startsWith("[")) || "[]");
  return linhas.map((o) => `${o.k}|${o.n}|${o.d.replace(/\r/g, "")}`).sort();
}
await cenario("S16 reversão das migrations", async (db, c) => {
  await abrirCaixa(db);
  const v = await venda(db, itens([P1, 3]), pags(["DINHEIRO", 30]));
  await q(db, devSql(v, uuid(), devItens([P1, 1])));
  const f0 = await foto(db);
  const r = await psql(db, fs.readFileSync(REVERTER, "utf8"));
  confere(c, "com devolução registrada, a reversão para e nada muda", r.code !== 0 && /j[aá] foi usada/.test(msg(r)) && igual(await foto(db), f0), msg(r));
  const base = "ultrapdv_regressao_base";
  const rb = `${db}_rb`;
  execFileSync(bin("createdb"), [...H, "-T", base, rb], { env });
  try {
    const antes = await estrutura(rb);
    const migracao = fs.readFileSync(path.join(RAIZ, "supabase/migrations/20261230100000_devolucao_venda_mercadoria.sql"), "utf8");
    const [longa, presa] = await Promise.all([
      psql(rb, "begin; select count(*) from public.estoque_movimentacoes; select pg_sleep(8); commit;"),
      psql(rb, migracao, { delay: 500 }),
    ]);
    confere(c, "com transação longa na tabela de estoque, a migration desiste em ~5 s e nada muda",
      longa.code === 0 && presa.code !== 0 && /lock timeout/i.test(presa.err) && presa.ms < 7500 && igual(await estrutura(rb), antes), `${msg(presa)} (${presa.ms} ms)`);
    for (const m of migrationsPosteriores(JSON.parse(fs.readFileSync(path.join(AQUI, "estrutura-producao.json"), "utf8")).ultima_migration)) {
      await q(rb, fs.readFileSync(path.join(RAIZ, "supabase/migrations", m), "utf8"));
    }
    const depois = await estrutura(rb);
    const rv = await psql(rb, fs.readFileSync(REVERTER, "utf8"));
    const revertida = await estrutura(rb);
    const sa = new Set(antes), sr = new Set(revertida);
    const dif = [...antes.filter((x) => !sr.has(x)), ...revertida.filter((x) => !sa.has(x))];
    confere(c, "sem uso, a reversão roda e a estrutura volta idêntica à publicada", rv.code === 0 && dif.length === 0 && depois.length !== antes.length,
      `${msg(rv)} diferenças: ${dif.slice(0, 5).map((x) => x.slice(0, 100)).join(" / ")}`);
  } finally {
    dropBanco(rb);
  }
});

// ---------------------------------------------------------------------------
const ok = resultados.filter((r) => r.ok).length;
console.log(`\nTOTAL: ${ok}/${resultados.length} verificações aprovadas`);
const saida = path.join(AQUI, "resultados", "ultimo-resultado.json");
fs.writeFileSync(saida, JSON.stringify({ executado_em: new Date().toISOString(), aprovadas: ok, total: resultados.length, resultados }, null, 2) + "\n");
console.log(`Resultado gravado em ${path.relative(RAIZ, saida)}`);
process.exitCode = ok === resultados.length ? 0 : 1;
