import { notFound, redirect } from "next/navigation";

import { PainelReciboImpressao } from "@/components/impressao/painel-recibo-impressao";
import { carregarReciboVendaDaEmpresaAtiva } from "@/lib/impressao/carregar-recibo";
import { carregarLayoutReciboDaEmpresaAtiva } from "@/lib/impressao/recibo-layout-servidor";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ auto?: string }>;
};

export default async function ReciboVendaPage({
  params,
  searchParams,
}: PageProps) {
  const { id } = await params;
  const { auto } = await searchParams;
  const supabase = await createClient();
  const { data: claimsData, error: authError } = await supabase.auth.getClaims();

  if (authError || !claimsData?.claims?.sub) {
    redirect("/login");
  }

  const { data: vinculo } = await supabase
    .from("usuarios_empresas")
    .select("empresa_id")
    .eq("usuario_id", String(claimsData.claims.sub))
    .eq("principal", true)
    .eq("ativo", true)
    .maybeSingle();

  if (!vinculo) {
    redirect("/onboarding");
  }

  const recibo = await carregarReciboVendaDaEmpresaAtiva({
    supabase,
    empresaId: vinculo.empresa_id,
    vendaId: id,
  });

  if (!recibo) {
    notFound();
  }

  const layout = await carregarLayoutReciboDaEmpresaAtiva({
    empresaId: vinculo.empresa_id,
  });

  return (
    <main className="min-h-screen bg-zinc-100 px-3 py-4">
      <PainelReciboImpressao
        recibo={recibo}
        layout={layout}
        autoPrint={auto === "1"}
      />
    </main>
  );
}
