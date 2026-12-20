using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace UltraPDV.TEF.Nuvem;

/// <summary>
/// Envelope assinado entre o servidor e o motor (ECDSA P-256 com SHA-256).
/// A assinatura cobre os bytes exatos do corpo recebido; nenhum lado precisa reordenar o JSON.
/// Manter igual a lib/pdv/tef/nuvem/envelope.ts.
/// </summary>
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record EnvelopeAssinado(
    [property: JsonPropertyName("versao"), JsonRequired] int Versao,
    [property: JsonPropertyName("tipo"), JsonRequired] string Tipo,
    [property: JsonPropertyName("kid"), JsonRequired] string Kid,
    [property: JsonPropertyName("corpo"), JsonRequired] string Corpo,
    [property: JsonPropertyName("assinatura"), JsonRequired] string Assinatura)
{
    public const string Autorizacao = "autorizacao";
    public const string Resultado = "resultado";
    public const string Pareamento = "pareamento";
    public const string Situacao = "situacao";
    public const string Prova = "prova";

    private const int TamanhoMaximoCorpo = 16384;
    private static readonly Regex FormatoKid = new(@"\A[A-Za-z0-9._-]{1,64}\z", RegexOptions.CultureInvariant);
    private static readonly Regex FormatoBase64Url = new(@"\A[A-Za-z0-9_-]+\z", RegexOptions.CultureInvariant);
    private static readonly UTF8Encoding Utf8 = new(false, true);

    public static EnvelopeAssinado Assinar(string tipo, string kid, byte[] corpoJson, ECDsa chavePrivada)
    {
        if (!FormatoKid.IsMatch(kid) || !CurvaP256(chavePrivada))
        {
            throw new CryptographicException("CHAVE_INVALIDA");
        }

        var corpo = ParaBase64Url(corpoJson);
        if (corpo.Length > TamanhoMaximoCorpo)
        {
            throw new InvalidOperationException("CORPO_GRANDE");
        }

        var assinatura = chavePrivada.SignData(Mensagem(tipo, kid, corpo), HashAlgorithmName.SHA256, DSASignatureFormat.IeeeP1363FixedFieldConcatenation);
        return new EnvelopeAssinado(1, tipo, kid, corpo, ParaBase64Url(assinatura));
    }

    /// <summary>A chave pública vem sempre do programa instalado, nunca do próprio envelope.</summary>
    public static byte[]? Abrir(EnvelopeAssinado? envelope, string tipo, Func<string, byte[]?> chavePublicaDe, out string motivo)
    {
        if (envelope is null || envelope.Versao != 1
            || envelope.Kid is null || !FormatoKid.IsMatch(envelope.Kid)
            || envelope.Corpo is null || envelope.Corpo.Length > TamanhoMaximoCorpo || !FormatoBase64Url.IsMatch(envelope.Corpo)
            || envelope.Assinatura is null || envelope.Assinatura.Length != 86 || !FormatoBase64Url.IsMatch(envelope.Assinatura))
        {
            motivo = "formato";
            return null;
        }

        if (envelope.Tipo != tipo)
        {
            motivo = "tipo";
            return null;
        }

        var publica = chavePublicaDe(envelope.Kid);
        if (publica is null)
        {
            motivo = "chave";
            return null;
        }

        try
        {
            using var chave = ECDsa.Create();
            chave.ImportSubjectPublicKeyInfo(publica, out var lidos);
            if (lidos != publica.Length || !CurvaP256(chave))
            {
                motivo = "chave";
                return null;
            }

            if (!chave.VerifyData(Mensagem(tipo, envelope.Kid, envelope.Corpo), DeBase64Url(envelope.Assinatura), HashAlgorithmName.SHA256, DSASignatureFormat.IeeeP1363FixedFieldConcatenation))
            {
                motivo = "assinatura";
                return null;
            }
        }
        catch (Exception ex) when (ex is CryptographicException or FormatException)
        {
            motivo = "chave";
            return null;
        }

        try
        {
            var bytes = DeBase64Url(envelope.Corpo);
            _ = Utf8.GetCharCount(bytes);
            motivo = "";
            return bytes;
        }
        catch (Exception ex) when (ex is FormatException or DecoderFallbackException)
        {
            motivo = "formato";
            return null;
        }
    }

    public static string IdentificadorDaChave(byte[] chavePublica) => ParaBase64Url(SHA256.HashData(chavePublica));

    public static string ParaBase64Url(byte[] dados) =>
        Convert.ToBase64String(dados).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    private static byte[] DeBase64Url(string texto)
    {
        var base64 = texto.Replace('-', '+').Replace('_', '/');
        return Convert.FromBase64String(base64.PadRight(base64.Length + ((4 - (base64.Length % 4)) % 4), '='));
    }

    private static byte[] Mensagem(string tipo, string kid, string corpo) =>
        Encoding.UTF8.GetBytes("ultrapdv-tef-nuvem-v1\n" + tipo + "\n" + kid + "\n" + corpo);

    private static bool CurvaP256(ECDsa chave) =>
        chave.ExportParameters(false).Curve.Oid is { } oid && (oid.Value == "1.2.840.10045.3.1.7" || oid.FriendlyName is "nistP256" or "ECDSA_P256");
}
