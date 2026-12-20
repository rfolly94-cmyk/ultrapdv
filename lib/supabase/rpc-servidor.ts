import "server-only";

import { createAdminClient } from "./admin";

/** Funções que o navegador não executa diretamente no banco. */
export type RpcServidor =
  | "rpc_abrir_caixa"
  | "rpc_movimentar_caixa"
  | "rpc_iniciar_fechamento_caixa"
  | "rpc_confirmar_fechamento_caixa"
  | "rpc_reabrir_caixa"
  | "rpc_definir_controle_caixa"
  | "rpc_definir_fechamento_caixa_cego"
  | "rpc_definir_abrir_gaveta_apos_venda_dinheiro"
  | "rpc_registrar_abertura_gaveta"
  | "rpc_finalizar_venda"
  | "rpc_finalizar_venda_com_caixa"
  | "rpc_editar_venda_pdv"
  | "rpc_cancelar_venda_comercial"
  | "rpc_cancelar_itens_carteira"
  | "rpc_registrar_devolucao_venda"
  | "rpc_receber_carteira_cliente"
  | "rpc_receber_carteira_com_caixa"
  | "rpc_estornar_recebimento_carteira"
  | "rpc_estornar_recebimento_carteira_com_caixa"
  | "rpc_abrir_caixa_terminal"
  | "rpc_identificar_terminal"
  | "rpc_registrar_logout_terminal"
  | "rpc_renomear_terminal"
  | "rpc_ativar_terminal"
  | "rpc_desativar_terminal"
  | "rpc_substituir_computador_terminal";

/**
 * Executa a função em nome do usuário da sessão, pela porta `srv_*` do banco.
 *
 * Chame somente depois de validar sessão, plano e permissão. `usuarioId` vem
 * das claims da sessão, nunca do corpo da requisição. O banco confere de novo
 * o vínculo do usuário com a empresa ativa.
 */
export function rpcServidor(
  usuarioId: string,
  nome: RpcServidor,
  args: Record<string, unknown>
) {
  return createAdminClient().rpc(nome.replace(/^rpc_/, "srv_"), {
    ...args,
    p_usuario_id: usuarioId,
  });
}
