using System.Text;
using System.Text.Json;
using UltraPDV.TEF.Interop;

/// <summary>
/// Maquininha de mentira. Declarada no espaço global, ela substitui a biblioteca real ao compilar o mesmo Program.cs.
/// O "autorizador" é um arquivo na pasta de dados: guarda cada cobrança e se ela foi confirmada ou desfeita.
/// O roteiro vem de ULTRAPDV_TEF_SIMULA: aprova, recusa, lento, pergunta, cancela, queda_antes ou queda_depois.
/// </summary>
internal sealed class BibliotecaNativaPgWeb : IBibliotecaPgWeb
{
    public const string FraseHomologacao = "";
    public const string FraseInstalacaoProducao = "";
    public const string FraseVendaProducao = "";
    public const string FraseAdministracaoProducao = "";

    private readonly string _roteiro = Environment.GetEnvironmentVariable("ULTRAPDV_TEF_SIMULA") ?? "aprova";
    private readonly Dictionary<ushort, string> _dados = [];
    private string _arquivo = "";
    private int _valor;
    private string _tipoCartao = "";
    private byte _operacao;
    private bool _perguntou;
    private bool _abortado;
    private DateTime? _inicio;

    public sealed record Cobranca(string Requisicao, int Valor, string Estado, string TipoCartao = "");

    public bool EhNativa => true;
    public bool OperacaoFinanceiraAutorizada { get; private set; }
    public bool InstalacaoProducaoAutorizada { get; private set; }
    public bool AdministracaoProducaoAutorizada { get; private set; }

    public void AutorizarHomologacao(string _) => OperacaoFinanceiraAutorizada = true;
    public void AutorizarVendaProducao(string _) => OperacaoFinanceiraAutorizada = true;
    public void AutorizarInstalacaoProducao(string _) => InstalacaoProducaoAutorizada = true;
    public void AutorizarAdministracaoProducao(string _) => AdministracaoProducaoAutorizada = true;

    public short DefinirAmbiente(short ambiente) => CodigosPgWeb.Ok;

    public short Inicializar(string diretorioTrabalho)
    {
        _arquivo = Path.Combine(diretorioTrabalho, "autorizador.json");
        // Duas sessões ao mesmo tempo são o defeito que a trava precisa impedir: aqui viram erro visível.
        _emUso ??= new FileStream(Path.Combine(Path.GetDirectoryName(Environment.GetEnvironmentVariable("ULTRAPDV_TEF_RAIZ"))!, "em-uso"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
        return CodigosPgWeb.Ok;
    }

    private FileStream? _emUso;

    public short NovaTransacao(byte operacao)
    {
        _operacao = operacao;
        _dados.Clear();
        if (Ler().Find(item => item.Estado == "autorizada") is not { } pendente)
        {
            return CodigosPgWeb.Ok;
        }

        _dados[InformacaoPgWeb.PendenteRequisicao] = pendente.Requisicao;
        _dados[InformacaoPgWeb.PendenteReferenciaLocal] = "9" + pendente.Requisicao;
        _dados[InformacaoPgWeb.PendenteReferenciaExterna] = "E" + pendente.Requisicao;
        _dados[InformacaoPgWeb.PendenteEstabelecimento] = "EST";
        _dados[InformacaoPgWeb.PendenteAutorizador] = "SIMULADO";
        return CodigosPgWeb.FromHostPendTrn;
    }

    public short AdicionarParametro(ushort identificador, string valor)
    {
        if (identificador == InformacaoPgWeb.ValorTotal)
        {
            _valor = int.Parse(valor, System.Globalization.CultureInfo.InvariantCulture);
        }

        if (identificador == InformacaoPgWeb.TipoCartao)
        {
            _tipoCartao = valor;
        }

        if (identificador == InformacaoPgWeb.DestinoTcpIp)
        {
            _dados[identificador] = valor;
        }

        return CodigosPgWeb.Ok;
    }

    public short Executar(PwGetData[] capturas, ref short quantidade)
    {
        quantidade = 0;
        // Como na biblioteca real, a operação abortada pelo operador termina como cancelada.
        if (_abortado)
        {
            _dados[InformacaoPgWeb.MensagemResultado] = "OPERACAO CANCELADA";
            return CodigosPgWeb.Cancel;
        }

        _inicio ??= DateTime.UtcNow;
        if (_roteiro == "lento" && DateTime.UtcNow - _inicio < TimeSpan.FromSeconds(3))
        {
            return CodigosPgWeb.Nothing;
        }

        if (_roteiro == "pergunta" && !_perguntou)
        {
            _perguntou = true;
            capturas[0].TipoDeDado = TipoDadoPgWeb.Digitado;
            capturas[0].Identificador = InformacaoPgWeb.LocalInfo2;
            capturas[0].TiposEntradaPermitidos = 7;
            capturas[0].TamanhoMaximo = 10;
            quantidade = 1;
            return CodigosPgWeb.MoreData;
        }

        if (_operacao == OperacaoPgWeb.Configuracao)
        {
            if (_dados.ContainsKey(InformacaoPgWeb.DestinoTcpIp))
            {
                _dados[InformacaoPgWeb.ConfirmacaoRequerida] = "0";
                return CodigosPgWeb.Ok;
            }

            capturas[0].TipoDeDado = TipoDadoPgWeb.Digitado;
            capturas[0].Identificador = InformacaoPgWeb.DestinoTcpIp;
            capturas[0].TiposEntradaPermitidos = 7;
            capturas[0].TamanhoMaximo = 40;
            quantidade = 1;
            return CodigosPgWeb.MoreData;
        }

        if (_roteiro == "queda_antes")
        {
            Environment.Exit(9);
        }

        if (_roteiro == "recusa")
        {
            return CodigosPgWeb.Cancel;
        }

        var requisicao = Random.Shared.Next(100000, 999999).ToString(System.Globalization.CultureInfo.InvariantCulture);
        if (_operacao == OperacaoPgWeb.Venda)
        {
            Gravar([.. Ler(), new Cobranca(requisicao, _valor, "autorizada", _tipoCartao)]);
        }

        if (_roteiro == "queda_depois")
        {
            Environment.Exit(9);
        }

        _dados[InformacaoPgWeb.NumeroRequisicao] = requisicao;
        _dados[InformacaoPgWeb.ReferenciaLocal] = "9" + requisicao;
        _dados[InformacaoPgWeb.ReferenciaExterna] = "E" + requisicao;
        _dados[InformacaoPgWeb.EstabelecimentoVirtual] = "EST";
        _dados[InformacaoPgWeb.SistemaAutorizador] = "SIMULADO";
        _dados[InformacaoPgWeb.CodigoAutorizacao] = "A" + requisicao;
        _dados[InformacaoPgWeb.ConfirmacaoRequerida] = _operacao == OperacaoPgWeb.Venda ? "1" : "0";
        _dados[InformacaoPgWeb.ComprovanteEstabelecimento] = "VIA DO ESTABELECIMENTO " + requisicao;
        _dados[InformacaoPgWeb.ComprovanteCliente] = "VIA DO CLIENTE " + requisicao;
        if (_roteiro == "cancela" && _operacao == OperacaoPgWeb.Administracao && Ler().FindLast(item => item.Estado == "confirmada") is { } venda)
        {
            Gravar(Ler().ConvertAll(item => item == venda ? item with { Estado = "cancelada" } : item));
            var valor = (venda.Valor / 100m).ToString("N2", System.Globalization.CultureInfo.GetCultureInfo("pt-BR"));
            _dados[InformacaoPgWeb.RequisicaoTransacaoOriginal] = venda.Requisicao;
            _dados[InformacaoPgWeb.ComprovanteEstabelecimento] = _dados[InformacaoPgWeb.ComprovanteCliente] = $"*** CANCELAMENTO ***\nORIGINAL: SIMULADO\nREF: 9{venda.Requisicao}\nVALOR FINAL: R$ {valor}";
        }

        return CodigosPgWeb.Ok;
    }

    public short LerResultado(short informacao, Span<byte> destino)
    {
        if (!_dados.TryGetValue((ushort)informacao, out var texto))
        {
            return CodigosPgWeb.NoData;
        }

        Encoding.Latin1.GetBytes(texto + "\0").CopyTo(destino);
        return CodigosPgWeb.Ok;
    }

    public short Confirmar(uint status, string numeroRequisicao, string referenciaLocal, string referenciaExterna, string estabelecimentoVirtual, string sistemaAutorizador)
    {
        var estado = status == ConfirmacaoPgWeb.DesfazimentoEnergia ? "desfeita" : "confirmada";
        Gravar(Ler().ConvertAll(item => item.Requisicao == numeroRequisicao ? item with { Estado = estado } : item));
        return CodigosPgWeb.Ok;
    }

    public short TestarPinPad(string diretorioTrabalho, out string mensagem)
    {
        mensagem = "";
        return CodigosPgWeb.Ok;
    }

    public short AbortarPinPad()
    {
        _abortado = true;
        return CodigosPgWeb.Ok;
    }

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

    public void Encerrar()
    {
    }

    private List<Cobranca> Ler() => File.Exists(_arquivo) ? JsonSerializer.Deserialize<List<Cobranca>>(File.ReadAllText(_arquivo))! : [];

    private void Gravar(List<Cobranca> cobrancas) => File.WriteAllText(_arquivo, JsonSerializer.Serialize(cobrancas));
}
