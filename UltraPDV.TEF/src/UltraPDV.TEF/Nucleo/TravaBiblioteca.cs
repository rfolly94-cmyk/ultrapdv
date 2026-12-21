namespace UltraPDV.TEF.Nucleo;

/// <summary>
/// Uma única sessão da PGWebLib por computador, entre todos os processos, empresas e ambientes.
/// É um arquivo aberto sem compartilhamento: o Windows o libera quando o processo termina, mesmo em queda.
/// </summary>
public sealed class TravaBiblioteca : IDisposable
{
    /// <summary>Tempo para o processo anterior terminar de sair depois de responder.</summary>
    public static readonly TimeSpan Espera = TimeSpan.FromSeconds(5);

    /// <summary>Ao lado da pasta do TEF. O Connector e o motor recebem a mesma variável quando a pasta é outra.</summary>
    public static string CaminhoPadrao => Path.Combine(
        Path.GetDirectoryName(Path.GetFullPath(Environment.GetEnvironmentVariable("ULTRAPDV_TEF_RAIZ") is { Length: > 0 } raiz
            ? raiz
            : @"C:\ProgramData\UltraPDV\tef-empresas"))!,
        "tef-biblioteca.lock");

    /// <summary>Comandos que só leem ou gravam journals não esperam pela maquininha.</summary>
    public static bool Necessaria(string? comando) => comando is not
        ("status" or "situacao" or "comprovantes_cancelamento" or "encerrar_pendencia_administrativa" or "vincular" or "recuperar");

    private readonly FileStream _arquivo;

    private TravaBiblioteca(FileStream arquivo) => _arquivo = arquivo;

    /// <summary>Nulo quando outro processo está com a biblioteca. Sem acesso ao arquivo, lança: nunca segue sem a trava.</summary>
    public static TravaBiblioteca? Obter(TimeSpan espera, string? caminho = null)
    {
        var arquivo = caminho ?? CaminhoPadrao;
        Directory.CreateDirectory(Path.GetDirectoryName(arquivo)!);
        var limite = DateTime.UtcNow + espera;
        while (true)
        {
            try
            {
                return new TravaBiblioteca(Abrir(arquivo));
            }
            catch (IOException ex) when (EmUso(ex))
            {
                if (DateTime.UtcNow >= limite)
                {
                    return null;
                }

                Thread.Sleep(50);
            }
        }
    }

    public void Dispose() => _arquivo.Dispose();

    /// <summary>Só leitura basta para ter exclusividade e funciona com arquivo criado por outro usuário do Windows.</summary>
    private static FileStream Abrir(string arquivo)
    {
        try
        {
            return new FileStream(arquivo, FileMode.Open, FileAccess.Read, FileShare.None);
        }
        catch (FileNotFoundException)
        {
            return new FileStream(arquivo, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
        }
    }

    private static bool EmUso(IOException ex) => (ex.HResult & 0xFFFF) is 32 or 33;
}
