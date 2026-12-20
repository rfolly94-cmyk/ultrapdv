export type StatusTerminal = "pendente" | "ativo" | "desativado";

export type EstadoIdentificacao =
  | StatusTerminal
  | "nao_identificado"
  | "indisponivel";

export type FinalidadeProva =
  | "identificar"
  | "parear"
  | "abrir"
  | "movimentar"
  | "fechar"
  | "reabrir";

/** Situação do TEF no computador, assinada junto com a prova. */
export type EstadoTefTerminal = "livre" | "ocupado" | "pendente" | "ilegivel";

/** O que o navegador leva ao Connector, sem alterar. */
export type PedidoConector = {
  comando: "terminal_parear" | "terminal_provar";
  empresaId: string;
  codigo: string;
  operacao: string;
  chaveId?: string;
  referencia?: string;
  janelaSegundos: number;
};

export type ProvaDoConector = {
  desafio: string;
  envelope: unknown;
  /** Só no pareamento. */
  chavePublica?: string;
};

export type IdentificacaoTerminal = {
  estado: EstadoIdentificacao;
  terminalId: string | null;
  nome: string | null;
  pareado: boolean;
  bloqueado: boolean;
  porTerminal: boolean;
  /** Venda e carteira só são aceitas assinadas por este computador. */
  exigeAssinatura: boolean;
  /** Credencial em dia e, quando exigida, com a chave de vendas reconhecida. */
  confirmado?: boolean;
  /** Presente quando a credencial deste login precisa ser emitida ou renovada. */
  pedido?: PedidoConector;
};

export type RespostaIdentificacao = Partial<IdentificacaoTerminal> & {
  ok: boolean;
  erro?: string;
  /** A credencial anterior não valia: a tela precisa ser recarregada. */
  primeira?: boolean;
  renovada?: boolean;
  /** O Connector respondeu nesta identificação. */
  conector?: boolean;
  empresaId?: string;
  sessaoId?: string;
  /** Relógio do servidor: o do computador pode estar errado. */
  agoraMs?: number;
};

export type TerminalListado = {
  id: string;
  numero: number;
  nome: string;
  status: StatusTerminal;
  usaConector: boolean;
  /** Nulo: ainda não pareado. */
  protecao: "tpm" | "software" | null;
  bloqueado: boolean;
  caixaAberto: boolean;
  ultimoAcessoEm: string | null;
  ultimoUsuario: string | null;
};

export type AcessoTerminal = {
  id: string;
  usuario: string;
  terminalId: string | null;
  terminal: string | null;
  loginEm: string;
  ultimoAcessoEm: string;
  logoutEm: string | null;
};

export type EventoTerminal = {
  id: string;
  terminalId: string;
  descricao: string;
  usuario: string;
  em: string;
};

/** Códigos de quando a migration dos terminais ainda não foi aplicada. */
const SEM_ESTRUTURA = new Set([
  "42P01",
  "42703",
  "42883",
  "PGRST202",
  "PGRST204",
  "PGRST205",
]);

export function estruturaTerminaisAusente(
  erro: { code?: string } | null | undefined
) {
  return SEM_ESTRUTURA.has(String(erro?.code ?? ""));
}

/** Onde o terminal importa para a operação: só aí o Connector é procurado. */
export function telaProcuraConector(pathname: string) {
  return ["/pdv", "/caixa", "/configuracoes/terminais"].some(
    (rota) => pathname === rota || pathname.startsWith(`${rota}/`)
  );
}

/**
 * Só o Connector cadastra sozinho. Sem resposta dele, o identificador é o do
 * navegador, e cadastrá-lo duplicaria o terminal quando o Connector voltasse.
 */
export function telaCadastraTerminal(pathname: string, conector: boolean) {
  return telaProcuraConector(pathname) && conector;
}

export function descreverEventoTerminal(
  tipo: string,
  detalhes: Record<string, unknown> | null
) {
  const texto = (chave: string) => String(detalhes?.[chave] ?? "");
  switch (tipo) {
    case "criado":
      return texto("status") === "ativo"
        ? "Computador identificado"
        : "Computador identificado, aguardando autorização";
    case "autorizado":
      return "Terminal autorizado";
    case "renomeado":
      return `Nome alterado de "${texto("anterior")}" para "${texto("novo")}"`;
    case "desativado":
      return "Terminal desativado";
    case "reativado":
      return "Terminal reativado";
    case "substituido":
      return `Computador substituído pelo que estava em "${texto("cadastro_absorvido")}"`;
    case "pareado":
      return `Computador pareado (chave ${
        texto("protecao") === "tpm" ? "no chip TPM" : "protegida pelo Windows"
      })`;
    case "clonagem_suspeita":
      return "Bloqueado: a mesma identidade foi usada em dois computadores";
    case "computador_atualizado":
      return "Identificador do Connector atualizado";
    default:
      return tipo;
  }
}

/**
 * A sessão do login vem no token e não muda quando ele é renovado.
 * `amr` traz o horário em que a pessoa se autenticou.
 */
export function dadosDaSessao(claims: Record<string, unknown> | null | undefined) {
  const sessaoId = String(claims?.session_id ?? "");
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(sessaoId)) {
    return null;
  }
  const tempos = (Array.isArray(claims?.amr) ? claims.amr : [])
    .map((item) => Number((item as { timestamp?: unknown } | null)?.timestamp))
    .filter((valor) => Number.isFinite(valor) && valor > 0);
  return {
    sessaoId,
    loginEm: tempos.length
      ? new Date(Math.min(...tempos) * 1000).toISOString()
      : null,
  };
}
