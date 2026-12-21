using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;
using UltraPDV.TEF.Persistencia;
using UltraPDV.TEF.Transacoes;

namespace UltraPDV.TEF.Nuvem;

public sealed record FiscalNuvem(
    [property: JsonPropertyName("autorizacao")] string? Autorizacao,
    [property: JsonPropertyName("bandeiraNome")] string? BandeiraNome,
    [property: JsonPropertyName("rede")] string? Rede,
    [property: JsonPropertyName("instituicao")] string? Instituicao,
    [property: JsonPropertyName("cnpjCredenciadora")] string? CnpjCredenciadora,
    [property: JsonPropertyName("cnpjRecebedor")] string? CnpjRecebedor,
    [property: JsonPropertyName("parcelas")] int? Parcelas);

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
    [property: JsonPropertyName("cancelada")] bool Cancelada,
    [property: JsonPropertyName("nativo")] bool Nativo,
    [property: JsonPropertyName("vendaId")] string? VendaId,
    [property: JsonPropertyName("journalEm")] string? JournalEm,
    [property: JsonPropertyName("fiscal")] FiscalNuvem? Fiscal,
    [property: JsonPropertyName("nonce")] string Nonce)
{
    public const string SemJournal = "sem_journal";

    /// <summary>`raizes`: onde a operação deste ambiente pode ter gravado. A configuração de produção tem raiz própria.</summary>
    public static ResultadoNuvem DoJournal(
        IEnumerable<string> raizes,
        Guid empresaId,
        Guid terminalId,
        Guid dispositivoId,
        string ambiente,
        string chave,
        string nonce)
    {
        foreach (var raiz in raizes)
        {
            var journals = new RepositorioJournal(raiz);
            if (journals.Buscar(empresaId, terminalId, chave) is not { } journal)
            {
                continue;
            }

            // Journal de outra operação ou de outro ambiente nunca comprova esta.
            if (journal.Operacao != OperacaoDaChave(chave) || (journal.AmbienteOperacao is not null && journal.AmbienteOperacao != ambiente))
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
                journal.Status == "cancelada" || (journal.Operacao == "venda" && CanceladaPeloMenu(journals.Listar(empresaId, terminalId), chave)),
                journal.Status != "simulada_sem_pagamento",
                journal.VendaId is Guid venda ? Texto(venda) : null,
                journal.AtualizadoEm.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fffffff'Z'", CultureInfo.InvariantCulture),
                DadosFiscais(journal),
                nonce);
        }

        return new ResultadoNuvem(Texto(empresaId), Texto(terminalId), Texto(dispositivoId), ambiente, chave, SemJournal, 0, false, false, false, false, null, null, null, nonce);
    }

    public EnvelopeAssinado Assinar(string kid, ECDsa chaveTerminal) =>
        EnvelopeAssinado.Assinar(EnvelopeAssinado.Resultado, kid, JsonSerializer.SerializeToUtf8Bytes(this), chaveTerminal);

    private static string OperacaoDaChave(string chave) => chave.Split(':')[0] switch
    {
        "adm" => "administracao",
        "ins" => "instalacao",
        "cfg" => "configuracao",
        _ => "venda",
    };

    /// <summary>O cancelamento pelo menu grava o próprio journal e deixa o da venda como estava.</summary>
    private static bool CanceladaPeloMenu(IReadOnlyList<JournalOperacao> journals, string chave) =>
        journals.Where(ComprovantesCancelamento.Concluido)
            .Any(journal => ComprovantesCancelamento.VendaOriginal(journals, journal)?.ChaveIdempotencia == chave);

    private static FiscalNuvem? DadosFiscais(JournalOperacao venda)
    {
        if (venda.Operacao != "venda" || venda.Status != "confirmada")
        {
            return null;
        }

        var rede = string.IsNullOrWhiteSpace(venda.SistemaAutorizador) ? null : venda.SistemaAutorizador.Trim();
        return new FiscalNuvem(venda.AutorizacaoFiscal, venda.BandeiraNome, rede, venda.InstituicaoPagamento, venda.CnpjCredenciadora, venda.CnpjRecebedor, venda.Parcelas);
    }

    private static string Texto(Guid valor) => valor.ToString("D");
}

/// <summary>
/// Retorno de uma operação sem valor (menu, instalação, configuração, PinPad), assinado pelo processo que a executou.
/// Manter igual a lib/pdv/tef/nuvem/mensagens.ts.
/// </summary>
public sealed record ExecucaoNuvem(
    [property: JsonPropertyName("empresaId")] string EmpresaId,
    [property: JsonPropertyName("terminalId")] string TerminalId,
    [property: JsonPropertyName("dispositivoId")] string DispositivoId,
    [property: JsonPropertyName("ambiente")] string Ambiente,
    [property: JsonPropertyName("operacaoId")] string OperacaoId,
    [property: JsonPropertyName("comando")] string Comando,
    [property: JsonPropertyName("codigo")] string Codigo,
    [property: JsonPropertyName("codigoNativo")] int? CodigoNativo,
    [property: JsonPropertyName("nativo")] bool Nativo,
    [property: JsonPropertyName("servidorValidado")] bool ServidorValidado,
    [property: JsonPropertyName("vendaCancelada")] string? VendaCancelada,
    [property: JsonPropertyName("nonce")] string Nonce)
{
    public static ExecucaoNuvem De(AutorizacaoNuvem autorizacao, string codigo, int? codigoNativo, bool nativo, bool servidorValidado, string? vendaCancelada = null) => new(
        autorizacao.EmpresaId, autorizacao.TerminalId, autorizacao.DispositivoId, autorizacao.Ambiente,
        autorizacao.OperacaoId, autorizacao.Comando, codigo, codigoNativo, nativo, servidorValidado, vendaCancelada, autorizacao.Desafio);

    /// <summary>Chave da venda que esta operação do menu cancelou, lida do journal. Nulo quando não cancelou nada.</summary>
    public static string? VendaCanceladaPor(string raizJournals, Guid empresaId, Guid terminalId, string chaveAdministrativa)
    {
        var journals = new RepositorioJournal(raizJournals).Listar(empresaId, terminalId);
        var menu = journals.Where(ComprovantesCancelamento.Concluido).FirstOrDefault(journal => journal.ChaveIdempotencia == chaveAdministrativa);
        return menu is null ? null : ComprovantesCancelamento.VendaOriginal(journals, menu)?.ChaveIdempotencia;
    }

    public EnvelopeAssinado Assinar(string kid, ECDsa chaveTerminal) =>
        EnvelopeAssinado.Assinar(EnvelopeAssinado.Execucao, kid, JsonSerializer.SerializeToUtf8Bytes(this), chaveTerminal);
}
