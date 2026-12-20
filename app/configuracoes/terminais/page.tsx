import { ConfiguracoesModuleTabs } from "@/components/configuracoes/configuracoes-module-tabs";
import { PageShell } from "@/components/layout/page-shell";
import { PageAlert } from "@/components/ui/page-alert";
import { exigirEmpresaOperacionalOuRedirecionar } from "@/lib/assinatura/exigir-empresa-operacional";
import { exigirPermissaoOuRedirecionar } from "@/lib/permissoes/exigir-permissao";
import { temPermissao } from "@/lib/permissoes/tem-permissao";
import { credencialDoComputador } from "@/lib/terminais/cabecalho";
import { carregarPainelTerminais } from "@/lib/terminais/servidor";

import { TerminaisWorkspace } from "./terminais-workspace";

export const metadata = {
  title: "Terminais",
};

export default async function ConfiguracoesTerminaisPage() {
  const sessao = await exigirPermissaoOuRedirecionar({
    modulo: "configuracoes",
    acao: "acessar",
  });
  await exigirEmpresaOperacionalOuRedirecionar(sessao.empresaId);

  const [painel, credencial] = await Promise.all([
    carregarPainelTerminais(sessao.empresaId),
    credencialDoComputador(sessao.empresaId),
  ]);

  return (
    <PageShell
      title="Terminais"
      description="Computadores usados pela empresa. A identificação não consome licença."
      breadcrumb={[
        { label: "Configurações", href: "/configuracoes" },
        { label: "Terminais" },
      ]}
      tabs={<ConfiguracoesModuleTabs />}
    >
      {painel.disponivel ? (
        <TerminaisWorkspace
          terminais={painel.terminais}
          acessos={painel.acessos}
          eventos={painel.eventos}
          terminalAtualId={credencial?.terminalId ?? null}
          podeEditar={temPermissao(
            sessao.permissoes,
            "configuracoes",
            "editar_empresa"
          )}
          podeParear={sessao.perfil.trim().toLowerCase() === "administrador"}
        />
      ) : (
        <PageAlert type="aviso">
          {painel.motivo === "estrutura"
            ? "A identificação dos terminais ainda não está disponível neste sistema. Vendas e Caixa continuam funcionando normalmente."
            : "Não foi possível consultar os terminais agora. Tente novamente."}
        </PageAlert>
      )}
    </PageShell>
  );
}
