import { acessoNuvem, corpoNuvem, responderNuvem } from "@/lib/pdv/tef/nuvem/acesso";
import { concluirConsultaSituacao, iniciarConsultaSituacao } from "@/lib/pdv/tef/nuvem/pareamento-servidor";

export const dynamic = "force-dynamic";

/** Emite o desafio da consulta. */
export async function POST() {
  const acesso = await acessoNuvem("consultar");
  return acesso.ok ? responderNuvem(iniciarConsultaSituacao(acesso.contexto)) : acesso.resposta;
}

/** Confere a resposta assinada pelo caixa. */
export async function PUT(request: Request) {
  const acesso = await acessoNuvem("consultar");
  if (!acesso.ok) return acesso.resposta;
  const { desafio, envelope } = await corpoNuvem(request);
  return responderNuvem(await concluirConsultaSituacao(acesso.contexto, { desafio, envelope }));
}
