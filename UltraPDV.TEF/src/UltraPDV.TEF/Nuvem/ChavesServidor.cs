using System.Text.Json;
using System.Text.Json.Serialization;

namespace UltraPDV.TEF.Nuvem;

/// <summary>
/// Chaves públicas do UltraPDV instaladas junto com o motor. Nunca chegam pelo navegador.
/// Cada chave vale para um ambiente: a de homologação não autoriza produção.
/// Arquivo ausente ou vazio: este Connector não aceita ordens da nuvem.
/// </summary>
public sealed class ChavesServidor
{
    public const string NomeArquivo = "chaves-servidor.json";

    private readonly Dictionary<string, Item> _itens;

    private sealed record Item(
        [property: JsonPropertyName("kid")] string Kid,
        [property: JsonPropertyName("ambiente")] string Ambiente,
        [property: JsonPropertyName("chavePublica")] string ChavePublica);

    private ChavesServidor(IEnumerable<Item> itens) => _itens = itens.ToDictionary(item => item.Kid);

    public bool Vazia => _itens.Count == 0;

    public static ChavesServidor Ler(string arquivo) =>
        File.Exists(arquivo) ? Interpretar(File.ReadAllText(arquivo)) : new ChavesServidor([]);

    public static ChavesServidor Interpretar(string json)
    {
        var itens = JsonSerializer.Deserialize<Item[]>(json) ?? [];
        // O identificador é o resumo da própria chave: trocar uma sem a outra é percebido aqui.
        return itens.All(item => item.Ambiente is "homologacao" or "producao"
                && EnvelopeAssinado.IdentificadorDaChave(Convert.FromBase64String(item.ChavePublica)) == item.Kid)
            ? new ChavesServidor(itens)
            : throw new InvalidDataException("CHAVES_SERVIDOR_INVALIDAS");
    }

    public byte[]? Publica(string kid) => _itens.TryGetValue(kid, out var item) ? Convert.FromBase64String(item.ChavePublica) : null;

    public string? Ambiente(string kid) => _itens.TryGetValue(kid, out var item) ? item.Ambiente : null;
}
