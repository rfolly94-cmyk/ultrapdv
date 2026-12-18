import path from "node:path";

const COMANDOS_FINANCEIROS = new Set(["vender", "instalar", "configurar", "cancelar", "confirmar", "administrar"]);

export function diretorioEmpresaTef(raiz, empresaId, terminalId) {
  if (!/^[0-9a-f-]{36}$/i.test(String(empresaId ?? "")) || !/^[0-9a-f-]{36}$/i.test(String(terminalId ?? ""))) {
    throw new Error("EMPRESA_INVALIDA");
  }
  const base = path.resolve(raiz);
  if (/\\PGWebLib(\\Data)?$/i.test(base) || base.toLowerCase().includes(`${path.sep}pgweblib${path.sep}data`)) {
    throw new Error("DIRETORIO_COMPARTILHADO");
  }
  const diretorio = path.resolve(base, empresaId.replace(/-/g, ""), terminalId.replace(/-/g, ""), "Data");
  const relativo = path.relative(base, diretorio);
  if (relativo.startsWith("..") || path.isAbsolute(relativo)) {
    throw new Error("DIRETORIO_INVALIDO");
  }
  return { raiz: base, diretorio };
}

export function diretorioProducaoEmpresaTef(raiz, empresaId, terminalId) {
  const homologacao = diretorioEmpresaTef(raiz, empresaId, terminalId);
  const diretorio = path.resolve(homologacao.raiz, empresaId.replace(/-/g, ""), terminalId.replace(/-/g, ""), "producao", "Data");
  const raizJournals = path.resolve(homologacao.raiz, "producao");
  if (diretorio === homologacao.diretorio || diretorio.startsWith(homologacao.diretorio + path.sep)) {
    throw new Error("DIRETORIO_HOMOLOGACAO");
  }
  return { raiz: homologacao.raiz, diretorio, raizJournals, homologacao: homologacao.diretorio };
}

export function respostaImediataDeInterrupcao(sessao, corpo) {
  return Boolean(sessao && corpo?.comando === "responder" && corpo.cancelar === true && sessao.aguardando === true);
}

export function continuarCaptura(sessao, corpo) {
  if (!sessao || corpo?.comando !== "responder") {
    return {
      continuar: false,
      codigo: "SESSAO_AUSENTE",
      erro: "A captura não está mais aberta. Nenhuma nova cobrança foi iniciada.",
    };
  }
  const informada = typeof corpo.operacaoNativa === "string" ? corpo.operacaoNativa : "";
  if (informada && sessao.operacaoNativa && informada !== sessao.operacaoNativa) {
    return {
      continuar: false,
      codigo: "OPERACAO_DIVERGENTE",
      erro: "A resposta pertence a outra operação. Nenhuma instalação foi iniciada.",
    };
  }
  const chave = typeof corpo.chave === "string" ? corpo.chave : "";
  if (chave && sessao.chave && chave !== sessao.chave) {
    return {
      continuar: false,
      codigo: "CHAVE_DIVERGENTE",
      erro: "A chave não pertence à operação aberta. Nenhuma instalação foi iniciada.",
    };
  }
  return {
    continuar: true,
    valor: typeof corpo.valor === "string" ? corpo.valor : "",
    cancelar: corpo.cancelar === true,
  };
}

export function normalizarRespostaMotor(bruto, sessao) {
  const resposta = bruto && typeof bruto === "object" ? bruto : {};
  const captura = resposta.tipo === "captura";
  const nativo = resposta.nativo === true;
  const confirmada = resposta.confirmada === true;
  const recebido = !captura && nativo && confirmada && resposta.pagamentoRecebido === true && resposta.simulado !== true;
  const opcoes = Array.isArray(resposta.opcoes)
    ? resposta.opcoes
        .filter((opcao) => opcao && typeof opcao === "object")
        .map((opcao) => ({
          texto: typeof opcao.texto === "string" ? opcao.texto : "",
          valor: typeof opcao.valor === "string" ? opcao.valor : "",
        }))
    : [];
  return {
    ok: recebido,
    fase: captura ? "captura" : "resultado",
    sessao: captura ? sessao : null,
    pagamentoRecebido: recebido,
    confirmada,
    nativo,
    simulado: resposta.simulado === true,
    codigo: typeof resposta.codigo === "string" ? resposta.codigo : captura ? "aguardando_dado" : "MOTOR_SEM_RESPOSTA",
    erro: typeof resposta.erro === "string" ? resposta.erro : typeof resposta.prompt === "string" ? resposta.prompt : "Nenhum pagamento foi recebido.",
    prompt: typeof resposta.prompt === "string" ? resposta.prompt : "",
    identificador: typeof resposta.identificador === "number" ? resposta.identificador : null,
    tipoDado: typeof resposta.tipoDado === "number" ? resposta.tipoDado : null,
    oculto: resposta.oculto === true,
    opcoes,
    chave: typeof resposta.chave === "string" ? resposta.chave : null,
    codigoNativo: typeof resposta.codigoNativo === "number" ? resposta.codigoNativo : null,
    servidorValidado: resposta.servidorValidado === true,
    referenciaInstalacao: typeof resposta.referenciaInstalacao === "string" ? resposta.referenciaInstalacao : "",
    vendaId: typeof resposta.vendaId === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(resposta.vendaId) ? resposta.vendaId : null,
    fiscal: fiscalDoMotor(resposta.fiscal),
    comprovantes: comprovantesDoMotor(resposta, recebido),
    comprovanteInstalacao: textoComprovanteInstalacao(resposta.comprovanteInstalacao),
    viasCancelamento: viasCancelamentoDoMotor(resposta, recebido),
    cancelamentos: cancelamentosDoMotor(resposta),
    qrcode: textoVia(resposta.qrCode),
    captura: captura ? capturaNativa(resposta) : null,
  };
}

function viasCancelamentoDoMotor(resposta, pagamentoRecebido) {
  if (pagamentoRecebido || resposta?.codigo !== "administrativa" || !Array.isArray(resposta.viasCancelamento)) return [];
  const vistas = new Set();
  const vias = [];
  for (const item of resposta.viasCancelamento) {
    if (typeof item !== "string") continue;
    const texto = item.replace(/\0/g, "");
    if (!texto.trim() || texto.length > 4096 || vistas.has(texto)) continue;
    vistas.add(texto);
    vias.push(texto);
    if (vias.length === 2) break;
  }
  return vias;
}

function cancelamentosDoMotor(resposta) {
  if (resposta?.codigo !== "comprovantes_cancelamento" || !Array.isArray(resposta.cancelamentos)) return [];
  const curto = (valor, limite) => {
    const texto = typeof valor === "string" ? valor.replace(/[\0\r\n]/g, "").trim() : "";
    return texto.length <= limite ? texto : "";
  };
  return resposta.cancelamentos.slice(0, 50).flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const chave = curto(item.chave, 120);
    const viaEstabelecimento = textoVia(item.viaEstabelecimento);
    const viaCliente = textoVia(item.viaCliente);
    const quando = typeof item.concluidoEm === "string" ? new Date(item.concluidoEm) : null;
    if (!chave || (!viaEstabelecimento && !viaCliente) || !quando || Number.isNaN(quando.getTime())) return [];
    const vendaId = curto(item.vendaId, 36);
    return [{
      chave,
      requisicao: curto(item.requisicao, 20),
      referencia: curto(item.referencia, 50),
      referenciaOriginal: curto(item.referenciaOriginal, 50),
      autorizacaoOriginal: curto(item.autorizacaoOriginal, 20),
      valorCentavos: Number.isSafeInteger(item.valorCentavos) && item.valorCentavos > 0 ? item.valorCentavos : null,
      concluidoEm: quando.toISOString(),
      vendaId: /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(vendaId) ? vendaId : null,
      viaEstabelecimento,
      viaCliente,
    }];
  });
}

function textoComprovanteInstalacao(valor) {
  const texto = typeof valor === "string" ? valor.replace(/\0/g, "") : "";
  if (!texto.trim() || texto.length > 4096) return "";
  return texto;
}

function capturaNativa(resposta) {
  const presente = typeof resposta.tiposEntrada === "number" || typeof resposta.mascara === "string" || typeof resposta.promptBiblioteca === "string";
  if (!presente) return null;
  const oculto = resposta.oculto === true;
  const texto = (valor) => (typeof valor === "string" ? valor.replace(/\0/g, "").trim() : "");
  const numero = (valor) => (typeof valor === "number" && Number.isFinite(valor) ? valor : 0);
  return {
    promptBiblioteca: texto(resposta.promptBiblioteca),
    mascara: texto(resposta.mascara),
    tiposEntrada: numero(resposta.tiposEntrada),
    tamanhoMinimo: numero(resposta.tamanhoMinimo),
    tamanhoMaximo: numero(resposta.tamanhoMaximo),
    valorMinimo: numero(resposta.valorMinimo),
    valorMaximo: numero(resposta.valorMaximo),
    validacaoDado: numero(resposta.validacaoDado),
    aceitaNulo: resposta.aceitaNulo === true,
    valorInicial: oculto ? "" : texto(resposta.valorInicial),
    teclasAtalho: resposta.teclasAtalho === true,
    mensagemValidacao: texto(resposta.mensagemValidacao),
    mensagemConfirmacao: texto(resposta.mensagemConfirmacao),
    mensagemDadoMaior: texto(resposta.mensagemDadoMaior),
    mensagemDadoMenor: texto(resposta.mensagemDadoMenor),
    itemInicial: numero(resposta.itemInicial),
    mensagemPrevia: texto(resposta.mensagemPrevia),
    tipoEntradaCodigoBarras: numero(resposta.tipoEntradaCodigoBarras),
    sugestaoJournal: resposta.sugestaoJournal === true,
    vendas: vendasDaCaptura(resposta.vendas),
  };
}

function vendasDaCaptura(lista) {
  if (!Array.isArray(lista)) return [];
  return lista.slice(0, 20).flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const texto = (valor) => (typeof valor === "string" ? valor.replace(/\0/g, "").trim() : "");
    const chave = texto(item.chave);
    const data = texto(item.data);
    const referencia = texto(item.referencia);
    const requisicao = texto(item.requisicao);
    const rotulo = texto(item.texto);
    const valorCentavos = typeof item.valorCentavos === "number" && Number.isFinite(item.valorCentavos) ? item.valorCentavos : 0;
    if (!chave || chave.length > 80 || !/^\d{2}\/\d{2}\/\d{4}$/.test(data)) return [];
    if (referencia.length > 50 || requisicao.length > 20 || valorCentavos < 0) return [];
    return [{ chave, valorCentavos, data, referencia, requisicao, texto: rotulo.slice(0, 120) }];
  });
}

const PONTO_HOMOLOGACAO = /^[A-Za-z0-9._-]{1,40}$/;
const SERVIDOR_HOMOLOGACAO = /tpgweb\.io|pos-transac-sb|sandbox|homolog/i;

export function dadosInstalacaoHomologacao(comando, ponto, servidor) {
  if (comando !== "instalar") return { ponto: "", servidor: "" };
  const pontoTexto = String(ponto ?? "").trim();
  const servidorTexto = String(servidor ?? "").trim();
  const separador = servidorTexto.lastIndexOf(":");
  const host = separador > 0 ? servidorTexto.slice(0, separador) : "";
  const porta = separador > 0 ? Number(servidorTexto.slice(separador + 1)) : 0;
  const servidorValido = separador > 0
    && separador === servidorTexto.indexOf(":")
    && SERVIDOR_HOMOLOGACAO.test(host)
    && Number.isInteger(porta)
    && porta >= 1
    && porta <= 65535
    && servidorTexto.length <= 50;
  return {
    ponto: PONTO_HOMOLOGACAO.test(pontoTexto) ? pontoTexto : "",
    servidor: servidorValido ? servidorTexto : "",
  };
}

function textoFiscal(valor, limite) {
  const texto = typeof valor === "string" ? valor.replace(/[\r\n]/g, "").trim() : "";
  if (!texto || texto.length > limite || /^\d{13,19}$/.test(texto)) return null;
  return texto;
}

function cnpjFiscal(valor) {
  const digitos = typeof valor === "string" ? valor.replace(/\D/g, "") : "";
  return digitos.length === 14 ? digitos : null;
}

function fiscalDoMotor(bruto) {
  const fiscal = bruto && typeof bruto === "object" ? bruto : null;
  if (!fiscal) return null;
  const autorizacao = textoFiscal(fiscal.autorizacao, 20);
  const bandeiraNome = textoFiscal(fiscal.bandeiraNome, 40);
  const rede = textoFiscal(fiscal.rede, 40);
  const instituicao = textoFiscal(fiscal.instituicao, 40);
  const cnpjCredenciadora = cnpjFiscal(fiscal.cnpjCredenciadora);
  const cnpjRecebedor = cnpjFiscal(fiscal.cnpjRecebedor);
  const parcelas = Number.isInteger(fiscal.parcelas) && fiscal.parcelas >= 1 && fiscal.parcelas <= 99 ? fiscal.parcelas : null;
  if (!autorizacao && !bandeiraNome && !rede && !instituicao && !cnpjCredenciadora && !cnpjRecebedor && !parcelas) return null;
  return { autorizacao, bandeiraNome, rede, instituicao, cnpjCredenciadora, cnpjRecebedor, ...(parcelas ? { parcelas } : {}) };
}

function textoVia(valor) {
  if (typeof valor !== "string") return "";
  const texto = valor.replace(/\0/g, "");
  if (!texto.trim() || texto.length > 4096) return "";
  return texto;
}

function comprovantesDoMotor(bruto, confirmada) {
  if (!confirmada) return null;
  const vias = bruto?.comprovantes;
  if (!vias || typeof vias !== "object") return null;
  const viaEstabelecimento = textoVia(vias.viaEstabelecimento);
  const viaCliente = textoVia(vias.viaCliente);
  const rede = textoFiscal(vias.rede, 40) || "";
  const quando = typeof vias.quando === "string" ? vias.quando.trim() : "";
  if (!viaEstabelecimento || !viaCliente || !rede || !quando) return null;
  if (viaEstabelecimento === viaCliente) return null;
  return { viaEstabelecimento, viaCliente, rede, quando };
}

function chaveVenda(valor) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:(debito|credito|pix):\d+$/i.test(String(valor ?? ""));
}

export function pedidoLocalDoMotor(corpo, caminhos) {
  const pedido = corpo && typeof corpo === "object" ? { ...corpo } : { comando: "status" };
  const pontoInformado = pedido.ponto;
  const servidorInformado = pedido.servidor;
  delete pedido.autorizacao;
  delete pedido.ponto;
  delete pedido.servidor;
  if (pedido.comando === "cancelar" && !chaveVenda(pedido.chave)) {
    return { bloqueado: true };
  }
  if (pedido.ambiente === 0 || pedido.ambiente === "producao") {
    const finalidade = pedido.finalidade;
    const comando = pedido.comando;
    const vendaAutorizada = finalidade === "venda_producao" && (comando === "vender" || comando === "confirmar" || comando === "cancelar");
    const permitido =
      (finalidade === "instalacao_producao" && comando === "instalar") ||
      (finalidade === "configuracao_producao" && comando === "configurar") ||
      (finalidade === "pinpad_producao" && comando === "pinpad") ||
      (finalidade === "consulta_producao" && (comando === "situacao" || comando === "comprovantes_cancelamento" || comando === "encerrar_pendencia_administrativa" || comando === "recuperar_interrupcao")) ||
      (finalidade === "vinculo_producao" && comando === "vincular") ||
      (finalidade === "administracao_producao" && comando === "administrar") ||
      vendaAutorizada;
    if (!permitido) {
      return { bloqueado: true };
    }
    const chave = typeof pedido.chave === "string" ? pedido.chave : "";
    if (comando === "configurar" && (!chave.startsWith("cfg:") || pedido.operacaoNativa === "PWOPER_INSTALL")) {
      return { bloqueado: true };
    }
    if (comando === "instalar" && (!chave.startsWith("ins:") || pedido.operacaoNativa === "PWOPER_CONFIG")) {
      return { bloqueado: true };
    }
    if (comando === "administrar" && (!chave.startsWith("adm:") || (pedido.operacaoNativa && pedido.operacaoNativa !== "PWOPER_ADMIN"))) {
      return { bloqueado: true };
    }
    const producao = diretorioProducaoEmpresaTef(caminhos.raiz, pedido.empresaId, pedido.terminalId);
    const journalsConfiguracao = path.resolve(producao.raizJournals, "configuracao");
    const configuracao = comando === "configurar";
    return {
      bloqueado: false,
      pedido: {
        ...pedido,
        comando: comando === "vincular" ? "vincular" : configuracao ? "configurar" : comando === "instalar" ? "instalar" : comando,
        operacaoNativa: configuracao ? "PWOPER_CONFIG" : comando === "instalar" ? "PWOPER_INSTALL" : comando === "administrar" ? "PWOPER_ADMIN" : "",
        ambiente: 0,
        diretorio: producao.diretorio,
        raizJournals: configuracao ? journalsConfiguracao : producao.raizJournals,
        raizJournalsAlheia: configuracao ? producao.raizJournals : comando === "instalar" ? journalsConfiguracao : "",
        ponto: "",
        servidor: "",
        autorizaPinPadProducao: finalidade === "pinpad_producao",
        autorizaVendaProducao: vendaAutorizada,
        servidorComercialValidado: pedido.servidorComercialValidado === true,
      },
    };
  }
  if (!COMANDOS_FINANCEIROS.has(pedido.comando) && pedido.comando !== "recuperar" && pedido.comando !== "recuperar_interrupcao" && pedido.comando !== "situacao" && pedido.comando !== "comprovantes_cancelamento" && pedido.comando !== "pinpad" && pedido.comando !== "vincular" && pedido.comando !== "encerrar_pendencia_administrativa") {
    return { bloqueado: false, pedido };
  }
  const locais = diretorioEmpresaTef(caminhos.raiz, pedido.empresaId, pedido.terminalId);
  return {
    bloqueado: false,
    pedido: {
      ...pedido,
      ambiente: 1,
      diretorio: locais.diretorio,
      raizJournals: locais.raiz,
      ...dadosInstalacaoHomologacao(pedido.comando, pontoInformado, servidorInformado),
      ...(pedido.comando === "administrar" ? { operacaoNativa: "PWOPER_ADMIN" } : {}),
    },
  };
}