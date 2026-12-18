using System.Globalization;
using System.Text.RegularExpressions;
using UltraPDV.TEF.Interop;
using UltraPDV.TEF.Nucleo;
using UltraPDV.TEF.Persistencia;

namespace UltraPDV.TEF.Transacoes;

public sealed record CancelamentoTef(
    string Chave,
    string Requisicao,
    string Referencia,
    string ReferenciaOriginal,
    string AutorizacaoOriginal,
    int? ValorCentavos,
    DateTimeOffset ConcluidoEm,
    string? ChaveVenda,
    string? VendaId,
    string? ViaEstabelecimento,
    string? ViaCliente);

/// <summary>
/// Leitura dos comprovantes de cancelamento já gravados nos journals. Só lê arquivos: não abre a PGWebLib,
/// não altera journal e não inicia operação. Desfazimento de pendência não gera comprovante e não aparece aqui.
/// </summary>
public static class ComprovantesCancelamento
{
    private static readonly Regex Titulo = new(@"\*{3}\s*CANCELAMENTO\s*\*{3}", RegexOptions.CultureInvariant);
    private static readonly Regex Reimpressao = new(@"\*{3}\s*REIMPRESSAO\s*\*{3}", RegexOptions.CultureInvariant);
    private static readonly Regex Original = new(@"ORIGINAL:[^\n]*\n\s*REF:\s*(\d+)(?:\s+AUT:\s*([A-Za-z0-9]+))?", RegexOptions.CultureInvariant);
    // REDE: a palavra ESTORNO sozinha na linha e o número do comprovante da venda (COMPR) na linha seguinte.
    private static readonly Regex Estorno = new(@"^[ \t]*ESTORNO[ \t]*\n[ \t]*ESTORNO:\s*(\d+)\s+VALOR:\s*R\$\s*([\d.]+,\d{2})", RegexOptions.CultureInvariant | RegexOptions.Multiline);
    private static readonly Regex AutorizacaoEstorno = new(@"^[ \t]*AUTORIZACAO:\s*([A-Za-z0-9]+)", RegexOptions.CultureInvariant | RegexOptions.Multiline);
    private static readonly Regex ValorFinal = new(@"VALOR FINAL:\s*R\$\s*([\d.]+,\d{2})", RegexOptions.CultureInvariant);

    public static IReadOnlyList<CancelamentoTef> Listar(IReadOnlyList<JournalOperacao> journals, string? chave, Guid? vendaId, int limite)
    {
        return journals
            .Where(Concluido)
            .Where(journal => string.IsNullOrWhiteSpace(chave) || journal.ChaveIdempotencia == chave)
            .OrderByDescending(journal => journal.AtualizadoEm)
            .Select(journal => Montar(journals, journal))
            .Where(item => vendaId is null || item.VendaId == vendaId.Value.ToString("D"))
            .Take(limite)
            .ToArray();
    }

    public static bool Concluido(JournalOperacao journal)
    {
        if (string.IsNullOrWhiteSpace(journal.ViaEstabelecimento) && string.IsNullOrWhiteSpace(journal.ViaCliente))
        {
            return false;
        }

        if (journal.Operacao == "cancelamento")
        {
            return journal.Status is "aprovada_sem_confirmacao" or "confirmada";
        }

        if (journal.Operacao != "administracao" || journal.Status != "administrativa" || journal.PagamentoRecebido)
        {
            return false;
        }

        // Até a 1.3.62 o journal não diz qual item do menu foi usado (ausente ou 1, o tipo da lista).
        // Nesse caso só o texto original serve de prova.
        return journal.TipoAdministrativo is int tipo && tipo != CatalogoAdministrativo.TipoLista
            ? tipo == OperacaoPgWeb.CancelamentoVenda
            : TextoDeCancelamento(journal.ViaEstabelecimento ?? journal.ViaCliente ?? "");
    }

    /// <summary>Venda original somente quando há uma única correspondência. Na dúvida, nenhuma.</summary>
    public static JournalOperacao? VendaOriginal(IReadOnlyList<JournalOperacao> journals, JournalOperacao cancelamento)
    {
        if (!string.IsNullOrWhiteSpace(cancelamento.ChaveVendaOriginal))
        {
            return journals.FirstOrDefault(journal => journal.Operacao == "venda" && journal.ChaveIdempotencia == cancelamento.ChaveVendaOriginal);
        }

        var dados = DadosOriginais(cancelamento);
        var requisicao = Numero(cancelamento.RequisicaoOriginal);
        if (dados.ValorCentavos is null || (requisicao.Length == 0 && dados.Referencia.Length == 0 && dados.Nsu.Length == 0))
        {
            return null;
        }

        // O REQNUM original vem da PayGo e identifica a venda. Sem ele valem NSU ou referência da própria via.
        var candidatas = journals
            .Where(journal => journal.Operacao == "venda"
                && journal.EmpresaId == cancelamento.EmpresaId
                && journal.TerminalId == cancelamento.TerminalId
                && journal.Status is "confirmada" or "cancelada"
                && journal.PagamentoRecebido
                && journal.AtualizadoEm <= cancelamento.AtualizadoEm
                && journal.ValorCentavos == dados.ValorCentavos
                && (requisicao.Length > 0
                    ? Numero(journal.NumeroRequisicao) == requisicao
                    : dados.Nsu.Length > 0
                        ? Numero(journal.ReferenciaExterna) == dados.Nsu
                        : Numero(journal.ReferenciaLocal) == dados.Referencia)
                && (string.IsNullOrWhiteSpace(cancelamento.EstabelecimentoVirtual) || string.IsNullOrWhiteSpace(journal.EstabelecimentoVirtual) || Numero(journal.EstabelecimentoVirtual) == Numero(cancelamento.EstabelecimentoVirtual))
                && (dados.Autorizacao.Length == 0 || string.IsNullOrWhiteSpace(journal.AutorizacaoFiscal) || Numero(journal.AutorizacaoFiscal) == dados.Autorizacao))
            .Take(2)
            .ToArray();
        return candidatas.Length == 1 ? candidatas[0] : null;
    }

    private static CancelamentoTef Montar(IReadOnlyList<JournalOperacao> journals, JournalOperacao journal)
    {
        var venda = VendaOriginal(journals, journal);
        var dados = DadosOriginais(journal);
        return new CancelamentoTef(
            journal.ChaveIdempotencia,
            journal.NumeroRequisicao ?? "",
            journal.ReferenciaLocal ?? "",
            dados.Referencia.Length > 0 ? dados.Referencia : Numero(venda?.ReferenciaLocal),
            dados.Autorizacao,
            dados.ValorCentavos ?? (journal.ValorCentavos > 0 ? journal.ValorCentavos : null),
            journal.AtualizadoEm,
            venda?.ChaveIdempotencia,
            venda?.VendaId?.ToString("D"),
            journal.ViaEstabelecimento,
            journal.ViaCliente);
    }

    private static (string Referencia, string Nsu, string Autorizacao, int? ValorCentavos) DadosOriginais(JournalOperacao journal)
    {
        var texto = (journal.ViaEstabelecimento ?? journal.ViaCliente ?? "").Replace("\r", "", StringComparison.Ordinal);
        var original = Original.Match(texto);
        var referencia = original.Success ? Numero(original.Groups[1].Value) : Numero(journal.ReferenciaOriginal);
        var estorno = Estorno.Match(texto);
        var nsu = estorno.Success ? Numero(estorno.Groups[1].Value) : "";
        var autorizacao = original.Success ? Numero(original.Groups[2].Value)
            : estorno.Success ? Numero(AutorizacaoEstorno.Match(texto).Groups[1].Value) : "";
        var valor = ValorFinal.Match(texto);
        var impresso = valor.Success ? valor.Groups[1].Value : estorno.Groups[2].Value;
        int? centavos = journal.ValorOriginalCentavos;
        if (centavos is null && int.TryParse(impresso.Replace(".", "", StringComparison.Ordinal).Replace(",", "", StringComparison.Ordinal), NumberStyles.None, CultureInfo.InvariantCulture, out var lido))
        {
            centavos = lido;
        }

        return (referencia, nsu.Length > 0 ? nsu : original.Success ? "" : Numero(journal.NsuOriginal), autorizacao, centavos);
    }

    private static bool TextoDeCancelamento(string texto)
    {
        return (Titulo.IsMatch(texto) || Estorno.IsMatch(texto.Replace("\r", "", StringComparison.Ordinal))) && !Reimpressao.IsMatch(texto);
    }

    private static string Numero(string? valor)
    {
        return (valor ?? "").Trim().TrimStart('0');
    }
}
