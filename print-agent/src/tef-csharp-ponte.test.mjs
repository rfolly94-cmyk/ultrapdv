import assert from "node:assert/strict";
import test from "node:test";

import { continuarCaptura, dadosInstalacaoHomologacao, diretorioEmpresaTef, diretorioProducaoEmpresaTef, normalizarRespostaMotor, pedidoLocalDoMotor, respostaImediataDeInterrupcao } from "./tef-csharp-ponte.mjs";

test("vínculo de produção não autoriza nova venda", () => {
  const empresa = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  const terminal = "11111111-1111-4111-8111-111111111111";
  const vinculo = pedidoLocalDoMotor({
    comando: "vincular",
    ambiente: 0,
    finalidade: "vinculo_producao",
    empresaId: empresa,
    terminalId: terminal,
    chave: "11111111-1111-4111-8111-111111111111:debito:100",
  }, { raiz: "C:\\temp\\ultrapdv-tef" });
  assert.equal(vinculo.bloqueado, false);
  assert.equal(vinculo.pedido.autorizaVendaProducao, false);
  assert.match(vinculo.pedido.diretorio, /\\producao\\Data$/i);
  const venda = pedidoLocalDoMotor({ comando: "vender", ambiente: 0, empresaId: empresa, terminalId: terminal }, { raiz: "C:\\temp\\ultrapdv-tef" });
  assert.equal(venda.bloqueado, true);
});

test("simulação e produção não viram pagamento", () => {
  const simulada = normalizarRespostaMotor({
    tipo: "resultado",
    pagamentoRecebido: true,
    nativo: false,
    confirmada: true,
    codigo: "aprovada",
  });
  assert.equal(simulada.pagamentoRecebido, false);

  const producao = pedidoLocalDoMotor({ comando: "vender", ambiente: "producao", empresaId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa" }, { raiz: "C:\\temp\\ultrapdv-tef" });
  assert.equal(producao.bloqueado, true);
});

test("confirmação nativa libera o recebimento e o diretório fica por empresa", () => {
  const confirmada = normalizarRespostaMotor({
    tipo: "resultado",
    pagamentoRecebido: true,
    nativo: true,
    confirmada: true,
    codigo: "confirmada",
    chave: "venda-1",
  });
  assert.equal(confirmada.pagamentoRecebido, true);
  assert.equal(confirmada.ok, true);
  assert.equal(normalizarRespostaMotor({ vendaId: "22222222-2222-4222-8222-222222222222" }).vendaId, "22222222-2222-4222-8222-222222222222");
  assert.equal(normalizarRespostaMotor({ vendaId: "nao-e-venda" }).vendaId, null);

  const empresa = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  const terminal = "11111111-1111-1111-1111-111111111111";
  const caminhos = diretorioEmpresaTef("C:\\temp\\ultrapdv-tef-empresas", empresa, terminal);
  assert.match(caminhos.diretorio, /aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/);
  assert.match(caminhos.diretorio, /11111111111111111111111111111111/);
  assert.equal(caminhos.diretorio.includes("PGWebLib"), false);
});

test("captura não recebe pagamento e remove autorização do pedido", () => {
  const captura = normalizarRespostaMotor({
    tipo: "captura",
    pagamentoRecebido: true,
    nativo: true,
    confirmada: true,
    prompt: "Informe o ponto",
    opcoes: [{ texto: "Crédito", valor: "1" }],
  }, "sessao-1");
  assert.equal(captura.fase, "captura");
  assert.equal(captura.pagamentoRecebido, false);
  assert.equal(captura.sessao, "sessao-1");
  assert.equal(captura.opcoes[0].valor, "1");
  assert.equal(captura.qrcode, "");
  assert.equal(captura.captura, null);

  const mascarada = normalizarRespostaMotor({
    tipo: "captura",
    promptBiblioteca: "DATA",
    mascara: "@@/@@/@@",
    tiposEntrada: 1,
    validacaoDado: 5,
    oculto: true,
    valorInicial: "segredo",
  }, "sessao-mascara");
  assert.equal(mascarada.captura.mascara, "@@/@@/@@");
  assert.equal(mascarada.captura.valorInicial, "");
  assert.equal(mascarada.captura.promptBiblioteca, "DATA");
  assert.deepEqual(mascarada.captura.vendas, []);

  const comVenda = normalizarRespostaMotor({
    tipo: "captura",
    promptBiblioteca: "REF",
    tiposEntrada: 7,
    vendas: [{ chave: "venda-52", valorCentavos: 200, data: "18/11/2026", referencia: "00052", requisicao: "0000000010", texto: "18/11/2026 · R$ 2,00 · REF 00052" }],
  }, "sessao-venda");
  assert.equal(comVenda.captura.vendas[0].referencia, "00052");
  assert.equal(comVenda.captura.vendas[0].valorCentavos, 200);

  const comQr = normalizarRespostaMotor({
    tipo: "captura",
    tipoDado: 20,
    qrCode: "qr-teste-homologacao",
    prompt: "Mostre o QR no checkout",
  }, "sessao-qr");
  assert.equal(comQr.fase, "captura");
  assert.equal(comQr.pagamentoRecebido, false);
  assert.equal(comQr.qrcode, "qr-teste-homologacao");
  assert.equal(comQr.fiscal, null);

  const pedido = pedidoLocalDoMotor({
    comando: "status",
    autorizacao: "nao-enviar",
    ponto: "nao-enviar",
  }, { raiz: "C:\\temp\\ultrapdv-tef-empresas" });
  assert.equal(pedido.pedido.autorizacao, undefined);
  assert.equal(pedido.pedido.ponto, undefined);
});

test("menu administrativo de produção fica isolado e não autoriza venda", () => {
  const empresa = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  const terminal = "11111111-1111-1111-1111-111111111111";
  const raiz = "C:\\temp\\ultrapdv-tef-empresas";
  const bloqueado = pedidoLocalDoMotor({ comando: "administrar", ambiente: 0, empresaId: empresa, terminalId: terminal, chave: "adm:teste" }, { raiz });
  assert.equal(bloqueado.bloqueado, true);
  const pedido = pedidoLocalDoMotor({ comando: "administrar", ambiente: 0, finalidade: "administracao_producao", empresaId: empresa, terminalId: terminal, chave: "adm:teste", operacaoNativa: "PWOPER_ADMIN", ponto: "segredo", autorizaVendaProducao: true }, { raiz });
  assert.equal(pedido.bloqueado, false);
  assert.equal(pedido.pedido.comando, "administrar");
  assert.equal(pedido.pedido.operacaoNativa, "PWOPER_ADMIN");
  assert.equal(pedido.pedido.ambiente, 0);
  assert.equal(pedido.pedido.autorizaVendaProducao, false);
  assert.equal(pedido.pedido.ponto, "");
  assert.match(pedido.pedido.diretorio, /\\producao\\Data$/);
  const troca = pedidoLocalDoMotor({ comando: "administrar", ambiente: 0, finalidade: "administracao_producao", empresaId: empresa, terminalId: terminal, chave: "adm:teste", operacaoNativa: "PWOPER_SALE" }, { raiz });
  assert.equal(troca.bloqueado, true);
  const homologacao = pedidoLocalDoMotor({ comando: "administrar", empresaId: empresa, terminalId: terminal, chave: "adm:teste" }, { raiz });
  assert.equal(homologacao.bloqueado, false);
  assert.equal(homologacao.pedido.ambiente, 1);
  assert.equal(homologacao.pedido.operacaoNativa, "PWOPER_ADMIN");
  assert.match(homologacao.pedido.diretorio, /\\Data$/);
  assert.equal(homologacao.pedido.diretorio.includes("\\producao\\"), false);
  assert.equal(homologacao.pedido.ponto, "");
  assert.equal(homologacao.pedido.servidor, "");
});

test("instalação de homologação reaproveita ponto e servidor válidos", () => {
  const empresa = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  const terminal = "11111111-1111-1111-1111-111111111111";
  const raiz = "C:\\temp\\ultrapdv-tef-empresas";
  const pedido = pedidoLocalDoMotor({
    comando: "instalar",
    empresaId: empresa,
    terminalId: terminal,
    ponto: "200001",
    servidor: "homolog.teste:31735",
  }, { raiz });
  assert.equal(pedido.bloqueado, false);
  assert.equal(pedido.pedido.ponto, "200001");
  assert.equal(pedido.pedido.servidor, "homolog.teste:31735");
  const invalido = pedidoLocalDoMotor({
    comando: "instalar",
    empresaId: empresa,
    terminalId: terminal,
    ponto: "ponto com espaço",
    servidor: "comercio.example:31735",
  }, { raiz });
  assert.equal(invalido.pedido.ponto, "");
  assert.equal(invalido.pedido.servidor, "");
  const venda = pedidoLocalDoMotor({
    comando: "vender",
    empresaId: empresa,
    terminalId: terminal,
    ponto: "200001",
    servidor: "homolog.teste:31735",
  }, { raiz });
  assert.equal(venda.pedido.ponto, "");
  assert.equal(venda.pedido.servidor, "");
  assert.deepEqual(dadosInstalacaoHomologacao("instalar", "200001", "homolog.teste:31735"), {
    ponto: "200001",
    servidor: "homolog.teste:31735",
  });
  const resposta = normalizarRespostaMotor({
    fase: "resultado",
    codigo: "instalada",
    nativo: true,
    confirmada: false,
    pagamentoRecebido: false,
    comprovanteInstalacao: "VIA LOJA\nINSTALACAO",
  });
  assert.equal(resposta.pagamentoRecebido, false);
  assert.equal(resposta.comprovantes, null);
  assert.equal(resposta.comprovanteInstalacao, "VIA LOJA\nINSTALACAO");
  assert.deepEqual(resposta.viasCancelamento, []);
  const cancelada = normalizarRespostaMotor({
    fase: "resultado",
    codigo: "administrativa",
    nativo: true,
    confirmada: false,
    pagamentoRecebido: false,
    viasCancelamento: ["VIA LOJA\nCANCELAMENTO\nREF:52", "VIA CLIENTE\nCANCELAMENTO\nREF:52"],
  });
  assert.equal(cancelada.pagamentoRecebido, false);
  assert.deepEqual(cancelada.viasCancelamento, ["VIA LOJA\nCANCELAMENTO\nREF:52", "VIA CLIENTE\nCANCELAMENTO\nREF:52"]);
  assert.equal(cancelada.comprovantes, null);
});

test("encerrar pendência administrativa não abre transação", () => {
  const empresa = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  const terminal = "11111111-1111-4111-8111-111111111111";
  const raiz = "C:\\temp\\ultrapdv-tef";
  const homologacao = pedidoLocalDoMotor({ comando: "encerrar_pendencia_administrativa", empresaId: empresa, terminalId: terminal }, { raiz });
  assert.equal(homologacao.bloqueado, false);
  assert.equal(homologacao.pedido.comando, "encerrar_pendencia_administrativa");
  assert.equal(homologacao.pedido.ambiente, 1);
  assert.match(homologacao.pedido.diretorio, /\\Data$/);
  const producao = pedidoLocalDoMotor({ comando: "encerrar_pendencia_administrativa", ambiente: 0, finalidade: "consulta_producao", empresaId: empresa, terminalId: terminal }, { raiz });
  assert.equal(producao.bloqueado, false);
  assert.equal(producao.pedido.comando, "encerrar_pendencia_administrativa");
  assert.equal(producao.pedido.ambiente, 0);
  assert.equal(producao.pedido.autorizaVendaProducao, false);
});

test("instalação de produção fica isolada e venda continua bloqueada", () => {
  const empresa = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  const terminal = "11111111-1111-1111-1111-111111111111";
  const raiz = "C:\\temp\\ultrapdv-tef-empresas";
  const venda = pedidoLocalDoMotor({ comando: "vender", ambiente: 0, finalidade: "instalacao_producao", empresaId: empresa, terminalId: terminal }, { raiz });
  assert.equal(venda.bloqueado, true);

  const instalar = pedidoLocalDoMotor({ comando: "instalar", ambiente: 0, finalidade: "instalacao_producao", empresaId: empresa, terminalId: terminal, ponto: "segredo", chave: "ins:ponto", operacaoNativa: "PWOPER_INSTALL" }, { raiz });
  assert.equal(instalar.bloqueado, false);
  assert.equal(instalar.pedido.comando, "instalar");
  assert.equal(instalar.pedido.operacaoNativa, "PWOPER_INSTALL");
  assert.equal(instalar.pedido.ambiente, 0);
  assert.equal(instalar.pedido.ponto, "");
  assert.match(instalar.pedido.diretorio, /\\producao\\Data$/);
  assert.match(instalar.pedido.raizJournals, /\\producao$/);
  const locais = diretorioProducaoEmpresaTef(raiz, empresa, terminal);
  assert.notEqual(locais.diretorio, locais.homologacao);
  assert.equal(locais.diretorio.startsWith(locais.homologacao), false);
  assert.match(locais.raizJournals, /\\producao$/);

  const configurar = pedidoLocalDoMotor({ comando: "configurar", ambiente: 0, finalidade: "configuracao_producao", empresaId: empresa, terminalId: terminal, servidor: "nao-enviar", chave: "cfg:ponto", operacaoNativa: "PWOPER_CONFIG" }, { raiz });
  assert.equal(configurar.bloqueado, false);
  assert.equal(configurar.pedido.comando, "configurar");
  assert.equal(configurar.pedido.operacaoNativa, "PWOPER_CONFIG");
  assert.equal(configurar.pedido.ambiente, 0);
  assert.equal(configurar.pedido.servidor, "");
  assert.match(configurar.pedido.diretorio, /\\producao\\Data$/);
  assert.match(configurar.pedido.raizJournals, /\\producao\\configuracao$/);
  assert.equal(configurar.pedido.raizJournals.startsWith(locais.homologacao), false);
  assert.notEqual(configurar.pedido.raizJournals, instalar.pedido.raizJournals);
  const configurarSemFinalidade = pedidoLocalDoMotor({ comando: "configurar", ambiente: 0, empresaId: empresa, terminalId: terminal, chave: "cfg:ponto" }, { raiz });
  assert.equal(configurarSemFinalidade.bloqueado, true);
  const chaveDeInstalacao = pedidoLocalDoMotor({ comando: "configurar", ambiente: 0, finalidade: "configuracao_producao", empresaId: empresa, terminalId: terminal, chave: "ins:ponto", operacaoNativa: "PWOPER_CONFIG" }, { raiz });
  assert.equal(chaveDeInstalacao.bloqueado, true);
  const operacaoTrocada = pedidoLocalDoMotor({ comando: "configurar", ambiente: 0, finalidade: "configuracao_producao", empresaId: empresa, terminalId: terminal, chave: "cfg:ponto", operacaoNativa: "PWOPER_INSTALL" }, { raiz });
  assert.equal(operacaoTrocada.bloqueado, true);
  const vendaProducao = pedidoLocalDoMotor({ comando: "vender", ambiente: 0, finalidade: "venda_producao", empresaId: empresa, terminalId: terminal, chave: "venda-1" }, { raiz });
  assert.equal(vendaProducao.bloqueado, false);
  assert.equal(vendaProducao.pedido.comando, "vender");
  assert.equal(vendaProducao.pedido.autorizaVendaProducao, true);
  assert.match(vendaProducao.pedido.diretorio, /\\producao\\Data$/);
  const cancelamento = pedidoLocalDoMotor({ comando: "cancelar", ambiente: 0, finalidade: "venda_producao", empresaId: empresa, terminalId: terminal }, { raiz });
  assert.equal(cancelamento.bloqueado, true);
  const cancelamentoComChave = pedidoLocalDoMotor({
    comando: "cancelar",
    ambiente: 0,
    finalidade: "venda_producao",
    empresaId: empresa,
    terminalId: terminal,
    chave: "11111111-1111-4111-8111-111111111111:debito:100",
  }, { raiz });
  assert.equal(cancelamentoComChave.bloqueado, false);
  assert.equal(cancelamentoComChave.pedido.autorizaVendaProducao, true);
  assert.match(cancelamentoComChave.pedido.diretorio, /\\producao\\Data$/);
  const cancelamentoHomologacao = pedidoLocalDoMotor({
    comando: "cancelar",
    ambiente: 1,
    empresaId: empresa,
    terminalId: terminal,
    chave: "11111111-1111-4111-8111-111111111111:pix:100",
  }, { raiz });
  assert.equal(cancelamentoHomologacao.bloqueado, false);
  assert.equal(cancelamentoHomologacao.pedido.ambiente, 1);
  assert.doesNotMatch(cancelamentoHomologacao.pedido.diretorio, /\\producao\\Data$/);
  const continuacao = continuarCaptura({ operacaoNativa: "PWOPER_CONFIG", chave: "cfg:ponto" }, { comando: "responder", operacaoNativa: "PWOPER_INSTALL", chave: "cfg:ponto", valor: "lab.exemplo:31735" });
  assert.equal(continuacao.continuar, false);
  assert.equal(continuacao.codigo, "OPERACAO_DIVERGENTE");

  const pinpad = pedidoLocalDoMotor({
    comando: "pinpad",
    ambiente: 0,
    finalidade: "pinpad_producao",
    empresaId: empresa,
    terminalId: terminal,
    operacaoNativa: "PWOPER_INSTALL",
  }, { raiz });
  assert.equal(pinpad.bloqueado, false);
  assert.equal(pinpad.pedido.comando, "pinpad");
  assert.equal(pinpad.pedido.operacaoNativa, "");
  assert.equal(pinpad.pedido.autorizaPinPadProducao, true);
  assert.match(pinpad.pedido.diretorio, /\\producao\\Data$/);
  assert.equal(pedidoLocalDoMotor({ comando: "pinpad", ambiente: 0, empresaId: empresa, terminalId: terminal }, { raiz }).bloqueado, true);
});

test("situação encaminha somente os campos fiscais da transação", () => {
  const resposta = normalizarRespostaMotor({
    tipo: "resultado",
    codigo: "venda_confirmada",
    fiscal: {
      autorizacao: "A1B2C3",
      bandeiraNome: "Maestro",
      rede: "REDE",
      instituicao: "PRODUTO",
      cnpjCredenciadora: "01.027.058/0001-91",
      cnpjRecebedor: "11222333000181",
      numeroRequisicao: "nao-encaminhar",
      comprovante: "nao-encaminhar",
    },
  });
  assert.equal(resposta.fiscal.autorizacao, "A1B2C3");
  assert.equal(resposta.fiscal.bandeiraNome, "Maestro");
  assert.equal(resposta.fiscal.cnpjCredenciadora, "01027058000191");
  assert.equal(resposta.fiscal.cnpjRecebedor, "11222333000181");
  assert.equal(Object.hasOwn(resposta.fiscal, "numeroRequisicao"), false);
  assert.equal(Object.hasOwn(resposta.fiscal, "comprovante"), false);
  const vias = normalizarRespostaMotor({
    tipo: "resultado",
    pagamentoRecebido: true,
    nativo: true,
    confirmada: true,
    codigo: "confirmada",
    fiscal: { autorizacao: "A1B2C3", comprovante: "nao-misturar" },
    comprovantes: {
      viaEstabelecimento: "VIA ESTABELECIMENTO\nLOJA",
      viaCliente: "VIA CLIENTE\nPORTADOR",
      rede: "C6 PAY",
      quando: "2026-10-26T18:23:31.000Z",
    },
  });
  assert.equal(vias.comprovantes.viaEstabelecimento, "VIA ESTABELECIMENTO\nLOJA");
  assert.equal(vias.comprovantes.viaCliente, "VIA CLIENTE\nPORTADOR");
  assert.equal(Object.hasOwn(vias.fiscal, "comprovante"), false);
  assert.equal(normalizarRespostaMotor({
    confirmada: false,
    pagamentoRecebido: false,
    comprovantes: vias.comprovantes,
  }).comprovantes, null);
  assert.equal(normalizarRespostaMotor({
    tipo: "resultado",
    pagamentoRecebido: true,
    nativo: true,
    confirmada: true,
    comprovantes: { viaEstabelecimento: "VIA ESTABELECIMENTO", viaCliente: "", rede: "C6 PAY", quando: "agora" },
  }).comprovantes, null);
  const pan = normalizarRespostaMotor({
    tipo: "resultado",
    fiscal: { autorizacao: "4111111111111111", bandeiraNome: "Maestro" },
  });
  assert.equal(pan.fiscal.autorizacao, null);
  assert.equal(pan.fiscal.bandeiraNome, "Maestro");
});

test("situação encaminha as parcelas autorizadas e descarta valor inválido", () => {
  const parcelas = (valor) => normalizarRespostaMotor({
    tipo: "resultado",
    codigo: "venda_confirmada",
    fiscal: { autorizacao: "549888", parcelas: valor },
  }).fiscal.parcelas;
  assert.equal(parcelas(99), 99);
  assert.equal(parcelas(1), 1);
  for (const invalido of [0, 100, 2.5, "3", null, undefined]) assert.equal(parcelas(invalido), undefined);
});

test("cancelar durante a espera do PinPad não abre outra leitura do resultado", () => {
  const sessao = { aguardando: true };
  assert.equal(respostaImediataDeInterrupcao(sessao, { comando: "responder", cancelar: true }), true);
  assert.equal(respostaImediataDeInterrupcao({ aguardando: false }, { comando: "responder", cancelar: true }), false);
  assert.equal(respostaImediataDeInterrupcao(sessao, { comando: "responder", cancelar: false }), false);
  assert.equal(respostaImediataDeInterrupcao(sessao, { comando: "vender", cancelar: true }), false);
});

test("comprovantes de cancelamento são só consulta e mantêm o texto original", () => {
  const empresaId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  const terminalId = "11111111-1111-4111-8111-111111111111";
  const raiz = "C:\\temp\\ultrapdv-tef";
  const base = { comando: "comprovantes_cancelamento", empresaId, terminalId };
  const homologacao = pedidoLocalDoMotor(base, { raiz });
  assert.equal(homologacao.pedido.comando, "comprovantes_cancelamento");
  assert.equal(homologacao.pedido.ambiente, 1);
  const producao = pedidoLocalDoMotor({ ...base, ambiente: 0, finalidade: "consulta_producao" }, { raiz });
  assert.equal(producao.bloqueado, false);
  assert.equal(producao.pedido.autorizaVendaProducao, false);
  assert.match(producao.pedido.raizJournals, /producao/);
  assert.equal(pedidoLocalDoMotor({ ...base, ambiente: 0 }, { raiz }).bloqueado, true);

  const via = "   *** PAYGO ***\r\n***CANCELAMENTO***\r\n";
  const item = { chave: "adm:1", concluidoEm: "2026-12-17T18:27:42.6211599+00:00", valorCentavos: 200, vendaId: "f8e48965-6cd2-42cb-823e-da427d591312", viaEstabelecimento: via, viaCliente: null };
  const resposta = normalizarRespostaMotor({ tipo: "resultado", codigo: "comprovantes_cancelamento", cancelamentos: [item, { chave: "adm:2", concluidoEm: item.concluidoEm }] });
  assert.equal(resposta.pagamentoRecebido, false);
  assert.equal(resposta.cancelamentos.length, 1);
  assert.equal(resposta.cancelamentos[0].viaEstabelecimento, via);
  assert.deepEqual(normalizarRespostaMotor({ tipo: "resultado", codigo: "recusada", cancelamentos: [item] }).cancelamentos, []);
});
