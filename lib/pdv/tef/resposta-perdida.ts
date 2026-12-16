export type FalhaConexao = "nao_conectou" | "sem_resposta";

const FINANCEIROS = new Set(["vender", "cancelar", "confirmar", "responder", "administrar", "recuperar_interrupcao"]);
const CONTINUAM_OPERACAO = new Set(["confirmar", "responder", "recuperar_interrupcao"]);
const CHAVE_DE_INSTALACAO = /^(?:(?:ins|cfg):.*|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;

function codigoDaFalha(valor: unknown) {
  return valor && typeof valor === "object" && "code" in valor ? String(valor.code) : "";
}

/** Só a recusa da conexão comprova que o pedido não saiu. Qualquer outra falha pode ter ocorrido depois do envio. */
export function classificarFalhaConexao(erro: unknown): FalhaConexao {
  const causa = erro instanceof Error ? erro.cause : null;
  const tentativas = causa && typeof causa === "object" && "errors" in causa && Array.isArray(causa.errors)
    ? causa.errors
    : [causa];
  return tentativas.length > 0 && tentativas.every((item) => codigoDaFalha(item) === "ECONNREFUSED")
    ? "nao_conectou"
    : "sem_resposta";
}

export function respostaInconclusiva(corpo: unknown) {
  if (!corpo || typeof corpo !== "object") return true;
  return "codigo" in corpo && corpo.codigo === "MOTOR_TIMEOUT";
}

export function respostaPerdida(input: { comando: string; chave?: unknown; falha: FalhaConexao }) {
  const deInstalacao = input.comando === "responder"
    && typeof input.chave === "string"
    && CHAVE_DE_INSTALACAO.test(input.chave);
  const financeiro = FINANCEIROS.has(input.comando) && !deInstalacao;
  if (input.falha === "nao_conectou" && !CONTINUAM_OPERACAO.has(input.comando)) {
    return {
      codigo: "CONECTOR_INDISPONIVEL",
      erro: "O Connector não está aberto neste computador. A operação não foi iniciada.",
    };
  }
  if (financeiro) {
    return {
      codigo: "resultado_desconhecido",
      erro: "A resposta do Connector se perdeu e o resultado financeiro é desconhecido. A cobrança pode ter ocorrido. Recupere a operação antes de cobrar de novo.",
    };
  }
  return {
    codigo: "CONECTOR_SEM_RESPOSTA",
    erro: "O Connector não respondeu a tempo. A operação pode ter sido iniciada. Consulte a situação do terminal antes de repetir.",
  };
}
