using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;
using UltraPDV.TEF.Persistencia;

namespace UltraPDV.TEF.Nuvem;

public sealed record SituacaoAmbiente(
    [property: JsonPropertyName("pontoInstalado")] bool PontoInstalado,
    [property: JsonPropertyName("instalacao")] string? Instalacao,
    [property: JsonPropertyName("pendencia")] string? Pendencia,
    [property: JsonPropertyName("pagamentosSemVenda")] int PagamentosSemVenda)
{
    /// <summary>Somente leitura. Journal ilegível interrompe a consulta: nunca vira "sem pendência".</summary>
    public static SituacaoAmbiente Ler(RepositorioJournal journals, Guid empresaId, Guid terminalId)
    {
        var lista = journals.Listar(empresaId, terminalId);
        var instalacao = lista.Where(journal => journal.Status == "instalada").MaxBy(journal => journal.AtualizadoEm);
        var financeiros = lista.Where(journal => journal.Operacao == "venda" || journal.ValorCentavos > 0).ToArray();
        var pendencia = new[] { "resultado_desconhecido", "executando", "aguardando_confirmacao" }
            .FirstOrDefault(status => financeiros.Any(journal => journal.Status == status));
        return new SituacaoAmbiente(
            instalacao is not null,
            instalacao?.Identificador,
            pendencia,
            lista.Count(journal => journal.Operacao == "venda" && journal.Status == "confirmada" && journal.PagamentoRecebido && journal.VendaId is null));
    }
}

/// <summary>
/// Situação do caixa nos dois ambientes, lida dos journals. Não carrega a biblioteca nem altera arquivos.
/// `Desafio` é o número de uso único que este Connector aceitará na próxima ordem.
/// Manter igual a lib/pdv/tef/nuvem/mensagens.ts.
/// </summary>
public sealed record SituacaoNuvem(
    [property: JsonPropertyName("empresaId")] string EmpresaId,
    [property: JsonPropertyName("terminalId")] string TerminalId,
    [property: JsonPropertyName("dispositivoId")] string DispositivoId,
    [property: JsonPropertyName("homologacao")] SituacaoAmbiente Homologacao,
    [property: JsonPropertyName("producao")] SituacaoAmbiente Producao,
    [property: JsonPropertyName("motorOcupado")] bool MotorOcupado,
    [property: JsonPropertyName("desafio")] string Desafio,
    [property: JsonPropertyName("nonce")] string Nonce)
{
    public static SituacaoNuvem Ler(string raiz, Guid empresaId, Guid terminalId, Guid dispositivoId, bool motorOcupado, string desafio, string nonce)
    {
        if (!Aleatorio.Valido(nonce) || !Aleatorio.Valido(desafio))
        {
            throw new InvalidOperationException("NONCE_INVALIDO");
        }

        return new SituacaoNuvem(
            empresaId.ToString("D"),
            terminalId.ToString("D"),
            dispositivoId.ToString("D"),
            SituacaoAmbiente.Ler(new RepositorioJournal(raiz), empresaId, terminalId),
            SituacaoAmbiente.Ler(new RepositorioJournal(Path.Combine(raiz, "producao")), empresaId, terminalId),
            motorOcupado,
            desafio,
            nonce);
    }

    public EnvelopeAssinado Assinar(string kid, ECDsa chaveTerminal) =>
        EnvelopeAssinado.Assinar(EnvelopeAssinado.Situacao, kid, JsonSerializer.SerializeToUtf8Bytes(this), chaveTerminal);
}
