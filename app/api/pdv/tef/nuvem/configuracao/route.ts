import { acessoNuvem, corpoNuvem, responderNuvem } from "@/lib/pdv/tef/nuvem/acesso";
import { alterarConfiguracaoNuvem, autorizarProducaoNuvem, listarConfiguracaoNuvem } from "@/lib/pdv/tef/nuvem/servidor";

export const dynamic = "force-dynamic";

/** Pontos de captura por terminal e forma de cobrar. */
export async function GET() {
  const acesso = await acessoNuvem("configurar");
  return acesso.ok ? responderNuvem(await listarConfiguracaoNuvem(acesso.contexto)) : acesso.resposta;
}

export async function PUT(request: Request) {
  const acesso = await acessoNuvem("configurar");
  if (!acesso.ok) return acesso.resposta;
  const corpo = await corpoNuvem(request);
  return responderNuvem(
    corpo.acao === "autorizar_producao"
      ? await autorizarProducaoNuvem(acesso.contexto, { desafio: corpo.desafio, envelope: corpo.envelope })
      : await alterarConfiguracaoNuvem(acesso.contexto, corpo),
  );
}
