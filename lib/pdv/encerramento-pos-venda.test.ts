import assert from "node:assert/strict";
import { test } from "node:test";

import {
  baixarEstoqueLocal,
  decidirEncerramentoPosVenda,
  decidirEnterPagamento,
  decidirTeclaResumoVenda,
  estadoDaImpressao,
  registrarPendenciaPosVenda,
  sugestoesDinheiroPdv,
} from "./encerramento-pos-venda";

const VENDA_IMPRESSA = {
  imprimirMarcado: true,
  bloqueioFinanceiro: false,
  fiscal: "sem_emissao",
  impressaoComercial: "aceita",
  impressaoTef: "nao_solicitada",
} as const;

const TECLA = {
  repetida: false,
  comModificador: false,
  focoEmBotao: false,
  leituraEmCurso: false,
  exigeAtencao: false,
  bloqueioFinanceiro: false,
} as const;

test("fecha sozinho quando o Connector aceitou o recibo", () => {
  assert.deepEqual(decidirEncerramentoPosVenda(VENDA_IMPRESSA), { acao: "fechar" });
});

test("espera a impressão e a NFC-e antes de fechar", () => {
  assert.equal(
    decidirEncerramentoPosVenda({ ...VENDA_IMPRESSA, impressaoComercial: "em_andamento" }).acao,
    "aguardar"
  );
  assert.equal(
    decidirEncerramentoPosVenda({ ...VENDA_IMPRESSA, impressaoTef: "em_andamento" }).acao,
    "aguardar"
  );
  assert.equal(
    decidirEncerramentoPosVenda({
      ...VENDA_IMPRESSA,
      fiscal: "emitindo",
      impressaoComercial: "nao_solicitada",
    }).acao,
    "aguardar"
  );
});

test("com Imprimir desligado o resumo fica, mesmo com as vias TEF impressas", () => {
  assert.equal(
    decidirEncerramentoPosVenda({
      ...VENDA_IMPRESSA,
      imprimirMarcado: false,
      impressaoComercial: "nao_solicitada",
      impressaoTef: "aceita",
    }).acao,
    "manter"
  );
});

test("falha do recibo ou das vias TEF mantém o resumo aberto", () => {
  for (const imprimirMarcado of [true, false]) {
    assert.equal(
      decidirEncerramentoPosVenda({ ...VENDA_IMPRESSA, imprimirMarcado, impressaoTef: "falhou" }).acao,
      "manter"
    );
  }
  assert.equal(
    decidirEncerramentoPosVenda({ ...VENDA_IMPRESSA, impressaoComercial: "falhou" }).acao,
    "manter"
  );
});

test("nada impresso, NFC-e pendente ou TEF sem confirmação não fecham", () => {
  for (const mudanca of [
    { impressaoComercial: "nao_impressa" },
    { impressaoComercial: "nao_solicitada" },
    { fiscal: "pendente" },
    { bloqueioFinanceiro: true },
  ] as const) {
    assert.equal(decidirEncerramentoPosVenda({ ...VENDA_IMPRESSA, ...mudanca }).acao, "manter");
  }
});

test("recibo suprimido na venda TEF fecha quando as vias saem", () => {
  assert.equal(
    decidirEncerramentoPosVenda({
      ...VENDA_IMPRESSA,
      impressaoComercial: "nao_solicitada",
      impressaoTef: "aceita",
    }).acao,
    "fechar"
  );
});

test("teclas do resumo iniciam outra venda sem mouse", () => {
  assert.equal(decidirTeclaResumoVenda({ ...TECLA, tecla: "Enter" }), "nova-venda");
  assert.equal(decidirTeclaResumoVenda({ ...TECLA, tecla: "F2" }), "nova-venda");
  assert.equal(decidirTeclaResumoVenda({ ...TECLA, tecla: "Escape" }), "nova-venda");
  assert.equal(decidirTeclaResumoVenda({ ...TECLA, tecla: "F9" }), "imprimir");
  assert.equal(decidirTeclaResumoVenda({ ...TECLA, tecla: "7" }), "nova-venda-digitando");
  assert.equal(
    decidirTeclaResumoVenda({ ...TECLA, tecla: "Enter", focoEmBotao: true }),
    "padrao"
  );
});

test("tecla presa e atalhos da venda anterior não agem por trás do resumo", () => {
  assert.equal(decidirTeclaResumoVenda({ ...TECLA, tecla: "F10", repetida: true }), "ignorar");
  assert.equal(decidirTeclaResumoVenda({ ...TECLA, tecla: "Enter", repetida: true }), "ignorar");
  for (const tecla of ["F3", "F4", "F5", "F10", "ArrowDown"]) {
    assert.equal(decidirTeclaResumoVenda({ ...TECLA, tecla }), "ignorar");
  }
});

test("leitura de código não esconde um aviso nem aperta botão", () => {
  const atencao = { ...TECLA, exigeAtencao: true };
  assert.equal(decidirTeclaResumoVenda({ ...atencao, tecla: "7" }), "ignorar");
  assert.equal(
    decidirTeclaResumoVenda({ ...atencao, tecla: "Enter", leituraEmCurso: true, focoEmBotao: true }),
    "ignorar"
  );
  assert.equal(decidirTeclaResumoVenda({ ...atencao, tecla: "F2" }), "nova-venda");
});

test("TEF sem confirmação não deixa começar outra venda por tecla nenhuma", () => {
  for (const tecla of ["Enter", "F2", "Escape", "7"]) {
    assert.equal(
      decidirTeclaResumoVenda({ ...TECLA, tecla, bloqueioFinanceiro: true }),
      "ignorar"
    );
  }
});

test("resultado da impressão vira estado sem confundir pulou com aceito", () => {
  assert.equal(estadoDaImpressao(null), "nao_solicitada");
  assert.equal(estadoDaImpressao({ ok: true }), "aceita");
  assert.equal(estadoDaImpressao({ ok: true, pulou: true }), "nao_impressa");
  assert.equal(estadoDaImpressao({ ok: false }), "falhou");
});

test("aviso atrasado fica preso à venda de origem, sem repetir", () => {
  const a = { vendaId: "a", numero: 1, texto: "Recibo não impresso." };
  const b = { vendaId: "b", numero: 2, texto: "Recibo não impresso." };
  let lista = registrarPendenciaPosVenda([], a);
  lista = registrarPendenciaPosVenda(lista, b);
  lista = registrarPendenciaPosVenda(lista, a);
  assert.deepEqual(lista, [b, a]);
});

test("baixa local soma o mesmo produto e ignora item avulso", () => {
  const produtos = [
    { id: "p1", estoqueDisponivel: 10 },
    { id: "p2", estoqueDisponivel: 3 },
  ];
  assert.deepEqual(
    baixarEstoqueLocal(produtos, [
      { produtoId: "p1", quantidade: 2 },
      { produtoId: "p1", quantidade: 1 },
      { produtoId: null, quantidade: 5 },
    ]),
    [
      { id: "p1", estoqueDisponivel: 7 },
      { id: "p2", estoqueDisponivel: 3 },
    ]
  );
  assert.equal(baixarEstoqueLocal(produtos, []), produtos);
});

test("sugestões de dinheiro são maiores que o total e sem repetição", () => {
  assert.deepEqual(sugestoesDinheiroPdv(3790), [4000, 5000, 10000, 20000]);
  assert.deepEqual(sugestoesDinheiroPdv(10000), [20000]);
  assert.deepEqual(sugestoesDinheiroPdv(0), []);
});

test("Enter conclui só com a conta fechada e nunca pelo leitor", () => {
  const base = { leituraScanner: false, restanteCentavos: 0, podeConcluir: true };
  assert.equal(decidirEnterPagamento(base), "concluir");
  assert.equal(decidirEnterPagamento({ ...base, restanteCentavos: 100 }), "proxima-forma");
  assert.equal(decidirEnterPagamento({ ...base, podeConcluir: false }), "ignorar");
  assert.equal(decidirEnterPagamento({ ...base, leituraScanner: true }), "ignorar");
});
