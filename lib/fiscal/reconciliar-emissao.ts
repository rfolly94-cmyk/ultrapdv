import type { SupabaseClient } from "@supabase/supabase-js";

import { registrarConferenciaXmlEmissao } from "@/lib/fiscal/reforma/conferir-xml-emissao";
import { consultarEmissaoGeranet } from "@/lib/fiscal/geranet/consultar-emissao";
import { obterSegredosFiscaisEmissao } from "@/lib/fiscal/geranet/credencial-plataforma";
import { reconciliarInutilizacaoFiscal } from "@/lib/fiscal/reconciliar-inutilizacao";
import { extrairChaveAcessoXml } from "@/lib/fiscal/documento-fiscal";
import {
  acoesEmissaoFiscal,
  acoesEmissaoFiscalNfce65,
} from "@/lib/fiscal/geranet/classificar-emissao";
import { classificacaoResumoDaEmissao } from "@/lib/fiscal/estado-operacional-fiscal";
import { mensagemReconciliacaoInconclusiva } from "@/lib/fiscal/geranet/classificar-emissao";
import { consultarSefazParaReconciliacao } from "@/lib/fiscal/sefaz/consultar-protocolo-nfe";
import { deveConsultarSefazDireta } from "@/lib/fiscal/sefaz/consulta-protocolo";
import {
  mensagemConsulta,
  montarAtualizacaoEmissao,
  objeto,
  reconciliacaoMaterialmenteIgual,
  sanitizarConsultaGeranet,
  texto,
} from "@/lib/fiscal/geranet/classificar-consulta";
import type { EmissaoParaConsulta } from "@/lib/fiscal/geranet/classificar-consulta";

export type OrigemReconciliacao = "manual" | "cron";

export type ResultadoReconciliacao = {
  ok: boolean;
  emissao_id: string;
  modelo: string;
  situacao: string;
  status_anterior: string;
  status: string;
  mensagem: string;
  cstat: string | null;
  chave: string | null;
  protocolo: string | null;
  reenviou: false;
  podeConsultarNovamente: boolean;
  podeRetransmitir: boolean;
};

const STATUS_CONSULTAVEIS = new Set([
  "aguardando_reconciliacao",
  "erro_comunicacao",
  "enviando",
  "autorizada",
  "rejeitada",
  "cancelada",
  "aguardando_transmissao_contingencia",
  "transmitindo_contingencia",
  "aguardando_inutilizacao",
  "inutilizada",
]);

export async function reconciliarEmissaoFiscal({
  admin,
  empresaId,
  emissaoId,
  origem,
}: {
  admin: SupabaseClient;
  empresaId: string;
  emissaoId: string;
  origem: OrigemReconciliacao;
}): Promise<ResultadoReconciliacao> {
  const { data: emissao, error: emissaoError } = await admin
    .from("fiscal_emissoes")
    .select(
      `
      id,
      modelo,
      serie,
      numero,
      ambiente,
      status,
      tipo_emissao,
      chave_acesso,
      protocolo,
      codigo_numerico,
      origem_id,
      origem_tipo,
      xml_hex,
      pdf_hex,
      xml_contingencia_hex,
      pdf_contingencia_hex,
      enviada_at,
      autorizada_at,
      cancelada_at,
      resposta_resumo,
      cstat,
      motivo,
      geranet_http_status,
      erro_comunicacao,
      geranet_log_id
    `
    )
    .eq("id", emissaoId)
    .eq("empresa_id", empresaId)
    .maybeSingle();

  if (emissaoError || !emissao) {
    throw new Error(
      emissaoError?.message ?? "Emissão fiscal não encontrada."
    );
  }

  if (!["55", "65"].includes(texto(emissao.modelo))) {
    throw new Error("Reconciliação disponível somente para NF-e 55 e NFC-e 65.");
  }

  if (!STATUS_CONSULTAVEIS.has(texto(emissao.status))) {
    throw new Error(
      `Esta emissão não pode ser consultada no status ${emissao.status}.`
    );
  }

  if (texto(emissao.status) === "inutilizada") {
    return {
      ok: true,
      emissao_id: emissaoId,
      modelo: texto(emissao.modelo),
      situacao: "inutilizada",
      status_anterior: "inutilizada",
      status: "inutilizada",
      mensagem:
        "Numeração já inutilizada. Nenhuma nova inutilização foi enviada.",
      cstat: texto(emissao.cstat) || null,
      chave: texto(emissao.chave_acesso) || null,
      protocolo: texto(emissao.protocolo) || null,
      reenviou: false,
      podeConsultarNovamente: false,
      podeRetransmitir: false,
    };
  }

  if (texto(emissao.status) === "aguardando_inutilizacao") {
    return reconciliarInutilizacaoFiscal({
      admin,
      empresaId,
      emissaoId,
      origem,
    });
  }

  const [{ data: empresa, error: empresaError }, segredosResult] =
    await Promise.all([
      admin
        .from("empresas")
        .select("cnpj")
        .eq("id", empresaId)
        .maybeSingle(),
      obterSegredosFiscaisEmissao(admin, empresaId),
    ]);

  if (empresaError || !empresa) {
    throw new Error("Empresa da emissão não encontrada.");
  }

  if (segredosResult.error) {
    throw new Error("Não foi possível ler a API Key da Geranet.");
  }

  const apiKey = texto(
    objeto(segredosResult.data).geranet_api_key
  );

  if (!apiKey) {
    throw new Error("API Key Geranet não configurada.");
  }

  let numeroVenda: string | null = null;
  if (
    texto(emissao.origem_tipo) === "venda" &&
    texto(emissao.origem_id)
  ) {
    const { data: venda } = await admin
      .from("vendas")
      .select("numero")
      .eq("id", emissao.origem_id)
      .eq("empresa_id", empresaId)
      .maybeSingle();
    if (venda?.numero != null) {
      numeroVenda = String(venda.numero);
    }
  }

  const chaveXml = extrairChaveAcessoXml(
    texto(emissao.xml_hex) || texto(emissao.xml_contingencia_hex)
  );

  const emissaoConsulta: EmissaoParaConsulta = {
    ...(emissao as EmissaoParaConsulta),
    numero_venda: numeroVenda,
    chave_acesso:
      texto(emissao.chave_acesso) || chaveXml,
  };
  const statusAnterior = texto(emissao.status);

  const consulta = await consultarEmissaoGeranet({
    apiKey,
    cnpj: texto(empresa.cnpj),
    emissao: emissaoConsulta,
  });

  const { data: posterior } = await admin
    .from("fiscal_emissoes")
    .select("id")
    .eq("empresa_id", empresaId)
    .eq("modelo", texto(emissao.modelo))
    .eq("serie", emissao.serie)
    .eq("ambiente", emissao.ambiente)
    .eq("status", "autorizada")
    .gt("numero", emissao.numero)
    .neq("id", emissaoId)
    .limit(1);

  const posteriorAutorizada = (posterior?.length ?? 0) > 0;

  let fonteResultado: "geranet" | "sefaz_direta" = "geranet";
  let situacaoFinal = consulta.situacao;
  let erroTecnicoFinal: string | null = consulta.erro ?? null;
  let atualizacao = montarAtualizacaoEmissao({
    emissao: emissaoConsulta,
    situacao: consulta.situacao,
    log: consulta.log,
    xml: consulta.xml,
    pdf: consulta.pdf,
    origem,
    posteriorAutorizada,
  });

  if (
    deveConsultarSefazDireta({
      modelo: texto(emissao.modelo),
      situacaoGeranet: consulta.situacao,
    })
  ) {
    const segredos = objeto(segredosResult.data);
    const direta = await consultarSefazParaReconciliacao({
      emissao: emissaoConsulta,
      certificadoHex: texto(segredos.certificado_a1),
      senha: texto(segredos.senha_certificado),
      origem,
      posteriorAutorizada,
    });

    if (direta.ok) {
      atualizacao = direta.atualizacao;
      situacaoFinal = direta.situacao;
      fonteResultado = "sefaz_direta";
      erroTecnicoFinal = null;
    } else {
      fonteResultado = "sefaz_direta";
      erroTecnicoFinal = direta.erroTecnico;
      atualizacao.mensagem = direta.mensagem;
      atualizacao.patch.motivo = direta.mensagem;
      atualizacao.patch.erro_comunicacao = direta.erroTecnico;
      atualizacao.patch.resposta_resumo = {
        ...objeto(atualizacao.patch.resposta_resumo),
        fonte_resultado: "sefaz_direta",
        mensagem: direta.mensagem,
        consulta_sefaz: {
          tentada: true,
          ok: false,
          falha: direta.falha,
          erro: direta.erroTecnico,
        },
      };
    }
  } else {
    atualizacao.patch.resposta_resumo = {
      ...objeto(atualizacao.patch.resposta_resumo),
      fonte_resultado: "geranet",
    };
  }

  if (
    !texto(emissao.chave_acesso) &&
    !texto(atualizacao.patch.chave_acesso) &&
    chaveXml
  ) {
    atualizacao.patch.chave_acesso = chaveXml;
  }

  let persistencia = admin
    .from("fiscal_emissoes")
    .update(atualizacao.patch)
    .eq("id", emissaoId)
    .eq("empresa_id", empresaId);

  if (atualizacao.status_local !== statusAnterior) {
    persistencia = persistencia.eq("status", statusAnterior);
  }

  const { data: linhasAtualizadas, error: updateError } = await persistencia.select(
    "id"
  );

  // Nota autorizada após a consulta: confere o XML de IBS/CBS. Só registra o
  // resultado; a reconciliação continua sem reenviar nada.
  if (!updateError && (linhasAtualizadas ?? []).length > 0 && atualizacao.status_local === "autorizada") {
    await registrarConferenciaXmlEmissao({
      admin,
      empresaId,
      emissaoId,
      xml: texto(atualizacao.patch.xml_hex) || texto(emissao.xml_hex) || texto(emissao.xml_contingencia_hex),
    });
  }

  if (updateError) {
    throw new Error(
      `A consulta ocorreu, mas falhou ao persistir a emissão: ${updateError.message}`
    );
  }

  if (
    atualizacao.status_local !== statusAnterior &&
    (linhasAtualizadas?.length ?? 0) === 0
  ) {
    const { data: vigente } = await admin
      .from("fiscal_emissoes")
      .select("status, cstat, protocolo, chave_acesso, motivo")
      .eq("id", emissaoId)
      .eq("empresa_id", empresaId)
      .maybeSingle();

    return {
      ok: true,
      emissao_id: emissaoId,
      modelo: texto(emissao.modelo),
      situacao: "confirmada",
      status_anterior: statusAnterior,
      status: texto(vigente?.status) || statusAnterior,
      mensagem:
        "A reconciliação já foi aplicada. O estado atual foi confirmado, sem nova emissão.",
      cstat: texto(vigente?.cstat) || atualizacao.cstat,
      chave: texto(vigente?.chave_acesso) || atualizacao.chave,
      protocolo: texto(vigente?.protocolo) || atualizacao.protocolo,
      reenviou: false,
      podeConsultarNovamente: texto(vigente?.status) === "aguardando_reconciliacao",
      podeRetransmitir: false,
    };
  }

  const { data: eventosAnteriores } = await admin
    .from("fiscal_emissao_eventos")
    .select("sequencia, status, cstat, protocolo, payload_resumo")
    .eq("empresa_id", empresaId)
    .eq("emissao_id", emissaoId)
    .eq("tipo", "consulta_status")
    .order("sequencia", { ascending: false })
    .limit(1);

  const { data: tentativaVigente } = await admin
    .from("fiscal_emissao_tentativas")
    .select("id, tentativa, classificacao_inicial")
    .eq("empresa_id", empresaId)
    .eq("emissao_id", emissaoId)
    .order("tentativa", { ascending: false })
    .limit(1)
    .maybeSingle();

  const ultimoEvento = eventosAnteriores?.[0];
  const payloadUltimo = objeto(ultimoEvento?.payload_resumo);
  const reconciliacaoRepetida =
    texto(payloadUltimo.acao) === "reconciliar_nfe" &&
    statusAnterior === atualizacao.status_local &&
    reconciliacaoMaterialmenteIgual(
      {
        status: statusAnterior,
        cstat: texto(ultimoEvento?.cstat),
        protocolo: texto(ultimoEvento?.protocolo),
        situacao: texto(payloadUltimo.estado_encontrado),
      },
      {
        status: atualizacao.status_local,
        cstat: atualizacao.cstat,
        protocolo: atualizacao.protocolo,
        situacao: situacaoFinal,
      }
    );

  if (!reconciliacaoRepetida) {
    const proximaSequencia = Number(ultimoEvento?.sequencia ?? 0) + 1;
    const agora = new Date().toISOString();
    const consultaInconclusiva =
      situacaoFinal === "falha_consulta" ||
      situacaoFinal === "inconclusiva" ||
      situacaoFinal === "nao_encontrada" ||
      situacaoFinal === "processando";

    const { error: eventoError } = await admin
      .from("fiscal_emissao_eventos")
      .insert({
        empresa_id: empresaId,
        emissao_id: emissaoId,
        tipo: "consulta_status",
        status: consultaInconclusiva ? "aguardando_reconciliacao" : "sucesso",
        sequencia: proximaSequencia,
        tentativas: 1,
        cstat: atualizacao.cstat,
        protocolo: atualizacao.protocolo,
        motivo: atualizacao.mensagem,
        payload_resumo: {
          acao: "reconciliar_nfe",
          origem,
          fonte_resultado: fonteResultado,
          status_anterior: statusAnterior,
          status_retornado: atualizacao.status_local,
          estado_anterior: statusAnterior,
          estado_encontrado: situacaoFinal,
          cstat: atualizacao.cstat,
          xmotivo: atualizacao.motivo,
          protocolo: atualizacao.protocolo,
          erro_tecnico: erroTecnicoFinal,
          posterior_autorizada: posteriorAutorizada,
          modelo: emissao.modelo,
          serie: emissao.serie,
          numero: String(emissao.numero),
          geranet_log_id: consulta.log?.id ?? null,
          tentativa_id: tentativaVigente?.id ?? null,
          tentativa: tentativaVigente?.tentativa ?? null,
          classificacao_inicial_tentativa:
            tentativaVigente?.classificacao_inicial ?? null,
        },
        resposta_resumo: sanitizarConsultaGeranet({
          ...consulta.resumo_seguro,
          snapshot: atualizacao.snapshot,
        }),
        enviado_at: agora,
        respondido_at: agora,
        concluido_at: agora,
      });

    if (eventoError) {
      atualizacao.patch.resposta_resumo = {
        ...objeto(atualizacao.patch.resposta_resumo),
        historico_evento_erro: eventoError.message,
      };
    }
  }

  return {
    ok: consulta.situacao !== "falha_consulta",
    emissao_id: emissaoId,
    modelo: texto(emissao.modelo),
    situacao: situacaoFinal,
    status_anterior: statusAnterior,
    status: atualizacao.status_local,
    mensagem:
      fonteResultado === "sefaz_direta" ||
      erroTecnicoFinal?.startsWith("sefaz_direta:")
        ? atualizacao.mensagem
        : situacaoFinal === "inconclusiva" ||
            situacaoFinal === "nao_encontrada" ||
            situacaoFinal === "falha_consulta"
          ? mensagemReconciliacaoInconclusiva(texto(emissao.modelo))
          : atualizacao.mensagem ||
            mensagemConsulta(
              texto(emissao.modelo),
              situacaoFinal,
              atualizacao.cstat,
              atualizacao.motivo
            ),
    cstat: atualizacao.cstat,
    chave: atualizacao.chave,
    protocolo: atualizacao.protocolo,
    reenviou: false,
    ...(texto(emissao.modelo) === "65"
      ? acoesEmissaoFiscalNfce65({
          status: atualizacao.status_local,
          classificacao: classificacaoResumoDaEmissao(
            atualizacao.patch.resposta_resumo
          ),
          resposta_resumo: atualizacao.patch.resposta_resumo,
          cstat: atualizacao.cstat,
          motivo: atualizacao.patch.motivo
            ? String(atualizacao.patch.motivo)
            : atualizacao.motivo || emissao.motivo,
          protocolo: atualizacao.protocolo || emissao.protocolo,
          chave_acesso: atualizacao.chave || emissao.chave_acesso,
          geranet_http_status:
            consulta.log?.http_status ?? emissao.geranet_http_status,
          geranet_situacao: consulta.log?.situacao ?? null,
          erro_comunicacao:
            atualizacao.patch.erro_comunicacao === undefined
              ? emissao.erro_comunicacao
              : (atualizacao.patch.erro_comunicacao as string | null),
        })
      : acoesEmissaoFiscal({
          status: atualizacao.status_local,
          classificacao: classificacaoResumoDaEmissao(
            atualizacao.patch.resposta_resumo
          ),
          resposta_resumo: atualizacao.patch.resposta_resumo,
          cstat: atualizacao.cstat,
          motivo: atualizacao.patch.motivo
            ? String(atualizacao.patch.motivo)
            : atualizacao.motivo || emissao.motivo,
          protocolo: atualizacao.protocolo || emissao.protocolo,
          chave_acesso: atualizacao.chave || emissao.chave_acesso,
          geranet_http_status:
            consulta.log?.http_status ?? emissao.geranet_http_status,
          geranet_situacao: consulta.log?.situacao ?? null,
          erro_comunicacao:
            atualizacao.patch.erro_comunicacao === undefined
              ? emissao.erro_comunicacao
              : (atualizacao.patch.erro_comunicacao as string | null),
        })),
  };
}
