using System.Runtime.CompilerServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using UltraPDV.TEF.Nuvem;
using UltraPDV.TEF.Persistencia;

namespace UltraPDV.TEF.Tests;

[System.Runtime.Versioning.SupportedOSPlatform("windows")]
public sealed class NuvemTests
{
    private const string Empresa = "11111111-1111-4111-8111-111111111111";
    private const string Terminal = "22222222-2222-4222-8222-222222222222";
    private const string Dispositivo = "33333333-3333-4333-8333-333333333333";
    private const string Operacao = "44444444-4444-4444-8444-444444444444";
    private const string Chave = Operacao + ":credito:12345";
    private static readonly string Aleatorio = new('a', 43);

    private static Dictionary<string, object?> Corpo() => new()
    {
        ["operacaoId"] = Operacao, ["comando"] = "vender", ["empresaId"] = Empresa, ["terminalId"] = Terminal,
        ["ambiente"] = "homologacao", ["valorCentavos"] = 12345, ["modalidade"] = "credito", ["parcelas"] = 1,
        ["chave"] = Chave, ["vendaId"] = null, ["desafio"] = Aleatorio,
        ["dispositivoId"] = Dispositivo, ["chaveId"] = Aleatorio, ["cnpj"] = "", ["ponto"] = "", ["servidor"] = "", ["servidorValidado"] = false,
    };

    private static ChavesServidor Chaves(ECDsa chave, string ambiente = "homologacao")
    {
        var publica = chave.ExportSubjectPublicKeyInfo();
        return ChavesServidor.Interpretar(JsonSerializer.Serialize(new[] { new { kid = EnvelopeAssinado.IdentificadorDaChave(publica), ambiente, chavePublica = Convert.ToBase64String(publica) } }));
    }

    private static EnvelopeAssinado Assinar(ECDsa chave, object corpo, string tipo = EnvelopeAssinado.Autorizacao) =>
        EnvelopeAssinado.Assinar(tipo, EnvelopeAssinado.IdentificadorDaChave(chave.ExportSubjectPublicKeyInfo()), JsonSerializer.SerializeToUtf8Bytes(corpo), chave);

    private static string Motivo(ECDsa chave, EnvelopeAssinado? envelope, string empresa = Empresa, string terminal = Terminal, string? desafio = null, string ambiente = "homologacao")
    {
        var autorizacao = AutorizacaoNuvem.Conferir(envelope, Chaves(chave, ambiente), empresa, terminal, Dispositivo, desafio ?? Aleatorio, out var motivo);
        Assert.Equal(motivo.Length == 0, autorizacao is not null);
        return motivo;
    }

    [Fact]
    public void AutorizacaoSoValeParaOConteudoEODestinoAssinados()
    {
        using var chave = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        using var outra = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var envelope = Assinar(chave, Corpo());
        Assert.Equal("", Motivo(chave, envelope));
        Assert.Equal("empresaId", Motivo(chave, envelope, empresa: Dispositivo));
        Assert.Equal("terminalId", Motivo(chave, envelope, terminal: Dispositivo));
        Assert.Equal("desafio", Motivo(chave, envelope, desafio: new string('b', 43)));
        Assert.Equal("chave", Motivo(outra, envelope));
        Assert.Equal("assinatura", Motivo(outra, envelope with { Kid = Assinar(outra, Corpo()).Kid }));
        Assert.Equal("ambiente", Motivo(chave, envelope, ambiente: "producao"));
        var alheio = Corpo();
        alheio["dispositivoId"] = Empresa;
        Assert.Equal("dispositivoId", Motivo(chave, Assinar(chave, alheio)));
        Assert.Equal("chave", Motivo(chave, envelope with { Kid = "desconhecida" }));
        Assert.Equal("tipo", Motivo(chave, Assinar(chave, Corpo(), EnvelopeAssinado.Resultado)));
        Assert.Equal("assinatura", Motivo(chave, Assinar(chave, Corpo(), EnvelopeAssinado.Resultado) with { Tipo = EnvelopeAssinado.Autorizacao }));
        Assert.Equal("formato", Motivo(chave, null));
        Assert.Equal("formato", Motivo(chave, envelope with { Versao = 2 }));

        var maior = Corpo();
        maior["valorCentavos"] = 99999;
        Assert.Equal("assinatura", Motivo(chave, envelope with { Corpo = Assinar(chave, maior).Corpo }));
    }

    [Theory]
    [InlineData("valorCentavos", 1)]
    [InlineData("valorCentavos", 0)]
    [InlineData("valorCentavos", -12345)]
    [InlineData("modalidade", "debito")]
    [InlineData("modalidade", "voucher")]
    [InlineData("ambiente", "Producao")]
    [InlineData("comando", "recuperar")]
    [InlineData("comando", "vincular")]
    [InlineData("comando", "administrar")]
    [InlineData("chave", Empresa + ":credito:12345")]
    [InlineData("vendaId", Empresa)]
    [InlineData("parcelas", 0)]
    [InlineData("extra", "x")]
    [InlineData("ponto", "85530")]
    [InlineData("servidor", "a.b:80")]
    [InlineData("servidorValidado", true)]
    [InlineData("cnpj", "1")]
    public void ConteudoIncoerenteERecusadoMesmoAssinado(string campo, object valor)
    {
        using var chave = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var corpo = Corpo();
        corpo[campo] = valor;
        Assert.Equal("conteudo", Motivo(chave, Assinar(chave, corpo)));
    }

    [Fact]
    public void CampoAusenteERecusado()
    {
        using var chave = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        foreach (var campo in Corpo().Keys.ToArray())
        {
            var corpo = Corpo();
            corpo.Remove(campo);
            Assert.Equal("conteudo", Motivo(chave, Assinar(chave, corpo)));
        }
    }

    [Fact]
    public void ResultadoVemDoJournalEPreservaSituacaoValorEVenda()
    {
        var raiz = Directory.CreateTempSubdirectory("ultrapdv-nuvem-").FullName;
        try
        {
            var journals = new RepositorioJournal(raiz);
            ResultadoNuvem Ler(string ambiente = "homologacao") => ResultadoNuvem.DoJournal([raiz], Guid.Parse(Empresa), Guid.Parse(Terminal), Guid.Parse(Dispositivo), ambiente, Chave, Aleatorio);

            var ausente = Ler();
            Assert.Equal("sem_journal", ausente.Situacao);
            Assert.Null(ausente.JournalEm);
            Assert.False(ausente.PagamentoRecebido);

            journals.Gravar(new JournalOperacao(Guid.Parse(Empresa), Guid.Parse(Terminal), Guid.Parse(Operacao), "id", Chave, "confirmada", 12345, true, true, DateTimeOffset.Parse("2026-12-16T10:00:00-03:00"), Operacao: "venda", AmbienteOperacao: "homologacao"));
            var confirmado = Ler();
            Assert.Equal("confirmada", confirmado.Situacao);
            Assert.Equal(12345, confirmado.ValorCentavos);
            Assert.Equal(Operacao, confirmado.VendaId);
            Assert.Equal("2026-12-16T13:00:00.0000000Z", confirmado.JournalEm);
            Assert.True(confirmado.Nativo);
            Assert.Throws<InvalidOperationException>(() => Ler("producao"));
        }
        finally
        {
            Directory.Delete(raiz, true);
        }
    }

    [Fact]
    public void OrdensSemValorExigemChaveDaPropriaOperacaoEPontoSoNaInstalacao()
    {
        using var chave = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        foreach (var (comando, prefixo, ponto, servidor) in new[]
        {
            ("administrar", "adm:", "", ""), ("instalar", "ins:", "85530", "pos-transac-sb.tpgweb.io:31735"),
            ("configurar", "cfg:", "", "a.b:80"), ("pinpad", "pin:", "", ""), ("modo_local", "loc:", "", ""),
        })
        {
            var corpo = Corpo();
            foreach (var (campo, valor) in new (string, object?)[] { ("comando", comando), ("chave", prefixo + Operacao), ("valorCentavos", 0), ("modalidade", null), ("ponto", ponto), ("servidor", servidor) })
            {
                corpo[campo] = valor;
            }

            Assert.Equal("", Motivo(chave, Assinar(chave, corpo)));
            corpo["chave"] = prefixo + Empresa;
            Assert.Equal("conteudo", Motivo(chave, Assinar(chave, corpo)));
            corpo["chave"] = prefixo + Operacao;
            corpo["ponto"] = ponto.Length > 0 ? "" : "85530";
            Assert.Equal("conteudo", Motivo(chave, Assinar(chave, corpo)));
        }
    }

    [Fact]
    public void ChaveDoServidorTrocadaNaInstalacaoERecusada()
    {
        using var chave = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var publica = Convert.ToBase64String(chave.ExportSubjectPublicKeyInfo());
        Assert.True(ChavesServidor.Interpretar("[]").Vazia);
        Assert.Throws<InvalidDataException>(() => ChavesServidor.Interpretar(JsonSerializer.Serialize(new[] { new { kid = Aleatorio, ambiente = "homologacao", chavePublica = publica } })));
    }

    [Fact]
    public void ResultadoInformaVendaCanceladaPeloMenu()
    {
        var raiz = Directory.CreateTempSubdirectory("ultrapdv-nuvem-").FullName;
        try
        {
            var (empresa, terminal) = (Guid.Parse(Empresa), Guid.Parse(Terminal));
            var journals = new RepositorioJournal(raiz);
            var agora = DateTimeOffset.UtcNow;
            ResultadoNuvem Ler() => ResultadoNuvem.DoJournal([raiz], empresa, terminal, Guid.Parse(Dispositivo), "homologacao", Chave, Aleatorio);
            journals.Gravar(new JournalOperacao(empresa, terminal, null, "v", Chave, "confirmada", 12345, true, true, agora, Operacao: "venda"));
            Assert.False(Ler().Cancelada);
            journals.Gravar(new JournalOperacao(empresa, terminal, null, "c", "adm:" + Operacao, "administrativa", 0, false, false, agora, Operacao: "administracao")
            {
                ChaveVendaOriginal = Chave, ViaCliente = "*** CANCELAMENTO ***",
            });
            Assert.True(Ler().Cancelada);
            Assert.Equal("confirmada", Ler().Situacao);
        }
        finally
        {
            Directory.Delete(raiz, true);
        }
    }

    [Fact]
    public void ModoNuvemESeparadoPorEmpresa()
    {
        var raiz = Directory.CreateTempSubdirectory("ultrapdv-nuvem-").FullName;
        try
        {
            ModoNuvem.Definir(raiz, Guid.Parse(Empresa), true);
            ModoNuvem.Definir(raiz, Guid.Parse(Empresa), true);
            Assert.True(ModoNuvem.Ativo(raiz, Guid.Parse(Empresa)));
            Assert.False(ModoNuvem.Ativo(raiz, Guid.Parse(Terminal)));
            ModoNuvem.Definir(raiz, Guid.Parse(Empresa), false);
            Assert.False(ModoNuvem.Ativo(raiz, Guid.Parse(Empresa)));
        }
        finally
        {
            Directory.Delete(raiz, true);
        }
    }

    [Fact]
    public void SituacaoSeparaAmbientesENaoAlteraJournals()
    {
        var raiz = Directory.CreateTempSubdirectory("ultrapdv-nuvem-").FullName;
        try
        {
            var empresa = Guid.Parse(Empresa);
            var terminal = Guid.Parse(Terminal);
            SituacaoNuvem Ler() => SituacaoNuvem.Ler(raiz, empresa, terminal, Guid.Parse(Dispositivo), false, Aleatorio, Aleatorio);
            Assert.Equal(new SituacaoAmbiente(false, null, null, 0), Ler().Producao);

            var agora = DateTimeOffset.UtcNow;
            new RepositorioJournal(raiz).Gravar(new JournalOperacao(empresa, terminal, null, "inst-h", "ins:1", "instalada", 0, false, false, agora, Operacao: "instalacao"));
            var producao = new RepositorioJournal(Path.Combine(raiz, "producao"));
            producao.Gravar(new JournalOperacao(empresa, terminal, null, "v1", Chave, "confirmada", 12345, true, true, agora, Operacao: "venda"));
            producao.Gravar(new JournalOperacao(empresa, terminal, null, "v2", Operacao + ":debito:10", "resultado_desconhecido", 10, false, false, agora, Operacao: "venda"));
            var arquivos = Directory.GetFiles(raiz, "*", SearchOption.AllDirectories).ToDictionary(arquivo => arquivo, File.ReadAllText);

            Assert.Equal(new SituacaoAmbiente(true, "inst-h", null, 0), Ler().Homologacao);
            Assert.Equal(new SituacaoAmbiente(false, null, "resultado_desconhecido", 1), Ler().Producao);
            Assert.Equal(arquivos, Directory.GetFiles(raiz, "*", SearchOption.AllDirectories).ToDictionary(arquivo => arquivo, File.ReadAllText));

            File.WriteAllText(arquivos.Keys.First(arquivo => arquivo.Contains("producao")), "{");
            Assert.ThrowsAny<Exception>(() => Ler());
        }
        finally
        {
            Directory.Delete(raiz, true);
        }
    }

    [Fact]
    public void VetoresCompartilhadosConferemNosDoisLados()
    {
        using var vetores = JsonDocument.Parse(File.ReadAllText(CaminhoVetores()));
        var raiz = vetores.RootElement;
        foreach (var caso in raiz.GetProperty("casos").EnumerateArray())
        {
            var publica = Convert.FromBase64String(raiz.GetProperty("chaves").GetProperty(caso.GetProperty("chave").GetString()!).GetString()!);
            var envelope = caso.GetProperty("envelope").Deserialize<EnvelopeAssinado>();
            var corpo = EnvelopeAssinado.Abrir(envelope, caso.GetProperty("tipo").GetString()!, _ => publica, out var motivo);
            Assert.Equal(caso.GetProperty("motivo").GetString(), motivo);
            Assert.Equal(motivo.Length == 0 ? caso.GetProperty("texto").GetString() : null, corpo is null ? null : Encoding.UTF8.GetString(corpo));
        }
    }

    private static string CaminhoVetores([CallerFilePath] string arquivo = "") =>
        Path.GetFullPath(Path.Combine(Path.GetDirectoryName(arquivo)!, "..", "..", "vetores", "tef-nuvem-v1.json"));
}
