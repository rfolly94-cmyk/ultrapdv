namespace UltraPDV.TEF.Interop;

/// <summary>
/// Valores conferidos em PGWebLib.h 4.1.50.924.
/// PWRET_INVPARAM inicia em -2499 e os seguintes são sequenciais.
/// PWRET_FROMHOSTPENDTRN inicia em -2599 e os seguintes são sequenciais.
/// ENVRMNT_PROD = 0 e ENVRMNT_TEST = 1.
/// </summary>
public static class CodigosPgWeb
{
    public const short Ok = 0;
    public const short FromHostPendTrn = -2599;
    public const short FromHost = -2596;
    public const short HostTimeout = -2585;
    public const short ConfigRequired = -2584;
    public const short HostConnErr = -2583;
    public const short HostConnLost = -2582;
    public const short InvParam = -2499;
    public const short NotInst = -2498;
    public const short MoreData = -2497;
    public const short NoData = -2496;
    public const short Display = -2495;
    public const short InvCall = -2494;
    public const short Nothing = -2493;
    public const short BufOvflw = -2492;
    public const short Cancel = -2491;
    public const short Timeout = -2490;
    public const short PpNotFound = -2489;
    public const short TrnNotInit = -2488;
    public const short DllNotInit = -2487;
    public const short Fallback = -2486;
    public const short WriteErr = -2485;
    public const short PpComErr = -2484;

    public const short AmbienteProducao = 0;
    public const short AmbienteTeste = 1;
}

public static class OperacaoPgWeb
{
    public const byte Instalacao = 0x01;

    /// <summary>PWOPER_ADMIN. O teste de comunicação é uma opção do menu devolvido pela biblioteca.</summary>
    public const byte Administracao = 0x20;
    public const byte Venda = 0x21;
    public const byte CancelamentoVenda = 0x22;
    public const byte Configuracao = 0xFD;

    /// <summary>PWOPER_MAINTENANCE. A versão da biblioteca fecha o PIN-pad e apaga os arquivos do terminal.</summary>
    public const byte Manutencao = 0xFE;
}

public static class ConfirmacaoPgWeb
{
    public const uint Automatica = 0x00000121;
    public const uint DesfazimentoAborto = 0x00043131;
    public const uint DesfazimentoEnergia = 0x00083131;
}

public static class InformacaoPgWeb
{
    /// <summary>
    /// PWINFO_TOTAMNT. Com PWINFO_CURREXP igual a 2, o valor é inteiro em centavos, sem separador.
    /// </summary>
    public const ushort ValorTotal = 0x25;
    public const ushort Moeda = 0x26;
    /// <summary>PWINFO_CURREXP. O valor 2 indica que os montantes estão em centavos.</summary>
    public const ushort ExpoenteMoeda = 0x27;
    public const ushort TipoCartao = 0x29;
    public const ushort NumeroRequisicao = 0x32;
    public const ushort SistemaAutorizador = 0x35;
    /// <summary>
    /// PWINFO_VIRTMERCH. Menu de adquirente pedido depois que a operação administrativa já foi aceita.
    /// O valor deste menu não vem de PW_iGetOperationsEx.
    /// </summary>
    public const ushort EstabelecimentoVirtual = 0x36;
    public const ushort TipoFinanciamento = 0x3B;
    public const ushort Parcelas = 0x3C;
    public const ushort MensagemResultado = 0x42;
    public const ushort ConfirmacaoRequerida = 0x43;
    public const ushort ReferenciaLocal = 0x44;
    public const ushort ReferenciaExterna = 0x45;
    public const ushort CodigoAutorizacao = 0x46;
    public const ushort NomeCartao = 0x4B;
    public const ushort NomeCartaoPadrao = 0xC4;
    public const ushort CnpjRecebedor = 0x1C;
    public const ushort CnpjEntidadePagamento = 0x1FA0;
    public const ushort NomeEntidadePagamento = 0x1FA1;
    public const ushort NomeAutomacao = 0x15;
    public const ushort VersaoAutomacao = 0x16;
    public const ushort DesenvolvedorAutomacao = 0x17;
    public const ushort CapacidadeAutomacao = 0x24;
    public const ushort ComprovanteEstabelecimento = 0x53;
    public const ushort ComprovanteCliente = 0x54;
    public const ushort ComprovanteReduzido = 0x55;
    /// <summary>PWINFO_DISCOUNTAMT. Desconto, na mesma unidade de PWINFO_TOTAMNT.</summary>
    public const ushort Desconto = 0x49;
    /// <summary>PWINFO_CASHBACKAMT.</summary>
    public const ushort Saque = 0x4A;
    /// <summary>PWINFO_BOARDINGTAX.</summary>
    public const ushort TaxaEmbarque = 0x4D;
    /// <summary>PWINFO_TIPAMOUNT.</summary>
    public const ushort Gorjeta = 0x4E;
    /// <summary>PWINFO_INSTALLM1AMT.</summary>
    public const ushort ValorPrimeiraParcela = 0x4F;
    /// <summary>PWINFO_INSTALLMAMNT.</summary>
    public const ushort ValorDemaisParcelas = 0x50;
    /// <summary>
    /// PWINFO_TRNORIGAMNT. Valor original de um cancelamento ou de uma confirmação de pré-autorização.
    /// Usa a mesma unidade de PWINFO_TOTAMNT.
    /// </summary>
    public const ushort ValorTransacaoOriginal = 0x60;
    /// <summary>PWINFO_DUEAMNT.</summary>
    public const ushort ValorDevido = 0xBF06;

    /// <summary>
    /// PWINFO_AUTHPOSQRCODE. Payload da carteira quando a biblioteca pede PWDAT_DSPQRCODE.
    /// Não é lido enquanto o QR permanece no PinPad.
    /// </summary>
    public const ushort QrCodeAutorizador = 0x1F77;

    /// <summary>
    /// PWINFO_AUTCAP. O 4 é o termo fixo da especificação. O 8 declara vias diferenciadas.
    /// O comprovante reduzido não entra nesta soma.
    /// </summary>
    public const string CapacidadeComViasDiferenciadas = "12";
    /// <summary>PWINFO_POSID. Identificador do ponto de captura.</summary>
    public const ushort PontoCaptura = 0x11;
    public const ushort EnderecoAutorizador = 0x05;
    public const ushort PortaAutorizador = 0x07;
    public const ushort DestinoTcpIp = 0x1B;
    /// <summary>PWINFO_AUTHMNGTUSER. Senha do lojista em PWDAT_USERAUTH.</summary>
    public const ushort SenhaLojista = 0xF5;
    /// <summary>PWINFO_AUTHTECHUSER. Senha técnica em PWDAT_USERAUTH.</summary>
    public const ushort UsuarioTecnico = 0xF6;
    /// <summary>PWINFO_TRNORIGDATE.</summary>
    public const ushort DataTransacaoOriginal = 0x57;
    /// <summary>PWINFO_TRNORIGNSU.</summary>
    public const ushort NsuTransacaoOriginal = 0x58;
    /// <summary>PWINFO_TRNORIGAUTH.</summary>
    public const ushort AutorizacaoTransacaoOriginal = 0x62;
    /// <summary>PWINFO_TRNORIGREQNUM. Número da requisição da venda original.</summary>
    public const ushort RequisicaoTransacaoOriginal = 0x72;
    /// <summary>PWINFO_TRNORIGTIME.</summary>
    public const ushort HoraTransacaoOriginal = 0x73;
    /// <summary>PWINFO_TRNORIGLOCREF. Referência local da venda original.</summary>
    public const ushort ReferenciaLocalOriginal = 0x78;
    /// <summary>PWINFO_BARCODENTMODE. 1 digitado, 2 lido.</summary>
    public const ushort ModoEntradaCodigoBarras = 0xE9;
    /// <summary>PWINFO_BARCODE.</summary>
    public const ushort CodigoBarras = 0xEA;
    public const ushort UsaPinPad = 0x7F01;
    public const ushort PortaPinPad = 0x7F02;
    /// <summary>PWINFO_PNDAUTHSYST. Provedor da transação pendente de confirmação.</summary>
    public const ushort PendenteAutorizador = 0x7F05;
    /// <summary>PWINFO_PNDVIRTMERCH. Estabelecimento da transação pendente.</summary>
    public const ushort PendenteEstabelecimento = 0x7F06;
    /// <summary>PWINFO_PNDREQNUM. Requisição da transação pendente.</summary>
    public const ushort PendenteRequisicao = 0x7F07;
    /// <summary>PWINFO_PNDAUTLOCREF. Referência PayGo da transação pendente.</summary>
    public const ushort PendenteReferenciaLocal = 0x7F08;
    /// <summary>PWINFO_PNDAUTEXTREF. Referência do provedor da transação pendente.</summary>
    public const ushort PendenteReferenciaExterna = 0x7F09;
    /// <summary>PWINFO_SERVERPND. Indica servidor com pendência de confirmação.</summary>
    public const ushort ServidorPendente = 0x7F0B;

    /// <summary>
    /// PWINFO_LOCALINFO2. Menu de PWOPER_ADMIN devolvido à automação, no formato de PW_iGetOperationsEx.
    /// </summary>
    public const ushort LocalInfo2 = 0x7F03;

    public const string Credito = "1";
    public const string Debito = "2";
    public const string Pix = "pix";
}

public static class TipoDadoPgWeb
{
    public const byte Menu = 1;
    public const byte Digitado = 2;
    public const byte Cartao = 3;
    public const byte DigitacaoPinPad = 5;
    public const byte SenhaPinPad = 6;
    public const byte ChipOffline = 9;
    public const byte ChipOnline = 10;
    public const byte ConfirmacaoPinPad = 11;
    public const byte CodigoBarras = 12;
    public const byte RemocaoCartao = 13;
    public const byte ComandoPinPad = 14;
    public const byte ConfirmacaoPositiva = 16;
    public const byte AutenticacaoUsuario = 17;
    public const byte MensagemCheckout = 18;
    public const byte QrCodeCheckout = 20;
}
