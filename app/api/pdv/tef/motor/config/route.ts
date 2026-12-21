import { obterPermissoesSessao } from "@/lib/permissoes/sessao";
import { temPermissao } from "@/lib/permissoes/tem-permissao";
import { MENSAGEM_SEM_PERMISSAO } from "@/lib/permissoes/erro";
import { classificarPendenciaSituacao } from "@/lib/pdv/tef/motor-csharp";
import { carregarConfiguracaoMotor } from "@/lib/pdv/tef/politica-empresa-servidor";
import { configSemComputador, montarRespostaConfig } from "@/lib/pdv/tef/resposta-config";
import { carregarSinaisCobranca } from "@/lib/pdv/tef/sinais-cobranca";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const sessao = await obterPermissoesSessao();
  if (!sessao) {
    return Response.json({ ok: false, podeCobrar: false, mensagem: "A empresa ativa não foi resolvida." }, { status: 401 });
  }
  if (!temPermissao(sessao.permissoes, "pdv", "finalizar_venda")) {
    return Response.json({ ok: false, podeCobrar: false, mensagem: MENSAGEM_SEM_PERMISSAO }, { status: 403 });
  }
  const corpo = (await request.json().catch(() => null)) as { origem?: unknown } | null;
  const daEmpresa = await carregarConfiguracaoMotor(sessao.empresaId);
  if (daEmpresa.transporte === "navegador") {
    // Só o cadastro da empresa. A situação da maquininha vem assinada pelo computador, em /nuvem/situacao.
    return Response.json({ ...configSemComputador(daEmpresa), codigo: "TRANSPORTE_NAVEGADOR", transporte: "navegador" });
  }
  const origem = typeof corpo?.origem === "string" ? corpo.origem : "";
  const carregado = await carregarSinaisCobranca(origem, sessao.empresaId);
  const { config, sinais, consulta } = carregado;
  const fonte = config.ambiente === "producao" ? carregado.producao : consulta;
  const pendencia = classificarPendenciaSituacao(fonte?.erro ?? "", fonte?.chave ?? "");
  return Response.json(montarRespostaConfig({
    config,
    sinais,
    conciliacao: consulta?.erro.includes("sem venda no PDV") ? consulta.erro : "",
    pendencia: pendencia.pendencia,
    chavePendente: pendencia.chave,
  }));
}
