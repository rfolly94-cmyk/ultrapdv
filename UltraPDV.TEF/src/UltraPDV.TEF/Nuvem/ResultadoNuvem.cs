using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;
using UltraPDV.TEF.Persistencia;

namespace UltraPDV.TEF.Nuvem;

/// <summary>
/// Prova da situação de uma chave, sempre lida do journal. Pode ser emitida de novo sem tocar no cartão.
/// Manter igual a lib/pdv/tef/nuvem/mensagens.ts.
/// </summary>
public sealed record ResultadoNuvem(
    [property: JsonPropertyName("empresaId")] string EmpresaId,
    [property: JsonPropertyName("terminalId")] string TerminalId,
    [property: JsonPropertyName("dispositivoId")] string DispositivoId,
    [property: JsonPropertyName("ambiente")] string Ambiente,
    [property: JsonPropertyName("chave")] string Chave,
    [property: JsonPropertyName("situacao")] string Situacao,
    [property: JsonPropertyName("valorCentavos")] int ValorCentavos,
    [property: JsonPropertyName("pagamentoRecebido")] bool PagamentoRecebido,
    [property: JsonPropertyName("confirmacaoChamada")] bool ConfirmacaoChamada,
    [property: JsonPropertyName("nativo")] bool Nativo,
    [property: JsonPropertyName("vendaId")] string? VendaId,
    [property: JsonPropertyName("journalEm")] string? JournalEm,
    [property: JsonPropertyName("nonce")] string Nonce)
{
    public static ResultadoNuvem DoJournal(
        RepositorioJournal journals,
        Guid empresaId,
        Guid terminalId,
        Guid dispositivoId,
        string ambiente,
        string chave,
        string nonce)
    {
        var journal = journals.Buscar(empresaId, terminalId, chave);
        if (journal is null)
        {
            return new ResultadoNuvem(Texto(empresaId), Texto(terminalId), Texto(dispositivoId), ambiente, chave, "sem_journal", 0, false, false, false, null, null, nonce);
        }

        // Journal de outra operação ou de outro ambiente nunca comprova esta venda.
        if (journal.Operacao != "venda" || (journal.AmbienteOperacao is not null && journal.AmbienteOperacao != ambiente))
        {
            throw new InvalidOperationException("JOURNAL_DIVERGENTE");
        }

        return new ResultadoNuvem(
            Texto(journal.EmpresaId),
            Texto(journal.TerminalId),
            Texto(dispositivoId),
            ambiente,
            chave,
            journal.Status,
            journal.ValorCentavos,
            journal.PagamentoRecebido,
            journal.ConfirmacaoChamada,
            journal.Status != "simulada_sem_pagamento",
            journal.VendaId is Guid venda ? Texto(venda) : null,
            journal.AtualizadoEm.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fffffff'Z'", CultureInfo.InvariantCulture),
            nonce);
    }

    public EnvelopeAssinado Assinar(ECDsa chaveTerminal)
    {
        var kid = EnvelopeAssinado.IdentificadorDaChave(chaveTerminal.ExportSubjectPublicKeyInfo());
        return EnvelopeAssinado.Assinar(EnvelopeAssinado.Resultado, kid, JsonSerializer.SerializeToUtf8Bytes(this), chaveTerminal);
    }

    private static string Texto(Guid valor) => valor.ToString("D");
}
