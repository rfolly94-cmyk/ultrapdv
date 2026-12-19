import { NextRequest } from "next/server";

import {
  mensagemBloqueioFiscalCobranca,
  normalizarItensPreValidacao,
  preValidarCarrinhoPdvNoServidor,
} from "@/lib/fiscal/motor-tributario/pre-validar-carrinho-servidor";
import { exigirPixIntegradoEmpresa } from "@/lib/pagamentos/pix/acesso-operacao";
import { ErroPixGeranet } from "@/lib/pagamentos/pix/erro";
import { resolverEmpresaPix } from "@/lib/pagamentos/pix/contexto";
import { emitirCobrancaPixPdv } from "@/lib/pagamentos/pix/geranet-pdv";
import { rejeitarModoAdulteradoNoCliente } from "@/lib/pagamentos/pix/modo-ativo";
import { erroPix, jsonPix } from "../../_shared";

export async function POST(request: NextRequest) {
  try {
    const { empresaId, supabase } = await resolverEmpresaPix();
    await exigirPixIntegradoEmpresa({
      empresaId,
      origem: "POST /api/pagamentos/pix/geranet/pdv/emitir",
    });
    const body = (await request.json()) as Record<string, unknown>;
    rejeitarModoAdulteradoNoCliente(body);

    // Pré-validação fiscal antes de criar a cobrança: com NFC-e automática,
    // erro impeditivo bloqueia. Os itens do navegador são só filtro.
    const fiscal = await preValidarCarrinhoPdvNoServidor(
      supabase,
      empresaId,
      normalizarItensPreValidacao(body.itens)
    );
    if (!fiscal.ok) {
      throw new ErroPixGeranet(
        "erro" in fiscal ? fiscal.erro : mensagemBloqueioFiscalCobranca(fiscal.impeditivos),
        422,
        "PRE_VALIDACAO_FISCAL"
      );
    }

    const resultado = await emitirCobrancaPixPdv({
      valor: Number(body.valor ?? 0),
      checkoutKey: String(body.checkout_key ?? ""),
      clienteId: body.cliente_id ? String(body.cliente_id) : null,
      saldoRestanteCentavos: Number(body.saldo_restante_centavos),
      body,
    });

    return jsonPix({
      ok: true,
      ...resultado,
    });
  } catch (error) {
    return erroPix(error);
  }
}
