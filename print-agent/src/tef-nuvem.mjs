import { lerTerminalEmpresa, obterTerminalEmpresa } from "./tef-terminal.mjs";

/** Anunciado no /health para o sistema reconhecer um Connector que ainda não pareia. */
export const RECURSO_PAREAMENTO = "tef-nuvem-pareamento-v1";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ALEATORIO = /^[A-Za-z0-9_-]{43}$/;
const CAMPOS_ENVELOPE = ["versao", "tipo", "kid", "corpo", "assinatura"];

export function ehComandoNuvem(comando) {
  return comando === "nuvem_parear" || comando === "nuvem_situacao";
}

/**
 * Monta o pedido só com o que o pareamento e a consulta usam. Nada do navegador escolhe
 * terminal, dispositivo ou pasta. A consulta nunca cria terminal.
 */
export function prepararPedidoNuvem(corpo, { raiz, dispositivoId }) {
  const empresaId = String(corpo?.empresaId ?? "").toLowerCase();
  const codigo = corpo?.codigo;
  if (!UUID.test(empresaId) || typeof codigo !== "string" || !ALEATORIO.test(codigo)) {
    return recusa("pedido_invalido", "O pedido assinado não é válido. Nada foi alterado.");
  }
  const dispositivo = String(dispositivoId ?? "").toLowerCase();
  if (!UUID.test(dispositivo)) {
    return recusa("DISPOSITIVO_INVALIDO", "A identificação deste computador não pôde ser lida. Nada foi alterado.");
  }
  const atual = lerTerminalEmpresa(raiz, empresaId);
  if (atual.estado === "ilegivel") {
    return recusa("TERMINAL_ILEGIVEL", "A identificação deste terminal não pôde ser lida. O TEF foi bloqueado para não esconder uma operação anterior. Nenhum arquivo foi alterado. Acione o suporte.");
  }
  if (atual.estado === "ausente" && corpo.comando === "nuvem_situacao") {
    return recusa("terminal_nao_pareado", "Este caixa ainda não foi pareado.");
  }
  return {
    ok: true,
    pedido: {
      comando: corpo.comando,
      empresaId,
      terminalId: atual.terminalId ?? obterTerminalEmpresa(raiz, empresaId),
      dispositivoId: dispositivo,
      codigo,
      raizJournals: raiz,
    },
  };
}

function recusa(codigo, erro) {
  return { ok: false, resposta: { ok: false, pagamentoRecebido: false, codigo, erro } };
}

export function respostaNuvem(bruto) {
  const envelope = bruto?.envelope;
  const assinado = envelope && typeof envelope === "object" && CAMPOS_ENVELOPE.every((campo) => campo in envelope);
  if (!assinado) {
    const codigo = typeof bruto?.codigo === "string" ? bruto.codigo : "MOTOR_SEM_RESPOSTA";
    const erro = typeof bruto?.erro === "string" ? bruto.erro : "O motor TEF deste computador não respondeu. Nada foi alterado.";
    return { ok: false, pagamentoRecebido: false, codigo, erro };
  }
  return {
    ok: true,
    pagamentoRecebido: false,
    codigo: bruto.codigo,
    envelope: Object.fromEntries(CAMPOS_ENVELOPE.map((campo) => [campo, envelope[campo]])),
    ...(typeof bruto.chavePublica === "string" ? { chavePublica: bruto.chavePublica } : {}),
  };
}
