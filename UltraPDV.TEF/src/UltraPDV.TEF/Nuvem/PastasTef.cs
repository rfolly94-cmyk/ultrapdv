namespace UltraPDV.TEF.Nuvem;

/// <summary>
/// Pastas de uma empresa e de um terminal em cada ambiente. Manter igual a print-agent/src/tef-csharp-ponte.mjs:
/// uma diferença aqui esconderia journals anteriores.
/// </summary>
public sealed record PastasTef(string Diretorio, string Journals, string? JournalsAlheios)
{
    public static PastasTef De(string raiz, Guid empresaId, Guid terminalId, string ambiente, string comando)
    {
        var caixa = Path.Combine(raiz, empresaId.ToString("N"), terminalId.ToString("N"));
        if (ambiente != "producao")
        {
            return new PastasTef(Path.Combine(caixa, "Data"), raiz, null);
        }

        var producao = Path.Combine(raiz, "producao");
        var configuracao = Path.Combine(producao, "configuracao");
        var diretorio = Path.Combine(caixa, "producao", "Data");
        return comando switch
        {
            "configurar" => new PastasTef(diretorio, configuracao, producao),
            "instalar" => new PastasTef(diretorio, producao, configuracao),
            _ => new PastasTef(diretorio, producao, null),
        };
    }
}
