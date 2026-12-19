/**
 * POST de emissão fiscal (NF-e/NFC-e) feito pela tela, com a revalidação
 * tributária: quando a tributação congelada na primeira tentativa mudou, o
 * servidor responde 409 `revalidacaoTributariaNecessaria`. Só o operador
 * confirma (nunca automático); com a confirmação a mesma chave é reenviada
 * com `revalidar_tributacao: true` e a alteração fica registrada.
 */
export function mensagemConfirmacaoRevalidacao(diferencas: unknown) {
  const lista = (Array.isArray(diferencas) ? diferencas : []).map(String).slice(0, 8);
  return (
    "A tributação deste documento mudou desde a primeira tentativa de emissão:\n\n• " +
    (lista.length ? lista.join("\n• ") : "parâmetros tributários") +
    "\n\nConfira o cadastro fiscal. Emitir com a tributação atual?"
  );
}

export async function postarEmissaoFiscal(
  url: string,
  p: {
    idempotencia: string;
    corpo: Record<string, unknown>;
    confirmar?: (mensagem: string) => boolean;
  }
): Promise<{ response: Response; dados: Record<string, unknown> }> {
  const confirmar = p.confirmar ?? ((m: string) => window.confirm(m));
  let revalidar = false;
  for (;;) {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": p.idempotencia },
      body: JSON.stringify({ ...p.corpo, ...(revalidar ? { revalidar_tributacao: true } : {}) }),
    });
    const dados = ((await response.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
    if (response.status === 409 && dados.revalidacaoTributariaNecessaria === true && !revalidar) {
      if (!confirmar(mensagemConfirmacaoRevalidacao(dados.diferencas))) return { response, dados };
      revalidar = true;
      continue;
    }
    return { response, dados };
  }
}
