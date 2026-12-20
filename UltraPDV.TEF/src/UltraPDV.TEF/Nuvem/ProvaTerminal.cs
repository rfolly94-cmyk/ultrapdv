using System.Runtime.Versioning;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using UltraPDV.TEF.Persistencia;
using UltraPDV.TEF.Transacoes;

namespace UltraPDV.TEF.Nuvem;

/// <summary>Contagem dos journals de um ambiente. Só leitura.</summary>
public sealed record EstadosTef(
    [property: JsonPropertyName("ilegivel")] bool Ilegivel,
    [property: JsonPropertyName("executando")] int Executando,
    [property: JsonPropertyName("aguardandoConfirmacao")] int AguardandoConfirmacao,
    [property: JsonPropertyName("aguardandoDecisao")] int AguardandoDecisao,
    [property: JsonPropertyName("resultadoDesconhecido")] int ResultadoDesconhecido,
    [property: JsonPropertyName("administrativas")] int Administrativas,
    [property: JsonPropertyName("outras")] int Outras,
    [property: JsonPropertyName("pagamentosSemVenda")] int PagamentosSemVenda)
{
    private static readonly HashSet<string> Abertos = ["executando", "aguardando_confirmacao", "aguardando_decisao", "resultado_desconhecido"];
    private static readonly HashSet<string> Encerrados =
    [
        "confirmada", "cancelada", "aprovada_sem_confirmacao", "administrativa", "instalada", "desinstalada",
        "configurada", "recusada", "interrompida", "simulada_sem_pagamento", "registrada",
    ];

    public static readonly EstadosTef NaoLido = new(true, 0, 0, 0, 0, 0, 0, 0);

    /// <summary>
    /// `Administrativas`: operações abertas sem valor (menu, instalação, configuração); não entram nas demais contagens.
    /// `PagamentosSemVenda`: recebidos dentro da janela, sem venda vinculada e sem cancelamento concluído.
    /// </summary>
    public static EstadosTef Ler(string raiz, Guid empresaId, Guid? terminalId, int janelaSegundos)
    {
        if (terminalId is not Guid terminal)
        {
            return new EstadosTef(false, 0, 0, 0, 0, 0, 0, 0);
        }

        IReadOnlyList<JournalOperacao> lista;
        try
        {
            lista = new RepositorioJournal(raiz).Listar(empresaId, terminal);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException or InvalidDataException)
        {
            return NaoLido;
        }

        var financeiras = lista.Where(Financeira).ToArray();
        int Contar(string status) => financeiras.Count(journal => journal.Status == status);
        var inicio = DateTimeOffset.UtcNow.AddSeconds(-janelaSegundos);
        var semVenda = lista
            .Where(journal => journal is { Operacao: "venda", PagamentoRecebido: true, VendaId: null, Status: "confirmada" or "aprovada_sem_confirmacao" })
            .Where(journal => journal.AtualizadoEm >= inicio)
            .Select(journal => journal.ChaveIdempotencia)
            .ToHashSet();
        if (semVenda.Count > 0)
        {
            semVenda.ExceptWith(lista.Where(ComprovantesCancelamento.Concluido)
                .Select(journal => ComprovantesCancelamento.VendaOriginal(lista, journal)?.ChaveIdempotencia)
                .OfType<string>());
        }

        return new EstadosTef(
            false,
            Contar("executando"),
            Contar("aguardando_confirmacao"),
            Contar("aguardando_decisao"),
            Contar("resultado_desconhecido"),
            lista.Count(journal => !Financeira(journal) && Abertos.Contains(journal.Status)),
            lista.Count(journal => !Abertos.Contains(journal.Status) && !Encerrados.Contains(journal.Status)),
            semVenda.Count);
    }

    private static bool Financeira(JournalOperacao journal) =>
        journal.Operacao is "venda" or "cancelamento" || journal.ValorCentavos > 0;
}

public sealed record PedidoProva(
    string Desafio,
    string Operacao,
    Guid EmpresaId,
    Guid DispositivoId,
    string Origem,
    string? Referencia,
    int JanelaSegundos,
    bool MotorOcupado,
    string TerminalTef,
    Guid? TerminalTefId);

/// <summary>
/// Prova de que a operação partiu deste computador, com a situação do TEF no mesmo instante.
/// Não carrega a PGWebLib, não cobra e não altera journal. Manter igual a lib/terminais/prova.ts.
/// </summary>
public sealed record ProvaTerminal(
    [property: JsonPropertyName("desafio")] string Desafio,
    [property: JsonPropertyName("operacao")] string Operacao,
    [property: JsonPropertyName("empresaId")] string EmpresaId,
    [property: JsonPropertyName("dispositivoId")] string DispositivoId,
    [property: JsonPropertyName("origem")] string Origem,
    [property: JsonPropertyName("protecao")] string Protecao,
    [property: JsonPropertyName("eloAnterior")] string? EloAnterior,
    [property: JsonPropertyName("eloNovo")] string EloNovo,
    [property: JsonPropertyName("janelaSegundos")] int JanelaSegundos,
    [property: JsonPropertyName("motorOcupado")] bool MotorOcupado,
    [property: JsonPropertyName("terminalTef")] string TerminalTef,
    [property: JsonPropertyName("homologacao")] EstadosTef Homologacao,
    [property: JsonPropertyName("producao")] EstadosTef Producao)
{
    private static readonly Regex FormatoOperacao = new(@"\A[a-z_]{1,20}:[0-9a-f-]{0,36}\z", RegexOptions.CultureInvariant);

    public static bool PedidoValido(PedidoProva pedido) =>
        PareamentoNuvem.AleatorioValido(pedido.Desafio)
        && FormatoOperacao.IsMatch(pedido.Operacao ?? "")
        && (pedido.Referencia is null || PareamentoNuvem.AleatorioValido(pedido.Referencia))
        && pedido.JanelaSegundos is >= 0 and <= 31_536_000
        && pedido.Origem is { Length: > 0 and <= 200 }
        && pedido.TerminalTef is "valido" or "ausente" or "ilegivel"
        && (pedido.TerminalTef == "valido") == (pedido.TerminalTefId is not null);

    [SupportedOSPlatform("windows")]
    public static EnvelopeAssinado Assinar(PedidoProva pedido, string raizJournals, IdentidadeComputador identidade)
    {
        if (!PedidoValido(pedido))
        {
            throw new InvalidOperationException("PEDIDO_INVALIDO");
        }

        EstadosTef Ler(string raiz) => pedido.TerminalTef == "ilegivel"
            ? EstadosTef.NaoLido
            : EstadosTef.Ler(raiz, pedido.EmpresaId, pedido.TerminalTefId, pedido.JanelaSegundos);

        var (anterior, novo) = identidade.Encadear(pedido.Referencia);
        var corpo = new ProvaTerminal(
            pedido.Desafio,
            pedido.Operacao,
            pedido.EmpresaId.ToString("D"),
            pedido.DispositivoId.ToString("D"),
            pedido.Origem,
            identidade.Protecao,
            anterior,
            novo,
            pedido.JanelaSegundos,
            pedido.MotorOcupado,
            pedido.TerminalTef,
            Ler(raizJournals),
            Ler(Path.Combine(raizJournals, "producao")));
        return EnvelopeAssinado.Assinar(EnvelopeAssinado.Prova, identidade.Kid, JsonSerializer.SerializeToUtf8Bytes(corpo), identidade.Chave);
    }
}
