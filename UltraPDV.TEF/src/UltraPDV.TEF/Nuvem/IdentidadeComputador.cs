using System.Runtime.Versioning;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace UltraPDV.TEF.Nuvem;

/// <summary>
/// Chave deste computador para uma empresa e o histórico dos elos já assinados com ela.
/// Cada pareamento cria uma chave nova: a anterior nunca volta a valer no servidor.
/// A chave fica no TPM; sem ele, no armazenamento do Windows, sem permitir exportação.
/// O histórico denuncia a cópia: só quem assinou a última prova aceita conhece o elo dela.
/// </summary>
[SupportedOSPlatform("windows")]
public sealed class IdentidadeComputador : IDisposable
{
    public const string Tpm = "tpm";
    public const string Software = "software";

    private const int LimiteElos = 512;
    private const int LimiteChavesSemUso = 8;
    private static readonly CngProvider ProvedorTpm = new("Microsoft Platform Crypto Provider");
    private static readonly CngProvider ProvedorSoftware = CngProvider.MicrosoftSoftwareKeyStorageProvider;
    private static readonly Regex FormatoKid = new(@"\A[A-Za-z0-9_-]{43}\z", RegexOptions.CultureInvariant);

    private readonly string _arquivo;
    private Registro _registro;

    private sealed record Registro(
        [property: JsonPropertyName("nome")] string Nome,
        [property: JsonPropertyName("protecao")] string Protecao,
        [property: JsonPropertyName("elos")] string[] Elos);

    private IdentidadeComputador(string arquivo, Registro registro, ECDsa chave, string kid)
    {
        _arquivo = arquivo;
        _registro = registro;
        Chave = chave;
        Kid = kid;
    }

    public ECDsa Chave { get; }
    public string Kid { get; }
    public string Protecao => _registro.Protecao;

    public static IdentidadeComputador Criar(string raiz, Guid empresaId, bool usarTpm = true)
    {
        var pasta = Pasta(raiz, empresaId);
        Directory.CreateDirectory(pasta);
        RemoverSemUso(pasta);
        var nome = $"UltraPDV.Terminal.{empresaId:N}.{Guid.NewGuid():N}";
        ECDsa chave;
        string protecao;
        try
        {
            if (!usarTpm)
            {
                throw new PlatformNotSupportedException();
            }

            chave = CriarChave(nome, ProvedorTpm);
            protecao = Tpm;
        }
        catch (Exception ex) when (ex is CryptographicException or PlatformNotSupportedException)
        {
            chave = CriarChave(nome, ProvedorSoftware);
            protecao = Software;
        }

        var kid = EnvelopeAssinado.IdentificadorDaChave(chave.ExportSubjectPublicKeyInfo());
        var arquivo = Path.Combine(pasta, kid + ".json");
        var registro = new Registro(nome, protecao, Array.Empty<string>());
        Gravar(arquivo, registro);
        return new IdentidadeComputador(arquivo, registro, chave, kid);
    }

    /// <summary>Nulo quando a chave não é deste computador ou deste usuário do Windows. Nunca cria.</summary>
    public static IdentidadeComputador? Abrir(string raiz, Guid empresaId, string? kid)
    {
        if (kid is null || !FormatoKid.IsMatch(kid))
        {
            return null;
        }

        var arquivo = Path.Combine(Pasta(raiz, empresaId), kid + ".json");
        if (!File.Exists(arquivo))
        {
            return null;
        }

        var registro = Ler(arquivo);
        var provedor = registro.Protecao == Tpm ? ProvedorTpm : ProvedorSoftware;
        if (!CngKey.Exists(registro.Nome, provedor))
        {
            return null;
        }

        using var cng = CngKey.Open(registro.Nome, provedor);
        var chave = new ECDsaCng(cng);
        if (EnvelopeAssinado.IdentificadorDaChave(chave.ExportSubjectPublicKeyInfo()) != kid)
        {
            chave.Dispose();
            return null;
        }

        return new IdentidadeComputador(arquivo, registro, chave, kid);
    }

    /// <summary>
    /// Grava o elo novo antes de ele sair do computador e devolve o anterior que o servidor pediu.
    /// Anterior nulo: este computador não assinou a última prova aceita.
    /// </summary>
    public (string? Anterior, string Novo) Encadear(string? referencia)
    {
        using var trava = Travar(_arquivo + ".lock");
        _registro = Ler(_arquivo);
        var anterior = referencia is null ? null : _registro.Elos.LastOrDefault(elo => Resumo(elo) == referencia);
        var segredo = EnvelopeAssinado.ParaBase64Url(RandomNumberGenerator.GetBytes(32));
        _registro = _registro with { Elos = _registro.Elos.Append(segredo).TakeLast(LimiteElos).ToArray() };
        Gravar(_arquivo, _registro);
        return (anterior, Resumo(segredo));
    }

    public static string Resumo(string elo) =>
        EnvelopeAssinado.ParaBase64Url(SHA256.HashData(Encoding.ASCII.GetBytes(elo)));

    public void Dispose() => Chave.Dispose();

    private static string Pasta(string raiz, Guid empresaId) => Path.Combine(raiz, empresaId.ToString("N"));

    private static ECDsa CriarChave(string nome, CngProvider provedor)
    {
        using var cng = CngKey.Create(CngAlgorithm.ECDsaP256, nome, new CngKeyCreationParameters
        {
            Provider = provedor,
            ExportPolicy = CngExportPolicies.None,
            KeyUsage = CngKeyUsages.Signing,
        });
        return new ECDsaCng(cng);
    }

    /// <summary>Pareamentos que não foram concluídos. Chave que já assinou uma consulta nunca é removida.</summary>
    private static void RemoverSemUso(string pasta)
    {
        var semUso = new DirectoryInfo(pasta).GetFiles("*.json")
            .OrderByDescending(arquivo => arquivo.LastWriteTimeUtc)
            .Select(arquivo => (arquivo.FullName, Registro: TentarLer(arquivo.FullName)))
            .Where(item => item.Registro is { Elos.Length: <= 1 })
            .Skip(LimiteChavesSemUso);
        foreach (var (arquivo, registro) in semUso)
        {
            try
            {
                var provedor = registro!.Protecao == Tpm ? ProvedorTpm : ProvedorSoftware;
                if (CngKey.Exists(registro.Nome, provedor))
                {
                    using var chave = CngKey.Open(registro.Nome, provedor);
                    chave.Delete();
                }

                File.Delete(arquivo);
            }
            catch (Exception ex) when (ex is CryptographicException or IOException or UnauthorizedAccessException)
            {
                // A limpeza não impede o pareamento.
            }
        }
    }

    private static Registro? TentarLer(string arquivo)
    {
        try
        {
            return Ler(arquivo);
        }
        catch (Exception ex) when (ex is IOException or JsonException or InvalidDataException or UnauthorizedAccessException)
        {
            return null;
        }
    }

    private static Registro Ler(string arquivo)
    {
        var registro = JsonSerializer.Deserialize<Registro>(File.ReadAllText(arquivo));
        return registro is { Nome: not null, Elos: not null, Protecao: Tpm or Software }
            ? registro
            : throw new InvalidDataException("IDENTIDADE_ILEGIVEL");
    }

    private static void Gravar(string arquivo, Registro registro)
    {
        var temporario = $"{arquivo}.{Guid.NewGuid():N}.tmp";
        using (var fluxo = new FileStream(temporario, FileMode.CreateNew, FileAccess.Write, FileShare.None, 4096, FileOptions.WriteThrough))
        {
            fluxo.Write(JsonSerializer.SerializeToUtf8Bytes(registro));
            fluxo.Flush(true);
        }

        File.Move(temporario, arquivo, overwrite: true);
    }

    private static FileStream Travar(string arquivo)
    {
        for (var tentativa = 0; ; tentativa++)
        {
            try
            {
                return new FileStream(arquivo, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
            }
            catch (IOException) when (tentativa < 250)
            {
                Thread.Sleep(20);
            }
        }
    }
}
