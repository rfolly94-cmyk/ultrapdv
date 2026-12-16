using System.Text;
using UltraPDV.TEF.Interop;
using UltraPDV.TEF.Nucleo;
using UltraPDV.TEF.Persistencia;
using UltraPDV.TEF.Transacoes;

namespace UltraPDV.TEF.Tests;

public class RecuperacaoFinanceiraTests : IDisposable
{
    private readonly string _raiz = Path.Combine(Path.GetTempPath(), "ultrapdv-tef-recuperacao", Guid.NewGuid().ToString("N"));
    private readonly Guid _empresa = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private readonly Guid _terminal = Guid.Parse("11111111-1111-1111-1111-111111111111");

    [Fact]
    public void Init_zero_sem_sonda_de_pendencia_nao_libera()
    {
        var sonda = new SondaPendencia(CodigosPgWeb.Ok, short.MinValue, false, "", "", "", "", "", false);
        var journal = Journal("executando", etapa: null);
        Assert.Equal(RecuperacaoFinanceira.Bloquear, RecuperacaoFinanceira.Decidir(journal, sonda, false));
    }

    [Theory]
    [InlineData(EtapasTef.Registrada)]
    [InlineData(EtapasTef.AguardandoCartao)]
    [InlineData(EtapasTef.CartaoCapturado)]
    [InlineData(EtapasTef.ComunicacaoHost)]
    public void Etapa_anterior_a_autorizacao_sem_pendencia_interrompe_sem_cobranca(string etapa)
    {
        Assert.Equal(RecuperacaoFinanceira.Interromper, RecuperacaoFinanceira.Decidir(Journal("executando", etapa), SemPendencia(), false));
    }

    [Fact]
    public void Queda_na_espera_do_cartao_sem_referencia_e_sem_pendencia_interrompe()
    {
        var journal = Journal("executando", etapa: null) with { ValorCentavos = 6000 };
        Assert.Equal(RecuperacaoFinanceira.Interromper, RecuperacaoFinanceira.Decidir(journal, SemPendencia(), false));
    }

    [Fact]
    public void Autorizacao_pendente_sem_venda_desfaz_por_queda_de_energia()
    {
        var journal = Journal("aguardando_confirmacao", EtapasTef.AguardandoConfirmacao);
        Assert.Equal(RecuperacaoFinanceira.Desfazer, RecuperacaoFinanceira.Decidir(journal, ComPendencia(), false));
    }

    [Fact]
    public void Venda_registrada_nunca_e_desfeita()
    {
        var journal = Journal("aguardando_confirmacao", EtapasTef.AutorizacaoRecebida) with { VendaId = Guid.NewGuid() };
        Assert.Equal(RecuperacaoFinanceira.Confirmar, RecuperacaoFinanceira.Decidir(journal, ComPendencia(), false));
    }

    [Fact]
    public void Confirmacao_ja_enviada_nao_desfaz()
    {
        var journal = Journal("aguardando_confirmacao", EtapasTef.ConfirmacaoEnviada);
        Assert.Equal(RecuperacaoFinanceira.Confirmar, RecuperacaoFinanceira.Decidir(journal, ComPendencia(), false));
        Assert.Equal(RecuperacaoFinanceira.ReconhecerConfirmacao, RecuperacaoFinanceira.Decidir(journal, SemPendencia(), false));
    }

    [Fact]
    public void Transacao_confirmada_nao_e_desfeita_nem_duplicada()
    {
        var journal = Journal("confirmada", EtapasTef.ConfirmacaoConcluida) with { PagamentoRecebido = true, ConfirmacaoChamada = true };
        Assert.Equal(RecuperacaoFinanceira.Ignorar, RecuperacaoFinanceira.Decidir(journal, SemPendencia(), false));
    }

    [Fact]
    public void Internet_indisponivel_mantem_bloqueio()
    {
        var sonda = new SondaPendencia(CodigosPgWeb.Ok, CodigosPgWeb.HostConnErr, false, "", "", "", "", "", false);
        Assert.Equal(RecuperacaoFinanceira.Bloquear, RecuperacaoFinanceira.Decidir(Journal("executando", EtapasTef.AguardandoCartao), sonda, false));
    }

    [Fact]
    public void Servidor_pendente_sem_referencias_e_transacao_aceita_nao_e_autorizacao()
    {
        var sonda = new SondaPendencia(CodigosPgWeb.Ok, CodigosPgWeb.Ok, true, "", "", "", "", "", true);
        Assert.True(sonda.SemPendenciaComprovada);
        Assert.Equal(RecuperacaoFinanceira.Interromper, RecuperacaoFinanceira.Decidir(Journal("executando", null), sonda, false));
        var pendente = new SondaPendencia(CodigosPgWeb.Ok, CodigosPgWeb.FromHostPendTrn, true, "", "", "", "", "", true);
        Assert.Equal(RecuperacaoFinanceira.Bloquear, RecuperacaoFinanceira.Decidir(Journal("executando", null), pendente, false));
    }

    [Fact]
    public void Processo_vivo_nao_e_tratado_como_abandonado()
    {
        Assert.Equal(RecuperacaoFinanceira.Ignorar, RecuperacaoFinanceira.Decidir(Journal("executando", EtapasTef.AguardandoCartao), SemPendencia(), true));
    }

    [Fact]
    public void Journal_de_sessenta_reais_e_encerrado_quando_a_biblioteca_nao_tem_pendencia()
    {
        var biblioteca = new BibliotecaSonda { CodigoNovaTransacao = CodigosPgWeb.Ok };
        var motor = new MotorPayGo(new RepositorioJournal(_raiz), new CoordenadorSessao());
        GravarLegado();
        var resultado = motor.RecuperarInterrupcoes(Contexto(), biblioteca, _ => false);

        Assert.Equal("recuperada_sem_cobranca", resultado.Situacao);
        Assert.DoesNotContain("PW_iExecTransac", biblioteca.Chamadas);
        Assert.DoesNotContain(biblioteca.Confirmacoes, item => item == ConfirmacaoPgWeb.DesfazimentoEnergia);
        var journal = new RepositorioJournal(_raiz).Buscar(_empresa, _terminal, "debito-6000");
        Assert.NotNull(journal);
        Assert.Equal("interrompida", journal!.Status);
        Assert.False(journal.PagamentoRecebido);
        Assert.False(journal.ConfirmacaoChamada);
        Assert.Equal(6000, journal.ValorCentavos);

        biblioteca.Chamadas.Clear();
        var repetida = motor.RecuperarInterrupcoes(Contexto(), biblioteca, _ => false);
        Assert.Equal("sem_interrupcao", repetida.Situacao);
        Assert.Empty(biblioteca.Chamadas);
    }

    [Fact]
    public void Pendencia_da_biblioteca_sem_venda_chama_desfazimento_de_energia_uma_vez()
    {
        var biblioteca = new BibliotecaSonda
        {
            CodigoNovaTransacao = CodigosPgWeb.FromHostPendTrn,
            Campos =
            {
                [InformacaoPgWeb.PendenteRequisicao] = "10",
                [InformacaoPgWeb.PendenteReferenciaLocal] = "20",
                [InformacaoPgWeb.PendenteReferenciaExterna] = "30",
                [InformacaoPgWeb.PendenteEstabelecimento] = "40",
                [InformacaoPgWeb.PendenteAutorizador] = "PROVEDOR",
            },
        };
        var journals = new RepositorioJournal(_raiz);
        journals.Gravar(Journal("aguardando_confirmacao", EtapasTef.AguardandoConfirmacao));
        var motor = new MotorPayGo(journals, new CoordenadorSessao());
        var resultado = motor.RecuperarInterrupcoes(Contexto(), biblioteca, _ => false);

        Assert.Equal("desfeita_energia", resultado.Situacao);
        Assert.Equal(new[] { ConfirmacaoPgWeb.DesfazimentoEnergia }, biblioteca.Confirmacoes);
        Assert.False(journals.Buscar(_empresa, _terminal, "debito-6000")!.PagamentoRecebido);
        Assert.Equal("interrompida", journals.Buscar(_empresa, _terminal, "debito-6000")!.Status);
    }

    [Fact]
    public void Falha_de_rede_preserva_o_journal_e_o_bloqueio()
    {
        var biblioteca = new BibliotecaSonda { CodigoNovaTransacao = CodigosPgWeb.HostConnErr };
        var journals = new RepositorioJournal(_raiz);
        journals.Gravar(Journal("executando", EtapasTef.AguardandoCartao));
        var motor = new MotorPayGo(journals, new CoordenadorSessao());
        var resultado = motor.RecuperarInterrupcoes(Contexto(), biblioteca, _ => false);

        Assert.Equal("resultado_desconhecido", resultado.Situacao);
        Assert.Empty(biblioteca.Confirmacoes);
        Assert.Equal("resultado_desconhecido", journals.Buscar(_empresa, _terminal, "debito-6000")!.Status);
        Assert.Single(journals.Listar(_empresa, _terminal));
    }

    public void Dispose()
    {
        if (Directory.Exists(_raiz))
        {
            Directory.Delete(_raiz, true);
        }
    }

    private void GravarLegado()
    {
        var diretorio = Contexto().DiretorioDados;
        Directory.CreateDirectory(Path.Combine(diretorio, "Log"));
        var log = Path.Combine(diretorio, "Log", "comms_261118.log");
        File.WriteAllText(log, "sonda");
        File.SetLastWriteTimeUtc(log, DateTime.UtcNow);
        new RepositorioJournal(_raiz).Gravar(Journal("executando", etapa: null) with { ValorCentavos = 6000 });
    }

    private ContextoEmpresa Contexto()
    {
        var diretorio = Path.Combine(_raiz, _empresa.ToString("N"), _terminal.ToString("N"), "Data");
        Directory.CreateDirectory(diretorio);
        return new ContextoEmpresa("teste", _empresa, _terminal, "", CodigosPgWeb.AmbienteTeste, "", "homologacao", diretorio);
    }

    private JournalOperacao Journal(string status, string? etapa)
    {
        return new JournalOperacao(_empresa, _terminal, null, "journal-1", "debito-6000", status, 6000, false, false, DateTimeOffset.UtcNow, Operacao: "venda", Etapa: etapa);
    }

    private static SondaPendencia SemPendencia() => new(CodigosPgWeb.Ok, CodigosPgWeb.Ok, true, "", "", "", "", "", false);

    private static SondaPendencia ComPendencia() => new(CodigosPgWeb.Ok, CodigosPgWeb.FromHostPendTrn, true, "10", "20", "30", "40", "PROVEDOR", false);

    private sealed class BibliotecaSonda : IBibliotecaPgWeb
    {
        public bool EhNativa => true;
        public bool OperacaoFinanceiraAutorizada => false;
        public bool InstalacaoProducaoAutorizada => false;
        public List<string> Chamadas { get; } = new();
        public List<uint> Confirmacoes { get; } = new();
        public short CodigoNovaTransacao { get; set; } = CodigosPgWeb.Ok;
        public Dictionary<ushort, string> Campos { get; } = new();

        public short DefinirAmbiente(short ambiente) => CodigosPgWeb.Ok;
        public short Inicializar(string diretorioTrabalho)
        {
            Chamadas.Add("PW_iInit");
            return CodigosPgWeb.Ok;
        }

        public short NovaTransacao(byte operacao)
        {
            Chamadas.Add("PW_iNewTransac");
            return CodigoNovaTransacao;
        }

        public short AdicionarParametro(ushort identificador, string valor) => throw new InvalidOperationException("A sonda não pode alimentar uma cobrança.");
        public short Executar(PwGetData[] capturas, ref short quantidade)
        {
            Chamadas.Add("PW_iExecTransac");
            throw new InvalidOperationException("A sonda não executa transação.");
        }

        public short LerResultado(short informacao, Span<byte> destino)
        {
            Chamadas.Add("PW_iGetResult");
            if (!Campos.TryGetValue((ushort)informacao, out var valor) || valor.Length == 0)
            {
                return CodigosPgWeb.NoData;
            }

            var bytes = Encoding.Latin1.GetBytes(valor);
            bytes.CopyTo(destino);
            destino[bytes.Length] = 0;
            return CodigosPgWeb.Ok;
        }

        public short Confirmar(uint status, string numeroRequisicao, string referenciaLocal, string referenciaExterna, string estabelecimentoVirtual, string sistemaAutorizador)
        {
            Chamadas.Add("PW_iConfirmation");
            Confirmacoes.Add(status);
            return CodigosPgWeb.Ok;
        }

        public short AbortarPinPad() => CodigosPgWeb.Ok;
        public short RemoverCartao() => CodigosPgWeb.Ok;
        public short LerCartao(ushort indice) => CodigosPgWeb.Ok;
        public short ProcessarChipOffline(ushort indice) => CodigosPgWeb.Ok;
        public short FinalizarChip(ushort indice) => CodigosPgWeb.Ok;
        public short ConfirmarDadoPinPad(ushort indice) => CodigosPgWeb.Ok;
        public short ConfirmacaoPositivaPinPad(ushort indice) => CodigosPgWeb.Ok;
        public short ComandoPinPad(ushort indice) => CodigosPgWeb.Ok;
        public short LerSenhaPinPad(ushort indice) => CodigosPgWeb.Ok;
        public short LerDadoPinPad(ushort indice) => CodigosPgWeb.Ok;
        public short LoopPinPad(Span<byte> display) => CodigosPgWeb.Ok;
        public void Encerrar() { }
    }
}
