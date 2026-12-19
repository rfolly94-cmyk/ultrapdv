import { redirect } from "next/navigation";

import { DataTable, DataTableEmpty } from "@/components/ui/data-table";
import { PageAlert } from "@/components/ui/page-alert";
import { StatusBadge } from "@/components/ui/status-badge";
import { filtrarRegistrosDaEmpresaAtiva } from "@/lib/empresa/assert-registro-empresa-ativa";
import { erroTabelaMatrizAusente } from "@/lib/fiscal/motor-tributario/carregar-regras";
import { detectarConflitosMatriz } from "@/lib/fiscal/motor-tributario/resolver-regras";
import { CAMPOS_RESULTADO_MATRIZ, type RegraMatrizTributaria } from "@/lib/fiscal/motor-tributario/tipos";
import { obterPermissoesSessao } from "@/lib/permissoes/sessao";
import { temPermissao } from "@/lib/permissoes/tem-permissao";
import { createClient } from "@/lib/supabase/server";

import { alternarRegraMatriz, salvarRegraMatriz } from "./actions";
import { RegraMatrizForm, type RegraEdicao } from "./regra-matriz-form";
import { SimuladorTributacao } from "./simulador-tributacao";

export const dynamic = "force-dynamic";

type PageProps = {
  searchParams: Promise<{ erro?: string; sucesso?: string; editar?: string; novo?: string }>;
};

function resumoCriterios(r: RegraMatrizTributaria) {
  const partes: string[] = [];
  if (r.crt) partes.push(`CRT ${r.crt}`);
  if (r.modelo) partes.push(`modelo ${r.modelo}`);
  if (r.operacao) partes.push(String(r.operacao));
  if (r.uf_destino) partes.push(`UF ${r.uf_destino}`);
  if (r.ncm_prefixo) partes.push(`NCM ${r.ncm_prefixo}*`);
  if (r.cest) partes.push(`CEST ${r.cest}`);
  if (r.grupo_fiscal_id) partes.push("grupo");
  if (r.produto_id) partes.push("produto");
  if (r.natureza_operacao_id) partes.push("natureza");
  if (r.tipo_destinatario) partes.push(String(r.tipo_destinatario).replace("_", " "));
  if (r.consumidor_final !== null && r.consumidor_final !== undefined) partes.push(r.consumidor_final ? "cons. final" : "revenda");
  return partes.join(" · ") || "Todas as operações";
}

function resumoResultado(r: RegraMatrizTributaria) {
  return CAMPOS_RESULTADO_MATRIZ.filter((c) => r[c] !== null && r[c] !== undefined && r[c] !== "")
    .map((c) => `${c}=${String(r[c])}`)
    .slice(0, 4)
    .join(", ");
}

export default async function MatrizTributariaPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const supabase = await createClient();
  const { data: claimsData, error: authError } = await supabase.auth.getClaims();
  if (authError || !claimsData?.claims?.sub) redirect("/login");

  const { data: vinculo } = await supabase
    .from("usuarios_empresas")
    .select("empresa_id")
    .eq("usuario_id", String(claimsData.claims.sub))
    .eq("principal", true)
    .eq("ativo", true)
    .maybeSingle();
  if (!vinculo) redirect("/onboarding");
  const empresaId = String(vinculo.empresa_id);

  const sessao = await obterPermissoesSessao();
  const podeVer = Boolean(sessao && temPermissao(sessao.permissoes, "fiscal", "acessar"));
  const podeEditar = Boolean(sessao && temPermissao(sessao.permissoes, "fiscal", "configurar_fiscal"));
  if (!podeVer) {
    return (
      <div className="updv-config">
        <PageAlert type="erro">Você não tem permissão para ver a configuração fiscal.</PageAlert>
      </div>
    );
  }

  const [regrasResult, fiscalResult, gruposResult, produtosResult, naturezasResult] = await Promise.all([
    supabase.from("fiscal_matriz_regras").select("*").eq("empresa_id", empresaId).order("vigencia_inicio", { ascending: false }),
    supabase.from("empresas_fiscal").select("empresa_id, codigo_regime_tributario, uf").eq("empresa_id", empresaId).maybeSingle(),
    supabase.from("grupos_fiscais").select("id, empresa_id, nome").eq("empresa_id", empresaId).eq("ativo", true).order("nome"),
    supabase.from("produtos").select("id, empresa_id, nome").eq("empresa_id", empresaId).eq("ativo", true).order("nome").limit(1000),
    supabase.from("fiscal_naturezas_operacao").select("id, empresa_id, descricao").eq("empresa_id", empresaId).eq("ativo", true).order("descricao"),
  ]);

  const matrizDisponivel = !(regrasResult.error && erroTabelaMatrizAusente(regrasResult.error));
  const regras = filtrarRegistrosDaEmpresaAtiva((regrasResult.data ?? []) as RegraMatrizTributaria[], empresaId);
  const grupos = filtrarRegistrosDaEmpresaAtiva(gruposResult.data ?? [], empresaId).map((g) => ({ id: String(g.id), nome: String(g.nome) }));
  const produtos = filtrarRegistrosDaEmpresaAtiva(produtosResult.data ?? [], empresaId).map((p) => ({ id: String(p.id), nome: String(p.nome) }));
  const naturezas = filtrarRegistrosDaEmpresaAtiva(naturezasResult.data ?? [], empresaId).map((n) => ({
    id: String(n.id),
    nome: String(n.descricao),
  }));
  const fiscal = fiscalResult.data && String(fiscalResult.data.empresa_id) === empresaId ? fiscalResult.data : null;
  const conflitos = detectarConflitosMatriz(regras);
  const regraEdicao = params.editar ? regras.find((r) => r.id === params.editar) ?? null : null;
  const mostrarFormulario = podeEditar && matrizDisponivel && Boolean(regraEdicao || params.novo);

  return (
    <div className="updv-config space-y-5">
      <div className="flex items-start justify-between gap-4">
        <p className="max-w-3xl text-sm text-zinc-600">
          Regras da empresa que ajustam a tributação do grupo fiscal por regime, produto, NCM, natureza, destino e
          vigência. A regra mais específica vence; duas regras igualmente específicas com resultados diferentes
          bloqueiam a emissão. As tabelas oficiais são só referência: quem decide é esta matriz.
        </p>
        {podeEditar && matrizDisponivel ? (
          <a href="/configuracoes/fiscal/matriz?novo=1" className="updv-btn updv-btn-primary shrink-0">Nova regra</a>
        ) : null}
      </div>

      {params.erro ? <PageAlert type="erro">{params.erro}</PageAlert> : null}
      {params.sucesso ? <PageAlert type="sucesso">{params.sucesso}</PageAlert> : null}
      {!matrizDisponivel ? (
        <PageAlert type="aviso">
          A matriz tributária ainda não está habilitada neste ambiente. A emissão segue usando só o grupo fiscal de cada produto.
        </PageAlert>
      ) : null}
      {conflitos.length > 0 ? (
        <PageAlert type="erro">
          Há {conflitos.length} conflito(s) entre regras ativas. As emissões que caírem nelas serão bloqueadas até a correção.
        </PageAlert>
      ) : null}

      {mostrarFormulario ? (
        <RegraMatrizForm
          action={salvarRegraMatriz}
          regra={regraEdicao as RegraEdicao | null}
          crtEmpresa={fiscal ? Number(fiscal.codigo_regime_tributario) || null : null}
          grupos={grupos}
          produtos={produtos}
          naturezas={naturezas}
        />
      ) : null}

      {matrizDisponivel ? (
        <div className="rounded-md border border-zinc-200 bg-white">
          <DataTable minWidth={900}>
            <thead>
              <tr>
                <th>Regra</th>
                <th>Quando</th>
                <th>Resultado</th>
                <th>Vigência</th>
                <th>Versão</th>
                <th>Status</th>
                <th>Ações</th>
              </tr>
            </thead>
            <tbody>
              {regras.length === 0 ? (
                <DataTableEmpty colSpan={7}>Nenhuma regra. A emissão usa o grupo fiscal de cada produto.</DataTableEmpty>
              ) : (
                regras.map((r) => (
                  <tr key={r.id}>
                    <td>{r.nome}</td>
                    <td>{resumoCriterios(r)}</td>
                    <td className="max-w-[260px] truncate" title={resumoResultado(r)}>{resumoResultado(r)}</td>
                    <td>
                      {r.vigencia_inicio}
                      {r.vigencia_fim ? ` a ${r.vigencia_fim}` : " em diante"}
                    </td>
                    <td>{r.versao}</td>
                    <td><StatusBadge status={r.ativo ? "ativo" : "inativo"} /></td>
                    <td>
                      {podeEditar ? (
                        <div className="flex flex-wrap justify-end gap-2">
                          <a href={`/configuracoes/fiscal/matriz?editar=${r.id}`} className="updv-btn-row">Editar</a>
                          <form action={alternarRegraMatriz}>
                            <input type="hidden" name="id" value={r.id} />
                            <input type="hidden" name="ativo" value={r.ativo ? "false" : "true"} />
                            <button type="submit" className="updv-btn-row">{r.ativo ? "Desativar" : "Ativar"}</button>
                          </form>
                        </div>
                      ) : null}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </DataTable>
        </div>
      ) : null}

      <SimuladorTributacao produtos={produtos} naturezas={naturezas} ufEmitente={String(fiscal?.uf ?? "")} />
    </div>
  );
}
