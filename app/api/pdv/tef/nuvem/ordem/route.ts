import { acessoNuvem, corpoNuvem, responderNuvem } from "@/lib/pdv/tef/nuvem/acesso";
import { concluirOrdem, emitirOrdem } from "@/lib/pdv/tef/nuvem/servidor";

export const dynamic = "force-dynamic";

/** Emite a ordem assinada para uma operação. As operações de administrador são conferidas em `emitirOrdem`. */
export async function POST(request: Request) {
  const acesso = await acessoNuvem("operar");
  if (!acesso.ok) return acesso.resposta;
  const { desafio, envelope, comando, chave, parcelas, ambiente, operacaoId, retomada, autorizarPinPad } = await corpoNuvem(request);
  return responderNuvem(await emitirOrdem(acesso.contexto, { desafio, envelope, comando, chave, parcelas, ambiente, operacaoId, retomada, autorizarPinPad }));
}

/** Retorno assinado de uma ordem sem valor. */
export async function PUT(request: Request) {
  const acesso = await acessoNuvem("operar");
  if (!acesso.ok) return acesso.resposta;
  const { operacaoId, envelope } = await corpoNuvem(request);
  return responderNuvem(await concluirOrdem(acesso.contexto, { operacaoId, envelope }));
}
