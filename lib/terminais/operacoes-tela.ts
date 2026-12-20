import { registrarDevolucaoVenda } from "@/app/caixa/actions";
import { receberCarteira } from "@/app/clientes/[id]/carteira/actions";
import { prepararVendaParaEmissaoNfe } from "@/app/fiscal/nfe/operacoes-actions";
import { finalizarVendaPdv } from "@/app/pdv/actions";
import { editarVendaPdv } from "@/app/pdv/editar-actions";

import { comAssinatura } from "./navegador";
import type { TipoOperacaoAssinada } from "./operacao";

/** Operações que o computador assina quando a empresa só vende em computador pareado. */

type Entrada<F extends (input: never) => unknown> = Omit<
  Parameters<F>[0],
  "assinatura"
>;

export const enviarVendaPdv = (venda: Entrada<typeof finalizarVendaPdv>) =>
  comAssinatura("venda", venda.idempotencyKey, venda, (assinatura) =>
    finalizarVendaPdv({ ...venda, assinatura })
  );

export const enviarEdicaoPdv = (venda: Entrada<typeof editarVendaPdv>) =>
  comAssinatura("editar", venda.vendaId, venda, (assinatura) =>
    editarVendaPdv({ ...venda, assinatura })
  );

export const enviarVendaDaNfe = (
  nota: Entrada<typeof prepararVendaParaEmissaoNfe>
) =>
  comAssinatura("nfe", nota.operacaoId, nota, (assinatura) =>
    prepararVendaParaEmissaoNfe({ ...nota, assinatura })
  );

export const enviarRecebimentoCarteira = (
  recebimento: Entrada<typeof receberCarteira>
) =>
  comAssinatura(
    "receber",
    recebimento.idempotencyKey,
    recebimento,
    (assinatura) => receberCarteira({ ...recebimento, assinatura })
  );

export const enviarDevolucaoVenda = (
  devolucao: Entrada<typeof registrarDevolucaoVenda>
) =>
  comAssinatura("devolver", devolucao.devolucaoId, devolucao, (assinatura) =>
    registrarDevolucaoVenda({ ...devolucao, assinatura })
  );

/**
 * Mesmo caminho para as rotas em JSON. `daRota` são os identificadores que vão
 * no endereço e não no corpo: entram na assinatura do mesmo jeito.
 */
export function postarAssinado<
  T extends { ok?: boolean; erro?: string; codigo?: string },
>(
  endereco: string,
  tipo: TipoOperacaoAssinada,
  alvo: string,
  daRota: Record<string, string>,
  corpo: Record<string, unknown>
) {
  return comAssinatura(
    tipo,
    alvo,
    { ...corpo, ...daRota },
    async (assinatura) => {
      const resposta = await fetch(endereco, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...corpo, assinatura }),
      });
      const dados = (await resposta.json()) as T;
      return { ...dados, ok: resposta.ok && dados.ok === true };
    }
  );
}
