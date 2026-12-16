import assert from "node:assert/strict";
import test, { after, beforeEach } from "node:test";
import { validarTefNaFinalizacao } from "./finalizacao";

const empresaId = "11111111-1111-4111-8111-111111111111";
const venda = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const origem = "http://127.0.0.1:18181";
const variaveis = { ...process.env };
const fetchOriginal = globalThis.fetch;
let consultasConnector = 0;

beforeEach(() => {
  consultasConnector = 0;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://banco.test";
  process.env.SUPABASE_SECRET_KEY = "chave-de-teste";
  globalThis.fetch = (async (entrada: RequestInfo | URL) => {
    const url = String(entrada instanceof Request ? entrada.url : entrada);
    if (url.startsWith(origem)) {
      consultasConnector += 1;
      return Response.json({ codigo: "venda_confirmada" });
    }
    assert.ok(url.startsWith("http://banco.test/"), url);
    return Response.json([{ habilitado: true, ambiente: "producao", producao_autorizada: true }]);
  }) as typeof fetch;
});

after(() => {
  globalThis.fetch = fetchOriginal;
  process.env = variaveis;
});

const formas = [
  { id: "dinheiro", empresa_id: empresaId, codigo: "DINHEIRO", nome: "Dinheiro", tipo: "dinheiro", codigo_fiscal: "01" },
  { id: "fiado", empresa_id: empresaId, codigo: "FIADO", nome: "Crediário", tipo: "fiado", codigo_fiscal: "05", permite_fiado: true },
  { id: "pix", empresa_id: empresaId, codigo: "PIX", nome: "PIX", tipo: "pix", codigo_fiscal: "17" },
  { id: "credito", empresa_id: empresaId, codigo: "CREDITO", nome: "Cartão de crédito", tipo: "cartao", codigo_fiscal: "03" },
  { id: "debito", empresa_id: empresaId, codigo: "DEBITO", nome: "Cartão de débito", tipo: "cartao", codigo_fiscal: "04" },
  { id: "pix-maquininha", empresa_id: empresaId, codigo: "PIX_MAQUININHA", nome: "PIX Maquininha", tipo: "pix", codigo_fiscal: "17" },
  { id: "de-outra-empresa", empresa_id: "outra", codigo: "DINHEIRO", nome: "Dinheiro", tipo: "dinheiro", codigo_fiscal: "01" },
];

const pagamento = (motorChave: string | null, valorCentavos: number, formaPagamentoId = motorChave ? "credito" : "dinheiro") =>
  ({ formaPagamentoId, valorCentavos, motorChave });

const validar = (pagamentos: Parameters<typeof validarTefNaFinalizacao>[0]["pagamentos"], falhaFormas = false) =>
  validarTefNaFinalizacao({
    supabase: {
      from: (tabela) => {
        assert.equal(tabela, "formas_pagamento");
        return {
          select: () => ({
            eq: (campo: "empresa_id", empresa: string) => ({
              in: async (_: string, ids: string[]) => falhaFormas
                ? { data: null, error: { message: "falha" } }
                : { data: formas.filter((forma) => forma[campo] === empresa && ids.includes(forma.id)), error: null },
            }),
          }),
        };
      },
    },
    empresaId,
    usuarioId: empresaId,
    pagamentos,
    motorOrigem: origem,
    ambienteCobranca: "producao",
  });

test("a mesma cobrança TEF em dois pagamentos recusa a venda sem consultar o Connector", async () => {
  const chave = `${venda}:credito:5000`;
  for (const repetida of [chave, ` ${chave} `, chave.toUpperCase().replace("CREDITO", "credito")]) {
    const resultado = await validar([pagamento(chave, 5000), pagamento(null, 100), pagamento(repetida, 5000)]);
    assert.equal(resultado.ok, false, repetida);
    if (!resultado.ok) assert.match(resultado.erro, /mesma cobrança TEF/);
  }
  assert.equal(consultasConnector, 0);
});

test("uma cobrança TEF ou cobranças diferentes continuam aceitas", async () => {
  assert.equal((await validar([pagamento(`${venda}:credito:5000`, 5000), pagamento(null, 100)])).ok, true);
  assert.equal((await validar([pagamento(`${venda}:credito:5000`, 5000), pagamento(`${venda}:debito:5000`, 5000)])).ok, true);
  assert.ok(consultasConnector > 0);
});

test("cartão ou PIX de maquininha sem comprovação não acompanha uma cobrança TEF", async () => {
  const comprovado = pagamento(`${venda}:credito:5000`, 5000);
  for (const forma of ["credito", "debito", "pix-maquininha"]) {
    for (const extra of [{}, { cartaoManual: true }, { tefOperacaoId: venda }]) {
      const resultado = await validar([comprovado, { ...pagamento(null, 3000, forma), ...extra }]);
      assert.equal(resultado.ok, false, `${forma} ${JSON.stringify(extra)}`);
      if (!resultado.ok) assert.match(resultado.erro, /sem comprovação/);
    }
  }
  assert.equal(consultasConnector, 0);
});

test("dinheiro, fiado e PIX fora da maquininha continuam aceitos com uma cobrança TEF", async () => {
  for (const forma of ["dinheiro", "fiado", "pix"]) {
    const resultado = await validar([pagamento(`${venda}:credito:5000`, 5000), pagamento(null, 3000, forma)]);
    assert.equal(resultado.ok, true, forma);
  }
});

test("forma não identificada ou consulta com falha não registra a venda", async () => {
  const comprovado = pagamento(`${venda}:credito:5000`, 5000);
  for (const forma of ["inexistente", "de-outra-empresa"]) {
    assert.equal((await validar([comprovado, pagamento(null, 3000, forma)])).ok, false, forma);
  }
  assert.equal((await validar([comprovado, pagamento(null, 3000)], true)).ok, false);
});
