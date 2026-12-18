import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { avaliarPagamentosFiscaisTef, detalhePagamentoGeranet } from "@/lib/fiscal/tef/dados-fiscais-cartao";
import { validarPagamentosEletronicosParaEmissao } from "@/lib/fiscal/validar-pagamentos-eletronicos";

import { dadosFiscaisDoMotor, pagamentoParcelado, recebedorFiscal } from "./fiscal-motor";

test("dados fiscais do motor não usam rede, PAN nem comprovante", () => {
  const fiscal = dadosFiscaisDoMotor({
    autorizacao: "A1B2C3",
    bandeiraNome: "Visa Electron",
    rede: "CIELO",
    instituicao: "PRODUTO",
    cnpjCredenciadora: null,
    cnpjRecebedor: null,
    comprovante: "VIA DO CLIENTE",
  });
  assert.ok(fiscal);
  assert.equal(fiscal.autorizacao, "A1B2C3");
  assert.equal(fiscal.bandeiraNome, "Visa Electron");
  assert.equal(fiscal.cnpjCredenciadora, "01027058000191");
  assert.equal(fiscal.cnpjRecebedor, null);
  assert.equal(Object.hasOwn(fiscal, "comprovante"), false);
  assert.equal(recebedorFiscal(fiscal, "11.222.333/0001-81"), "11222333000181");

  const redeComoBandeira = dadosFiscaisDoMotor({
    autorizacao: "4111111111111111",
    bandeiraNome: "CIELO",
    rede: "CIELO",
  });
  assert.equal(redeComoBandeira?.autorizacao ?? null, null);
  assert.equal(redeComoBandeira?.bandeiraNome ?? null, null);
});

test("transação completa libera a NFC-e e transação incompleta não reserva número", () => {
  const fiscal = dadosFiscaisDoMotor({
    autorizacao: "A1B2C3",
    bandeiraNome: "Maestro",
    rede: "CIELO",
    cnpjRecebedor: "11222333000181",
  });
  assert.ok(fiscal);
  const avaliacao = avaliarPagamentosFiscaisTef({
    pagamentos: [{
      forma_pagamento_nome: "Cartão de Débito",
      codigo_fiscal: "04",
      valor: 1,
    }],
    operacoes: [{
      id: "op-1",
      modalidade: "debito",
      valorCentavos: 100,
      status: "confirmada",
      autorizacao: fiscal.autorizacao,
      bandeiraNome: fiscal.bandeiraNome,
      cnpjCredenciadora: fiscal.cnpjCredenciadora,
      cnpjRecebedor: recebedorFiscal(fiscal, null),
      instituicao: fiscal.instituicao,
      rede: fiscal.rede,
    }],
  });
  assert.equal(avaliacao.erro, null);
  assert.equal(
    validarPagamentosEletronicosParaEmissao({ modelo: "65", pagamentos: avaliacao.pagamentos }),
    null
  );
  const detalhe = detalhePagamentoGeranet(avaliacao.pagamentos[0], 1, "0");
  assert.equal(detalhe.tipoIntegracao, "1");
  assert.equal(detalhe.tipoBandeira, "02");
  assert.equal(detalhe.autorizacao, "A1B2C3");
  assert.notEqual(detalhe.cnpjCredenciadora, detalhe.cnpjReceb);

  const incompleta = avaliarPagamentosFiscaisTef({
    pagamentos: [{ forma_pagamento_nome: "Cartão de Débito", codigo_fiscal: "04", valor: 1 }],
    operacoes: [{
      id: "op-2",
      modalidade: "debito",
      valorCentavos: 100,
      status: "confirmada",
      autorizacao: null,
      bandeiraNome: null,
      cnpjCredenciadora: fiscal.cnpjCredenciadora,
      cnpjRecebedor: "11222333000181",
      instituicao: null,
      rede: "CIELO",
    }],
  });
  assert.match(incompleta.erro ?? "", /código de autorização/);
  assert.match(incompleta.erro ?? "", /bandeira do cartão/);
  assert.match(incompleta.erro ?? "", /Nenhuma nova cobrança foi feita/);
});

test("parcelas autorizadas aceitam só inteiro de 1 a 99", () => {
  const parcelas = (valor: unknown) => dadosFiscaisDoMotor({ autorizacao: "549888", parcelas: valor })?.parcelas;
  assert.equal(parcelas(99), 99);
  assert.equal(parcelas(1), 1);
  for (const invalido of [0, 100, 2.5, "3", null, undefined]) {
    assert.equal(parcelas(invalido), null);
  }
});

test("parcelas vão só para o pagamento da própria cobrança", () => {
  const cobranca = { valorCentavos: 7000, autorizacao: "549888" };
  const novo = { id: "a", valor: 70, autorizacao: null };
  assert.equal(pagamentoParcelado([novo, { id: "b", valor: 30, autorizacao: null }], cobranca), novo);
  const autorizado = { id: "c", valor: "70.00", autorizacao: "549888" };
  assert.equal(pagamentoParcelado([novo, autorizado], cobranca), autorizado);
  assert.equal(pagamentoParcelado([{ id: "d", valor: 70, autorizacao: "111111" }], cobranca), null);
  assert.equal(pagamentoParcelado([novo, { ...novo, id: "e" }], cobranca), null);
  assert.equal(pagamentoParcelado([{ id: "f", valor: 69.99, autorizacao: null }], cobranca), null);
});

test("parcelas são gravadas depois da venda e não passam pela RPC", () => {
  const persistencia = readFileSync("lib/pdv/tef/persistencia.ts", "utf8");
  const gravacao = persistencia.slice(persistencia.indexOf("async function registrarParcelasAutorizadas"), persistencia.indexOf("async function completarPagamentoFiscal"));
  assert.match(gravacao, /\.update\(\{ quantidade_parcelas: item\.fiscal\.parcelas \}\)\s*\.eq\("id", alvo\.id\)\s*\.eq\("empresa_id", empresaId\)\s*\.eq\("venda_id", vendaId\)/);
  assert.match(readFileSync("app/pdv/actions.ts", "utf8"), /quantidade_parcelas:\s*1,/);
});
