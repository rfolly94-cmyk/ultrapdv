using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace UltraPDV.TEF.Nuvem;

/// <summary>
/// Ordem do servidor para uma única operação, em um único computador. Manter igual a lib/pdv/tef/nuvem/mensagens.ts.
/// `Ponto` e `Servidor` só existem na instalação e na configuração.
/// </summary>
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AutorizacaoNuvem(
    [property: JsonPropertyName("operacaoId"), JsonRequired] string OperacaoId,
    [property: JsonPropertyName("comando"), JsonRequired] string Comando,
    [property: JsonPropertyName("empresaId"), JsonRequired] string EmpresaId,
    [property: JsonPropertyName("terminalId"), JsonRequired] string TerminalId,
    [property: JsonPropertyName("dispositivoId"), JsonRequired] string DispositivoId,
    [property: JsonPropertyName("chaveId"), JsonRequired] string ChaveId,
    [property: JsonPropertyName("ambiente"), JsonRequired] string Ambiente,
    [property: JsonPropertyName("valorCentavos"), JsonRequired] int ValorCentavos,
    [property: JsonPropertyName("modalidade"), JsonRequired] string? Modalidade,
    [property: JsonPropertyName("parcelas"), JsonRequired] int Parcelas,
    [property: JsonPropertyName("chave"), JsonRequired] string Chave,
    [property: JsonPropertyName("vendaId"), JsonRequired] string? VendaId,
    [property: JsonPropertyName("cnpj"), JsonRequired] string Cnpj,
    [property: JsonPropertyName("ponto"), JsonRequired] string Ponto,
    [property: JsonPropertyName("servidor"), JsonRequired] string Servidor,
    [property: JsonPropertyName("servidorValidado"), JsonRequired] bool ServidorValidado,
    [property: JsonPropertyName("desafio"), JsonRequired] string Desafio)
{
    private static readonly Regex Uuid = new(@"\A[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z", RegexOptions.CultureInvariant);
    private static readonly Regex ChaveVenda = new(@"\A[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:(?:debito|credito|pix):[1-9][0-9]{0,9}\z", RegexOptions.CultureInvariant);
    private static readonly Regex Aleatorio = new(@"\A[A-Za-z0-9_-]{43}\z", RegexOptions.CultureInvariant);
    private static readonly Regex FormatoCnpj = new(@"\A(?:[0-9A-Z]{14})?\z", RegexOptions.CultureInvariant);
    private static readonly Regex FormatoPonto = new(@"\A[A-Za-z0-9._-]{0,40}\z", RegexOptions.CultureInvariant);
    private static readonly Regex FormatoServidor = new(@"\A(?:[A-Za-z0-9.-]{1,60}:[0-9]{1,5})?\z", RegexOptions.CultureInvariant);

    /// <summary>
    /// Confere assinatura, ambiente da chave, conteúdo e desafio. Quem chama já consumiu o desafio.
    /// Empresa, terminal e computador são conferidos contra o que existe nesta máquina.
    /// </summary>
    public static AutorizacaoNuvem? Conferir(
        EnvelopeAssinado? envelope,
        ChavesServidor chaves,
        string empresaId,
        string terminalId,
        string dispositivoId,
        string desafio,
        out string motivo)
    {
        var corpo = EnvelopeAssinado.Abrir(envelope, EnvelopeAssinado.Autorizacao, chaves.Publica, out motivo);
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
            : autorizacao.Ambiente != chaves.Ambiente(envelope!.Kid) ? "ambiente"
            : autorizacao.EmpresaId != empresaId ? "empresaId"
            : autorizacao.TerminalId != terminalId ? "terminalId"
            : autorizacao.DispositivoId != dispositivoId ? "dispositivoId"
            : autorizacao.Desafio != desafio ? "desafio"
            : "";
        return motivo.Length == 0 ? autorizacao : null;
    }

    private bool Valida()
    {
        if (!EhUuid(OperacaoId) || !EhUuid(EmpresaId) || !EhUuid(TerminalId) || !EhUuid(DispositivoId) || (VendaId is not null && !EhUuid(VendaId))
            || Ambiente is not ("homologacao" or "producao")
            || ChaveId is null || !Aleatorio.IsMatch(ChaveId)
            || Desafio is null || !Aleatorio.IsMatch(Desafio)
            || Cnpj is null || !FormatoCnpj.IsMatch(Cnpj)
            || Ponto is null || !FormatoPonto.IsMatch(Ponto)
            || Servidor is null || !FormatoServidor.IsMatch(Servidor)
            || ValorCentavos < 0 || Parcelas is < 1 or > 99)
        {
            return false;
        }

        if ((Ponto.Length > 0) != (Comando == "instalar")
            || (Servidor.Length > 0 && Comando is not ("instalar" or "configurar"))
            || (ServidorValidado && Comando != "instalar"))
        {
            return false;
        }

        if (Comando is not ("vender" or "vincular"))
        {
            var prefixo = Comando switch
            {
                "administrar" => "adm:",
                "instalar" => "ins:",
                "configurar" => "cfg:",
                "pinpad" => "pin:",
                "modo_local" => "loc:",
                _ => null,
            };
            return prefixo is not null && ValorCentavos == 0 && Modalidade is null && VendaId is null && Parcelas == 1 && Chave == prefixo + OperacaoId;
        }

        return ValorCentavos >= 1
            && Modalidade is "debito" or "credito" or "pix"
            && Chave is not null && ChaveVenda.IsMatch(Chave)
            && Chave == OperacaoId + ":" + Modalidade + ":" + ValorCentavos.ToString(System.Globalization.CultureInfo.InvariantCulture)
            && (Comando == "vincular") == (VendaId is not null);
    }

    private static bool EhUuid(string? valor) => valor is not null && Uuid.IsMatch(valor);
}
