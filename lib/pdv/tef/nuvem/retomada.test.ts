import assert from "node:assert/strict";
import test from "node:test";
import { lerRetomada } from "./retomada";

const item = { linhaId: "1", origem: "produto", produtoId: "p", codigo: "10", nome: "Capa", unidadeMedida: "UN", quantidade: 2, valorUnitarioCentavos: 1500 };
const venda = { versao: 1, itens: [item], clienteId: null, descontoCentavos: 0, catalogoPedidoId: null, pagamentos: [{ formaPagamentoId: "f", valorTexto: "30,00" }] };

test("o carrinho guardado volta igual e sem campos estranhos", () => {
  assert.deepEqual(lerRetomada({ ...venda, empresaId: "outra" }), venda);
  const avulso = { ...item, origem: "avulso", produtoId: null };
  assert.deepEqual(lerRetomada({ ...venda, itens: [avulso] })?.itens, [avulso]);
});

test("carrinho incompleto ou alterado não é montado na tela", () => {
  for (const valor of [
    null, undefined, "", [], { ...venda, versao: 2 }, { ...venda, itens: [] }, { ...venda, itens: [null] },
    { ...venda, itens: [{ ...item, quantidade: 0 }] }, { ...venda, itens: [{ ...item, quantidade: Number.NaN }] },
    { ...venda, itens: [{ ...item, valorUnitarioCentavos: 1.5 }] }, { ...venda, itens: [{ ...item, produtoId: null }] },
    { ...venda, descontoCentavos: -1 }, { ...venda, pagamentos: [null] }, { ...venda, pagamentos: [{ formaPagamentoId: "f" }] },
  ]) {
    assert.equal(lerRetomada(valor), null, JSON.stringify(valor));
  }
});
