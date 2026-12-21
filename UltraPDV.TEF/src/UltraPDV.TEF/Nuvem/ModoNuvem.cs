namespace UltraPDV.TEF.Nuvem;

/// <summary>
/// Marca de que a empresa opera pela nuvem neste computador. Com ela, o Connector só aceita cobrar,
/// administrar, instalar, configurar, testar o PinPad e vincular com ordem assinada.
/// Só uma ordem do servidor a coloca ou a retira.
/// </summary>
public static class ModoNuvem
{
    public static bool Ativo(string raiz, Guid empresaId) => File.Exists(Arquivo(raiz, empresaId));

    public static void Definir(string raiz, Guid empresaId, bool ativo)
    {
        var arquivo = Arquivo(raiz, empresaId);
        if (!ativo)
        {
            File.Delete(arquivo);
        }
        else if (!File.Exists(arquivo))
        {
            Directory.CreateDirectory(Path.GetDirectoryName(arquivo)!);
            File.WriteAllText(arquivo, "1");
        }
    }

    private static string Arquivo(string raiz, Guid empresaId) => Path.Combine(raiz, empresaId.ToString("N"), "modo-nuvem");
}
