import { acessoNuvem, corpoNuvem, responderNuvem } from "@/lib/pdv/tef/nuvem/acesso";
import { concluirPareamento, criarCodigoPareamento, listarCaixasPareados, revogarPareamento } from "@/lib/pdv/tef/nuvem/pareamento-servidor";

export const dynamic = "force-dynamic";

export async function GET() {
  const acesso = await acessoNuvem("revogar");
  return acesso.ok ? responderNuvem(await listarCaixasPareados(acesso.contexto)) : acesso.resposta;
}

/** Cria o código de uso único. */
export async function POST() {
  const acesso = await acessoNuvem("administrar");
  return acesso.ok ? responderNuvem(await criarCodigoPareamento(acesso.contexto)) : acesso.resposta;
}

/** Conclui com a prova assinada pelo Connector. */
export async function PUT(request: Request) {
  const acesso = await acessoNuvem("administrar");
  if (!acesso.ok) return acesso.resposta;
  const { codigo, chavePublica, envelope, nome } = await corpoNuvem(request);
  return responderNuvem(await concluirPareamento(acesso.contexto, { codigo, chavePublica, envelope, nome }));
}

export async function DELETE(request: Request) {
  const acesso = await acessoNuvem("revogar");
  if (!acesso.ok) return acesso.resposta;
  return responderNuvem(await revogarPareamento(acesso.contexto, (await corpoNuvem(request)).terminalId));
}
