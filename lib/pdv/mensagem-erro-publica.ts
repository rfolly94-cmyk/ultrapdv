import { MENSAGEM_CAIXA_FECHADO_FINALIZAR } from "@/lib/caixa/mensagens";
import { MENSAGEM_TROCO_SEM_FORMA } from "@/lib/pdv/pagamentos-teto";

export const MENSAGEM_VENDA_SEM_CONFIRMACAO =
  "A conexão caiu antes da confirmação. A venda pode já ter sido registrada: confira em Vendas antes de fazer outra.";

/** Tela do PDV: ela guarda a chave e repete a mesma venda. */
export const MENSAGEM_VENDA_VERIFICAR_PDV =
  "A conexão caiu antes da confirmação e a venda pode já ter sido registrada.\nConfira a internet e use Verificar venda. É a mesma venda: ela não será gravada nem cobrada de novo.";

export function mensagemErroFinalizacaoPublica(erro: unknown) {
  const texto =
    erro instanceof Error
      ? erro.message
      : typeof erro === "string"
        ? erro
        : "";

  const limpo = String(texto ?? "").trim();
  if (!limpo) {
    return "Não foi possível finalizar a venda.";
  }

  if (/O caixa foi fechado/i.test(limpo)) {
    return MENSAGEM_CAIXA_FECHADO_FINALIZAR;
  }

  if (limpo.includes(MENSAGEM_TROCO_SEM_FORMA)) {
    return MENSAGEM_TROCO_SEM_FORMA;
  }

  if (/Estoque insuficiente/i.test(limpo)) {
    return limpo;
  }

  if (/estoque_movimentacoes_saldos_check/i.test(limpo)) {
    return "Não foi possível concluir a venda porque o estoque ficaria negativo. O histórico de movimentações exige saldo anterior e posterior maiores ou iguais a zero.";
  }

  if (
    /rpc_|postgres|permission denied|jwt|stack|function public\./i.test(limpo)
  ) {
    return "Não foi possível finalizar a venda.";
  }

  return limpo;
}
