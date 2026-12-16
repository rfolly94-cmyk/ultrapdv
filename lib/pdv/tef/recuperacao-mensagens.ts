export const MENSAGEM_RECUPERANDO = "Recuperando operação interrompida...\nVerificando situação financeira...";

export function mensagemRecuperacao(codigo: string) {
  if (codigo === "recuperada_sem_cobranca" || codigo === "desfeita_energia") {
    return "Operação recuperada. Terminal liberado.\nNão houve cobrança. Você pode realizar uma nova venda.";
  }
  if (codigo === "confirmada_na_recuperacao" || codigo === "confirmacao_reconhecida") {
    return "Operação recuperada. Terminal liberado.";
  }
  if (codigo === "resultado_desconhecido" || codigo === "sonda_inconclusiva" || codigo === "recuperacao_em_andamento") {
    return "Não foi possível determinar o resultado financeiro. Tentar recuperação novamente.";
  }
  return "";
}

export function recuperacaoLiberouTerminal(codigo: string) {
  return codigo === "recuperada_sem_cobranca"
    || codigo === "desfeita_energia"
    || codigo === "sem_interrupcao"
    || codigo === "confirmada_na_recuperacao"
    || codigo === "confirmacao_reconhecida";
}
