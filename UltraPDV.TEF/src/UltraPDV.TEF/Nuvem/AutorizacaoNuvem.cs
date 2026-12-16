using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace UltraPDV.TEF.Nuvem;

/// <summary>Manter igual a lib/pdv/tef/nuvem/mensagens.ts.</summary>
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AutorizacaoNuvem(
    [property: JsonPropertyName("operacaoId"), JsonRequired] string OperacaoId,
    [property: JsonPropertyName("comando"), JsonRequired] string Comando,
    [property: JsonPropertyName("empresaId"), JsonRequired] string EmpresaId,
    [property: JsonPropertyName("terminalId"), JsonRequired] string TerminalId,
    [property: JsonPropertyName("ambiente"), JsonRequired] string Ambiente,
    [property: JsonPropertyName("valorCentavos"), JsonRequired] int ValorCentavos,
    [property: JsonPropertyName("modalidade"), JsonRequired] string? Modalidade,
    [property: JsonPropertyName("parcelas"), JsonRequired] int Parcelas,
    [property: JsonPropertyName("chave"), JsonRequired] string Chave,
    [property: JsonPropertyName("vendaId"), JsonRequired] string? VendaId,
    [property: JsonPropertyName("desafio"), JsonRequired] string Desafio)
{
    private static readonly Regex Uuid = new(@"\A[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z", RegexOptions.CultureInvariant);
    private static readonly Regex ChaveVenda = new(@"\A[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:(?:debito|credito|pix):[1-9][0-9]{0,9}\z", RegexOptions.CultureInvariant);
    private static readonly Regex Aleatorio = new(@"\A[A-Za-z0-9_-]{43}\z", RegexOptions.CultureInvariant);

    /// <summary>
    /// Confere assinatura, conteúdo, destino e desafio. O chamador consome o desafio antes de acionar a biblioteca.
    /// </summary>
    public static AutorizacaoNuvem? Conferir(
        EnvelopeAssinado? envelope,
        Func<string, byte[]?> chavePublicaDe,
        string empresaId,
        string terminalId,
        string desafio,
        out string motivo)
    {
        var corpo = EnvelopeAssinado.Abrir(envelope, EnvelopeAssinado.Autorizacao, chavePublicaDe, out motivo);
        if (corpo is null)
        {
            return null;
        }

        AutorizacaoNuvem? autorizacao;
        try
        {
            autorizacao = JsonSerializer.Deserialize<AutorizacaoNuvem>(corpo);
        }
        catch (JsonException)
        {
            autorizacao = null;
        }

        motivo = autorizacao is null || !autorizacao.Valida() ? "conteudo"
            : autorizacao.EmpresaId != empresaId ? "empresaId"
            : autorizacao.TerminalId != terminalId ? "terminalId"
            : autorizacao.Desafio != desafio ? "desafio"
            : "";
        return motivo.Length == 0 ? autorizacao : null;
    }

    private bool Valida()
    {
        if (!EhUuid(OperacaoId) || !EhUuid(EmpresaId) || !EhUuid(TerminalId) || (VendaId is not null && !EhUuid(VendaId))
            || Ambiente is not ("homologacao" or "producao")
            || Desafio is null || !Aleatorio.IsMatch(Desafio)
            || ValorCentavos < 0 || Parcelas is < 1 or > 99)
        {
            return false;
        }

        if (Comando is not ("vender" or "cancelar" or "vincular"))
        {
            var prefixo = Comando switch
            {
                "administrar" => "adm:",
                "instalar" => "ins:",
                "configurar" => "cfg:",
                "pinpad" => "pin:",
                _ => null,
            };
            return prefixo is not null && ValorCentavos == 0 && Modalidade is null && VendaId is null && Parcelas == 1 && Chave == prefixo + OperacaoId;
        }

        if (ValorCentavos < 1 || Modalidade is not ("debito" or "credito" or "pix")
            || Chave is null || !ChaveVenda.IsMatch(Chave)
            || !Chave.EndsWith(":" + Modalidade + ":" + ValorCentavos.ToString(System.Globalization.CultureInfo.InvariantCulture), StringComparison.Ordinal)
            || (Comando == "vender" && !Chave.StartsWith(OperacaoId + ":", StringComparison.Ordinal)))
        {
            return false;
        }

        return (Comando == "vincular") == (VendaId is not null);
    }

    private static bool EhUuid(string? valor) => valor is not null && Uuid.IsMatch(valor);
}
