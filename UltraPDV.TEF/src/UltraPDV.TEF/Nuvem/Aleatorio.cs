using System.Text.RegularExpressions;

namespace UltraPDV.TEF.Nuvem;

/// <summary>Número aleatório de 32 bytes em base64url, usado como desafio, nonce e elo.</summary>
public static class Aleatorio
{
    private static readonly Regex Formato = new(@"\A[A-Za-z0-9_-]{43}\z", RegexOptions.CultureInvariant);

    public static bool Valido(string? valor) => valor is not null && Formato.IsMatch(valor);
}
