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
    | "homologacao_forcada";

  motivo: string;

  /** Obrigação provável sem data oficial cadastrada (não ativa o grupo). */
  alerta?: string | null;
};

/**
 * Início do IBS/CBS para CRT 1/2/4, lido da tabela de vigências
 * (`lib/fiscal/reforma/vigencias-ibscbs.ts`). Mantido como export
 * por compatibilidade; a fonte de verdade é a tabela, por regime.
 */
export const INICIO_IBSCBS_SIMPLES_NFE: string | null =
  vigenciaIbscbsDoCrt(1).inicio;

function somenteData(
  valor: Date | string
) {
  if (valor instanceof Date) {
    if (
      Number.isNaN(
        valor.getTime()
      )
    ) {
      throw new Error(
        "Data de emissão inválida."
      );
    }

    return valor
      .toISOString()
      .slice(0, 10);
  }

  const texto = String(
    valor ?? ""
  ).trim();

  if (!texto) {
    throw new Error(
      "Data de emissão não informada."
    );
  }

  // Aceita:
  // 2026-08-11
  // 2026-08-11T23:09:00-03:00
  // 2026-08-12T02:09:00.000Z
  const match = texto.match(
    /^(\d{4}-\d{2}-\d{2})/
  );

  if (match?.[1]) {
    return match[1];
  }

  // Fallback para qualquer string de data
  // que o JavaScript consiga interpretar.
  const convertida = new Date(texto);

  if (
    Number.isNaN(
      convertida.getTime()
    )
  ) {
    throw new Error(
      "Data de emissão inválida."
    );
  }

  return convertida
    .toISOString()
    .slice(0, 10);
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
