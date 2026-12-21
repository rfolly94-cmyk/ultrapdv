using System.Text;

namespace UltraPDV.TEF.Persistencia;

/// <summary>
/// Leitura e troca de arquivos usados por mais de um processo ao mesmo tempo.
/// O Windows recusa substituir um arquivo enquanto alguém o lê: a leitura permite a troca, e a troca
/// se repete por um prazo curto. O conteúdo anterior fica inteiro até a troca terminar.
/// </summary>
public static class ArquivoCompartilhado
{
    private static readonly TimeSpan Prazo = TimeSpan.FromSeconds(3);

    public static string Ler(string caminho) => Repetir(() =>
    {
        using var fluxo = new FileStream(caminho, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        using var leitor = new StreamReader(fluxo, Encoding.UTF8);
        return leitor.ReadToEnd();
    });

    /// <summary>O temporário tem nome próprio: dois processos nunca escrevem no mesmo.</summary>
    public static void Gravar(string destino, byte[] conteudo)
    {
        var temporario = $"{destino}.{Guid.NewGuid():N}.tmp";
        try
        {
            using (var fluxo = new FileStream(temporario, FileMode.CreateNew, FileAccess.Write, FileShare.None, 4096, FileOptions.WriteThrough))
            {
                fluxo.Write(conteudo);
                fluxo.Flush(true);
            }

            Repetir(() =>
            {
                File.Move(temporario, destino, overwrite: true);
                return true;
            });
        }
        catch
        {
            TentarApagar(temporario);
            throw;
        }
    }

    private static T Repetir<T>(Func<T> acao)
    {
        var limite = DateTime.UtcNow + Prazo;
        for (var espera = 5; ; espera = Math.Min(espera * 2, 100))
        {
            try
            {
                return acao();
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException
                && ex is not (FileNotFoundException or DirectoryNotFoundException or PathTooLongException)
                && DateTime.UtcNow < limite)
            {
                Thread.Sleep(espera);
            }
        }
    }

    private static void TentarApagar(string caminho)
    {
        try
        {
            File.Delete(caminho);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // Sobra um temporário, que nenhuma leitura considera.
        }
    }
}
