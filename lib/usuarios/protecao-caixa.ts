/** Recusas do banco ao mexer no acesso de um usuário, em status e texto da API. */
export function recusaAcessoUsuario(
  error: { code?: string; message: string },
  padrao: string
) {
  if (error.code === "PGRST202") {
    return { status: 503, erro: "Esta operação ainda não está disponível neste sistema." };
  }
  // P0001 e UP003 são mensagens escritas por nós para o usuário.
  if (error.code !== "P0001" && error.code !== "UP003") {
    return { status: 500, erro: padrao };
  }
  if (error.message === "Recurso não encontrado.") {
    return { status: 404, erro: error.message };
  }
  return {
    status: /permissão|Só um administrador/.test(error.message) ? 403 : 409,
    erro: error.message,
  };
}

export type CaixaAbertoUsuario = {
  numero: number;
  terminal: string | null;
  independente: boolean;
};

/** "caixa nº 12 (Terminal 3)" */
export function descreverCaixasAbertos(caixas: CaixaAbertoUsuario[]) {
  return caixas
    .map((caixa) => `caixa nº ${caixa.numero}${caixa.terminal ? ` (${caixa.terminal})` : ""}`)
    .join(", ");
}
