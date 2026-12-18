using UltraPDV.TEF.Interop;
using UltraPDV.TEF.Persistencia;

namespace UltraPDV.TEF.Transacoes;

/// <summary>
/// PW_iConfirmation só entrega o pedido à biblioteca; o envio à PayGo segue em outra thread.
/// Sem esta espera o processo encerrava antes do envio e a resposta só saía na transação seguinte.
/// </summary>
public static class EnvioConfirmacao
{
    public const string Concluido = "envio_confirmacao_concluido";
    public const string Pendente = "envio_confirmacao_pendente";

    public static readonly TimeSpan Limite = TimeSpan.FromSeconds(20);

    /// <summary>
    /// Chamar sempre depois de gravar o resultado no journal. Só acrescenta uma etapa ao histórico:
    /// um envio pendente não muda a situação financeira, porque a biblioteca já aceitou o pedido e o repete.
    /// </summary>
    public static JournalOperacao? Aguardar(RepositorioJournal journals, IBibliotecaPgWeb biblioteca, JournalOperacao? registro)
    {
        short codigo;
        try
        {
            codigo = biblioteca.AguardarConfirmacao(Limite);
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine(ex.GetType().Name);
            codigo = CodigosPgWeb.Timeout;
        }

        if (registro is null)
        {
            return null;
        }

        var atual = journals.Buscar(registro.EmpresaId, registro.TerminalId, registro.ChaveIdempotencia) ?? registro;
        var atualizado = atual with
        {
            Historico = EtapasTef.AcrescentarHistorico(atual.Historico, codigo == CodigosPgWeb.Ok ? Concluido : Pendente, DateTimeOffset.UtcNow),
        };
        journals.Atualizar(atualizado);
        return atualizado;
    }
}
