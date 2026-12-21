import { acessoNuvem, corpoNuvem, responderNuvem } from "@/lib/pdv/tef/nuvem/acesso";
import { registrarResultado } from "@/lib/pdv/tef/nuvem/servidor";

export const dynamic = "force-dynamic";

/** Resultado assinado de uma cobrança. O estado vem do journal comprovado, nunca do navegador. */
export async function PUT(request: Request) {
  const acesso = await acessoNuvem("operar");
  if (!acesso.ok) return acesso.resposta;
  const { operacaoId, desafio, envelope } = await corpoNuvem(request);
  return responderNuvem(await registrarResultado(acesso.contexto, { operacaoId, desafio, envelope }));
}
