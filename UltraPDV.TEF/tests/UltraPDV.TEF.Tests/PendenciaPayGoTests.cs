using System.Text;
using UltraPDV.TEF.Interop;
using UltraPDV.TEF.Nucleo;
using UltraPDV.TEF.Persistencia;
using UltraPDV.TEF.Transacoes;

namespace UltraPDV.TEF.Tests;

/// <summary>Passos 33 a 36 do roteiro de testes da PayGo, versão 20260901.</summary>
public class PendenciaPayGoTests : IDisposable
{
    private readonly string _raiz = Path.Combine(Path.GetTempPath(), "ultrapdv-tef-pendencia", Guid.NewGuid().ToString("N"));
    private readonly Guid _empresa = Guid.NewGuid();
    private readonly Guid _terminal = Guid.NewGuid();
    private readonly BibliotecaPendente _biblioteca = new();

    private static readonly string[] VendaPaga = ["100", "43", "958927", "9691", "C6 PAY"];
    private static readonly string[] Desconhecida = ["999", "77", "123123", "9691", "C6 PAY"];

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void Venda_paga_que_a_PayGo_informa_pendente_e_confirmada_e_nunca_desfeita(bool naNovaTransacao)
    {
        var vendaId = VenderERegistrar("venda-1", 100550);
        var antes = Journal("venda-1");
        _biblioteca.Pendente = VendaPaga;
        _biblioteca.AvisaNaNovaTransacao = naNovaTransacao;

        var resultado = Vender("venda-2", 100551);

        Assert.Equal("pendencia_confirmada", resultado.Situacao);
        Assert.False(resultado.PagamentoRecebido);
        Assert.False(resultado.ConfirmacaoChamada);
        Assert.Equal((ConfirmacaoPgWeb.Automatica, string.Join("|", VendaPaga)), Assert.Single(_biblioteca.Respostas));
        Assert.Equal("recusada", Journal("venda-2").Status);
        Assert.Null(Motor().Comprovantes(Contexto(), "venda-2"));
        var depois = Journal("venda-1");
        Assert.Equal(("confirmada", vendaId, antes.AtualizadoEm), (depois.Status, depois.VendaId!.Value, depois.AtualizadoEm));
        Assert.Contains("pendencia_confirmada", depois.Historico);
        Assert.Empty(Motor().Recuperar(Contexto()));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void Pendencia_desconhecida_e_desfeita_sem_tocar_na_venda_paga(bool naNovaTransacao)
    {
        VenderERegistrar("venda-1", 100560);
        _biblioteca.Pendente = Desconhecida;
        _biblioteca.AvisaNaNovaTransacao = naNovaTransacao;

        var resultado = Vender("venda-2", 100561);

        Assert.Equal("pendencia_desfeita", resultado.Situacao);
        Assert.False(resultado.PagamentoRecebido);
        Assert.Equal((ConfirmacaoPgWeb.DesfazimentoEnergia, string.Join("|", Desconhecida)), Assert.Single(_biblioteca.Respostas));
        Assert.Equal("recusada", Journal("venda-2").Status);
        Assert.Equal("confirmada", Journal("venda-1").Status);
        Assert.DoesNotContain("pendencia", Journal("venda-1").Historico);
    }

    [Fact]
    public void Requisicao_repetida_com_as_duas_referencias_diferentes_e_outra_transacao()
    {
        VenderERegistrar("venda-1", 100560);
        _biblioteca.Pendente = ["100", "77", "123123", "9691", "C6 PAY"];

        Assert.Equal("pendencia_desfeita", Vender("venda-2", 100561).Situacao);
        Assert.Equal("confirmada", Journal("venda-1").Status);
    }

    [Fact]
    public void Identificacao_parcial_bloqueia_sem_confirmar_nem_desfazer()
    {
        VenderERegistrar("venda-1", 100550);
        _biblioteca.Pendente = ["100", "43", "outra", "9691", "C6 PAY"];

        Assert.Equal("resultado_desconhecido", Vender("venda-2", 100551).Situacao);
        Assert.Equal("resultado_desconhecido", Motor().RecuperarInterrupcoes(Contexto(), _biblioteca, _ => false).Situacao);
        Assert.Empty(_biblioteca.Respostas);
        Assert.Equal("confirmada", Journal("venda-1").Status);
        Assert.Equal("pendencia_anterior", Vender("venda-3", 100).Situacao);
    }

    [Fact]
    public void So_a_requisicao_igual_nao_prova_de_quem_e_a_pendencia()
    {
        new RepositorioJournal(_raiz).Gravar(new JournalOperacao(
            _empresa, _terminal, null, "adm", "adm:relatorio", "administrativa", 0, true, false, DateTimeOffset.UtcNow,
            NumeroRequisicao: "999", Operacao: "administracao"));
        _biblioteca.Pendente = Desconhecida;

        Assert.Equal("resultado_desconhecido", Vender("venda-1", 100).Situacao);
        Assert.Empty(_biblioteca.Respostas);
    }

    [Fact]
    public void Pendencia_sem_os_cinco_dados_bloqueia_a_cobranca()
    {
        VenderERegistrar("venda-1", 100550);
        _biblioteca.Pendente = ["100", "43", "", "9691", "C6 PAY"];

        Assert.Equal("resultado_desconhecido", Vender("venda-2", 100551).Situacao);
        Assert.Empty(_biblioteca.Respostas);
    }

    [Fact]
    public void Resposta_recusada_pela_biblioteca_mantem_o_bloqueio_e_a_recuperacao_tenta_de_novo()
    {
        VenderERegistrar("venda-1", 100550);
        _biblioteca.Pendente = VendaPaga;
        _biblioteca.CodigoConfirmacao = CodigosPgWeb.HostConnErr;

        Assert.Equal("resultado_desconhecido", Vender("venda-2", 100551).Situacao);
        Assert.Equal("resultado_desconhecido", Motor().RecuperarInterrupcoes(Contexto(), _biblioteca, _ => false).Situacao);

        _biblioteca.CodigoConfirmacao = CodigosPgWeb.Ok;
        Assert.Equal("recuperada_sem_cobranca", Motor().RecuperarInterrupcoes(Contexto(), _biblioteca, _ => false).Situacao);
        Assert.All(_biblioteca.Respostas, resposta => Assert.Equal(ConfirmacaoPgWeb.Automatica, resposta.Status));
        Assert.Equal("confirmada", Journal("venda-1").Status);
        Assert.Equal("interrompida", Journal("venda-2").Status);
    }

    [Fact]
    public void Recuperacao_confirma_a_venda_paga_em_vez_de_desfazer()
    {
        VenderERegistrar("venda-1", 100550);
        GravarAberta("venda-2", 100551);
        _biblioteca.Pendente = VendaPaga;

        var resultado = Motor().RecuperarInterrupcoes(Contexto(), _biblioteca, _ => false);

        Assert.Equal("recuperada_sem_cobranca", resultado.Situacao);
        Assert.Equal(ConfirmacaoPgWeb.Automatica, Assert.Single(_biblioteca.Respostas).Status);
        Assert.Equal("confirmada", Journal("venda-1").Status);
        Assert.Equal("interrompida", Journal("venda-2").Status);
        Assert.False(Journal("venda-2").PagamentoRecebido);
    }

    [Fact]
    public void Queda_depois_da_aprovacao_continua_desfazendo_a_propria_venda()
    {
        Assert.Equal("aguardando_confirmacao", Vender("venda-1", 5000).Situacao);
        _biblioteca.Pendente = VendaPaga;

        var resultado = Motor().RecuperarInterrupcoes(Contexto(), _biblioteca, _ => false);

        Assert.Equal("desfeita_energia", resultado.Situacao);
        Assert.Equal(ConfirmacaoPgWeb.DesfazimentoEnergia, Assert.Single(_biblioteca.Respostas).Status);
        Assert.Equal("interrompida", Journal("venda-1").Status);
    }

    [Fact]
    public void Confirmacao_da_venda_aguarda_o_envio_depois_de_gravar_o_pagamento()
    {
        Vender("venda-1", 100550);
        _biblioteca.AoAguardar = () => Assert.Equal(("confirmada", true), (Journal("venda-1").Status, Journal("venda-1").PagamentoRecebido));

        var resultado = Confirmar("venda-1");

        Assert.True(resultado.PagamentoRecebido);
        Assert.Equal(1, _biblioteca.Esperas);
        Assert.Contains(EnvioConfirmacao.Concluido, Journal("venda-1").Historico);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void Envio_que_nao_termina_fica_registrado_sem_mudar_o_pagamento(bool falha)
    {
        Vender("venda-1", 100550);
        _biblioteca.CodigoEspera = CodigosPgWeb.Timeout;
        _biblioteca.AoAguardar = falha ? () => throw new EntryPointNotFoundException() : null;

        var resultado = Confirmar("venda-1");

        Assert.Equal(("confirmada", true), (resultado.Situacao, resultado.PagamentoRecebido));
        Assert.Equal(("confirmada", true), (Journal("venda-1").Status, Journal("venda-1").PagamentoRecebido));
        Assert.Contains(EnvioConfirmacao.Pendente, Journal("venda-1").Historico);
        Assert.Empty(Motor().Recuperar(Contexto()));
    }

    [Fact]
    public void Confirmacao_recusada_pela_biblioteca_nao_aguarda_envio()
    {
        Vender("venda-1", 100550);
        _biblioteca.CodigoConfirmacao = CodigosPgWeb.HostConnErr;

        Assert.Equal("confirmacao_recusada", Confirmar("venda-1").Situacao);
        Assert.Equal(0, _biblioteca.Esperas);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void Resposta_a_pendencia_aguarda_o_envio_e_registra_na_operacao_recusada(bool conhecida)
    {
        VenderERegistrar("venda-1", 100560);
        _biblioteca.Pendente = conhecida ? VendaPaga : Desconhecida;
        var esperas = _biblioteca.Esperas;

        Vender("venda-2", 100561);

        Assert.Equal(esperas + 1, _biblioteca.Esperas);
        Assert.Equal("recusada", Journal("venda-2").Status);
        Assert.EndsWith(EnvioConfirmacao.Concluido, Journal("venda-2").Historico!.Split('|')[^2].Split(';', '\n')[^1]);
    }

    [Fact]
    public void Recuperacao_aguarda_cada_envio_antes_de_consultar_de_novo()
    {
        VenderERegistrar("venda-1", 100550);
        GravarAberta("venda-2", 100551);
        _biblioteca.Pendente = VendaPaga;
        var esperas = _biblioteca.Esperas;

        Motor().RecuperarInterrupcoes(Contexto(), _biblioteca, _ => false);

        Assert.Equal(esperas + 1, _biblioteca.Esperas);
        Assert.Contains(EnvioConfirmacao.Concluido, Journal("venda-2").Historico);
        Assert.Equal("interrompida", Journal("venda-2").Status);
    }

    [Fact]
    public void Versao_informada_a_PayGo_e_a_do_motor()
    {
        Vender("venda-1", 100);

        var versao = typeof(MotorPayGo).Assembly.GetName().Version!.ToString(3);
        Assert.Equal(versao, _biblioteca.Parametros[InformacaoPgWeb.VersaoAutomacao]);
    }

    public void Dispose()
    {
        if (Directory.Exists(_raiz))
        {
            Directory.Delete(_raiz, true);
        }
    }

    // Cada comando do Connector abre um processo novo, portanto um motor novo.
    private MotorPayGo Motor() => new(new RepositorioJournal(_raiz), new CoordenadorSessao());

    private JournalOperacao Journal(string chave) => new RepositorioJournal(_raiz).Buscar(_empresa, _terminal, chave)!;

    private ResultadoMotor Vender(string chave, int centavos) =>
        Motor().Vender(new PedidoVenda(Contexto(), null, chave, centavos, InformacaoPgWeb.Credito, 1, "pinpad"), _biblioteca, null);

    private ResultadoMotor Confirmar(string chave) =>
        Motor().Confirmar(new PedidoConfirmacao(Contexto(), chave, ConfirmacaoPgWeb.Automatica), _biblioteca);

    private Guid VenderERegistrar(string chave, int centavos)
    {
        var vendaId = Guid.NewGuid();
        Assert.Equal("aguardando_confirmacao", Vender(chave, centavos).Situacao);
        Assert.Equal("confirmada", Motor().Confirmar(new PedidoConfirmacao(Contexto(), chave, ConfirmacaoPgWeb.Automatica), _biblioteca).Situacao);
        Assert.Equal("vinculada", Motor().VincularVenda(_empresa, _terminal, chave, vendaId, centavos).Situacao);
        _biblioteca.Respostas.Clear();
        return vendaId;
    }

    private void GravarAberta(string chave, int centavos)
    {
        new RepositorioJournal(_raiz).Gravar(new JournalOperacao(
            _empresa, _terminal, null, chave, chave, "resultado_desconhecido", centavos, false, false, DateTimeOffset.UtcNow,
            Operacao: "venda", AmbienteOperacao: "homologacao"));
    }

    private ContextoEmpresa Contexto()
    {
        var diretorio = Path.Combine(_raiz, _empresa.ToString("N"), _terminal.ToString("N"), "Data");
        Directory.CreateDirectory(diretorio);
        return new ContextoEmpresa("teste", _empresa, _terminal, "", CodigosPgWeb.AmbienteTeste, "", "homologacao", diretorio);
    }

    private sealed class BibliotecaPendente : IBibliotecaPgWeb
    {
        public string[]? Pendente { get; set; }
        public bool AvisaNaNovaTransacao { get; set; }
        public short CodigoConfirmacao { get; set; } = CodigosPgWeb.Ok;
        public short CodigoEspera { get; set; } = CodigosPgWeb.Ok;
        public int Esperas { get; private set; }
        public Action? AoAguardar { get; set; }
        public List<(uint Status, string Dados)> Respostas { get; } = new();
        public Dictionary<ushort, string> Parametros { get; } = new();
        private bool _executou;

        public bool EhNativa => true;
        public bool OperacaoFinanceiraAutorizada => true;
        public bool InstalacaoProducaoAutorizada => false;
        public short DefinirAmbiente(short ambiente) => CodigosPgWeb.Ok;
        public short Inicializar(string diretorioTrabalho) => CodigosPgWeb.Ok;

        public short NovaTransacao(byte operacao)
        {
            _executou = false;
            return Pendente is not null && AvisaNaNovaTransacao ? CodigosPgWeb.FromHostPendTrn : CodigosPgWeb.Ok;
        }

        public short AdicionarParametro(ushort identificador, string valor)
        {
            Parametros[identificador] = valor;
            return CodigosPgWeb.Ok;
        }

        public short Executar(PwGetData[] capturas, ref short quantidade)
        {
            quantidade = 0;
            _executou = true;
            return Pendente is null ? CodigosPgWeb.Ok : CodigosPgWeb.FromHostPendTrn;
        }

        public short LerResultado(short informacao, Span<byte> destino)
        {
            var valor = (ushort)informacao switch
            {
                InformacaoPgWeb.PendenteRequisicao => Pendente?[0],
                InformacaoPgWeb.PendenteReferenciaLocal => Pendente?[1],
                InformacaoPgWeb.PendenteReferenciaExterna => Pendente?[2],
                InformacaoPgWeb.PendenteEstabelecimento => Pendente?[3],
                InformacaoPgWeb.PendenteAutorizador => Pendente?[4],
                _ when !_executou || Pendente is not null => null,
                InformacaoPgWeb.NumeroRequisicao => VendaPaga[0],
                InformacaoPgWeb.ReferenciaLocal => VendaPaga[1],
                InformacaoPgWeb.ReferenciaExterna => VendaPaga[2],
                InformacaoPgWeb.EstabelecimentoVirtual => VendaPaga[3],
                InformacaoPgWeb.SistemaAutorizador => VendaPaga[4],
                InformacaoPgWeb.ConfirmacaoRequerida => "1",
                _ => null,
            };
            if (string.IsNullOrEmpty(valor))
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
            Respostas.Add((status, string.Join("|", numeroRequisicao, referenciaLocal, referenciaExterna, estabelecimentoVirtual, sistemaAutorizador)));
            if (CodigoConfirmacao == CodigosPgWeb.Ok)
            {
                Pendente = null;
            }

            return CodigoConfirmacao;
        }

        public short AguardarConfirmacao(TimeSpan limite)
        {
            Esperas++;
            AoAguardar?.Invoke();
            return CodigoEspera;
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
