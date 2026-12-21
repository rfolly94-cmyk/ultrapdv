import { acessoNuvem, corpoNuvem, responderNuvem } from "@/lib/pdv/tef/nuvem/acesso";
import { consultarSituacao, iniciarSituacao } from "@/lib/pdv/tef/nuvem/servidor";

export const dynamic = "force-dynamic";

/** Diz qual chave deve assinar e emite o desafio da consulta. */
export async function POST(request: Request) {
  const acesso = await acessoNuvem("operar");
  if (!acesso.ok) return acesso.resposta;
  const { dispositivoId } = await corpoNuvem(request);
  return responderNuvem(await iniciarSituacao(acesso.contexto, dispositivoId));
}

/** Confere a resposta assinada pelo computador. */
export async function PUT(request: Request) {
  const acesso = await acessoNuvem("operar");
  if (!acesso.ok) return acesso.resposta;
  const { desafio, envelope } = await corpoNuvem(request);
  return responderNuvem(await consultarSituacao(acesso.contexto, { desafio, envelope }));
}
