using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace UltraPDV.TEF.Nuvem;

/// <summary>
/// Prova de posse da chave do caixa, presa ao código de uso único emitido pelo servidor.
/// Manter igual a lib/pdv/tef/nuvem/mensagens.ts.
/// </summary>
public sealed record PareamentoNuvem(
    [property: JsonPropertyName("codigo")] string Codigo,
    [property: JsonPropertyName("empresaId")] string EmpresaId,
    [property: JsonPropertyName("terminalId")] string TerminalId,
    [property: JsonPropertyName("dispositivoId")] string DispositivoId,
    [property: JsonPropertyName("chavePublica")] string ChavePublica)
{
    private static readonly Regex Aleatorio = new(@"\A[A-Za-z0-9_-]{43}\z", RegexOptions.CultureInvariant);

    public static bool AleatorioValido(string? valor) => valor is not null && Aleatorio.IsMatch(valor);

    public static EnvelopeAssinado Assinar(string codigo, Guid empresaId, Guid terminalId, Guid dispositivoId, ECDsa chave)
    {
        if (!AleatorioValido(codigo))
        {
            throw new InvalidOperationException("CODIGO_INVALIDO");
        }

        var publica = chave.ExportSubjectPublicKeyInfo();
        var corpo = new PareamentoNuvem(codigo, empresaId.ToString("D"), terminalId.ToString("D"), dispositivoId.ToString("D"), Convert.ToBase64String(publica));
        return EnvelopeAssinado.Assinar(EnvelopeAssinado.Pareamento, EnvelopeAssinado.IdentificadorDaChave(publica), JsonSerializer.SerializeToUtf8Bytes(corpo), chave);
    }
}
