using System.Text;
using UltraPDV.TEF.Nucleo;
using UltraPDV.TEF.Persistencia;

namespace UltraPDV.TEF.Tests;

/// <summary>O Windows aplica as mesmas regras a processos e a aberturas separadas no mesmo processo.</summary>
public sealed class ConcorrenciaArquivosTests : IDisposable
{
    private readonly string _pasta = Directory.CreateTempSubdirectory("ultrapdv-arquivos-").FullName;

    public void Dispose() => Directory.Delete(_pasta, true);

    [Fact]
    public async Task LeituraEGravacaoSimultaneasNuncaFalhamNemMostramArquivoPartido()
    {
        var arquivo = Path.Combine(_pasta, "a.json");
        ArquivoCompartilhado.Gravar(arquivo, Conteudo(0));
        using var fim = new CancellationTokenSource();
        var leitores = Enumerable.Range(0, 3).Select(_ => Task.Run(() =>
        {
            var lidos = 0;
            while (!fim.IsCancellationRequested)
            {
                var texto = ArquivoCompartilhado.Ler(arquivo);
                Assert.Equal(20000, texto.Length);
                Assert.Single(texto.Distinct());
                lidos++;
            }

            return lidos;
        })).ToArray();
        await Task.WhenAll(Enumerable.Range(1, 3).Select(escritor => Task.Run(() =>
        {
            for (var i = 0; i < 150; i++)
            {
                ArquivoCompartilhado.Gravar(arquivo, Conteudo(escritor));
            }
        })));
        fim.Cancel();
        Assert.All(await Task.WhenAll(leitores), lidos => Assert.True(lidos > 0));
        Assert.Empty(Directory.GetFiles(_pasta, "*.tmp"));
    }

    [Fact]
    public void ArquivoAusenteFalhaSemEsperar()
    {
        var inicio = DateTime.UtcNow;
        Assert.Throws<FileNotFoundException>(() => ArquivoCompartilhado.Ler(Path.Combine(_pasta, "nada")));
        Assert.True(DateTime.UtcNow - inicio < TimeSpan.FromSeconds(1));
    }

    [Fact]
    public async Task SoUmProcessoFicaComABiblioteca()
    {
        var caminho = Path.Combine(_pasta, "tef.lock");
        using (TravaBiblioteca.Obter(TimeSpan.Zero, caminho))
        {
            Assert.Null(TravaBiblioteca.Obter(TimeSpan.FromMilliseconds(120), caminho));
        }

        var dentro = 0;
        await Task.WhenAll(Enumerable.Range(0, 12).Select(_ => Task.Run(() =>
        {
            using var trava = TravaBiblioteca.Obter(TimeSpan.FromSeconds(20), caminho);
            Assert.NotNull(trava);
            Assert.Equal(1, Interlocked.Increment(ref dentro));
            Thread.Sleep(5);
            Interlocked.Decrement(ref dentro);
        })));
    }

    [Theory]
    [InlineData("vender", true)]
    [InlineData("recuperar_interrupcao", true)]
    [InlineData("pinpad", true)]
    [InlineData("administrar", true)]
    [InlineData("comando_novo", true)]
    [InlineData("situacao", false)]
    [InlineData("vincular", false)]
    public void TodoComandoQueAbreABibliotecaPrecisaDaTrava(string comando, bool esperado) =>
        Assert.Equal(esperado, TravaBiblioteca.Necessaria(comando));

    private static byte[] Conteudo(int escritor) => Encoding.UTF8.GetBytes(new string((char)('a' + escritor), 20000));
}
