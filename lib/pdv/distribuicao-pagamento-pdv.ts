export type FormaDistribuicaoPdv = {
  id: string;
  codigo?: string | null;
  nome?: string | null;
  tipo?: string | null;
  permite_troco?: boolean | null;
  permite_fiado?: boolean | null;
};

export type PagamentoDigitadoPdv = {
  formaPagamentoId: string;
  valorTexto: string;
};

export type AberturaPagamentoPdv = {
  pagamentos: PagamentoDigitadoPdv[];
  dinheiroAutomatico: boolean;
  formaSelecionadaId: string | null;
};

function chaveForma(forma: FormaDistribuicaoPdv) {
  return `${forma.codigo ?? ""} ${forma.nome ?? ""} ${forma.tipo ?? ""}`
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export function ehFormaDinheiroPdv(forma: FormaDistribuicaoPdv) {
  if (forma.permite_fiado === true) {
    return false;
  }

  const chave = chaveForma(forma);
  if (
    chave.includes("pix") ||
    chave.includes("cartao") ||
    chave.includes("debito") ||
    chave.includes("credito") ||
    chave.includes("fiado")
  ) {
    return false;
  }

  return chave.includes("dinheiro") || forma.permite_troco === true;
}

export function escolherFormaDinheiroPdv<T extends FormaDistribuicaoPdv>(
  formas: T[]
) {
  const candidatas = formas.filter((forma) => ehFormaDinheiroPdv(forma));
  return (
    candidatas.find((forma) => chaveForma(forma).includes("dinheiro")) ??
    candidatas[0] ??
    null
  );
}

export function textoParaCentavosPdv(valor: string) {
  let texto = String(valor ?? "").trim();
  if (!texto) {
    return 0;
  }

  if (texto.includes(".") && texto.includes(",")) {
    texto = texto.replace(/\./g, "").replace(",", ".");
  } else if (texto.includes(",")) {
    texto = texto.replace(",", ".");
  }

  const numero = Number(texto);
  if (!Number.isFinite(numero) || numero < 0) {
    return 0;
  }

  return Math.round(numero * 100);
}

export function centavosParaInputPdv(centavos: number) {
  return (Math.max(0, Math.round(centavos)) / 100).toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    useGrouping: false,
  });
}

export function saldoDinheiroAutomaticoPdv(
  totalCentavos: number,
  outrosCentavos: number
) {
  return Math.max(0, Math.round(totalCentavos) - Math.round(outrosCentavos));
}

function formasCheckout(formas: FormaDistribuicaoPdv[]) {
  return formas.filter((forma) => forma.permite_fiado !== true);
}

export function pagamentosAberturaPdv(params: {
  formas: FormaDistribuicaoPdv[];
  totalCentavos: number;
}): AberturaPagamentoPdv {
  const visiveis = formasCheckout(params.formas);
  const dinheiro = escolherFormaDinheiroPdv(visiveis);
  const total = Math.max(0, Math.round(params.totalCentavos));

  return {
    dinheiroAutomatico: true,
    formaSelecionadaId: dinheiro?.id ?? visiveis[0]?.id ?? null,
    pagamentos: visiveis.map((forma) => ({
      formaPagamentoId: forma.id,
      valorTexto: centavosParaInputPdv(forma.id === dinheiro?.id ? total : 0),
    })),
  };
}

export function somaOutrasFormasPdv(params: {
  pagamentos: PagamentoDigitadoPdv[];
  dinheiroId: string | null;
}) {
  return params.pagamentos.reduce((acumulado, pagamento) => {
    if (pagamento.formaPagamentoId === params.dinheiroId) {
      return acumulado;
    }
    return acumulado + textoParaCentavosPdv(pagamento.valorTexto);
  }, 0);
}

export function sincronizarDinheiroResidualPdv(params: {
  formas: FormaDistribuicaoPdv[];
  pagamentos: PagamentoDigitadoPdv[];
  totalCentavos: number;
}) {
  const dinheiro = escolherFormaDinheiroPdv(formasCheckout(params.formas));
  if (!dinheiro) {
    return params.pagamentos;
  }

  const texto = centavosParaInputPdv(
    saldoDinheiroAutomaticoPdv(
      params.totalCentavos,
      somaOutrasFormasPdv({
        pagamentos: params.pagamentos,
        dinheiroId: dinheiro.id,
      })
    )
  );
  const atual = params.pagamentos.find(
    (pagamento) => pagamento.formaPagamentoId === dinheiro.id
  );
  if (atual?.valorTexto === texto) {
    return params.pagamentos;
  }

  const demais = params.pagamentos.filter(
    (pagamento) => pagamento.formaPagamentoId !== dinheiro.id
  );
  return [
    ...demais,
    { formaPagamentoId: dinheiro.id, valorTexto: texto },
  ];
}

export function aplicarValorFormaPdv(params: {
  formas: FormaDistribuicaoPdv[];
  pagamentos: PagamentoDigitadoPdv[];
  totalCentavos: number;
  dinheiroAutomatico: boolean;
  formaPagamentoId: string;
  valorTexto: string;
  ajustarDinheiro?: boolean;
}) {
  const dinheiro = escolherFormaDinheiroPdv(formasCheckout(params.formas));
  const editouDinheiro = dinheiro?.id === params.formaPagamentoId;
  const dinheiroAutomatico = editouDinheiro
    ? false
    : params.dinheiroAutomatico;
  const mapa = new Map(
    params.pagamentos.map((pagamento) => [
      pagamento.formaPagamentoId,
      pagamento.valorTexto,
    ])
  );
  mapa.set(params.formaPagamentoId, params.valorTexto);

  let pagamentos = [...mapa.entries()].map(([formaPagamentoId, valorTexto]) => ({
    formaPagamentoId,
    valorTexto,
  }));

  if (
    params.ajustarDinheiro !== false &&
    dinheiro &&
    dinheiroAutomatico &&
    !editouDinheiro
  ) {
    pagamentos = sincronizarDinheiroResidualPdv({
      formas: params.formas,
      pagamentos,
      totalCentavos: params.totalCentavos,
    });
  }

  return { pagamentos, dinheiroAutomatico };
}

export function preencherRestanteAoSelecionarPdv(params: {
  formas: FormaDistribuicaoPdv[];
  pagamentos: PagamentoDigitadoPdv[];
  totalCentavos: number;
  dinheiroAutomatico: boolean;
  formaPagamentoId: string;
}) {
  const atual = params.pagamentos.find(
    (pagamento) => pagamento.formaPagamentoId === params.formaPagamentoId
  );
  if (textoParaCentavosPdv(atual?.valorTexto ?? "0") > 0) {
    return {
      pagamentos: params.pagamentos,
      dinheiroAutomatico: params.dinheiroAutomatico,
    };
  }

  const dinheiro = escolherFormaDinheiroPdv(formasCheckout(params.formas));
  const ignorarDinheiro =
    params.dinheiroAutomatico &&
    dinheiro != null &&
    dinheiro.id !== params.formaPagamentoId;
  const outros = params.pagamentos.reduce((soma, pagamento) => {
    if (pagamento.formaPagamentoId === params.formaPagamentoId) {
      return soma;
    }
    if (ignorarDinheiro && pagamento.formaPagamentoId === dinheiro?.id) {
      return soma;
    }
    return soma + textoParaCentavosPdv(pagamento.valorTexto);
  }, 0);
  const restante = Math.max(0, Math.round(params.totalCentavos) - outros);
  return aplicarValorFormaPdv({
    formas: params.formas,
    pagamentos: params.pagamentos,
    totalCentavos: params.totalCentavos,
    dinheiroAutomatico: params.dinheiroAutomatico,
    formaPagamentoId: params.formaPagamentoId,
    valorTexto: centavosParaInputPdv(restante),
    ajustarDinheiro: true,
  });
}

/**
 * Troca de forma pelo atalho: quando uma única forma cobre a venda inteira, ela
 * cede o lugar à escolhida. Sem isso, depois de um cartão negado, F4 mostraria o
 * dinheiro selecionado com o valor ainda no cartão. Pagamento misto não muda.
 */
/** Desfaz só o valor que a própria tela pôs, e só se o operador não mexeu nele. */
export function liberarPreenchimentoPdv(params: {
  pagamentos: PagamentoDigitadoPdv[];
  preenchimento: PagamentoDigitadoPdv | null;
  formaPagamentoId: string;
}) {
  const { preenchimento } = params;
  if (!preenchimento || preenchimento.formaPagamentoId === params.formaPagamentoId) {
    return params.pagamentos;
  }
  return params.pagamentos.map((pagamento) =>
    pagamento.formaPagamentoId === preenchimento.formaPagamentoId &&
    pagamento.valorTexto === preenchimento.valorTexto
      ? { ...pagamento, valorTexto: centavosParaInputPdv(0) }
      : pagamento
  );
}

export function liberarFormaUnicaPdv(params: {
  pagamentos: PagamentoDigitadoPdv[];
  totalCentavos: number;
  formaPagamentoId: string;
}) {
  const comValor = params.pagamentos.filter(
    (pagamento) => textoParaCentavosPdv(pagamento.valorTexto) > 0
  );
  const unica = comValor.length === 1 ? comValor[0] : null;
  if (
    !unica ||
    unica.formaPagamentoId === params.formaPagamentoId ||
    textoParaCentavosPdv(unica.valorTexto) < params.totalCentavos
  ) {
    return params.pagamentos;
  }
  return params.pagamentos.map((pagamento) =>
    pagamento === unica
      ? { ...pagamento, valorTexto: centavosParaInputPdv(0) }
      : pagamento
  );
}

export function ordenarFormasCheckoutPdv<T extends FormaDistribuicaoPdv>(
  formas: T[],
  destaques: {
    dinheiroId?: string | null;
    pixId?: string | null;
    debitoId?: string | null;
    creditoId?: string | null;
  }
) {
  const ordem = [
    destaques.dinheiroId,
    destaques.pixId,
    destaques.debitoId,
    destaques.creditoId,
  ].filter((id): id is string => Boolean(id));
  const vistos = new Set<string>();
  const inicio: T[] = [];
  for (const id of ordem) {
    const forma = formas.find((item) => item.id === id && item.permite_fiado !== true);
    if (!forma || vistos.has(forma.id)) continue;
    vistos.add(forma.id);
    inicio.push(forma);
  }
  const resto = formas.filter(
    (forma) => forma.permite_fiado !== true && !vistos.has(forma.id)
  );
  return [...inicio, ...resto];
}

export function atalhoCampoPagamentoPdv(tecla: string) {
  if (tecla === "F4") return "dinheiro" as const;
  if (tecla === "F5") return "pix" as const;
  if (tecla === "F6") return "debito" as const;
  if (tecla === "F7") return "credito" as const;
  return null;
}

export function formaAposNavegacaoPdv(
  ids: string[],
  atualId: string | null,
  direcao: "proxima" | "anterior"
) {
  if (ids.length === 0) {
    return null;
  }

  const indiceAtual = atualId ? ids.indexOf(atualId) : -1;
  const base = indiceAtual >= 0 ? indiceAtual : 0;
  const delta = direcao === "proxima" ? 1 : -1;
  const proximo = (base + delta + ids.length) % ids.length;
  return ids[proximo] ?? null;
}

export function aplicarDigitoMonetarioPdv(
  textoAtual: string,
  digito: string,
  substituir: boolean
) {
  if (!/^[\d,.]$/.test(digito)) {
    return { texto: textoAtual, substituir };
  }

  if (substituir) {
    if (digito === "," || digito === ".") {
      return { texto: "0,", substituir: false };
    }
    return { texto: digito, substituir: false };
  }

  if ((digito === "," || digito === ".") && textoAtual.includes(",")) {
    return { texto: textoAtual, substituir: false };
  }

  return {
    texto: `${textoAtual}${digito === "." ? "," : digito}`,
    substituir: false,
  };
}

/**
 * Marca ou desmarca o fiado. O dinheiro que a tela preencheu sozinha cede lugar
 * ao fiado: sem isso o restante já nasce zerado e a venda sairia em dinheiro.
 * Valor digitado pelo operador é preservado (pagamento misto).
 */
export function alternarFiadoPdv(params: {
  formas: FormaDistribuicaoPdv[];
  pagamentos: PagamentoDigitadoPdv[];
  totalCentavos: number;
  dinheiroAutomatico: boolean;
  fiadoId: string;
  marcado: boolean;
}) {
  const dinheiro = escolherFormaDinheiroPdv(formasCheckout(params.formas));
  const demais = params.pagamentos.filter(
    (pagamento) => pagamento.formaPagamentoId !== params.fiadoId
  );

  if (!params.marcado) {
    return params.dinheiroAutomatico
      ? sincronizarDinheiroResidualPdv({
          formas: params.formas,
          pagamentos: demais,
          totalCentavos: params.totalCentavos,
        })
      : demais;
  }

  const semDinheiroAutomatico = demais.map((pagamento) =>
    params.dinheiroAutomatico && pagamento.formaPagamentoId === dinheiro?.id
      ? { ...pagamento, valorTexto: centavosParaInputPdv(0) }
      : pagamento
  );
  const outros = semDinheiroAutomatico.reduce(
    (soma, pagamento) => soma + textoParaCentavosPdv(pagamento.valorTexto),
    0
  );
  return [
    ...semDinheiroAutomatico,
    {
      formaPagamentoId: params.fiadoId,
      valorTexto: centavosParaInputPdv(
        Math.max(0, Math.round(params.totalCentavos) - outros)
      ),
    },
  ];
}
