/** Mesmo prazo do batimento do motor: depois dele a recuperação já tratava a operação como abandonada. */
const CAPTURA_ABANDONADA_MS = 120_000;
const PRAZO_ENCERRAMENTO_MS = 15_000;

const SEM_BIBLIOTECA = new Set(["status", "situacao", "comprovantes_cancelamento", "encerrar_pendencia_administrativa", "vincular", "recuperar", "pendencias", "responder"]);

/** Manter igual a TravaBiblioteca.Necessaria, no motor. Comando novo espera pela maquininha até prova em contrário. */
export function precisaDaBiblioteca(comando) {
  return typeof comando === "string" && comando !== "" && !SEM_BIBLIOTECA.has(comando);
}

export function respostaMotorOcupado(comando) {
  return {
    ok: false,
    pagamentoRecebido: false,
    confirmada: false,
    nativo: false,
    codigo: comando === "recuperar_interrupcao" ? "operacao_em_execucao" : "motor_ocupado",
    erro: "A maquininha deste computador está em uso por outra operação. Aguarde terminar. Nenhuma cobrança foi iniciada.",
  };
}

/**
 * Uma operação por vez na biblioteca. A sessão continua ocupando enquanto o motor vive ou espera o operador.
 * O motor tem a própria trava do Windows: esta evita abrir um processo só para ele ser recusado.
 */
export function criarExclusividadeMotor(sessoes, { agora = Date.now, abandonoMs = CAPTURA_ABANDONADA_MS, encerramentoMs = PRAZO_ENCERRAMENTO_MS } = {}) {
  let reserva = false;
  const emUso = () => [...sessoes.values()].filter((sessao) => sessao.exclusiva);

  /** Tela fechada no meio de uma pergunta: cancela na biblioteca e, sem retorno, encerra. A recuperação conclui. */
  async function encerrarAbandonada(sessao) {
    const fim = new Promise((resolve) => sessao.child.once("close", resolve));
    sessao.child.stdin.write(`${JSON.stringify({ valor: "", cancelar: true })}\n`);
    let limite;
    await Promise.race([fim, new Promise((resolve) => { limite = setTimeout(resolve, encerramentoMs); })]);
    clearTimeout(limite);
    sessao.child.kill();
    sessoes.delete(sessao.id);
  }

  return {
    reservado: () => reserva,
    ocupado: () => reserva || emUso().length > 0,
    async reservar() {
      if (reserva) return false;
      reserva = true;
      for (const sessao of emUso()) {
        if (sessao.capturaDesde && agora() - sessao.capturaDesde > abandonoMs) await encerrarAbandonada(sessao);
      }
      if (emUso().length === 0) return true;
      reserva = false;
      return false;
    },
    /** A sessão vai acabar, mas a operação ainda não. */
    manter() {
      reserva = true;
    },
    liberar() {
      reserva = false;
    },
  };
}
