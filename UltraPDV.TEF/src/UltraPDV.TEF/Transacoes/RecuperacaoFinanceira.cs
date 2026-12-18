using System.Text;
using UltraPDV.TEF.Interop;
using UltraPDV.TEF.Nucleo;
using UltraPDV.TEF.Persistencia;

namespace UltraPDV.TEF.Transacoes;

/// <summary>
/// Recuperação de queda, reinício ou processo morto.
/// PW_iInit = 0 não prova ausência de pendência. A sonda oficial é PW_iNewTransac:
/// PWRET_FROMHOSTPENDTRN (-2599) seguido de PWINFO_PND* e, quando couber, PW_iConfirmation.
/// PWCNF_REV_PWR_AUT (0x00083131) só desfaz autorização ainda não confirmada e sem venda.
/// </summary>
public static class EtapasTef
{
    public const string Registrada = "registrada";
    public const string AguardandoCartao = "aguardando_cartao";
    public const string CartaoCapturado = "cartao_capturado";
    public const string ComunicacaoHost = "comunicacao_host";
    public const string AutorizacaoRecebida = "autorizacao_recebida";
    public const string AguardandoConfirmacao = "aguardando_confirmacao";
    public const string ConfirmacaoEnviada = "confirmacao_enviada";
    public const string ConfirmacaoConcluida = "confirmacao_concluida";
    public const string VendaFinalizada = "venda_finalizada";

    public static int Ordem(string? etapa) => etapa switch
    {
        Registrada => 1,
        AguardandoCartao => 2,
        CartaoCapturado => 3,
        ComunicacaoHost => 4,
        AutorizacaoRecebida => 5,
        AguardandoConfirmacao => 6,
        ConfirmacaoEnviada => 7,
        ConfirmacaoConcluida => 8,
        VendaFinalizada => 9,
        _ => 0,
    };

    public static string AcrescentarHistorico(string? historico, string etapa, DateTimeOffset quando)
    {
        var linha = etapa + "|" + quando.ToString("O", System.Globalization.CultureInfo.InvariantCulture);
        var linhas = string.IsNullOrEmpty(historico)
            ? new List<string>()
            : historico.Split('\n', StringSplitOptions.RemoveEmptyEntries).ToList();
        linhas.Add(linha);
        if (linhas.Count > 30)
        {
            linhas.RemoveRange(0, linhas.Count - 30);
        }

        return string.Join('\n', linhas);
    }
}

public sealed record SondaPendencia(
    short CodigoInicializacao,
    short CodigoNovaTransacao,
    bool LeituraConcluida,
    string Requisicao,
    string ReferenciaLocal,
    string ReferenciaExterna,
    string Estabelecimento,
    string Autorizador,
    bool ServidorPendente)
{
    public bool InicializacaoAceita => CodigoInicializacao == CodigosPgWeb.Ok;

    public bool PendenciaHost => CodigoNovaTransacao == CodigosPgWeb.FromHostPendTrn;

    public bool HaReferencias =>
        !string.IsNullOrWhiteSpace(Requisicao)
        && !string.IsNullOrWhiteSpace(ReferenciaLocal)
        && !string.IsNullOrWhiteSpace(ReferenciaExterna)
        && !string.IsNullOrWhiteSpace(Estabelecimento)
        && !string.IsNullOrWhiteSpace(Autorizador);

    /// <summary>
    /// Prova de que não há confirmação pendente: PW_iNewTransac devolveu PWRET_OK
    /// e os cinco PWINFO_PND* voltaram vazios. PW_iInit = 0, sozinho, não chega aqui.
    /// PWINFO_SERVERPND sem essas referências não identifica uma autorização.
    /// </summary>
    public bool SemPendenciaComprovada =>
        InicializacaoAceita
        && CodigoNovaTransacao == CodigosPgWeb.Ok
        && LeituraConcluida
        && !HaReferencias
        && string.IsNullOrWhiteSpace(Requisicao)
        && string.IsNullOrWhiteSpace(ReferenciaLocal)
        && string.IsNullOrWhiteSpace(ReferenciaExterna)
        && string.IsNullOrWhiteSpace(Estabelecimento)
        && string.IsNullOrWhiteSpace(Autorizador);

    public bool Inconclusiva => !SemPendenciaComprovada && !HaReferencias;
}

public static class RecuperacaoFinanceira
{
    public const string Ignorar = "ignorar";
    public const string Interromper = "interromper";
    public const string Desfazer = "desfazer";
    public const string Confirmar = "confirmar";
    public const string Bloquear = "bloquear";
    public const string ReconhecerConfirmacao = "reconhecer_confirmacao";

    public static bool OperacaoFinanceira(JournalOperacao journal) =>
        journal.Operacao is "venda" or "cancelamento";

    public static bool StatusAberto(JournalOperacao journal) =>
        journal.Status is "executando" or "resultado_desconhecido" or "aguardando_confirmacao";

    public static bool EmExecucaoReal(JournalOperacao journal, Func<int, bool> processoVivo, DateTimeOffset agora)
    {
        if (journal.ProcessoId is not int processo || journal.BatimentoEm is not DateTimeOffset batimento)
        {
            return false;
        }

        return processoVivo(processo) && agora - batimento < TimeSpan.FromMinutes(2);
    }

    public static bool AutorizadaLocalmente(JournalOperacao journal)
    {
        if (EtapasTef.Ordem(journal.Etapa) >= 5)
        {
            return true;
        }

        if (journal.Status is "aguardando_confirmacao" or "confirmada")
        {
            return true;
        }

        return !string.IsNullOrWhiteSpace(journal.NumeroRequisicao)
            || !string.IsNullOrWhiteSpace(journal.ReferenciaLocal)
            || !string.IsNullOrWhiteSpace(journal.ReferenciaExterna);
    }

    public static bool ConfirmadaLocalmente(JournalOperacao journal) =>
        journal.VendaId is not null
        || journal.Etapa is EtapasTef.ConfirmacaoConcluida or EtapasTef.VendaFinalizada
        || (journal.Status == "confirmada" && journal.PagamentoRecebido && journal.ConfirmacaoChamada);

    public static string Decidir(JournalOperacao journal, SondaPendencia? sonda, bool processoVivo)
    {
        if (!OperacaoFinanceira(journal) || !StatusAberto(journal))
        {
            return Ignorar;
        }

        if (processoVivo && journal.Status == "executando")
        {
            return Ignorar;
        }

        if (sonda is null || sonda.Inconclusiva)
        {
            return Bloquear;
        }

        if (journal.VendaId is not null || (journal.PagamentoRecebido && journal.ConfirmacaoChamada))
        {
            if (sonda.HaReferencias)
            {
                return Confirmar;
            }

            return journal.Status == "confirmada" ? Ignorar : ReconhecerConfirmacao;
        }

        if (sonda.HaReferencias)
        {
            if (ConfirmadaLocalmente(journal) || journal.Etapa == EtapasTef.ConfirmacaoEnviada)
            {
                return Confirmar;
            }

            return Desfazer;
        }

        if (!sonda.SemPendenciaComprovada)
        {
            return Bloquear;
        }

        if (journal.Etapa is EtapasTef.ConfirmacaoEnviada or EtapasTef.ConfirmacaoConcluida)
        {
            return ReconhecerConfirmacao;
        }

        if (AutorizadaLocalmente(journal))
        {
            return Bloquear;
        }

        return Interromper;
    }

    /// <summary>
    /// Descobre a quem pertence a transação que a PayGo informou como pendente, entre todos os journals do terminal.
    /// Conhecida e aceita pela automação: confirmar. Conhecida e desfeita ou recusada: desfazer.
    /// Desconhecida: desfazer. Identificação parcial: bloquear, porque desfazer poderia anular uma venda paga.
    /// </summary>
    public static (string Acao, JournalOperacao? Dono) DecidirPendencia(IEnumerable<JournalOperacao> journals, SondaPendencia pendencia)
    {
        if (!pendencia.HaReferencias)
        {
            return (Bloquear, null);
        }

        var donos = new List<JournalOperacao>();
        foreach (var journal in journals)
        {
            var identidade = CompararIdentidade(journal, pendencia);
            if (identidade is null)
            {
                return (Bloquear, null);
            }

            if (identidade.Value)
            {
                donos.Add(journal);
            }
        }

        if (donos.Count == 0)
        {
            return (Desfazer, null);
        }

        var aceita = AceitaPelaAutomacao(donos[0]);
        return donos.All(dono => AceitaPelaAutomacao(dono) == aceita)
            ? (aceita ? Confirmar : Desfazer, donos[0])
            : (Bloquear, null);
    }

    /// <summary>
    /// true: é a mesma transação. false: é outra. null: não dá para afirmar.
    /// A requisição sozinha não basta, porque a numeração pode recomeçar depois de uma reinstalação.
    /// </summary>
    private static bool? CompararIdentidade(JournalOperacao journal, SondaPendencia pendencia)
    {
        if (string.IsNullOrWhiteSpace(journal.NumeroRequisicao))
        {
            return OperacaoFinanceira(journal) && AceitaPelaAutomacao(journal) ? null : false;
        }

        var iguais = 0;
        var diferentes = 0;
        foreach (var (gravado, informado) in new[]
        {
            (journal.NumeroRequisicao, pendencia.Requisicao),
            (journal.ReferenciaLocal, pendencia.ReferenciaLocal),
            (journal.ReferenciaExterna, pendencia.ReferenciaExterna),
        })
        {
            if (string.IsNullOrWhiteSpace(gravado))
            {
                continue;
            }

            if (string.Equals(gravado.Trim(), informado.Trim(), StringComparison.Ordinal))
            {
                iguais++;
            }
            else
            {
                diferentes++;
            }
        }

        if (iguais == 0)
        {
            return false;
        }

        if (diferentes == 0)
        {
            return iguais >= 2 ? true : null;
        }

        return iguais == 1 && diferentes == 2 ? false : null;
    }

    private static bool AceitaPelaAutomacao(JournalOperacao journal)
    {
        if (journal.VendaId is not null || journal.PagamentoRecebido)
        {
            return true;
        }

        return journal.Status switch
        {
            "confirmada" or "cancelada" or "aprovada_sem_confirmacao" or "administrativa" or "instalada" or "desinstalada" or "configurada" => true,
            "interrompida" => false,
            _ => journal.ConfirmacaoChamada || journal.Etapa is EtapasTef.ConfirmacaoEnviada or EtapasTef.ConfirmacaoConcluida,
        };
    }

    /// <summary>
    /// Responde à PayGo com os dados recebidos e registra a resposta no histórico do journal dono.
    /// Não altera a situação nem a data da venda original.
    /// </summary>
    public static short ResponderPendencia(
        RepositorioJournal journals,
        IBibliotecaPgWeb biblioteca,
        SondaPendencia pendencia,
        string acao,
        JournalOperacao? dono)
    {
        var codigo = biblioteca.Confirmar(
            acao == Confirmar ? ConfirmacaoPgWeb.Automatica : ConfirmacaoPgWeb.DesfazimentoEnergia,
            pendencia.Requisicao,
            pendencia.ReferenciaLocal,
            pendencia.ReferenciaExterna,
            pendencia.Estabelecimento,
            pendencia.Autorizador);
        if (dono is not null)
        {
            var etapa = codigo != CodigosPgWeb.Ok
                ? "pendencia_sem_resposta"
                : acao == Confirmar ? "pendencia_confirmada" : "pendencia_desfeita";
            journals.Atualizar(dono with { Historico = EtapasTef.AcrescentarHistorico(dono.Historico, etapa, DateTimeOffset.UtcNow) });
        }

        return codigo;
    }

    public static bool LegadoCabeNaHomologacao(string diretorioHomologacao, DateTimeOffset journalEm)
    {
        var producao = DiretorioProducaoIrmao(diretorioHomologacao);
        var logHomologacao = LogMaisRecente(diretorioHomologacao);
        var logProducao = producao is null ? null : LogMaisRecente(producao);
        if (logHomologacao is null || logHomologacao.Value < journalEm.AddMinutes(-2))
        {
            return false;
        }

        return logProducao is null || logProducao.Value < journalEm.AddMinutes(-2);
    }

    public static string? DiretorioProducaoIrmao(string diretorio)
    {
        var cheio = Path.GetFullPath(diretorio);
        var terminal = Path.GetFullPath(Path.Combine(cheio, ".."));
        var producao = Path.Combine(terminal, "producao", "Data");
        return Directory.Exists(producao) ? producao : null;
    }

    public static SondaPendencia Sondar(IBibliotecaPgWeb biblioteca, string diretorio)
    {
        var inicio = biblioteca.Inicializar(diretorio);
        if (inicio != CodigosPgWeb.Ok)
        {
            return new SondaPendencia(inicio, short.MinValue, false, "", "", "", "", "", false);
        }

        return SondarIniciada(biblioteca);
    }

    private static SondaPendencia SondarIniciada(IBibliotecaPgWeb biblioteca)
    {
        return LerPendencia(biblioteca, biblioteca.NovaTransacao(OperacaoPgWeb.Venda));
    }

    /// <summary>Lê os PWINFO_PND* da transação que a biblioteca acabou de informar como pendente.</summary>
    public static SondaPendencia LerPendencia(IBibliotecaPgWeb biblioteca, short nova)
    {
        const short inicio = CodigosPgWeb.Ok;
        if (nova != CodigosPgWeb.Ok && nova != CodigosPgWeb.FromHostPendTrn)
        {
            return new SondaPendencia(inicio, nova, false, "", "", "", "", "", false);
        }

        var leitura = true;
        string? Ler(ushort informacao, out bool semDado)
        {
            Span<byte> buffer = stackalloc byte[128];
            var codigo = biblioteca.LerResultado((short)informacao, buffer);
            if (codigo == CodigosPgWeb.NoData || (nova == CodigosPgWeb.Ok && codigo == CodigosPgWeb.TrnNotInit))
            {
                semDado = true;
                return "";
            }

            if (codigo != CodigosPgWeb.Ok)
            {
                semDado = false;
                leitura = false;
                return "";
            }

            var fim = buffer.IndexOf((byte)0);
            if (fim <= 0)
            {
                semDado = true;
                return "";
            }

            var texto = Encoding.Latin1.GetString(buffer[..fim]).Trim();
            semDado = texto.Length == 0;
            return texto;
        }

        var requisicao = Ler(InformacaoPgWeb.PendenteRequisicao, out _);
        var local = Ler(InformacaoPgWeb.PendenteReferenciaLocal, out _);
        var externa = Ler(InformacaoPgWeb.PendenteReferenciaExterna, out _);
        var estabelecimento = Ler(InformacaoPgWeb.PendenteEstabelecimento, out _);
        var autorizador = Ler(InformacaoPgWeb.PendenteAutorizador, out _);
        var servidor = Ler(InformacaoPgWeb.ServidorPendente, out var servidorVazio);
        return new SondaPendencia(
            inicio,
            nova,
            leitura,
            requisicao ?? "",
            local ?? "",
            externa ?? "",
            estabelecimento ?? "",
            autorizador ?? "",
            !servidorVazio && !string.IsNullOrWhiteSpace(servidor));
    }

    public static ResultadoMotor Executar(
        RepositorioJournal journals,
        ContextoEmpresa contexto,
        IBibliotecaPgWeb biblioteca,
        Func<int, bool>? processoVivo = null)
    {
        var nomeMutex = "UltraPDV-TEF-Recuperacao-" + contexto.EmpresaId.ToString("N") + "-" + contexto.TerminalId.ToString("N");
        using var mutex = new Mutex(false, nomeMutex);
        if (!mutex.WaitOne(0))
        {
            return new ResultadoMotor(false, false, false, CodigosPgWeb.Ok, "recuperacao_em_andamento", null, null, "Recuperando operação interrompida...");
        }

        try
        {
            return ExecutarComTrava(journals, contexto, biblioteca, processoVivo ?? ProcessoVivo);
        }
        finally
        {
            mutex.ReleaseMutex();
        }
    }

    private static ResultadoMotor ExecutarComTrava(
        RepositorioJournal journals,
        ContextoEmpresa contexto,
        IBibliotecaPgWeb biblioteca,
        Func<int, bool> processoVivo)
    {
        var agora = DateTimeOffset.UtcNow;
        var abertos = journals.Listar(contexto.EmpresaId, contexto.TerminalId)
            .Where(OperacaoFinanceira)
            .Where(StatusAberto)
            .Where(journal => CombinaAmbiente(journal, contexto))
            .ToList();
        if (abertos.Count == 0)
        {
            return new ResultadoMotor(false, false, false, CodigosPgWeb.Ok, "sem_interrupcao", null, null, "Não há operação interrompida. Nenhuma cobrança foi iniciada.");
        }

        if (abertos.Any(journal => EmExecucaoReal(journal, processoVivo, agora)))
        {
            return new ResultadoMotor(false, false, false, CodigosPgWeb.Ok, "operacao_em_execucao", null, null, "Há uma operação financeira em execução neste terminal. A recuperação não interferiu.");
        }

        var sonda = Sondar(biblioteca, contexto.DiretorioDados);
        for (var tentativa = 0; sonda.HaReferencias; tentativa++)
        {
            var (acaoPendencia, dono) = DecidirPendencia(journals.Listar(contexto.EmpresaId, contexto.TerminalId), sonda);
            var pertenceAoAberto = acaoPendencia != Bloquear
                && (dono is null
                    ? abertos.Any(journal => string.IsNullOrWhiteSpace(journal.NumeroRequisicao))
                    : abertos.Any(journal => journal.ChaveIdempotencia == dono.ChaveIdempotencia));
            if (pertenceAoAberto)
            {
                break;
            }

            if (acaoPendencia == Bloquear
                || tentativa >= 5
                || ResponderPendencia(journals, biblioteca, sonda, acaoPendencia, dono) != CodigosPgWeb.Ok)
            {
                sonda = new SondaPendencia(CodigosPgWeb.Ok, CodigosPgWeb.FromHostPendTrn, false, "", "", "", "", "", false);
                break;
            }

            abertos[0] = EnvioConfirmacao.Aguardar(journals, biblioteca, abertos[0])!;
            sonda = SondarIniciada(biblioteca);
        }

        var situacao = "sem_interrupcao";
        var mensagem = "Não há operação interrompida. Nenhuma cobrança foi iniciada.";
        foreach (var journal in abertos)
        {
            if (string.IsNullOrEmpty(journal.AmbienteOperacao)
                && contexto.Ambiente == CodigosPgWeb.AmbienteTeste
                && sonda.SemPendenciaComprovada
                && !LegadoCabeNaHomologacao(contexto.DiretorioDados, journal.AtualizadoEm))
            {
                situacao = Pior(situacao, "resultado_desconhecido");
                mensagem = "Não foi possível determinar o resultado financeiro. Tentar recuperação novamente.";
                continue;
            }

            var vista = VistaDoJournal(sonda, journal, abertos);
            var acao = Decidir(journal, vista, processoVivo: false);
            var aplicada = Aplicar(journals, biblioteca, journal, acao, vista);
            situacao = Pior(situacao, aplicada.Situacao);
            if (!string.IsNullOrWhiteSpace(aplicada.Mensagem))
            {
                mensagem = aplicada.Mensagem;
            }
        }

        return new ResultadoMotor(false, false, false, CodigosPgWeb.Ok, situacao, null, null, mensagem);
    }

    private static bool CombinaAmbiente(JournalOperacao journal, ContextoEmpresa contexto)
    {
        if (string.IsNullOrEmpty(journal.AmbienteOperacao))
        {
            return contexto.Ambiente == CodigosPgWeb.AmbienteTeste;
        }

        var nome = contexto.Ambiente == CodigosPgWeb.AmbienteProducao ? "producao" : "homologacao";
        return string.Equals(journal.AmbienteOperacao, nome, StringComparison.Ordinal);
    }

    private static SondaPendencia? VistaDoJournal(SondaPendencia sonda, JournalOperacao journal, IReadOnlyList<JournalOperacao> abertos)
    {
        if (!sonda.HaReferencias)
        {
            return sonda;
        }

        if (!string.IsNullOrWhiteSpace(journal.NumeroRequisicao)
            && !string.Equals(journal.NumeroRequisicao, sonda.Requisicao, StringComparison.Ordinal))
        {
            return new SondaPendencia(CodigosPgWeb.Ok, CodigosPgWeb.Ok, true, "", "", "", "", "", false);
        }

        var semRequisicao = abertos.Count(item => string.IsNullOrWhiteSpace(item.NumeroRequisicao));
        if (string.IsNullOrWhiteSpace(journal.NumeroRequisicao) && (abertos.Count > 1 && semRequisicao > 1))
        {
            return null;
        }

        return sonda;
    }

    private static ResultadoMotor Aplicar(
        RepositorioJournal journals,
        IBibliotecaPgWeb biblioteca,
        JournalOperacao journal,
        string acao,
        SondaPendencia? sonda)
    {
        var agora = DateTimeOffset.UtcNow;
        if (acao == Ignorar)
        {
            return new ResultadoMotor(false, false, false, CodigosPgWeb.Ok, "sem_interrupcao", journal.Identificador, null, "Não há operação interrompida. Nenhuma cobrança foi iniciada.");
        }

        if (acao == Bloquear || sonda is null)
        {
            journals.Atualizar(journal with
            {
                Status = "resultado_desconhecido",
                PagamentoRecebido = false,
                ConfirmacaoChamada = journal.ConfirmacaoChamada,
                ProcessoId = null,
                Historico = EtapasTef.AcrescentarHistorico(journal.Historico, "sonda_inconclusiva", agora),
                AtualizadoEm = agora,
            });
            return new ResultadoMotor(false, false, false, CodigosPgWeb.Ok, "resultado_desconhecido", journal.Identificador, null, "Não foi possível determinar o resultado financeiro. Tentar recuperação novamente.");
        }

        if (acao == Interromper)
        {
            journals.Atualizar(journal with
            {
                Status = "interrompida",
                PagamentoRecebido = false,
                ConfirmacaoChamada = false,
                ProcessoId = null,
                Historico = EtapasTef.AcrescentarHistorico(journal.Historico, "interrompida_sem_cobranca", agora),
                AtualizadoEm = agora,
            });
            return new ResultadoMotor(false, false, false, CodigosPgWeb.Ok, "recuperada_sem_cobranca", journal.Identificador, null, "Operação recuperada. Terminal liberado. Não houve cobrança. Você pode realizar uma nova venda.");
        }

        if (acao == ReconhecerConfirmacao)
        {
            journals.Atualizar(journal with
            {
                Status = "confirmada",
                Etapa = EtapasTef.ConfirmacaoConcluida,
                PagamentoRecebido = true,
                ConfirmacaoChamada = true,
                ProcessoId = null,
                Historico = EtapasTef.AcrescentarHistorico(journal.Historico, EtapasTef.ConfirmacaoConcluida, agora),
                AtualizadoEm = agora,
            });
            return new ResultadoMotor(true, true, true, CodigosPgWeb.Ok, "confirmacao_reconhecida", journal.Identificador, null, "Operação recuperada. Terminal liberado.");
        }

        var status = acao == Desfazer ? ConfirmacaoPgWeb.DesfazimentoEnergia : ConfirmacaoPgWeb.Automatica;
        var codigo = biblioteca.Confirmar(
            status,
            sonda.Requisicao,
            sonda.ReferenciaLocal,
            sonda.ReferenciaExterna,
            sonda.Estabelecimento,
            sonda.Autorizador);
        if (codigo != CodigosPgWeb.Ok)
        {
            journals.Atualizar(journal with
            {
                Status = "resultado_desconhecido",
                Etapa = EtapasTef.ConfirmacaoEnviada,
                NumeroRequisicao = sonda.Requisicao,
                ReferenciaLocal = sonda.ReferenciaLocal,
                ReferenciaExterna = sonda.ReferenciaExterna,
                EstabelecimentoVirtual = sonda.Estabelecimento,
                SistemaAutorizador = sonda.Autorizador,
                PagamentoRecebido = false,
                ConfirmacaoChamada = true,
                ProcessoId = null,
                Historico = EtapasTef.AcrescentarHistorico(journal.Historico, "confirmacao_recusada", agora),
                AtualizadoEm = agora,
            });
            return new ResultadoMotor(false, false, true, codigo, "resultado_desconhecido", journal.Identificador, null, "Não foi possível determinar o resultado financeiro. Tentar recuperação novamente.");
        }

        if (acao == Desfazer)
        {
            journals.Atualizar(journal with
            {
                Status = "interrompida",
                NumeroRequisicao = sonda.Requisicao,
                ReferenciaLocal = sonda.ReferenciaLocal,
                ReferenciaExterna = sonda.ReferenciaExterna,
                EstabelecimentoVirtual = sonda.Estabelecimento,
                SistemaAutorizador = sonda.Autorizador,
                PagamentoRecebido = false,
                ConfirmacaoChamada = true,
                ProcessoId = null,
                Historico = EtapasTef.AcrescentarHistorico(journal.Historico, "desfeita_queda_energia", agora),
                AtualizadoEm = agora,
            });
            EnvioConfirmacao.Aguardar(journals, biblioteca, journal);
            return new ResultadoMotor(false, false, true, codigo, "desfeita_energia", journal.Identificador, null, "Operação recuperada. Terminal liberado. Não houve cobrança. Você pode realizar uma nova venda.");
        }

        journals.Atualizar(journal with
        {
            Status = "confirmada",
            Etapa = EtapasTef.ConfirmacaoConcluida,
            NumeroRequisicao = sonda.Requisicao,
            ReferenciaLocal = sonda.ReferenciaLocal,
            ReferenciaExterna = sonda.ReferenciaExterna,
            EstabelecimentoVirtual = sonda.Estabelecimento,
            SistemaAutorizador = sonda.Autorizador,
            PagamentoRecebido = true,
            ConfirmacaoChamada = true,
            ProcessoId = null,
            Historico = EtapasTef.AcrescentarHistorico(journal.Historico, EtapasTef.ConfirmacaoConcluida, agora),
            AtualizadoEm = agora,
        });
        EnvioConfirmacao.Aguardar(journals, biblioteca, journal);
        return new ResultadoMotor(true, true, true, codigo, "confirmada_na_recuperacao", journal.Identificador, null, "Operação recuperada. Terminal liberado.");
    }

    private static string Pior(string atual, string nova)
    {
        int Peso(string valor) => valor switch
        {
            "resultado_desconhecido" => 5,
            "recuperacao_em_andamento" => 4,
            "operacao_em_execucao" => 4,
            "confirmada_na_recuperacao" => 3,
            "confirmacao_reconhecida" => 3,
            "desfeita_energia" => 2,
            "recuperada_sem_cobranca" => 2,
            _ => 0,
        };
        return Peso(nova) > Peso(atual) ? nova : atual;
    }

    private static DateTimeOffset? LogMaisRecente(string diretorio)
    {
        var pasta = Path.Combine(diretorio, "Log");
        if (!Directory.Exists(pasta))
        {
            return null;
        }

        var logs = Directory.GetFiles(pasta, "comms_*.log");
        if (logs.Length == 0)
        {
            return null;
        }

        return logs.Select(arquivo => new DateTimeOffset(File.GetLastWriteTimeUtc(arquivo), TimeSpan.Zero)).Max();
    }

    private static bool ProcessoVivo(int processo)
    {
        try
        {
            return !System.Diagnostics.Process.GetProcessById(processo).HasExited;
        }
        catch (ArgumentException)
        {
            return false;
        }
    }
}
