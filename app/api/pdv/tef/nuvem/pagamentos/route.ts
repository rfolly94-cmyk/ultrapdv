import { acessoNuvem, corpoNuvem, responderNuvem } from "@/lib/pdv/tef/nuvem/acesso";
import { listarPagamentos, resolverPagamento } from "@/lib/pdv/tef/nuvem/servidor";

export const dynamic = "force-dynamic";

/** Pagamentos da maquininha sem conclusão ou sem venda. */
export async function POST(request: Request) {
  const acesso = await acessoNuvem("operar");
  if (!acesso.ok) return acesso.resposta;
  const { dispositivoId } = await corpoNuvem(request);
  return responderNuvem(await listarPagamentos(acesso.contexto, dispositivoId));
}

/** Administrador declara que o pagamento foi conferido fora do sistema. */
export async function PUT(request: Request) {
  const acesso = await acessoNuvem("configurar");
  if (!acesso.ok) return acesso.resposta;
  const { operacaoId, motivo } = await corpoNuvem(request);
  return responderNuvem(await resolverPagamento(acesso.contexto, { operacaoId, motivo }));
}
