import { diaFiscal } from "@/lib/fiscal/reforma/data-fiscal";
import {
  alertaVigenciaPendente,
  vigenciaAtiva,
  vigenciaIbscbsDoCrt,
  type ModeloVigencia,
} from "@/lib/fiscal/reforma/vigencias-ibscbs";

export type AmbienteGeranet = "1" | "2";

export type CodigoRegimeTributario =
  | 1
  | 2
  | 3
  | 4;

export type PoliticaIbscbs = {
  codigoRegimeTributario:
    CodigoRegimeTributario;

  usaCsosnIcms: boolean;

  incluirIbscbs: boolean;

  modo:
    | "normal"
    | "nao_obrigatorio_simples_2026"
    | "mei_dispensado"
    | "homologacao_forcada";

  motivo: string;

  /** Obrigação provável sem data oficial cadastrada (não ativa o grupo). */
  alerta?: string | null;
};

/**
 * Início do IBS/CBS para CRT 1/2, lido da tabela de vigências
 * (`lib/fiscal/reforma/vigencias-ibscbs.ts`). Mantido como export
 * por compatibilidade; a fonte de verdade é a tabela, por regime.
 */
export const INICIO_IBSCBS_SIMPLES_NFE: string | null =
  vigenciaIbscbsDoCrt(1).inicio;

function somenteData(
  valor: Date | string
) {
  if (!(valor instanceof Date) && !String(valor ?? "").trim()) {
    throw new Error(
      "Data de emissão não informada."
    );
  }

  const dia = diaFiscal(valor);

  if (!dia) {
    throw new Error(
      "Data de emissão inválida."
    );
  }

  return dia;
}

export function resolverPoliticaIbscbs({
  codigoRegimeTributario,
  dataEmissao,
  ambiente,
  forcarIbscbsHomologacao = false,
  modelo = "55",
}: {
  codigoRegimeTributario:
    CodigoRegimeTributario;

  dataEmissao: Date | string;

  ambiente: AmbienteGeranet;

  forcarIbscbsHomologacao?: boolean;

  modelo?: ModeloVigencia;
}): PoliticaIbscbs {
  const data = somenteData(
    dataEmissao
  );

  const usaCsosnIcms =
    codigoRegimeTributario === 1 ||
    codigoRegimeTributario === 4;

  const vigencia = vigenciaIbscbsDoCrt(
    codigoRegimeTributario,
    undefined,
    modelo
  );
  const alerta = alertaVigenciaPendente(vigencia, data);

  // NT 2026.005, item 2.3: o MEI não informa o grupo, em nenhuma data ou ambiente.
  if (vigencia.grauConfirmacao === "nao_se_aplica") {
    return {
      codigoRegimeTributario,
      usaCsosnIcms,
      incluirIbscbs: false,
      modo: "mei_dispensado",
      motivo: vigencia.descricao,
      alerta: null,
    };
  }

  if (!vigenciaAtiva(vigencia, data)) {
    if (
      ambiente === "2" &&
      forcarIbscbsHomologacao
    ) {
      return {
        codigoRegimeTributario,
        usaCsosnIcms,
        incluirIbscbs: true,
        modo: "homologacao_forcada",
        motivo:
          "IBS/CBS habilitado apenas para teste em homologação.",
      };
    }

    return {
      codigoRegimeTributario,
      usaCsosnIcms,
      incluirIbscbs: false,
      modo:
        "nao_obrigatorio_simples_2026",
      motivo:
        vigencia.inicio
          ? `Emitente CRT ${codigoRegimeTributario} antes do início do IBS/CBS (${vigencia.inicio}, ${vigencia.id}); campos omitidos.`
          : `Emitente CRT ${codigoRegimeTributario}: início do IBS/CBS ainda sem norma oficial cadastrada (${vigencia.id}); campos omitidos.`,
      alerta,
    };
  }

  return {
    codigoRegimeTributario,
    usaCsosnIcms,
    incluirIbscbs: true,
    modo: "normal",
    motivo:
      "IBS/CBS incluído conforme política fiscal vigente configurada no UltraPDV.",
  };
}
