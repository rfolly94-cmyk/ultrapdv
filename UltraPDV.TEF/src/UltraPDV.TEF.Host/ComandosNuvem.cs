using UltraPDV.TEF.Interop;
using UltraPDV.TEF.Nucleo;
using UltraPDV.TEF.Nuvem;

/// <summary>
/// Operação pela nuvem: situação assinada, execução de uma ordem assinada pelo UltraPDV e resultado assinado.
/// A ordem é a única fonte de valor, modalidade, ambiente e ponto: o que o navegador diz não chega ao motor.
/// </summary>
internal static class ComandosNuvem
{
    private const string NaoPareado = "Este computador não tem a chave do terminal neste usuário do Windows. Peça ao administrador para parear em Configurações > Terminais.";

    public static RespostaHost? Executar(ComandoHost comando, Func<ComandoHost, RespostaHost> executar)
    {
        if (comando.Comando is not ("nuvem_situacao" or "nuvem_executar" or "nuvem_resultado"))
        {
            return null;
        }

        if (!OperatingSystem.IsWindows()
            || comando.EmpresaId is not Guid empresa
            || comando.TerminalId is not Guid terminal
            || comando.DispositivoId is not Guid dispositivo
            || string.IsNullOrWhiteSpace(comando.RaizJournals)
            || string.IsNullOrWhiteSpace(comando.RaizIdentidade)
            || !Aleatorio.Valido(comando.Codigo))
        {
            return Resposta("pedido_invalido", "O pedido assinado não é válido. Nenhuma cobrança foi iniciada.");
        }

        try
        {
            if (comando.Comando == "nuvem_executar")
            {
                return ExecutarOrdem(comando, empresa, terminal, dispositivo, executar);
            }

            using var identidade = IdentidadeComputador.Abrir(comando.RaizIdentidade, empresa, comando.ChaveId);
            if (identidade is null)
            {
                return Resposta("terminal_nao_pareado", NaoPareado);
            }

            if (comando.Comando == "nuvem_situacao")
            {
                return Resposta("situacao_assinada", null) with
                {
                    Envelope = SituacaoNuvem.Ler(comando.RaizJournals, empresa, terminal, dispositivo, comando.MotorOcupado, comando.Desafio ?? "", comando.Codigo!)
                        .Assinar(identidade.Kid, identidade.Chave),
                };
            }

            if (comando.AmbienteNuvem is not ("homologacao" or "producao") || string.IsNullOrWhiteSpace(comando.Chave))
            {
                return Resposta("pedido_invalido", "O pedido assinado não é válido. Nenhuma cobrança foi iniciada.");
            }

            ResultadoNuvem Ler() => ResultadoNuvem.DoJournal(
                [PastasTef.De(comando.RaizJournals, empresa, terminal, comando.AmbienteNuvem, comando.Chave.StartsWith("cfg:", StringComparison.Ordinal) ? "configurar" : "").Journals],
                empresa, terminal, dispositivo, comando.AmbienteNuvem, comando.Chave, comando.Codigo!);
            var resultado = Ler();
            if (resultado.Situacao is ResultadoNuvem.SemJournal or "registrada")
            {
                // Uma operação pode estar a caminho da biblioteca. Só com ela livre a ausência, ou o registro sem execução, prova algo.
                using var trava = comando.MotorOcupado ? null : TravaBiblioteca.Obter(TimeSpan.Zero);
                if (trava is null)
                {
                    return Resposta("motor_ocupado", "A maquininha deste computador está em uso. A situação do pagamento ainda não foi comprovada.");
                }

                resultado = Ler();
            }

            return Resposta("resultado_assinado", null) with { Envelope = resultado.Assinar(identidade.Kid, identidade.Chave) };
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine(ex.GetType().Name);
            return Resposta("situacao_indisponivel", "A situação do TEF neste computador não pôde ser comprovada. Nenhuma cobrança nova foi iniciada.");
        }
    }

    [System.Runtime.Versioning.SupportedOSPlatform("windows")]
    private static RespostaHost ExecutarOrdem(ComandoHost comando, Guid empresa, Guid terminal, Guid dispositivo, Func<ComandoHost, RespostaHost> executar)
    {
        var chaves = ChavesServidor.Ler(Path.Combine(AppContext.BaseDirectory, ChavesServidor.NomeArquivo));
        var ordem = AutorizacaoNuvem.Conferir(comando.Envelope, chaves, empresa.ToString("D"), terminal.ToString("D"), dispositivo.ToString("D"), comando.Codigo!, out var motivo);
        if (ordem is null)
        {
            return Resposta("autorizacao_recusada", $"A autorização do UltraPDV não foi aceita neste computador ({motivo}). Nenhuma cobrança foi iniciada.");
        }

        using var identidade = IdentidadeComputador.Abrir(comando.RaizIdentidade!, empresa, ordem.ChaveId);
        if (identidade is null)
        {
            return Resposta("terminal_nao_pareado", NaoPareado);
        }

        var raiz = comando.RaizJournals!;
        if (ordem.Comando == "modo_local")
        {
            ModoNuvem.Definir(raiz, empresa, false);
            return Resposta("modo_local", null) with
            {
                Envelope = ExecucaoNuvem.De(ordem, "modo_local", null, false, false).Assinar(identidade.Kid, identidade.Chave),
            };
        }

        ModoNuvem.Definir(raiz, empresa, true);
        // A trava vai até a assinatura do resultado: ninguém lê o journal no meio do caminho.
        using var trava = ordem.Comando == "vincular" ? null : TravaBiblioteca.Obter(TravaBiblioteca.Espera);
        if (trava is null && ordem.Comando != "vincular")
        {
            return MotorOcupado();
        }

        var producao = ordem.Ambiente == "producao";
        var pastas = PastasTef.De(raiz, empresa, terminal, ordem.Ambiente, ordem.Comando);
        Directory.CreateDirectory(pastas.Diretorio);
        var resposta = executar(new ComandoHost(ordem.Comando, empresa, terminal, ordem.VendaId is null ? null : Guid.Parse(ordem.VendaId), pastas.Diretorio, pastas.Journals, ordem.Cnpj, ordem.Ponto)
        {
            Ambiente = producao ? CodigosPgWeb.AmbienteProducao : CodigosPgWeb.AmbienteTeste,
            // A biblioteca usa códigos próprios. Sem eles, o tipo do cartão seria perguntado ao operador.
            Modalidade = ordem.Modalidade switch
            {
                "credito" => InformacaoPgWeb.Credito,
                "debito" => InformacaoPgWeb.Debito,
                "pix" => InformacaoPgWeb.Pix,
                _ => null,
            },
            ValorCentavos = ordem.ValorCentavos,
            Parcelas = ordem.Parcelas,
            Chave = ordem.Chave,
            AutorizaVendaProducao = producao && ordem.Comando == "vender",
            AutorizaPinPadProducao = producao && ordem.Comando == "pinpad",
            ServidorComercialValidado = ordem.ServidorValidado,
            Servidor = ordem.Comando == "instalar" ? ordem.Servidor : null,
            EnderecoComercial = ordem.Comando == "configurar" ? ordem.Servidor : null,
            OperacaoNativa = ordem.Comando switch
            {
                "administrar" => "PWOPER_ADMIN",
                "instalar" => "PWOPER_INSTALL",
                "configurar" => "PWOPER_CONFIG",
                _ => null,
            },
            RaizJournalsAlheia = pastas.JournalsAlheios,
        });
        try
        {
            return resposta with
            {
                Envelope = ordem.Comando is "vender" or "vincular"
                    ? ResultadoNuvem.DoJournal([pastas.Journals], empresa, terminal, dispositivo, ordem.Ambiente, ordem.Chave, ordem.Desafio).Assinar(identidade.Kid, identidade.Chave)
                    : ExecucaoNuvem.De(ordem, resposta.Codigo, resposta.CodigoNativo, resposta.Nativo, resposta.ServidorValidado,
                            ordem.Comando == "administrar" ? ExecucaoNuvem.VendaCanceladaPor(pastas.Journals, empresa, terminal, ordem.Chave) : null).Assinar(identidade.Kid, identidade.Chave),
            };
        }
        catch (Exception ex)
        {
            // O que aconteceu na maquininha está no journal. O servidor pede o resultado de novo.
            Console.Error.WriteLine(ex.GetType().Name);
            return resposta;
        }
    }

    public static RespostaHost MotorOcupado() =>
        Resposta("motor_ocupado", "A maquininha deste computador está em uso por outra operação. Aguarde terminar. Nenhuma cobrança foi iniciada.");

    private static RespostaHost Resposta(string codigo, string? erro) =>
        new("resultado", false, false, false, codigo, erro, false, false, null, null, false, null);
}
