/**
 * Regras do fim da venda no PDV: quando o resumo fecha sozinho, o que cada
 * tecla faz enquanto ele está aberto e o que precisa continuar visível depois.
 *
 * Nada aqui decide sobre dinheiro. Um TEF sem resultado definitivo chega como
 * `bloqueioFinanceiro` e trava tudo.
 */

export type EstadoImpressaoVenda =
  /** Ninguém pediu este papel. */
  | "nao_solicitada"
  | "em_andamento"
  /** O Connector confirmou a entrega à impressora. */
  | "aceita"
  /** Foi pedida, mas não havia como imprimir (plano, impressora, via ausente). */
  | "nao_impressa"
  | "falhou";

export type EstadoFiscalVenda = "sem_emissao" | "emitindo" | "autorizada" | "pendente";

export type EncerramentoVenda =
  | { acao: "fechar" }
  | { acao: "aguardar" }
  | { acao: "manter"; motivo: string };

export function decidirEncerramentoPosVenda(input: {
  imprimirMarcado: boolean;
  bloqueioFinanceiro: boolean;
  fiscal: EstadoFiscalVenda;
  impressaoComercial: EstadoImpressaoVenda;
  impressaoTef: EstadoImpressaoVenda;
}): EncerramentoVenda {
  const impressoes = [input.impressaoComercial, input.impressaoTef];

  if (input.bloqueioFinanceiro) {
    return { acao: "manter", motivo: "Há uma confirmação TEF pendente." };
  }
  if (impressoes.includes("falhou")) {
    return { acao: "manter", motivo: "A impressão não foi confirmada." };
  }
  if (input.fiscal === "pendente") {
    return { acao: "manter", motivo: "A NFC-e precisa de atenção." };
  }
  if (!input.imprimirMarcado) {
    return { acao: "manter", motivo: "A impressão automática está desligada." };
  }
  if (input.fiscal === "emitindo" || impressoes.includes("em_andamento")) {
    return { acao: "aguardar" };
  }
  if (impressoes.includes("nao_impressa") || !impressoes.includes("aceita")) {
    return { acao: "manter", motivo: "Nada foi enviado à impressora." };
  }
  return { acao: "fechar" };
}

export type AcaoTeclaResumo =
  | "nova-venda"
  /** Começa outra venda e deixa a tecla cair no campo de busca. */
  | "nova-venda-digitando"
  | "imprimir"
  | "ignorar"
  | "padrao";

/**
 * O leitor de código de barras digita rápido e termina em Enter. Com tudo certo
 * a leitura já abre a próxima venda. Havendo algo para o operador resolver, ela
 * é ignorada: o aviso não pode sumir sem que alguém o veja.
 */
export function decidirTeclaResumoVenda(input: {
  tecla: string;
  repetida: boolean;
  comModificador: boolean;
  focoEmBotao: boolean;
  leituraEmCurso: boolean;
  exigeAtencao: boolean;
  bloqueioFinanceiro: boolean;
}): AcaoTeclaResumo {
  if (input.comModificador) {
    return "padrao";
  }
  if (input.tecla === "Tab" || input.tecla === "Shift") {
    return "padrao";
  }
  if (input.repetida) {
    return "ignorar";
  }
  if (input.tecla === "F9") {
    return "imprimir";
  }
  if (input.bloqueioFinanceiro) {
    return input.focoEmBotao && !input.leituraEmCurso ? "padrao" : "ignorar";
  }
  if (input.tecla === "Enter") {
    if (input.leituraEmCurso) {
      return "ignorar";
    }
    return input.focoEmBotao ? "padrao" : "nova-venda";
  }
  if (input.tecla === " " && input.focoEmBotao) {
    return "padrao";
  }
  if (input.tecla === "F2" || input.tecla === "Escape") {
    return "nova-venda";
  }
  if (input.tecla.length === 1 && input.tecla !== " ") {
    return input.exigeAtencao ? "ignorar" : "nova-venda-digitando";
  }
  return "ignorar";
}

/** Reimprimir não cobra nem grava a venda outra vez; só o papel se repete. */
export function estadoDaImpressao(
  resultado: { ok: boolean; pulou?: boolean } | null
): EstadoImpressaoVenda {
  if (!resultado) {
    return "nao_solicitada";
  }
  if (!resultado.ok) {
    return "falhou";
  }
  return resultado.pulou ? "nao_impressa" : "aceita";
}

export type PendenciaPosVenda = {
  vendaId: string;
  numero: number;
  texto: string;
};

/**
 * Enquanto o papel ou a nota de uma venda terminam, o caixa já pode estar na
 * próxima. O que der errado volta como aviso ligado à venda certa.
 */
export function registrarPendenciaPosVenda(
  lista: PendenciaPosVenda[],
  nova: PendenciaPosVenda
): PendenciaPosVenda[] {
  return [
    ...lista.filter(
      (item) => item.vendaId !== nova.vendaId || item.texto !== nova.texto
    ),
    nova,
  ].slice(-5);
}

/** Estoque mostrado na tela logo após a venda, antes da leitura do servidor. */
export function baixarEstoqueLocal<
  T extends { id: string; estoqueDisponivel?: number },
>(produtos: T[], vendidos: Array<{ produtoId: string | null; quantidade: number }>): T[] {
  const porProduto = new Map<string, number>();
  for (const item of vendidos) {
    if (item.produtoId) {
      porProduto.set(
        item.produtoId,
        (porProduto.get(item.produtoId) ?? 0) + item.quantidade
      );
    }
  }
  if (porProduto.size === 0) {
    return produtos;
  }
  return produtos.map((produto) => {
    const vendido = porProduto.get(produto.id);
    return vendido === undefined || produto.estoqueDisponivel === undefined
      ? produto
      : { ...produto, estoqueDisponivel: produto.estoqueDisponivel - vendido };
  });
}

const NOTAS_CENTAVOS = [500, 1000, 2000, 5000, 10000, 20000];

/** Valores que o cliente costuma entregar em dinheiro para este total. */
export function sugestoesDinheiroPdv(totalCentavos: number, quantidade = 4) {
  const total = Math.max(0, Math.round(totalCentavos));
  if (total === 0) {
    return [];
  }
  const valores = new Set<number>();
  for (const nota of NOTAS_CENTAVOS) {
    valores.add(Math.ceil(total / nota) * nota);
  }
  return [...valores]
    .filter((valor) => valor > total)
    .sort((a, b) => a - b)
    .slice(0, quantidade);
}

export type AcaoEnterPagamento = "concluir" | "proxima-forma" | "ignorar";

/**
 * Enter conclui quando o pagamento fecha a conta. Faltando valor, vai à próxima
 * forma, que recebe o restante. O Enter do leitor nunca conclui venda.
 */
export function decidirEnterPagamento(input: {
  leituraScanner: boolean;
  restanteCentavos: number;
  podeConcluir: boolean;
}): AcaoEnterPagamento {
  if (input.leituraScanner) {
    return "ignorar";
  }
  if (input.restanteCentavos > 0) {
    return "proxima-forma";
  }
  return input.podeConcluir ? "concluir" : "ignorar";
}
