import "server-only";

import { randomUUID } from "node:crypto";

import { autorizarProducao, confirmarServidorComercial, invalidarAutorizacaoProducao, registrarPinpadProducao } from "@/lib/pdv/tef/autorizacao-producao-servidor";
import { dadosFiscaisDoMotor } from "@/lib/pdv/tef/fiscal-motor";
import { lerChaveServidor } from "@/lib/pdv/tef/nuvem/chave-servidor";
import { criarDesafioConsulta, desafioConsultaValido } from "@/lib/pdv/tef/nuvem/desafio-consulta";
import {
  assinarAutorizacao,
  chaveDaOperacaoNuvem,
  conferirExecucao,
  conferirResultado,
  conferirSituacao,
  estadoComprovado,
  type AmbienteTef,
  type AutorizacaoNuvem,
  type ComandoAutorizado,
  type ModalidadeNuvem,
  type SituacaoNuvem,
} from "@/lib/pdv/tef/nuvem/mensagens";
import { lerServidoresPayGoEmpresa } from "@/lib/pdv/tef/persistencia";
import {
  avaliarInicioCobranca,
  decidirConfiguracaoProducao,
  decidirInstalacaoProducao,
  decidirTestePinPadProducao,
  type SinaisTefEmpresa,
} from "@/lib/pdv/tef/politica-empresa";
import { carregarConfiguracaoMotor } from "@/lib/pdv/tef/politica-empresa-servidor";
import { carregarLiberacaoCaixa } from "@/lib/pdv/tef/producao-terminal";
import { montarRespostaConfig } from "@/lib/pdv/tef/resposta-config";
import { classificarServidorComercial } from "@/lib/pdv/tef/servidor-comercial";
import type { createAdminClient } from "@/lib/supabase/admin";
import { rpcServidor } from "@/lib/supabase/rpc-servidor";

/**
 * TEF com o navegador como transporte. O navegador leva e traz mensagens assinadas: valor, empresa,
 * terminal, caixa e resultado são decididos e conferidos aqui.
 */
type Admin = Pick<ReturnType<typeof createAdminClient>, "from" | "rpc">;

/** Empresa, usuário e login vêm sempre da sessão resolvida no servidor. */
export type ContextoNuvem = { admin: Admin; empresaId: string; usuarioId: string; sessaoId: string; administrador: boolean; planoPermiteVender: () => Promise<boolean> };
export type FalhaNuvem = { ok: false; status: number; codigo: string; erro: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const CHAVE_PDV = /^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}):(debito|credito|pix):([1-9][0-9]{0,9})$/;
const COLUNAS_OPERACAO =
  "id, empresa_id, terminal_id, caixa_terminal_id, dispositivo_id, chave_id, chave_publica, ambiente, modalidade, valor_centavos, parcelas, chave, desafio, venda_idempotency_key, status, venda_id, resultado, dados_retomada, cancelada_em, resolvida_em, vinculo_comprovado_em, usuario_id, created_at";
const SEM_ESTRUTURA = new Set(["42P01", "42703", "42883", "PGRST202", "PGRST204", "PGRST205"]);

type Operacao = {
  id: string;
  terminal_id: string;
  caixa_terminal_id: string | null;
  dispositivo_id: string;
  chave_id: string;
  chave_publica: string;
  ambiente: AmbienteTef;
  modalidade: ModalidadeNuvem;
  valor_centavos: number;
  parcelas: number;
  chave: string;
  desafio: string;
  venda_idempotency_key: string;
  status: "autorizada" | "desconhecida" | "confirmada" | "vinculada" | "nao_efetivada" | "expirada";
  venda_id: string | null;
  resultado: { fiscal?: unknown } | null;
  dados_retomada: unknown;
  cancelada_em: string | null;
  resolvida_em: string | null;
  vinculo_comprovado_em: string | null;
  created_at: string;
};

function falha(status: number, codigo: string, erro: string): FalhaNuvem {
  return { ok: false, status, codigo, erro };
}

function falhaBanco(erro: { code?: string; message?: string } | null | undefined): FalhaNuvem {
  if (erro?.code === "P0001" && erro.message) return falha(409, "RECUSADO", erro.message);
  if (SEM_ESTRUTURA.has(erro?.code ?? "")) {
    return falha(503, "ESTRUTURA_AUSENTE", "O TEF pela nuvem ainda não está disponível neste sistema. Nenhuma cobrança foi iniciada.");
  }
  console.error("[tef-nuvem] banco", erro?.code);
  return falha(503, "BANCO_INDISPONIVEL", "O registro da maquininha não respondeu. Nenhuma cobrança nova foi iniciada.");
}

const NAO_PAREADO = falha(409, "COMPUTADOR_NAO_PAREADO", "Este computador não está pareado. O administrador faz o pareamento em Configurações > Terminais. Nenhuma cobrança foi iniciada.");

/** Recusas do banco ao abrir uma cobrança ou uma ordem. Em todas, nada saiu para a maquininha. */
const RECUSAS: Record<string, string> = {
  tef_indisponivel: "O TEF desta empresa está desabilitado ou mudou de ambiente. Atualize a tela. Nenhuma cobrança foi iniciada.",
  caixa_fechado: "Abra o caixa neste computador antes de cobrar. Nenhuma cobrança foi iniciada.",
  terminal_indisponivel: NAO_PAREADO.erro,
  terminal_divergente: "O caixa aberto é de outro terminal. Use o computador deste caixa. Nenhuma cobrança foi iniciada.",
  ponto_indisponivel: "O ponto de captura deste terminal não está pronto. Nenhuma cobrança foi iniciada.",
  terminal_ocupado: "Há uma cobrança deste computador sem resultado registrado. Nenhuma nova cobrança foi iniciada.",
  pagamento_ja_cobrado: "Esta venda já tem um pagamento na maquininha. Nenhuma nova cobrança foi iniciada.",
  venda_ja_registrada: "Esta venda já foi registrada. Nenhuma nova cobrança foi iniciada.",
  autorizacao_repetida: "Esta autorização já foi usada. Tente de novo. Nenhuma cobrança foi iniciada.",
  pagamento_em_aberto: "Há pagamento na maquininha sem conclusão ou sem venda. Resolva em Pagamentos da maquininha antes de continuar.",
  modo_nuvem_ativo: "Esta empresa usa o TEF pela nuvem. A forma de cobrar não foi alterada.",
};

const SITUACAO_PONTO: Record<string, string> = {
  ponto_nao_cadastrado: "O ponto de captura deste terminal não foi cadastrado. O administrador cadastra em Configurações > Financeiro > TEF. Nenhuma cobrança foi iniciada.",
  ponto_nao_instalado: "O ponto de captura não está instalado neste computador. Nenhuma cobrança foi iniciada.",
  ponto_em_liberacao: "O ponto deste terminal aguarda liberação do fornecedor. Nenhuma cobrança foi iniciada.",
  ponto_em_outro_computador: "O ponto deste terminal está instalado em outro computador. Peça a liberação ao fornecedor antes de usar aqui. Nenhuma cobrança foi iniciada.",
};
const PONTOS_CONHECIDOS = new Set(["instalado", ...Object.keys(SITUACAO_PONTO)]);

const segredo = () => process.env.SUPABASE_SECRET_KEY ?? "";
const uuid = (valor: unknown): valor is string => typeof valor === "string" && UUID.test(valor);

function recusar(estado: string) {
  return falha(409, estado, RECUSAS[estado] ?? "A maquininha não foi liberada. Nenhuma cobrança foi iniciada.");
}

const novoDesafio = (contexto: ContextoNuvem) =>
  criarDesafioConsulta({ segredo: segredo(), usuarioId: contexto.usuarioId, empresaId: contexto.empresaId });

const desafioValido = (contexto: ContextoNuvem, desafio: unknown) =>
  desafioConsultaValido(desafio, { segredo: segredo(), usuarioId: contexto.usuarioId, empresaId: contexto.empresaId });

/** Primeiro passo: qual chave deve assinar. O identificador do computador não é segredo; quem prova é a assinatura. */
export async function iniciarSituacao(contexto: ContextoNuvem, dispositivoId: unknown) {
  const dispositivo = typeof dispositivoId === "string" ? dispositivoId.toLowerCase() : "";
  if (!uuid(dispositivo)) return NAO_PAREADO;
  const { data, error } = await contexto.admin
    .from("terminais")
    .select("chave_id")
    .eq("empresa_id", contexto.empresaId)
    .eq("dispositivo_id", dispositivo)
    .eq("status", "ativo")
    .is("bloqueado_em", null)
    .not("chave_id", "is", null)
    .maybeSingle();
  if (error) return falhaBanco(error);
  if (!data) return NAO_PAREADO;
  return { ok: true as const, empresaId: contexto.empresaId, chaveId: String(data.chave_id), desafio: novoDesafio(contexto) };
}

type Leitura = {
  situacao: SituacaoNuvem;
  terminal: { id: string; nome: string; chaveId: string; dispositivoId: string };
  config: Awaited<ReturnType<typeof carregarConfiguracaoMotor>>;
  sinais: SinaisTefEmpresa;
  pontos: Record<AmbienteTef, string>;
};

/** Confere a situação assinada, vincula o ponto ao computador e reúne as regras de cobrança da empresa. */
async function lerSituacao(contexto: ContextoNuvem, input: { desafio: unknown; envelope: unknown }): Promise<FalhaNuvem | ({ ok: true } & Leitura)> {
  const { admin, empresaId } = contexto;
  if (!desafioValido(contexto, input.desafio)) return falha(409, "CONSULTA_VENCIDA", "A consulta à maquininha venceu. Tente de novo. Nenhuma cobrança foi iniciada.");
  const kid = (input.envelope as { kid?: unknown } | null)?.kid;
  if (typeof kid !== "string" || kid.length > 64) return NAO_PAREADO;
  const { data, error } = await admin
    .from("terminais")
    .select("id, nome, chave_id, chave_publica, dispositivo_id")
    .eq("empresa_id", empresaId)
    .eq("chave_id", kid)
    .eq("status", "ativo")
    .is("bloqueado_em", null)
    .maybeSingle();
  if (error) return falhaBanco(error);
  if (!data) return NAO_PAREADO;
  const terminal = { id: String(data.id), nome: String(data.nome ?? ""), chaveId: String(data.chave_id), dispositivoId: String(data.dispositivo_id) };
  const conferida = conferirSituacao(
    input.envelope,
    { chaveId: terminal.chaveId, chavePublica: String(data.chave_publica) },
    { empresaId, dispositivoId: terminal.dispositivoId, nonce: String(input.desafio) },
  );
  if (!conferida.ok) {
    console.error("[tef-nuvem] situação recusada", conferida.motivo);
    return falha(409, "SITUACAO_NAO_COMPROVADA", "A situação da maquininha não foi comprovada por este computador. Nenhuma cobrança foi iniciada.");
  }
  const situacao = conferida.valor;
  const registrar = (ambiente: AmbienteTef) =>
    admin.rpc("tef_registrar_situacao", {
      p_empresa_id: empresaId,
      p_chave_id: terminal.chaveId,
      p_dispositivo_id: terminal.dispositivoId,
      p_tef_terminal_id: situacao.terminalId,
      p_ambiente: ambiente,
      p_journal: situacao[ambiente].pontoInstalado ? situacao[ambiente].instalacao ?? "" : "",
    });
  const [homologacao, producao, configuracao] = [await registrar("homologacao"), await registrar("producao"), await carregarConfiguracaoMotor(empresaId)];
  if (homologacao.error || producao.error) return falhaBanco(homologacao.error ?? producao.error);
  const pontos = { homologacao: String(homologacao.data), producao: String(producao.data) };
  if (!PONTOS_CONHECIDOS.has(pontos.homologacao) || !PONTOS_CONHECIDOS.has(pontos.producao)) return NAO_PAREADO;
  const liberacao = await carregarLiberacaoCaixa(
    admin,
    { empresaId, terminalId: situacao.terminalId, dispositivoId: terminal.dispositivoId, journalInstalacao: situacao.producao.instalacao ?? "" },
    false,
  );
  const config = { ...configuracao, producaoAutorizada: liberacao.autorizada };
  return {
    ok: true,
    situacao,
    terminal,
    config,
    pontos,
    sinais: {
      conectorRespondeu: true,
      pontoInstalado: pontos.homologacao === "instalado",
      pontoProducaoInstalado: pontos.producao === "instalado",
      pendenciaFinanceira: situacao.homologacao.pendencia !== null || situacao.producao.pendencia !== null,
      pinpadAprovado: liberacao.pinpadAprovado,
      credenciamentoProducao: config.credenciamentoComprovado,
      servidorComercialValidado: config.servidorComercialValidado,
    },
  };
}

/** Situação para as telas, no mesmo formato do transporte local. */
export async function consultarSituacao(contexto: ContextoNuvem, input: { desafio: unknown; envelope: unknown }) {
  const lida = await lerSituacao(contexto, input);
  if (!lida.ok) return lida;
  const { config, sinais, pontos, situacao } = lida;
  const atual = situacao[config.ambiente];
  return {
    ...montarRespostaConfig({
      config,
      sinais,
      mensagem: SITUACAO_PONTO[pontos[config.ambiente]],
      conciliacao: atual.pagamentosSemVenda > 0 ? "Há pagamento confirmado na maquininha sem venda no PDV." : "",
      // Autorizada sem confirmação também passa pela recuperação do computador: ela decide pelo journal.
      pendencia: situacao.homologacao.pendencia || situacao.producao.pendencia ? "resultado_desconhecido" : "",
      chavePendente: "",
    }),
    transporte: "navegador" as const,
    terminal: lida.terminal.nome,
    motorOcupado: situacao.motorOcupado,
    pontoSituacao: pontos,
  };
}

/** Aprovação final do administrador para este computador, com os sinais que ele mesmo assinou. */
export async function autorizarProducaoNuvem(contexto: ContextoNuvem, input: { desafio: unknown; envelope: unknown }) {
  const lida = await lerSituacao(contexto, input);
  if (!lida.ok) return lida;
  const resultado = await autorizarProducao("", {
    config: lida.config,
    sinais: lida.sinais,
    terminalId: lida.situacao.terminalId,
    dispositivoId: lida.terminal.dispositivoId,
    journalInstalacao: lida.situacao.producao.instalacao ?? "",
  });
  return resultado.ok ? resultado : { ...falha(409, "PRODUCAO_NAO_AUTORIZADA", resultado.erro), pendentes: resultado.pendentes };
}

export type ConfigNuvem = Extract<Awaited<ReturnType<typeof consultarSituacao>>, { ok: true }>;

async function dadosDaOrdem(contexto: ContextoNuvem, lida: Leitura, comando: ComandoAutorizado, ambiente: AmbienteTef) {
  const { data } = await contexto.admin.from("empresas").select("cnpj").eq("id", contexto.empresaId).maybeSingle();
  const cnpj = String(data?.cnpj ?? "").replace(/[^0-9A-Za-z]/g, "").toUpperCase();
  let servidor = "";
  if (comando === "configurar") {
    const endereco = classificarServidorComercial(lida.config.servidorComercial);
    servidor = endereco.ok ? endereco.servidor : "";
  } else if (comando === "instalar" && ambiente === "homologacao") {
    servidor = String((await lerServidoresPayGoEmpresa(contexto.empresaId)).servidorHomologacao ?? "").trim();
  }
  return { cnpj: cnpj.length === 14 ? cnpj : "", servidor: /^[A-Za-z0-9.-]{1,60}:[0-9]{1,5}$/.test(servidor) ? servidor : "" };
}

type Pedido = { desafio: unknown; envelope: unknown; comando: unknown; chave: unknown; parcelas: unknown; ambiente: unknown; operacaoId: unknown; retomada: unknown; autorizarPinPad: unknown };

export type OrdemEmitida = {
  ok: true;
  estado: "aberta";
  operacaoId: string;
  desafio: string;
  envelope: ReturnType<typeof assinarAutorizacao>;
};

/** Emite uma ordem para uma única operação. A cobrança é gravada antes de a ordem sair do servidor. */
export async function emitirOrdem(contexto: ContextoNuvem, pedido: Pedido): Promise<FalhaNuvem | OrdemEmitida | { ok: true; estado: "ja_confirmada"; ambiente: AmbienteTef }> {
  const lida = await lerSituacao(contexto, pedido);
  if (!lida.ok) return lida;
  const { config, sinais, situacao, terminal } = lida;
  const comum = {
    empresaId: contexto.empresaId,
    terminalId: situacao.terminalId,
    dispositivoId: terminal.dispositivoId,
    chaveId: terminal.chaveId,
    desafio: situacao.desafio,
    ponto: "",
    servidor: "",
    servidorValidado: false,
    cnpj: "",
  };
  const assinar = (ordem: Omit<AutorizacaoNuvem, keyof typeof comum> & Partial<typeof comum>): FalhaNuvem | OrdemEmitida => {
    const chave = lerChaveServidor(ordem.ambiente);
    if (!chave) return falha(503, "CHAVE_AUSENTE", "O TEF pela nuvem ainda não foi configurado neste sistema. Nenhuma cobrança foi iniciada.");
    return { ok: true, estado: "aberta", operacaoId: ordem.operacaoId, desafio: comum.desafio, envelope: assinarAutorizacao({ ...comum, ...ordem }, chave.kid, chave.privada) };
  };

  if (pedido.comando === "vincular") {
    const operacao = await lerOperacao(contexto, pedido.operacaoId);
    if (!operacao.ok) return operacao;
    const { valor } = operacao;
    if (valor.status !== "vinculada" || !valor.venda_id || valor.terminal_id !== situacao.terminalId || valor.dispositivo_id !== terminal.dispositivoId) {
      return falha(409, "VINCULO_INDISPONIVEL", "Este pagamento não pode ser ligado à venda neste computador.");
    }
    return assinar({
      operacaoId: valor.id, comando: "vincular", ambiente: valor.ambiente, valorCentavos: valor.valor_centavos,
      modalidade: valor.modalidade, parcelas: valor.parcelas, chave: valor.chave, vendaId: valor.venda_id,
    });
  }

  // Sem a chave, a operação ficaria gravada sem nunca sair. Confere antes.
  const ambiente: AmbienteTef = pedido.ambiente === "producao" || pedido.ambiente === "homologacao" ? pedido.ambiente : config.ambiente;
  if (!lerChaveServidor(pedido.comando === "vender" ? config.ambiente : ambiente)) {
    return falha(503, "CHAVE_AUSENTE", "O TEF pela nuvem ainda não foi configurado neste sistema. Nenhuma cobrança foi iniciada.");
  }
  if (situacao.motorOcupado) return falha(409, "motor_ocupado", "A maquininha deste computador está em uso por outra operação. Aguarde terminar. Nenhuma cobrança foi iniciada.");

  if (pedido.comando === "vender") {
    const partes = CHAVE_PDV.exec(String(pedido.chave ?? "").toLowerCase());
    const parcelas = Number(pedido.parcelas ?? 1);
    if (!partes || !Number.isInteger(parcelas) || parcelas < 1 || parcelas > 99 || (partes[2] !== "credito" && parcelas !== 1)) {
      return falha(400, "PEDIDO_INVALIDO", "O valor ou a forma de pagamento não são válidos. Nenhuma cobrança foi iniciada.");
    }
    const [, vendaChave, modalidade, valor] = partes as unknown as [string, string, ModalidadeNuvem, string];
    const valorCentavos = Number(valor);
    if (valorCentavos > 2147483647) return falha(400, "PEDIDO_INVALIDO", "O valor não é válido. Nenhuma cobrança foi iniciada.");
    const anterior = await operacaoDoPagamento(contexto, `${vendaChave}:${modalidade}:${valorCentavos}`);
    if (!anterior.ok) return anterior;
    if (anterior.valor && ["confirmada", "vinculada"].includes(anterior.valor.status)) {
      return { ok: true, estado: "ja_confirmada", ambiente: anterior.valor.ambiente };
    }
    if (!(await contexto.planoPermiteVender())) return falha(403, "PLANO_SEM_RECURSO", "O plano atual da empresa não inclui o PDV. Nenhuma cobrança foi iniciada.");
    const inicio = avaliarInicioCobranca(config, sinais);
    if (!inicio.pode) {
      const ponto = SITUACAO_PONTO[lida.pontos[config.ambiente]];
      return falha(409, ponto ? "ponto_nao_instalado" : sinais.pendenciaFinanceira ? "venda_pendente" : "VENDA_BLOQUEADA", ponto && !sinais.pendenciaFinanceira ? ponto : inicio.mensagem);
    }
    const operacaoId = randomUUID();
    const { data, error } = await rpcServidor(contexto.usuarioId, "rpc_tef_abrir_operacao", {
      p_id: operacaoId,
      p_sessao_id: contexto.sessaoId,
      p_chave_id: terminal.chaveId,
      p_dispositivo_id: terminal.dispositivoId,
      p_tef_terminal_id: situacao.terminalId,
      p_ambiente: config.ambiente,
      p_modalidade: modalidade,
      p_valor_centavos: valorCentavos,
      p_parcelas: parcelas,
      p_desafio: situacao.desafio,
      p_venda_idempotency_key: vendaChave,
      p_pagamento_ordem: 0,
      p_dados_retomada: retomadaSegura(pedido.retomada),
    });
    if (error) return falhaBanco(error);
    if (data !== "aberta") return recusar(String(data));
    return assinar({
      operacaoId, comando: "vender", ambiente: config.ambiente, valorCentavos, modalidade, parcelas,
      chave: chaveDaOperacaoNuvem(operacaoId, modalidade, valorCentavos), vendaId: null,
      cnpj: (await dadosDaOrdem(contexto, lida, "vender", config.ambiente)).cnpj,
    });
  }

  const comando = pedido.comando;
  if (comando !== "administrar" && comando !== "instalar" && comando !== "configurar" && comando !== "pinpad" && comando !== "modo_local") {
    return falha(400, "PEDIDO_INVALIDO", "A operação pedida não existe. Nenhuma cobrança foi iniciada.");
  }
  const recusa = recusaAdministrativa(contexto, lida, comando, ambiente, pedido.autorizarPinPad === true);
  if (recusa) return recusa;
  const dados = await dadosDaOrdem(contexto, lida, comando, ambiente);
  if (comando === "configurar" && !dados.servidor) return falha(409, "SERVIDOR_AUSENTE", "Informe o servidor comercial de produção fornecido pela PayGo. A configuração não foi iniciada.");
  const operacaoId = randomUUID();
  const { data, error } = await rpcServidor(contexto.usuarioId, "rpc_tef_abrir_ordem", {
    p_id: operacaoId,
    p_comando: comando,
    p_ambiente: ambiente,
    p_chave_id: terminal.chaveId,
    p_dispositivo_id: terminal.dispositivoId,
    p_tef_terminal_id: situacao.terminalId,
    p_desafio: situacao.desafio,
  });
  if (error) return falhaBanco(error);
  const aberta = data as { estado: string; ponto?: string };
  if (aberta.estado !== "aberta") {
    return SITUACAO_PONTO[aberta.estado] ? falha(409, aberta.estado, SITUACAO_PONTO[aberta.estado]) : recusar(aberta.estado);
  }
  const prefixo = { administrar: "adm", instalar: "ins", configurar: "cfg", pinpad: "pin", modo_local: "loc" }[comando];
  return assinar({
    operacaoId, comando, ambiente, valorCentavos: 0, modalidade: null, parcelas: 1, chave: `${prefixo}:${operacaoId}`, vendaId: null,
    cnpj: dados.cnpj, servidor: dados.servidor, ponto: comando === "instalar" ? aberta.ponto ?? "" : "",
    servidorValidado: comando === "instalar" && ambiente === "producao" && config.servidorComercialValidado,
  });
}

function recusaAdministrativa(contexto: ContextoNuvem, lida: Leitura, comando: string, ambiente: AmbienteTef, autorizarPinPad: boolean): FalhaNuvem | null {
  const { administrador } = contexto;
  if (comando === "administrar" || comando === "modo_local") return null;
  if (!administrador) return falha(403, "SOMENTE_ADMINISTRADOR", "Somente o administrador da empresa pode configurar a maquininha.");
  if (ambiente === "homologacao") {
    return comando === "configurar" ? falha(400, "PEDIDO_INVALIDO", "O servidor comercial só é configurado na produção.") : null;
  }
  const pendenciaFinanceira = lida.situacao.producao.pendencia !== null;
  const decisao = comando === "configurar"
    ? decidirConfiguracaoProducao({
        administrador, pendenciaFinanceira,
        credenciamentoProducao: lida.config.credenciamentoComprovado,
        servidorDeclarado: classificarServidorComercial(lida.config.servidorComercial).ok,
      })
    : comando === "instalar"
      ? decidirInstalacaoProducao({
          administrador, pendenciaFinanceira,
          credenciamentoProducao: lida.config.credenciamentoComprovado,
          servidorComercialValidado: lida.config.servidorComercialValidado,
        })
      : decidirTestePinPadProducao({
          administrador, pendenciaFinanceira, autorizacaoExplicita: autorizarPinPad,
          pontoProducaoInstalado: lida.sinais.pontoProducaoInstalado,
        });
  return decisao.pode ? null : falha(409, "PRODUCAO_NAO_AUTORIZADA", decisao.mensagem);
}

/** Carrinho para concluir a venda depois. É só conveniência: preço, estoque e valor são conferidos de novo na venda. */
function retomadaSegura(valor: unknown) {
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return null;
  return JSON.stringify(valor).length <= 60_000 ? valor : null;
}

async function lerOperacao(contexto: ContextoNuvem, id: unknown): Promise<FalhaNuvem | { ok: true; valor: Operacao }> {
  if (!uuid(id)) return falha(400, "PEDIDO_INVALIDO", "O pagamento informado não é válido.");
  const { data, error } = await contexto.admin.from("tef_motor_operacoes").select(COLUNAS_OPERACAO).eq("empresa_id", contexto.empresaId).eq("id", id).maybeSingle();
  if (error) return falhaBanco(error);
  return data ? { ok: true, valor: data as unknown as Operacao } : falha(404, "PAGAMENTO_INEXISTENTE", "O pagamento não foi encontrado nesta empresa.");
}

/** O PDV identifica o pagamento por venda, modalidade e valor. Cada tentativa tem uma operação própria. */
async function operacaoDoPagamento(contexto: Pick<ContextoNuvem, "admin" | "empresaId">, chavePdv: string): Promise<FalhaNuvem | { ok: true; valor: Operacao | null }> {
  const partes = CHAVE_PDV.exec(chavePdv.trim().toLowerCase());
  if (!partes) return falha(400, "PEDIDO_INVALIDO", "O pagamento informado não é válido.");
  const { data, error } = await contexto.admin
    .from("tef_motor_operacoes")
    .select(COLUNAS_OPERACAO)
    .eq("empresa_id", contexto.empresaId)
    .eq("venda_idempotency_key", partes[1])
    .eq("modalidade", partes[2])
    .eq("valor_centavos", Number(partes[3]))
    .in("status", ["autorizada", "desconhecida", "confirmada", "vinculada"])
    .is("cancelada_em", null)
    .is("resolvida_em", null)
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) return falhaBanco(error);
  return { ok: true, valor: (data?.[0] as unknown as Operacao) ?? null };
}

/** Pagamento comprovado para registrar a venda. Substitui a leitura do journal pelo servidor em 127.0.0.1. */
export async function consultarPagamentoNuvem(contexto: Pick<ContextoNuvem, "admin" | "empresaId">, chavePdv: string) {
  const operacao = await operacaoDoPagamento(contexto, chavePdv);
  if (!operacao.ok || !operacao.valor) return { operacaoId: "", ambiente: null, codigo: "", vendaId: null, fiscal: null };
  const { id, status, venda_id, ambiente, resultado } = operacao.valor;
  return {
    operacaoId: id,
    ambiente,
    codigo: status === "vinculada" ? "venda_vinculada" : status === "confirmada" ? "venda_confirmada" : "venda_pendente",
    vendaId: venda_id,
    fiscal: dadosFiscaisDoMotor(resultado?.fiscal),
  };
}

/** Liga o pagamento à venda no banco. O journal do computador recebe a ligação depois, por ordem assinada. */
export async function vincularPagamentoNuvem(contexto: Pick<ContextoNuvem, "admin" | "empresaId">, chavePdv: string, vendaId: string) {
  const operacao = await operacaoDoPagamento(contexto, chavePdv);
  if (!operacao.ok || !operacao.valor) return false;
  return vincular(contexto, operacao.valor, vendaId);
}

async function vincular({ admin, empresaId }: Pick<ContextoNuvem, "admin" | "empresaId">, operacao: Operacao, vendaId: string) {
  const { data, error } = await admin.rpc("tef_motor_vincular_operacao", {
    p_empresa_id: empresaId,
    p_operacao_id: operacao.id,
    p_venda_id: vendaId,
    p_venda_idempotency_key: operacao.venda_idempotency_key,
  });
  if (error) console.error("[tef-nuvem] vínculo", error.code);
  return !error && data === true;
}

/** A venda pode ter sido gravada e o vínculo não. A chave da venda diz qual é. */
async function vincularSeVendaExiste(contexto: ContextoNuvem, operacao: Operacao) {
  if (operacao.cancelada_em || operacao.resolvida_em) return null;
  const { data } = await contexto.admin
    .from("comercial_idempotencias")
    .select("venda_id")
    .eq("empresa_id", contexto.empresaId)
    .eq("idempotency_key", operacao.venda_idempotency_key)
    .maybeSingle();
  const vendaId = data?.venda_id ? String(data.venda_id) : null;
  return vendaId && (await vincular(contexto, operacao, vendaId)) ? vendaId : null;
}

/**
 * Recebe o resultado assinado pelo computador que recebeu a ordem. O desafio é o da própria ordem ou um
 * emitido agora, para consultar de novo. Repetir não muda nada: o estado gravado nunca volta atrás.
 */
export async function registrarResultado(contexto: ContextoNuvem, input: { operacaoId: unknown; desafio: unknown; envelope: unknown }) {
  const lida = await lerOperacao(contexto, input.operacaoId);
  if (!lida.ok) return lida;
  const operacao = lida.valor;
  if (input.desafio !== operacao.desafio && !desafioValido(contexto, input.desafio)) {
    return falha(409, "CONSULTA_VENCIDA", "A consulta à maquininha venceu. Consulte de novo.");
  }
  const conferido = conferirResultado(
    input.envelope,
    { chaveId: operacao.chave_id, chavePublica: operacao.chave_publica },
    {
      empresaId: contexto.empresaId,
      terminalId: operacao.terminal_id,
      dispositivoId: operacao.dispositivo_id,
      ambiente: operacao.ambiente,
      chave: operacao.chave,
      valorCentavos: operacao.valor_centavos,
      nonce: String(input.desafio),
    },
  );
  if (!conferido.ok) {
    console.error("[tef-nuvem] resultado recusado", operacao.id, conferido.motivo);
    return falha(409, "RESULTADO_NAO_COMPROVADO", "O resultado da maquininha não foi comprovado por este computador. Não cobre de novo: consulte o pagamento.");
  }
  const { data, error } = await contexto.admin.rpc("tef_motor_registrar_resultado", {
    p_empresa_id: contexto.empresaId,
    p_operacao_id: operacao.id,
    p_status: estadoComprovado(conferido.valor),
    p_resultado: conferido.valor,
  });
  if (error) return falhaBanco(error);
  if (data === "conflito") {
    console.error("[tef-nuvem] resultado em conflito", operacao.id, operacao.status, conferido.valor.situacao);
    return falha(409, "RESULTADO_EM_CONFLITO", "O computador informou um resultado diferente do já registrado. Nada foi alterado. Acione o suporte.");
  }
  const cancelada = conferido.valor.cancelada || operacao.cancelada_em !== null;
  const vendaId = data === "confirmada" && !cancelada ? await vincularSeVendaExiste(contexto, operacao) : operacao.venda_id;
  return { ok: true as const, estado: vendaId ? "vinculada" : String(data), cancelada, vendaId, ambiente: operacao.ambiente };
}

/** Efeitos de uma ordem sem valor. Só o retorno assinado conta, e uma única vez. */
export async function concluirOrdem(contexto: ContextoNuvem, input: { operacaoId: unknown; envelope: unknown }) {
  const { admin, empresaId, usuarioId } = contexto;
  if (!uuid(input.operacaoId)) return falha(400, "PEDIDO_INVALIDO", "A operação informada não é válida.");
  const { data: ordem, error } = await admin
    .from("tef_motor_ordens")
    .select("id, comando, ambiente, tef_terminal_id, dispositivo_id, chave_id, chave_publica, desafio")
    .eq("empresa_id", empresaId)
    .eq("id", input.operacaoId)
    .maybeSingle();
  if (error) return falhaBanco(error);
  if (!ordem) return falha(404, "ORDEM_INEXISTENTE", "A operação não foi encontrada nesta empresa.");
  const terminalId = String(ordem.tef_terminal_id);
  const dispositivoId = String(ordem.dispositivo_id);
  const conferida = conferirExecucao(
    input.envelope,
    { chaveId: String(ordem.chave_id), chavePublica: String(ordem.chave_publica) },
    {
      empresaId, terminalId, dispositivoId,
      ambiente: ordem.ambiente as AmbienteTef,
      operacaoId: String(ordem.id),
      comando: ordem.comando as ComandoAutorizado,
      nonce: String(ordem.desafio),
    },
  );
  if (!conferida.ok) {
    console.error("[tef-nuvem] execução recusada", ordem.id, conferida.motivo);
    return falha(409, "RESULTADO_NAO_COMPROVADO", "O retorno da maquininha não foi comprovado por este computador. Nada foi registrado.");
  }
  const execucao = conferida.valor;
  const { data: primeira, error: falhaRegistro } = await admin.rpc("tef_concluir_ordem", {
    p_empresa_id: empresaId, p_id: ordem.id, p_codigo: execucao.codigo, p_resultado: execucao,
  });
  if (falhaRegistro) return falhaBanco(falhaRegistro);
  if (primeira !== true) return { ok: true as const, repetida: true };

  if (execucao.comando === "administrar" && execucao.vendaCancelada) {
    const { data: vendida } = await admin.from("tef_motor_operacoes").select("id").eq("empresa_id", empresaId).eq("chave", execucao.vendaCancelada).maybeSingle();
    if (vendida) {
      const { error: semRegistro } = await admin.rpc("tef_motor_registrar_resultado", {
        p_empresa_id: empresaId, p_operacao_id: vendida.id, p_status: "confirmada", p_resultado: { cancelada: true, ordem: ordem.id },
      });
      if (semRegistro) return falhaBanco(semRegistro);
    }
  }
  if (execucao.ambiente === "producao") {
    if (execucao.comando === "configurar") {
      const gravado = await confirmarServidorComercial({
        empresaId, usuarioId, terminalId, dispositivoId, codigo: execucao.codigo, nativo: execucao.nativo, servidorValidado: execucao.servidorValidado,
      });
      if (!gravado.ok) return falha(409, "SERVIDOR_NAO_CONFIRMADO", gravado.erro);
    }
    if (execucao.comando === "instalar" && execucao.codigo === "instalada") await invalidarAutorizacaoProducao(empresaId, terminalId);
    if (execucao.comando === "pinpad") {
      const { data: ponto } = await admin
        .from("tef_motor_pontos")
        .select("journal_instalacao")
        .eq("empresa_id", empresaId)
        .eq("tef_terminal_id", terminalId)
        .eq("ambiente", "producao")
        .eq("situacao", "instalado")
        .maybeSingle();
      const gravado = await registrarPinpadProducao({
        empresaId, usuarioId, terminalId, dispositivoId, journalInstalacao: String(ponto?.journal_instalacao ?? ""), codigoNativo: execucao.codigoNativo,
      });
      if (!gravado.ok) return falha(409, "PINPAD_NAO_REGISTRADO", gravado.erro);
    }
  }
  return { ok: true as const, repetida: false };
}

export type PagamentoNuvem = {
  id: string;
  chave: string;
  chavePdv: string;
  chaveId: string;
  ambiente: AmbienteTef;
  modalidade: ModalidadeNuvem;
  valorCentavos: number;
  estado: Operacao["status"];
  vendaId: string | null;
  criadoEm: string;
  terminal: string;
  desteComputador: boolean;
  retomada: unknown;
};

/** Pagamentos que ainda pedem atenção. `desafio` serve para consultar de novo os deste computador. */
export async function listarPagamentos(contexto: ContextoNuvem, dispositivoId: unknown) {
  const dispositivo = typeof dispositivoId === "string" ? dispositivoId.toLowerCase() : "";
  const base = () => contexto.admin.from("tef_motor_operacoes").select(COLUNAS_OPERACAO).eq("empresa_id", contexto.empresaId).is("resolvida_em", null);
  const [abertas, semVinculo, terminais] = await Promise.all([
    base().in("status", ["autorizada", "desconhecida", "confirmada"]).is("cancelada_em", null).order("created_at", { ascending: false }).limit(50),
    base().eq("status", "vinculada").is("vinculo_comprovado_em", null).is("cancelada_em", null).order("created_at", { ascending: false }).limit(20),
    contexto.admin.from("terminais").select("id, nome").eq("empresa_id", contexto.empresaId),
  ]);
  const erro = abertas.error ?? semVinculo.error ?? terminais.error;
  if (erro) return falhaBanco(erro);
  const nomes = new Map((terminais.data ?? []).map((item) => [String(item.id), String(item.nome ?? "")]));
  const pagamentos: PagamentoNuvem[] = [];
  for (const linha of [...(abertas.data ?? []), ...(semVinculo.data ?? [])] as unknown as Operacao[]) {
    const vendaId = linha.status === "confirmada" ? await vincularSeVendaExiste(contexto, linha) : linha.venda_id;
    pagamentos.push({
      id: linha.id,
      chave: linha.chave,
      chavePdv: `${linha.venda_idempotency_key}:${linha.modalidade}:${linha.valor_centavos}`,
      chaveId: linha.chave_id,
      ambiente: linha.ambiente,
      modalidade: linha.modalidade,
      valorCentavos: linha.valor_centavos,
      estado: vendaId ? "vinculada" : linha.status,
      vendaId,
      criadoEm: linha.created_at,
      terminal: nomes.get(String(linha.caixa_terminal_id)) ?? "",
      desteComputador: dispositivo !== "" && linha.dispositivo_id === dispositivo,
      retomada: linha.status === "confirmada" && !vendaId ? linha.dados_retomada : null,
    });
  }
  return { ok: true as const, empresaId: contexto.empresaId, desafio: novoDesafio(contexto), administrador: contexto.administrador, pagamentos };
}

/** Pagamento conferido fora do sistema. Destrava o caixa com autor e motivo; não altera o resultado. */
export async function resolverPagamento(contexto: ContextoNuvem, input: { operacaoId: unknown; motivo: unknown }) {
  if (!uuid(input.operacaoId)) return falha(400, "PEDIDO_INVALIDO", "O pagamento informado não é válido.");
  const { error } = await rpcServidor(contexto.usuarioId, "rpc_tef_resolver_operacao", { p_operacao_id: input.operacaoId, p_motivo: String(input.motivo ?? "") });
  return error ? falhaBanco(error) : { ok: true as const };
}

export type PontoTerminal = {
  terminalId: string;
  terminal: string;
  pareado: boolean;
  pontos: Partial<Record<AmbienteTef, { id: string; ponto: string; situacao: string }>>;
};

export async function listarConfiguracaoNuvem(contexto: ContextoNuvem) {
  const { admin, empresaId } = contexto;
  const [empresa, terminais, pontos] = await Promise.all([
    admin.from("tef_motor_empresas").select("transporte, ambiente").eq("empresa_id", empresaId).maybeSingle(),
    admin.from("terminais").select("id, nome, numero, chave_id, bloqueado_em").eq("empresa_id", empresaId).eq("status", "ativo").order("numero"),
    admin.from("tef_motor_pontos").select("id, terminal_id, ambiente, ponto, situacao").eq("empresa_id", empresaId).neq("situacao", "desativado"),
  ]);
  const erro = empresa.error ?? terminais.error ?? pontos.error;
  if (erro) return falhaBanco(erro);
  const lista: PontoTerminal[] = (terminais.data ?? []).map((terminal) => ({
    terminalId: String(terminal.id),
    terminal: String(terminal.nome || `Terminal ${terminal.numero}`),
    pareado: terminal.chave_id !== null && terminal.bloqueado_em === null,
    pontos: Object.fromEntries(
      (pontos.data ?? [])
        .filter((ponto) => ponto.terminal_id === terminal.id)
        .map((ponto) => [ponto.ambiente, { id: String(ponto.id), ponto: String(ponto.ponto), situacao: String(ponto.situacao) }]),
    ),
  }));
  const ambiente: AmbienteTef = empresa.data?.ambiente === "producao" ? "producao" : "homologacao";
  return {
    ok: true as const,
    transporte: empresa.data?.transporte === "navegador" ? ("navegador" as const) : ("local" as const),
    ambiente,
    chaveInstalada: lerChaveServidor(ambiente) !== null,
    terminais: lista,
  };
}

export async function alterarConfiguracaoNuvem(contexto: ContextoNuvem, input: Record<string, unknown>) {
  if (input.acao === "transporte") {
    if (input.transporte !== "local" && input.transporte !== "navegador") return falha(400, "PEDIDO_INVALIDO", "A forma de cobrar informada não existe.");
    if (input.transporte === "navegador") {
      const { ambiente } = await carregarConfiguracaoMotor(contexto.empresaId);
      if (!lerChaveServidor(ambiente)) return falha(409, "CHAVE_AUSENTE", "O TEF pela nuvem ainda não foi configurado neste sistema. A forma de cobrar não foi alterada.");
    }
    const { error } = await rpcServidor(contexto.usuarioId, "rpc_tef_definir_transporte", { p_transporte: input.transporte });
    return error ? falhaBanco(error) : { ok: true as const };
  }
  if (input.acao === "ponto") {
    if (!uuid(input.terminalId)) return falha(400, "PEDIDO_INVALIDO", "O terminal informado não é válido.");
    const { error } = await rpcServidor(contexto.usuarioId, "rpc_tef_salvar_ponto", {
      p_terminal_id: input.terminalId, p_ambiente: String(input.ambiente ?? ""), p_ponto: String(input.ponto ?? "").trim(),
    });
    return error ? falhaBanco(error) : { ok: true as const };
  }
  if (input.acao === "pedir_liberacao" || input.acao === "desativar") {
    if (!uuid(input.pontoId)) return falha(400, "PEDIDO_INVALIDO", "O ponto informado não é válido.");
    const { error } = await rpcServidor(contexto.usuarioId, "rpc_tef_liberar_ponto", { p_ponto_id: input.pontoId, p_acao: input.acao });
    return error ? falhaBanco(error) : { ok: true as const };
  }
  return falha(400, "PEDIDO_INVALIDO", "A alteração pedida não existe.");
}
