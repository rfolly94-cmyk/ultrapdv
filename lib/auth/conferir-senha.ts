import "server-only";

import { createClient as criarClienteAvulso } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";

/**
 * Confirma que quem pede sabe a senha do próprio login: um cookie copiado não
 * basta para parear um computador nem para desligar a proteção das vendas.
 * A senha não é guardada nem registrada, e o acesso aberto aqui é encerrado.
 */
export async function conferirSenha(
  usuarioId: string,
  senha: unknown
): Promise<{ ok: true } | { ok: false; erro: string }> {
  const password = typeof senha === "string" ? senha : "";
  if (!password) {
    return { ok: false, erro: "Informe a sua senha para continuar." };
  }
  const { data } = await (await createClient()).auth.getClaims();
  const email = data?.claims?.sub === usuarioId ? data.claims.email : undefined;
  if (!email) {
    return { ok: false, erro: "Não foi possível conferir a senha. Entre de novo no sistema." };
  }
  const avulso = criarClienteAvulso(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    }
  );
  const { data: entrada, error } = await avulso.auth.signInWithPassword({
    email,
    password,
  });
  if (error || entrada.user?.id !== usuarioId) {
    return {
      ok: false,
      erro:
        error && error.code !== "invalid_credentials"
          ? "Não foi possível conferir a senha agora. Aguarde um momento e tente de novo."
          : "Senha incorreta.",
    };
  }
  await avulso.auth.signOut({ scope: "local" }).catch(() => undefined);
  return { ok: true };
}
