import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

import { carregarConfiguracaoCaixaEmpresa } from "./carregar";
import { caixaVisivelParaUsuario } from "./historico";

/**
 * Caixas que um usuário sem permissão de administrador pode ver, dos mais novos
 * para os mais antigos (até 1000). Empresa e usuário vêm da sessão.
 */
export async function idsCaixasVisiveis(empresaId: string, usuarioId: string) {
  const supabase = createAdminClient();
  const { porTerminal } = await carregarConfiguracaoCaixaEmpresa(supabase, empresaId);
  let consulta = supabase
    .from("caixas")
    .select("id, por_terminal, usuario_abertura_id")
    .eq("empresa_id", empresaId);
  if (porTerminal) {
    consulta = consulta.eq("usuario_abertura_id", usuarioId);
  }
  const { data, error } = await consulta
    .order("aberto_em", { ascending: false })
    .limit(1000);
  if (error) {
    throw new Error("Não foi possível conferir os caixas do operador.");
  }
  return new Set(
    (data ?? [])
      .filter((linha) =>
        caixaVisivelParaUsuario({
          caixa: {
            por_terminal: linha.por_terminal,
            usuario_abertura_id: String(linha.usuario_abertura_id),
          },
          usuarioId,
          gestor: false,
          modoIndependente: porTerminal,
        })
      )
      .map((linha) => String(linha.id))
  );
}
