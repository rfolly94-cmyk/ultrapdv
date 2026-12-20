using System.Security.Cryptography;
using System.Text.Json;
using UltraPDV.TEF.Nuvem;
using UltraPDV.TEF.Persistencia;

namespace UltraPDV.TEF.Tests;

[System.Runtime.Versioning.SupportedOSPlatform("windows")]
public sealed class ProvaTerminalTests : IDisposable
{
    private static readonly string Desafio = new('a', 43);
    private readonly string _raiz = Directory.CreateTempSubdirectory("ultrapdv-prova-").FullName;
    private readonly Guid _empresa = Guid.NewGuid();
    private readonly Guid _terminal = Guid.NewGuid();

    public void Dispose()
    {
        foreach (var arquivo in Directory.GetFiles(_raiz, "*.json", SearchOption.AllDirectories).Where(item => item.Contains("identidade")))
        {
            using var registro = JsonDocument.Parse(File.ReadAllText(arquivo));
            var nome = registro.RootElement.GetProperty("nome").GetString()!;
            foreach (var provedor in new[] { CngProvider.MicrosoftSoftwareKeyStorageProvider, new CngProvider("Microsoft Platform Crypto Provider") })
            {
                try
                {
                    using var chave = CngKey.Open(nome, provedor);
                    chave.Delete();
                }
                catch (CryptographicException)
                {
                }
            }
        }

        Directory.Delete(_raiz, true);
    }

    private string Identidade => Path.Combine(_raiz, "identidade");
    private string Journals => Path.Combine(_raiz, "tef");

    private PedidoProva Pedido(string? referencia = null, int janela = 0, string terminalTef = "valido") =>
        new(Desafio, "fechar:" + _terminal, _empresa, _terminal, "https://ultrapdv.app", referencia, janela, true, terminalTef, terminalTef == "valido" ? _terminal : null);

    private ProvaTerminal Assinar(IdentidadeComputador identidade, PedidoProva pedido)
    {
        var envelope = ProvaTerminal.Assinar(pedido, Journals, identidade);
        var publica = identidade.Chave.ExportSubjectPublicKeyInfo();
        var corpo = EnvelopeAssinado.Abrir(envelope, EnvelopeAssinado.Prova, kid => kid == identidade.Kid ? publica : null, out var motivo);
        Assert.Equal("", motivo);
        return JsonSerializer.Deserialize<ProvaTerminal>(corpo)!;
    }

    private void Journal(string ambiente, string status, string? operacao, int valor, bool recebido = false, DateTimeOffset? em = null, Guid? venda = null) =>
        new RepositorioJournal(ambiente == "producao" ? Path.Combine(Journals, "producao") : Journals).Gravar(
            new JournalOperacao(_empresa, _terminal, venda, "i", Guid.NewGuid().ToString(), status, valor, false, recebido, em ?? DateTimeOffset.UtcNow, Operacao: operacao));

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void ChaveNaoSaiDoComputadorECadaPareamentoCriaOutra(bool usarTpm)
    {
        using var primeira = IdentidadeComputador.Criar(Identidade, _empresa, usarTpm);
        using var segunda = IdentidadeComputador.Criar(Identidade, _empresa, usarTpm);
        Assert.NotEqual(primeira.Kid, segunda.Kid);
        if (!usarTpm)
        {
            Assert.Equal(IdentidadeComputador.Software, primeira.Protecao);
        }

        Assert.ThrowsAny<CryptographicException>(() => primeira.Chave.ExportPkcs8PrivateKey());
        Assert.ThrowsAny<CryptographicException>(() => primeira.Chave.ExportParameters(true));
        using var reaberta = IdentidadeComputador.Abrir(Identidade, _empresa, primeira.Kid);
        Assert.Equal(primeira.Protecao, reaberta!.Protecao);
        Assert.Null(IdentidadeComputador.Abrir(Identidade, Guid.NewGuid(), primeira.Kid));
        Assert.Null(IdentidadeComputador.Abrir(Identidade, _empresa, new string('x', 43)));
        Assert.Null(IdentidadeComputador.Abrir(Identidade, _empresa, "..\\" + primeira.Kid));
    }

    [Fact]
    public void SoQuemAssinouAUltimaProvaConheceOElo()
    {
        using var original = IdentidadeComputador.Criar(Identidade, _empresa, usarTpm: false);
        var pareamento = Assinar(original, Pedido());
        Assert.Null(pareamento.EloAnterior);

        // Cópia do arquivo e da chave: no instante da cópia os dois lados são iguais.
        var arquivo = Path.Combine(Identidade, _empresa.ToString("N"), original.Kid + ".json");
        var copia = File.ReadAllText(arquivo);
        var seguinte = Assinar(original, Pedido(pareamento.EloNovo));
        Assert.Equal(pareamento.EloNovo, IdentidadeComputador.Resumo(seguinte.EloAnterior!));

        var depois = File.ReadAllText(arquivo);
        File.WriteAllText(arquivo, copia);
        var clone = Assinar(original, Pedido(seguinte.EloNovo));
        Assert.Null(clone.EloAnterior);

        // Se a cópia avança primeiro, é o original que deixa de conhecer o elo.
        File.WriteAllText(arquivo, depois);
        Assert.Null(Assinar(original, Pedido(clone.EloNovo)).EloAnterior);
    }

    [Fact]
    public async Task ProvasSimultaneasNaoPerdemElos()
    {
        using var identidade = IdentidadeComputador.Criar(Identidade, _empresa, usarTpm: false);
        var elos = await Task.WhenAll(Enumerable.Range(0, 24).Select(_ => Task.Run(() =>
        {
            using var propria = IdentidadeComputador.Abrir(Identidade, _empresa, identidade.Kid)!;
            return propria.Encadear(null).Novo;
        })));
        Assert.Equal(24, elos.Distinct().Count());
        Assert.All(elos, elo => Assert.NotNull(identidade.Encadear(elo).Anterior));
        Assert.Empty(Directory.GetFiles(Identidade, "*.tmp", SearchOption.AllDirectories));
    }

    [Fact]
    public void ProvaInformaTodosOsEstadosDosDoisAmbientes()
    {
        using var identidade = IdentidadeComputador.Criar(Identidade, _empresa, usarTpm: false);
        Assert.Equal(new EstadosTef(false, 0, 0, 0, 0, 0, 0, 0), Assinar(identidade, Pedido()).Producao);

        Journal("homologacao", "executando", "venda", 100);
        Journal("homologacao", "aguardando_confirmacao", "cancelamento", 100);
        Journal("homologacao", "aguardando_decisao", "venda", 100);
        Journal("homologacao", "resultado_desconhecido", "venda", 100);
        Journal("homologacao", "executando", "administracao", 0);
        Journal("homologacao", "aguardando_confirmacao", "instalacao", 0);
        Journal("homologacao", "estado_novo", "venda", 100);
        Journal("homologacao", "recusada", "venda", 100);
        Journal("producao", "confirmada", "venda", 100, recebido: true);
        Journal("producao", "confirmada", "venda", 100, recebido: true, em: DateTimeOffset.UtcNow.AddHours(-5));
        Journal("producao", "confirmada", "venda", 100, recebido: true, venda: Guid.NewGuid());
        Journal("producao", "cancelada", "venda", 100, recebido: true);
        var arquivos = Directory.GetFiles(Journals, "*", SearchOption.AllDirectories).ToDictionary(arquivo => arquivo, File.ReadAllText);

        var prova = Assinar(identidade, Pedido(janela: 3600));
        Assert.Equal(new EstadosTef(false, 1, 1, 1, 1, 2, 1, 0), prova.Homologacao);
        Assert.Equal(new EstadosTef(false, 0, 0, 0, 0, 0, 0, 1), prova.Producao);
        Assert.True(prova.MotorOcupado);
        Assert.Equal(3600, prova.JanelaSegundos);
        Assert.Equal(2, Assinar(identidade, Pedido(janela: 86400)).Producao.PagamentosSemVenda);
        Assert.Equal(arquivos, Directory.GetFiles(Journals, "*", SearchOption.AllDirectories).ToDictionary(arquivo => arquivo, File.ReadAllText));

        File.WriteAllText(arquivos.Keys.First(arquivo => arquivo.Contains("producao")), "{");
        Assert.True(Assinar(identidade, Pedido()).Producao.Ilegivel);
        Assert.False(Assinar(identidade, Pedido()).Homologacao.Ilegivel);
        Assert.Equal(EstadosTef.NaoLido, Assinar(identidade, Pedido(terminalTef: "ilegivel")).Homologacao);
    }

    [Fact]
    public void PedidoIncoerenteNaoEAssinado()
    {
        using var identidade = IdentidadeComputador.Criar(Identidade, _empresa, usarTpm: false);
        foreach (var pedido in new[]
        {
            Pedido() with { Desafio = "curto" },
            Pedido() with { Operacao = "fechar" },
            Pedido() with { Operacao = "Fechar:\n" },
            Pedido() with { Origem = "" },
            Pedido() with { JanelaSegundos = -1 },
            Pedido() with { Referencia = "x" },
            Pedido() with { TerminalTef = "outro" },
            Pedido() with { TerminalTefId = null },
        })
        {
            Assert.Throws<InvalidOperationException>(() => ProvaTerminal.Assinar(pedido, Journals, identidade));
        }
    }
}
