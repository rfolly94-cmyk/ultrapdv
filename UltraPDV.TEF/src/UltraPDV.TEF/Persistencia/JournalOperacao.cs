using System.Text.Json.Serialization;

namespace UltraPDV.TEF.Persistencia;

public sealed record JournalOperacao(
    Guid EmpresaId,
    Guid TerminalId,
    Guid? VendaId,
    string Identificador,
    string ChaveIdempotencia,
    string Status,
    int ValorCentavos,
    bool ConfirmacaoChamada,
    bool PagamentoRecebido,
    DateTimeOffset AtualizadoEm,
    string? NumeroRequisicao = null,
    string? ReferenciaLocal = null,
    string? ReferenciaExterna = null,
    string? EstabelecimentoVirtual = null,
    string? SistemaAutorizador = null,
    string? ConfirmacaoExigida = null,
    string? Operacao = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    string? AutorizacaoFiscal = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    string? BandeiraNome = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    string? InstituicaoPagamento = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    string? CnpjCredenciadora = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    string? CnpjRecebedor = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    string? ViaEstabelecimento = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    string? ViaCliente = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    string? Etapa = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    string? Historico = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    int? ProcessoId = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    DateTimeOffset? BatimentoEm = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    string? AmbienteOperacao = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    int? Parcelas = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    int? TipoAdministrativo = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    string? ReferenciaOriginal = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    int? ValorOriginalCentavos = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    string? ChaveVendaOriginal = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    string? RequisicaoOriginal = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    string? NsuOriginal = null);
