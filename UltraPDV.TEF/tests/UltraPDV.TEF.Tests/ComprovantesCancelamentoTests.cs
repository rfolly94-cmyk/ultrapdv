using UltraPDV.TEF.Interop;
using UltraPDV.TEF.Nucleo;
using UltraPDV.TEF.Persistencia;
using UltraPDV.TEF.Transacoes;

namespace UltraPDV.TEF.Tests;

public class ComprovantesCancelamentoTests : IDisposable
{
    private readonly string _raiz = Path.Combine(Path.GetTempPath(), "ultrapdv-tef-comprovantes", Guid.NewGuid().ToString("N"));
    private readonly Guid _empresa = Guid.NewGuid();
    private readonly Guid _terminal = Guid.NewGuid();
    private readonly Guid _venda = Guid.NewGuid();

    private static string Via(string destino, string titulo = "***CANCELAMENTO***", string referencia = "52", string autorizacao = "64682", string valor = "2,00") =>
        $"   *** PAYGO ***   \r\nVIA {destino}\r\nREF:60    EC:9691\r\n   {titulo}   \r\nORIGINAL:     18/nov/26 15:22\r\nREF:{referencia}      AUT:{autorizacao}      EC:9691\r\nVALOR FINAL:          R$ {valor}\r\n   ";

    [Theory]
    [InlineData("0")]
    [InlineData("1")]
    public void Cancelamento_guarda_as_vias_intactas_e_continua_disponivel_em_outro_processo(string confirmacao)
    {
        var journals = Preparar();
        GravarVenda(journals, "venda-52", "52", 200, "64682", _venda);
        var biblioteca = Biblioteca(0x22, "34", confirmacao);
        biblioteca.Resultados[InformacaoPgWeb.ComprovanteEstabelecimento] = Via("ESTABELECIMENTO");
        biblioteca.Resultados[InformacaoPgWeb.ComprovanteCliente] = Via("CLIENTE");

        var resultado = new MotorPayGo(journals, new CoordenadorSessao()).Administrar(Pedido("adm:cancela"), biblioteca, new Captura("34"));

        Assert.Equal("administrativa", resultado.Situacao);
        Assert.False(resultado.PagamentoRecebido);
        var item = Assert.Single(OutroProcesso().CancelamentosConcluidos(Contexto(), null, null));
        Assert.Equal(Via("ESTABELECIMENTO"), item.ViaEstabelecimento);
        Assert.Equal(Via("CLIENTE"), item.ViaCliente);
        Assert.Equal(_venda.ToString("D"), item.VendaId);
        Assert.Equal("venda-52", item.ChaveVenda);
        Assert.Equal(200, item.ValorCentavos);
        Assert.Equal("confirmada", journals.Buscar(_empresa, _terminal, "venda-52")!.Status);
    }

    [Fact]
    public void Consulta_repetida_nao_altera_journal_nem_abre_a_biblioteca()
    {
        var journals = Preparar();
        GravarAntigo(journals, "adm:antigo", Via("ESTABELECIMENTO"), "administrativa");
        var pasta = Path.Combine(_raiz, _empresa.ToString("N"), _terminal.ToString("N"), "journals");
        var antes = Directory.GetFiles(pasta).ToDictionary(arquivo => arquivo, File.ReadAllText);

        Assert.Single(OutroProcesso().CancelamentosConcluidos(Contexto(), "adm:antigo", null));
        Assert.Single(OutroProcesso().CancelamentosConcluidos(Contexto(), "adm:antigo", null));

        Assert.Equal(antes, Directory.GetFiles(pasta).ToDictionary(arquivo => arquivo, File.ReadAllText));
    }

    [Theory]
    [InlineData("recusada")]
    [InlineData("interrompida")]
    [InlineData("resultado_desconhecido")]
    [InlineData("executando")]
    public void Operacao_nao_concluida_nunca_tem_comprovante(string status)
    {
        var journals = Preparar();
        GravarAntigo(journals, "adm:negada", Via("ESTABELECIMENTO"), status);

        Assert.Empty(OutroProcesso().CancelamentosConcluidos(Contexto(), null, null));
    }

    [Fact]
    public void Cancelamento_negado_pela_biblioteca_nao_gera_comprovante()
    {
        var journals = Preparar();
        var biblioteca = Biblioteca(0x22, "34", null);
        biblioteca.Resultados[InformacaoPgWeb.ComprovanteEstabelecimento] = Via("ESTABELECIMENTO");

        var resultado = new MotorPayGo(journals, new CoordenadorSessao()).Administrar(Pedido("adm:negado"), biblioteca, new Captura("34"));

        Assert.NotEqual("administrativa", resultado.Situacao);
        Assert.Empty(OutroProcesso().CancelamentosConcluidos(Contexto(), null, null));
    }

    [Fact]
    public void Outra_operacao_administrativa_e_desfazimento_nao_sao_cancelamento()
    {
        var journals = Preparar();
        GravarAntigo(journals, "adm:reimpressao", Via("ESTABELECIMENTO", "***REIMPRESSAO***"), "administrativa");
        GravarAntigo(journals, "adm:reimpressao-cancelamento", "***REIMPRESSAO***\r\n" + Via("ESTABELECIMENTO"), "administrativa");
        GravarAntigo(journals, "adm:outro-item", Via("ESTABELECIMENTO"), "administrativa", tipo: 0x14);
        GravarVenda(journals, "venda-desfeita", "70", 200, "1", null, "desfeita", recebido: false);

        Assert.Empty(OutroProcesso().CancelamentosConcluidos(Contexto(), null, null));
    }

    [Fact]
    public void Cancelamento_antigo_e_reconhecido_pelo_texto_original_e_ligado_a_venda()
    {
        var journals = Preparar();
        GravarVenda(journals, "venda-52", "0000000052", 200, "064682", _venda);
        GravarAntigo(journals, "adm:531121", Via("ESTABELECIMENTO"), "administrativa");

        var item = Assert.Single(OutroProcesso().CancelamentosConcluidos(Contexto(), null, _venda));
        Assert.Equal("adm:531121", item.Chave);
        Assert.Empty(OutroProcesso().CancelamentosConcluidos(Contexto(), null, Guid.NewGuid()));
    }

    [Fact]
    public void Referencia_repetida_nao_liga_a_uma_venda_por_palpite()
    {
        var journals = Preparar();
        GravarVenda(journals, "venda-a", "52", 200, null, _venda);
        GravarVenda(journals, "venda-b", "52", 200, null, Guid.NewGuid());
        GravarAntigo(journals, "adm:ambiguo", Via("ESTABELECIMENTO"), "administrativa");

        var item = Assert.Single(OutroProcesso().CancelamentosConcluidos(Contexto(), null, null));
        Assert.Null(item.VendaId);
    }

    [Fact]
    public void Autorizacao_ou_valor_diferente_nao_liga_a_venda()
    {
        var journals = Preparar();
        GravarVenda(journals, "venda-aut", "52", 200, "99999", _venda);
        GravarVenda(journals, "venda-valor", "52", 300, "64682", Guid.NewGuid());
        GravarAntigo(journals, "adm:diferente", Via("ESTABELECIMENTO"), "administrativa");

        Assert.Null(Assert.Single(OutroProcesso().CancelamentosConcluidos(Contexto(), null, null)).VendaId);
    }

    [Fact]
    public void Outra_empresa_ou_terminal_nao_ve_o_comprovante()
    {
        var journals = Preparar();
        GravarAntigo(journals, "adm:isolado", Via("ESTABELECIMENTO"), "administrativa");

        Assert.Empty(OutroProcesso().CancelamentosConcluidos(Contexto() with { EmpresaId = Guid.NewGuid() }, null, null));
        Assert.Empty(OutroProcesso().CancelamentosConcluidos(Contexto() with { TerminalId = Guid.NewGuid() }, null, null));
    }

    [Fact]
    public void Cancelamento_direto_tambem_guarda_o_comprovante()
    {
        var journals = Preparar();
        GravarVenda(journals, "venda-direta", "52", 200, "64682", _venda);
        var biblioteca = new BibliotecaRoteiro { EhNativa = true, OperacaoFinanceiraAutorizada = true };
        biblioteca.Resultados[InformacaoPgWeb.ConfirmacaoRequerida] = "0";
        biblioteca.Resultados[InformacaoPgWeb.ComprovanteEstabelecimento] = Via("ESTABELECIMENTO");

        var resultado = new MotorPayGo(journals, new CoordenadorSessao()).Cancelar(Pedido("venda-direta") with { ValorCentavos = 200 }, biblioteca, null);

        Assert.Equal("aprovada_sem_confirmacao", resultado.Situacao);
        Assert.Equal(_venda.ToString("D"), Assert.Single(OutroProcesso().CancelamentosConcluidos(Contexto(), null, _venda)).VendaId);
    }

    private const string ViaRede = "   *** PAYGO - AMBIENTE SANDBOX ***   \r\n                 REDE                 \r\n               MAESTRO               L\r\n               ESTORNO                \r\nESTORNO:818902       VALOR:R$ 1.018,00\r\nCARTAO: ************4980\r\nAUTORIZACAO: 094787\r\n  ";

    [Fact]
    public void Item_do_menu_com_tipo_da_lista_real_e_reconhecido_pelo_valor_34()
    {
        // A biblioteca real devolve Tipo=1 em todos os itens; o código vem em szValue.
        var journals = Preparar();
        GravarVendaRede(journals, "venda-a", "818889", "0000531178", Guid.NewGuid());
        GravarVendaRede(journals, "venda-b", "818902", "0000531185", _venda);
        var biblioteca = Biblioteca(1, "34", "1");
        biblioteca.Resultados[InformacaoPgWeb.ComprovanteEstabelecimento] = "VIA DE OUTRA REDE\r\nVALOR 1.018,00";
        biblioteca.Resultados[InformacaoPgWeb.RequisicaoTransacaoOriginal] = "0000531185";
        biblioteca.Sequencia.Enqueue(new BibliotecaRoteiro.PassoCaptura { Tipo = TipoDadoPgWeb.Digitado, Identificador = InformacaoPgWeb.ValorTransacaoOriginal });
        var pedido = Pedido("adm:rede");
        var motor = new MotorPayGo(journals, new CoordenadorSessao());

        var resultado = motor.Administrar(pedido, biblioteca, new Captura("34", "1018,00"));

        Assert.Equal("administrativa", resultado.Situacao);
        Assert.Single(motor.ViasCancelamento(pedido.Contexto, pedido.ChaveIdempotencia));
        var item = Assert.Single(OutroProcesso().CancelamentosConcluidos(Contexto(), null, null));
        Assert.Equal("venda-b", item.ChaveVenda);
        Assert.Equal(_venda.ToString("D"), item.VendaId);
    }

    [Fact]
    public void Reimpressao_com_tipo_da_lista_real_nao_vira_cancelamento()
    {
        var journals = Preparar();
        var biblioteca = Biblioteca(1, "16", "0");
        biblioteca.Resultados[InformacaoPgWeb.ComprovanteEstabelecimento] = ViaRede;

        new MotorPayGo(journals, new CoordenadorSessao()).Administrar(Pedido("adm:reimprime"), biblioteca, new Captura("16"));

        Assert.Empty(OutroProcesso().CancelamentosConcluidos(Contexto(), null, null));
    }

    [Fact]
    public void Estorno_da_rede_gravado_pela_1_3_62_aparece_e_acha_a_venda_pelo_comprovante()
    {
        var journals = Preparar();
        GravarVendaRede(journals, "venda-a", "818889", "0000531178", Guid.NewGuid());
        GravarVendaRede(journals, "venda-b", "818902", "0000531185", _venda);
        GravarAntigo(journals, "adm:531188", ViaRede, "administrativa", tipo: 1);

        var item = Assert.Single(OutroProcesso().CancelamentosConcluidos(Contexto(), null, _venda));
        Assert.Equal(101800, item.ValorCentavos);
        Assert.Equal(ViaRede, item.ViaEstabelecimento);
    }

    [Fact]
    public void Mesma_referencia_em_outra_credenciadora_nao_confunde_a_venda()
    {
        var journals = Preparar();
        GravarVenda(journals, "venda-rede", "52", 200, null, Guid.NewGuid());
        journals.Atualizar(journals.Buscar(_empresa, _terminal, "venda-rede")! with { EstabelecimentoVirtual = "9692" });
        GravarAntigo(journals, "adm:c6", Via("ESTABELECIMENTO"), "administrativa");
        journals.Atualizar(journals.Buscar(_empresa, _terminal, "adm:c6")! with { EstabelecimentoVirtual = "9691" });

        Assert.Null(Assert.Single(OutroProcesso().CancelamentosConcluidos(Contexto(), null, null)).VendaId);
    }

    private void GravarVendaRede(RepositorioJournal journals, string chave, string externa, string requisicao, Guid venda)
    {
        GravarVenda(journals, chave, "11", 101800, "094787", venda);
        journals.Atualizar(journals.Buscar(_empresa, _terminal, chave)! with { ReferenciaExterna = externa, NumeroRequisicao = requisicao });
    }

    public void Dispose()
    {
        if (Directory.Exists(_raiz))
        {
            Directory.Delete(_raiz, recursive: true);
        }
    }

    private MotorPayGo OutroProcesso() => new(new RepositorioJournal(_raiz), new CoordenadorSessao());

    private RepositorioJournal Preparar()
    {
        var journals = new RepositorioJournal(_raiz);
        journals.Gravar(new JournalOperacao(_empresa, _terminal, null, "ponto", "instala", "instalada", 0, false, false, DateTimeOffset.UtcNow.AddHours(-1), Operacao: "instalacao"));
        return journals;
    }

    private void GravarVenda(RepositorioJournal journals, string chave, string referencia, int centavos, string? autorizacao, Guid? venda, string status = "confirmada", bool recebido = true)
    {
        journals.Gravar(new JournalOperacao(_empresa, _terminal, venda, chave, chave, status, centavos, true, recebido, DateTimeOffset.UtcNow.AddMinutes(-10), ReferenciaLocal: referencia, Operacao: "venda", AutorizacaoFiscal: autorizacao));
    }

    private void GravarAntigo(RepositorioJournal journals, string chave, string via, string status, int? tipo = null)
    {
        journals.Gravar(new JournalOperacao(_empresa, _terminal, null, chave, chave, status, 0, false, false, DateTimeOffset.UtcNow, Operacao: "administracao", ViaEstabelecimento: via, TipoAdministrativo: tipo));
    }

    private static BibliotecaRoteiro Biblioteca(byte tipo, string valor, string? confirmacao)
    {
        var biblioteca = new BibliotecaRoteiro
        {
            EhNativa = true,
            OperacaoFinanceiraAutorizada = true,
            OperacoesListadas = new List<OperacaoDisponivel> { new(tipo, "CANCELAMENTO", "", valor, false, 0) },
            Sequencia = new Queue<BibliotecaRoteiro.PassoCaptura>(new[]
            {
                new BibliotecaRoteiro.PassoCaptura { Tipo = TipoDadoPgWeb.Menu, Identificador = InformacaoPgWeb.LocalInfo2, Valores = new[] { valor }, Textos = new[] { "CANCELAMENTO" } },
            }),
        };
        if (confirmacao is not null)
        {
            biblioteca.Resultados[InformacaoPgWeb.ConfirmacaoRequerida] = confirmacao;
        }

        return biblioteca;
    }

    private ContextoEmpresa Contexto() => new("usuario", _empresa, _terminal, "", CodigosPgWeb.AmbienteTeste, "", "homologacao", Path.Combine(_raiz, "Data"));

    private PedidoVenda Pedido(string chave) => new(Contexto(), null, chave, 0, "", 1, "pinpad");

    private sealed class Captura(string opcao, string digitado = "") : ICapturaOperador
    {
        public void DefinirSugestao(ushort identificador, string valor) { }
        public void DefinirVendas(IReadOnlyList<VendaParaCaptura> vendas) { }
        public void DefinirAviso(string? aviso) { }
        public bool TentarResponder(PwGetData pedido, out string valor)
        {
            valor = pedido.TipoDeDado == TipoDadoPgWeb.Menu ? opcao : digitado;
            return true;
        }
    }
}
