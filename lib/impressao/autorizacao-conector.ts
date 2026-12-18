export type AutorizacaoConector =
  | { ok: true; empresaId?: string }
  | { ok: false; erro: string; codigo?: "RECURSO_NAO_CONTRATADO" };

const VALIDADE_MS = 10 * 60 * 1000;

/**
 * Reaproveita a conferência do plano entre os documentos da mesma tela.
 *
 * Uma venda no cartão imprime até três papéis. Perguntar ao servidor antes de
 * cada um atrasava cada papel sem mudar a resposta. A recusa nunca é guardada,
 * e cada tela cria a sua: a resposta de uma empresa não serve a outra.
 */
export function criarAutorizacaoConector(
  consultar: () => Promise<AutorizacaoConector>,
  agora: () => number = Date.now
) {
  let guardada: { desde: number; resposta: Promise<AutorizacaoConector> } | null =
    null;

  return function autorizar(): Promise<AutorizacaoConector> {
    if (guardada && agora() - guardada.desde < VALIDADE_MS) {
      return guardada.resposta;
    }
    const atual = { desde: agora(), resposta: consultar() };
    guardada = atual;
    const descartar = () => {
      if (guardada === atual) {
        guardada = null;
      }
    };
    atual.resposta.then((resposta) => {
      if (!resposta.ok) {
        descartar();
      }
    }, descartar);
    return atual.resposta;
  };
}
