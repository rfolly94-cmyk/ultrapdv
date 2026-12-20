using UltraPDV.TEF.Nuvem;

/// <summary>
/// Identidade do computador para o caixa. Nenhum destes comandos carrega a PGWebLib, cobra ou grava journal.
/// </summary>
internal static class ComandosTerminal
{
    public static RespostaHost? Executar(ComandoHost comando)
    {
        if (comando.Comando is not ("terminal_parear" or "terminal_provar"))
        {
            return null;
        }

        if (!OperatingSystem.IsWindows()
            || comando.EmpresaId is not Guid empresa
            || comando.DispositivoId is not Guid dispositivo
            || string.IsNullOrWhiteSpace(comando.RaizJournals)
            || string.IsNullOrWhiteSpace(comando.RaizIdentidade))
        {
            return Resposta("pedido_invalido", "O pedido de identificação deste computador não é válido. Nada foi alterado.");
        }

        var pedido = new PedidoProva(
            comando.Codigo ?? "",
            comando.Operacao ?? "",
            empresa,
            dispositivo,
            comando.Origem ?? "",
            comando.Referencia,
            comando.JanelaSegundos,
            comando.MotorOcupado,
            comando.TerminalTef ?? "",
            comando.TerminalId);
        // Parear cria uma chave: o pedido precisa dizer que é pareamento, e só ele.
        if (!ProvaTerminal.PedidoValido(pedido) || pedido.Operacao.StartsWith("parear:", StringComparison.Ordinal) != (comando.Comando == "terminal_parear"))
        {
            return Resposta("pedido_invalido", "O pedido de identificação deste computador não é válido. Nada foi alterado.");
        }

        try
        {
            using var identidade = comando.Comando == "terminal_parear"
                ? IdentidadeComputador.Criar(comando.RaizIdentidade, empresa)
                : IdentidadeComputador.Abrir(comando.RaizIdentidade, empresa, comando.ChaveId);
            if (identidade is null)
            {
                return Resposta("terminal_nao_pareado", "Este computador não tem a chave do terminal neste usuário do Windows. Peça ao administrador para parear em Configurações > Terminais.");
            }

            return Resposta("prova_assinada", null) with
            {
                Envelope = ProvaTerminal.Assinar(pedido, comando.RaizJournals, identidade),
                ChavePublica = comando.Comando == "terminal_parear" ? Convert.ToBase64String(identidade.Chave.ExportSubjectPublicKeyInfo()) : null,
            };
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine(ex.GetType().Name);
            return Resposta("prova_indisponivel", "Não foi possível comprovar a identidade deste computador. Nada foi alterado.");
        }
    }

    private static RespostaHost Resposta(string codigo, string? erro) =>
        new("resultado", false, false, false, codigo, erro, false, false, null, null, false, null);
}
