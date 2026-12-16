using UltraPDV.TEF.Nuvem;

/// <summary>
/// Pareamento e consulta assinada. Nenhum destes comandos carrega a PGWebLib, cobra ou grava journal.
/// </summary>
internal static class ComandosNuvem
{
    private const string NaoPareado = "Este caixa ainda não foi pareado neste usuário do Windows.";

    public static RespostaHost? Executar(ComandoHost comando)
    {
        if (comando.Comando is not ("nuvem_parear" or "nuvem_situacao"))
        {
            return null;
        }

        if (comando.EmpresaId is not Guid empresa || comando.TerminalId is not Guid terminal || comando.DispositivoId is not Guid dispositivo)
        {
            return Resposta("EMPRESA_AUSENTE", "A empresa, o terminal e o dispositivo precisam ser resolvidos pelo UltraPDV.");
        }

        if (!OperatingSystem.IsWindows() || !PareamentoNuvem.AleatorioValido(comando.Codigo))
        {
            return Resposta("pedido_invalido", "O pedido assinado não é válido. Nada foi alterado.");
        }

        try
        {
            if (comando.Comando == "nuvem_parear")
            {
                using var chave = ChaveTerminal.AbrirOuCriar(empresa, terminal);
                return Resposta("pareamento_assinado", null) with
                {
                    Envelope = PareamentoNuvem.Assinar(comando.Codigo!, empresa, terminal, dispositivo, chave),
                    ChavePublica = Convert.ToBase64String(chave.ExportSubjectPublicKeyInfo()),
                };
            }

            if (string.IsNullOrWhiteSpace(comando.RaizJournals))
            {
                return Resposta("pedido_invalido", "A pasta do TEF não foi informada.");
            }

            using var existente = ChaveTerminal.Abrir(empresa, terminal);
            return existente is null
                ? Resposta("terminal_nao_pareado", NaoPareado)
                : Resposta("situacao_assinada", null) with
                {
                    Envelope = SituacaoNuvem.Ler(comando.RaizJournals, empresa, terminal, dispositivo, comando.Codigo!).Assinar(existente),
                };
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine(ex.GetType().Name);
            return Resposta("situacao_indisponivel", "A situação do TEF neste caixa não pôde ser comprovada. Nada foi alterado.");
        }
    }

    private static RespostaHost Resposta(string codigo, string? erro) =>
        new("resultado", false, false, false, codigo, erro, false, false, null, null, false, null);
}
