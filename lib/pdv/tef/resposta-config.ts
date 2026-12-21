import {
  avaliarInicioCobranca,
  classificarEstadoTef,
  producaoLiberada,
  requisitosProducao,
  ROTULOS_ESTADO_TEF,
  type ConfiguracaoTefEmpresa,
  type SinaisTefEmpresa,
} from "@/lib/pdv/tef/politica-empresa";

/** O que as telas recebem sobre o TEF da empresa neste computador. Igual nos dois transportes. */
export function montarRespostaConfig(input: {
  config: ConfiguracaoTefEmpresa;
  sinais: SinaisTefEmpresa;
  conciliacao: string;
  pendencia: string;
  chavePendente: string;
  mensagem?: string;
}) {
  const { config, sinais } = input;
  const inicio = avaliarInicioCobranca(config, sinais);
  const estado = classificarEstadoTef(config, sinais);
  return {
    ok: true as const,
    podeCobrar: inicio.pode,
    mensagem: inicio.pode ? "" : input.mensagem || inicio.mensagem,
    estado,
    rotulo: ROTULOS_ESTADO_TEF[estado],
    habilitado: config.habilitado,
    ambiente: config.ambiente,
    configurado: config.existe,
    producaoLiberada: producaoLiberada(sinais, config.producaoAutorizada),
    pontoInstalado: sinais.pontoInstalado,
    pontoProducaoInstalado: sinais.pontoProducaoInstalado,
    credenciamentoProducao: config.credenciamentoComprovado,
    referenciaCredenciamento: config.referenciaCredenciamento,
    situacaoCredenciamento: config.situacaoCredenciamento,
    comprovadoEm: config.comprovadoEm,
    servidorComercial: config.servidorComercial,
    servidorComercialValidado: config.servidorComercialValidado,
    conciliacao: input.conciliacao,
    requisitosProducao: requisitosProducao(sinais, config.producaoAutorizada),
    pendencia: input.pendencia,
    chavePendente: input.chavePendente,
  };
}

export type RespostaConfigTef = ReturnType<typeof montarRespostaConfig>;

/** Cadastro da empresa, sem nada comprovado pelo computador. Nunca libera cobrança. */
export function configSemComputador(config: ConfiguracaoTefEmpresa) {
  return montarRespostaConfig({
    config: { ...config, producaoAutorizada: false },
    sinais: {
      conectorRespondeu: false,
      pontoInstalado: false,
      pontoProducaoInstalado: false,
      pendenciaFinanceira: false,
      pinpadAprovado: false,
      credenciamentoProducao: config.credenciamentoComprovado,
      servidorComercialValidado: config.servidorComercialValidado,
    },
    conciliacao: "",
    pendencia: "",
    chavePendente: "",
  });
}
