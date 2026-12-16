using System.Runtime.Versioning;
using System.Security.Cryptography;

namespace UltraPDV.TEF.Nuvem;

/// <summary>
/// Chave do caixa no armazenamento de chaves do Windows, uma por empresa e terminal.
/// A parte privada não pode ser exportada e só é acessível ao usuário do Windows que fez o pareamento.
/// </summary>
[SupportedOSPlatform("windows")]
public static class ChaveTerminal
{
    private static readonly CngProvider Provedor = CngProvider.MicrosoftSoftwareKeyStorageProvider;

    public static string Nome(Guid empresaId, Guid terminalId) => $"UltraPDV.TEF.{empresaId:N}.{terminalId:N}";

    /// <summary>Consultar nunca cria chave: ausência significa caixa não pareado.</summary>
    public static ECDsa? Abrir(Guid empresaId, Guid terminalId)
    {
        var nome = Nome(empresaId, terminalId);
        if (!CngKey.Exists(nome, Provedor))
        {
            return null;
        }

        using var chave = CngKey.Open(nome, Provedor);
        return new ECDsaCng(chave);
    }

    public static ECDsa AbrirOuCriar(Guid empresaId, Guid terminalId)
    {
        var existente = Abrir(empresaId, terminalId);
        if (existente is not null)
        {
            return existente;
        }

        try
        {
            using var nova = CngKey.Create(CngAlgorithm.ECDsaP256, Nome(empresaId, terminalId), new CngKeyCreationParameters
            {
                Provider = Provedor,
                ExportPolicy = CngExportPolicies.None,
                KeyUsage = CngKeyUsages.Signing,
            });
            return new ECDsaCng(nova);
        }
        catch (CryptographicException)
        {
            // Dois pedidos simultâneos: a chave que venceu é a única válida.
            return Abrir(empresaId, terminalId) ?? throw new CryptographicException("CHAVE_TERMINAL_INDISPONIVEL");
        }
    }
}
