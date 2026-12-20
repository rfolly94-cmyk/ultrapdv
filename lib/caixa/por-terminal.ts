type LinhaCaixaAberto = {
  por_terminal?: boolean | null;
  terminal_id?: string | null;
  usuario_abertura_id?: string | null;
};

/** Mesma regra de `caixa_travar_aberto_interno` no banco, que é quem decide. */
export function caixaDaOperacao<T extends LinhaCaixaAberto>(
  abertos: T[],
  quem?: { terminalId: string | null; usuarioId: string }
): T | null {
  return (
    abertos.find(
      (caixa) =>
        caixa.por_terminal !== true ||
        Boolean(
          quem?.terminalId &&
            caixa.terminal_id === quem.terminalId &&
            caixa.usuario_abertura_id === quem.usuarioId
        )
    ) ?? null
  );
}
