"use server";

import { redirect } from "next/navigation";

import { validarPixNaFinalizacaoComercial } from "@/lib/pagamentos/pix/modo-ativo-servidor";
import {
  validarTefNaFinalizacao,
  vincularJournalNaVenda,
  vincularTefNaVenda,
} from "@/lib/pdv/tef/finalizacao";
import {
  ehPixMaquininha,
  MENSAGEM_PIX_MAQUININHA_SEM_REGISTRO,
} from "@/lib/pdv/tef/atalhos-checkout";
import {
  ErroTef,
  gravarFiscalMotorNaVenda,
  listarDadosFiscaisTefPorIds,
  reservarOperacoesTefParaVenda,
} from "@/lib/pdv/tef/persistencia";
import { avaliarTetoPagamentosNoServidor } from "@/lib/pdv/validar-teto-servidor";
import { validarEstoqueNaFinalizacaoPdv } from "@/lib/pdv/venda-sem-estoque-servidor";
import { obterClaimsSessao } from "@/lib/supabase/claims";
import { createAdminClient } from "@/lib/supabase/admin";
import { rpcServidor } from "@/lib/supabase/rpc-servidor";
import {
  autorizarOperacao,
  recusaDoComputador,
  type AutorizacaoOperacao,
} from "@/lib/terminais/autorizacao";
import type {
  AssinaturaOperacao,
  CODIGO_COMPUTADOR,
} from "@/lib/terminais/operacao";
import { createClient } from "@/lib/supabase/server";
import { ErroAssinaturaRestrita } from "@/lib/assinatura/exigir-empresa-operacional";
import { exigirEmpresaOperacional } from "@/lib/assinatura/exigir-empresa-operacional";
import { exigirPermissao } from "@/lib/permissoes/exigir-permissao";
import { ErroPermissao } from "@/lib/permissoes/erro";
import {
  exigirOperacaoPdv,
  resultadoNegacaoPdv,
} from "@/lib/pdv/acesso-operacao";
import { buscarVendaRegistradaPelaChave } from "@/lib/pdv/venda-registrada-servidor";
import { origemItemPdv, ORIGEM_ITEM_AVULSO } from "@/lib/pdv/item-avulso";
import {
  MENSAGEM_VENDA_SEM_CONFIRMACAO,
  mensagemErroFinalizacaoPublica,
} from "@/lib/pdv/mensagem-erro-publica";
import {
  buscarCaixaAbertoEmpresa,
} from "@/lib/caixa/sessao-aberta";
import { controleCaixaAtivo } from "@/lib/caixa/controle-servidor";
import { deveUsarLivroCaixa } from "@/lib/caixa/controle";
import { MENSAGEM_CAIXA_FECHADO_FINALIZAR } from "@/lib/caixa/mensagens";
import { registroPertenceAEmpresaAtiva } from "@/lib/empresa/assert-registro-empresa-ativa";
import {
  MENSAGEM_CLIENTE_DOCUMENTO_EXIGE_CLIENTE,
  resolverDocumentoDestinatarioPdv,
} from "@/lib/fiscal/destinatario/documento";
import {
  lerSnapshotDestinatarioFiscal,
  origemSnapshotAInicializar,
  snapshotDestinatarioParaPersistir,
} from "@/lib/fiscal/destinatario/resolver-destinatario-fiscal";
import { mesclarSnapshotOperacao } from "@/lib/fiscal/nfe55/pagamentos-rascunho";
import {
  mensagemBloqueioFiscalCobranca,
  normalizarItensPreValidacao,
  preValidarCarrinhoPdvNoServidor,
} from "@/lib/fiscal/motor-tributario/pre-validar-carrinho-servidor";
import {
  criarCronometroFinalizacao,
  lerCorrelacaoFinalizacao,
} from "@/lib/pdv/desempenho/cronometro-finalizacao";

export type FinalizarVendaPdvInput = {
  idempotencyKey: string;
  clienteId: string | null;
  descontoCentavos: number;
  trocoCentavos: number;
  freteCentavos?: number;
  acrescimoCentavos?: number;
  observacao?: string | null;
  catalogoPedidoId?: string | null;
  itens: Array<{
    produtoId?: string | null;
    origem?: "produto" | "avulso";
    descricao?: string;
    quantidade: number;
    valorUnitarioCentavos?: number;
  }>;
  pagamentos: Array<{
    formaPagamentoId: string;
    valorCentavos: number;
    pixLocalRecebimentoId?: string | null;
    tefOperacaoId?: string | null;
    tefVinculoSegredo?: string | null;
    cartaoManual?: boolean | null;
    motorChave?: string | null;
  }>;
  motorOrigem?: string | null;
  ambienteCobranca?: "producao" | "homologacao" | null;
  cpfNaNota?: string | null;
  usarDocumentoClienteNaNota?: boolean;
  correlacao?: string | null;
  /** Do computador, sobre os demais campos. */
  assinatura?: AssinaturaOperacao;
};

export type FinalizarVendaPdvResultado =
  | {
      ok: true;
      vendaId: string;
      numero: number;
      valorTotalCentavos: number;
      tefConfirmacaoLiberada?: boolean;
      suprimirNfceComercial?: boolean;
      ambienteMotor?: "producao" | "homologacao";
      motorComprovado?: boolean;
    }
  | {
      ok: false;
      erro: string;
      codigo?:
        | "RECURSO_NAO_CONTRATADO"
        | "NAO_AUTENTICADO"
        | "SEM_EMPRESA"
        | "CAIXA_FECHADO"
        | typeof CODIGO_COMPUTADOR
        /** A venda pode ter sido gravada. Repetir só com a mesma chave. */
        | "RESULTADO_INCERTO";
    };

export type OpcoesFinalizacaoVendaPdv = {
  /**
   * PDV web (`finalizarVendaPdv`) e Nova NF-e → Venda nova: true.
   * UltraPDV Mobile (`POST /api/pdv/finalizar`): omitir/false nesta fase.
   * Futuro Caixa mobile: passar true e vincular a venda à sessão.
   */
  exigirCaixaAberto?: boolean;
  /** Já conferida por quem chama (NF-e). Sem ela, vale a assinatura da própria venda. */
  autorizacao?: AutorizacaoOperacao;
};

function uuidValido(
  valor: string
) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    valor
  );
}

function centavosParaDecimal(
  valor: number
) {
  return (
    Math.round(valor) /
    100
  );
}

function adiantar<T>(trabalho: () => PromiseLike<T>): Promise<T> {
  const leitura = Promise.resolve().then(trabalho);
  // A falha é tratada onde o resultado é conferido, não aqui.
  leitura.catch(() => undefined);
  return leitura;
}

export async function executarFinalizacaoVendaPdv(
  input: FinalizarVendaPdvInput,
  opcoes?: OpcoesFinalizacaoVendaPdv
): Promise<FinalizarVendaPdvResultado> {
  // Depois que a gravação começa, uma falha de rede não diz se a venda existe.
  let gravacaoIniciada = false;
  const relogio = criarCronometroFinalizacao(
    lerCorrelacaoFinalizacao(input.correlacao) ?? input.idempotencyKey
  );
  let medicaoOk = false;
  try {
    const supabase =
      await relogio.medir("supabase_cliente", "supabase", () => createClient());

    const {
      data: claimsData,
      error: authError,
    } =
      await relogio.medir("supabase_autenticacao", "supabase", () =>
        obterClaimsSessao(supabase)
      );

    if (
      authError ||
      !claimsData?.claims?.sub
    ) {
      return {
        ok: false,
        erro: "Não autenticado.",
        codigo: "NAO_AUTENTICADO",
      };
    }

    const { data: vinculo } =
      await relogio.medir("supabase_vinculo", "supabase", () =>
        supabase
          .from("usuarios_empresas")
          .select("empresa_id")
          .eq("usuario_id", String(claimsData.claims.sub))
          .eq("principal", true)
          .eq("ativo", true)
          .maybeSingle()
      );

    if (!vinculo) {
      return {
        ok: false,
        erro:
          "Nenhuma empresa ativa encontrada. Conclua o acesso no UltraPDV web.",
        codigo: "SEM_EMPRESA",
      };
    }

    const empresaId = String(vinculo.empresa_id);

    // As leituras independentes partem juntas e são conferidas na mesma ordem
    // de antes. Nada é gravado até todas passarem.
    const leituraOperacional = adiantar(() =>
      relogio.medir("supabase_permissao", "supabase", () =>
        exigirEmpresaOperacional(empresaId)
      )
    );
    const leituraOperacao = adiantar(() =>
      relogio.medir("supabase_permissao", "supabase", () =>
        exigirOperacaoPdv({
          empresaId,
          acao: "finalizar_venda",
          origem: "finalizarVendaPdv",
        })
      )
    );
    const leituraDesconto =
      input.descontoCentavos > 0
        ? adiantar(() =>
            relogio.medir("supabase_permissao", "supabase", () =>
              exigirPermissao({ modulo: "pdv", acao: "aplicar_desconto" })
            )
          )
        : null;

    if (
      !uuidValido(
        input.idempotencyKey
      )
    ) {
      return {
        ok: false,
        erro:
          "Chave de idempotência inválida.",
      };
    }

    const { assinatura, ...dadosAssinados } = input;
    const autorizacao =
      opcoes?.autorizacao ??
      (await autorizarOperacao({
        claims: claimsData.claims,
        empresaId,
        tipo: "venda",
        alvo: input.idempotencyKey,
        dados: dadosAssinados,
        assinatura,
      }));
    if (!autorizacao.ok) {
      return autorizacao;
    }

    if (
      input.clienteId &&
      !uuidValido(
        input.clienteId
      )
    ) {
      return {
        ok: false,
        erro:
          "Cliente inválido.",
      };
    }

    if (
      !Number.isInteger(
        input.descontoCentavos
      ) ||
      input.descontoCentavos < 0
    ) {
      return {
        ok: false,
        erro:
          "Desconto inválido.",
      };
    }

    const freteCentavos = input.freteCentavos ?? 0;
    const acrescimoCentavos = input.acrescimoCentavos ?? 0;
    if (!Number.isInteger(freteCentavos) || freteCentavos < 0) {
      return { ok: false, erro: "Frete inválido." };
    }
    if (!Number.isInteger(acrescimoCentavos) || acrescimoCentavos < 0) {
      return { ok: false, erro: "Acréscimo inválido." };
    }

    if (
      !Number.isInteger(
        input.trocoCentavos
      ) ||
      input.trocoCentavos < 0
    ) {
      return {
        ok: false,
        erro:
          "Troco inválido.",
      };
    }

    if (
      !Array.isArray(
        input.itens
      ) ||
      input.itens.length === 0
    ) {
      return {
        ok: false,
        erro:
          "Adicione ao menos um produto.",
      };
    }

    if (
      !Array.isArray(
        input.pagamentos
      ) ||
      input.pagamentos.length === 0
    ) {
      return {
        ok: false,
        erro:
          "Informe o pagamento.",
      };
    }

    const itens =
      input.itens.map(
        (item) => {
          if (origemItemPdv(item.origem) === ORIGEM_ITEM_AVULSO) {
            const descricao = String(item.descricao ?? "").trim();
            const quantidade = Number(item.quantidade);
            const valorUnitarioCentavos = Math.round(
              Number(item.valorUnitarioCentavos ?? 0)
            );
            if (
              !descricao ||
              !Number.isFinite(quantidade) ||
              quantidade <= 0 ||
              !Number.isInteger(valorUnitarioCentavos) ||
              valorUnitarioCentavos <= 0
            ) {
              throw new Error("Item da venda inválido.");
            }

            return {
              origem: ORIGEM_ITEM_AVULSO,
              descricao,
              quantidade,
              valor_unitario: centavosParaDecimal(valorUnitarioCentavos),
              desconto: 0,
              acrescimo: 0,
            };
          }

          if (
            !uuidValido(
              String(item.produtoId ?? "")
            ) ||
            !Number.isInteger(
              item.quantidade
            ) ||
            item.quantidade <= 0
          ) {
            throw new Error(
              "Item da venda inválido."
            );
          }

          // NÃO enviamos valor_unitario para produto cadastrado.
          // O banco usa produtos.preco_venda.
          return {
            origem: "produto",
            produto_id:
              item.produtoId,
            quantidade:
              item.quantidade,
            desconto: 0,
            acrescimo: 0,
          };
        }
      );

    const pagamentos =
      input.pagamentos.map(
        (pagamento) => {
          if (
            !uuidValido(
              pagamento.formaPagamentoId
            ) ||
            !Number.isInteger(
              pagamento.valorCentavos
            ) ||
            pagamento.valorCentavos <=
              0
          ) {
            throw new Error(
              "Pagamento inválido."
            );
          }

          if (
            pagamento.pixLocalRecebimentoId &&
            !uuidValido(pagamento.pixLocalRecebimentoId)
          ) {
            throw new Error("Recebimento PIX Local inválido.");
          }

          if (
            pagamento.tefOperacaoId &&
            !uuidValido(pagamento.tefOperacaoId)
          ) {
            throw new Error("Operação TEF inválida.");
          }

          if (pagamento.tefOperacaoId && pagamento.pixLocalRecebimentoId) {
            throw new Error("Um pagamento não pode ser PIX e TEF ao mesmo tempo.");
          }

          return {
            forma_pagamento_id:
              pagamento.formaPagamentoId,
            valor:
              centavosParaDecimal(
                pagamento.valorCentavos
              ),
            quantidade_parcelas:
              1,
            indicador_pagamento:
              "0",
            ...(pagamento.pixLocalRecebimentoId
              ? {
                  pix_local_recebimento_id:
                    pagamento.pixLocalRecebimentoId,
                }
              : {}),
          };
        }
      );

    const idsFormas = Array.from(
      new Set(input.pagamentos.map((item) => item.formaPagamentoId))
    );
    const leituraFormas = adiantar(() =>
      relogio.medir("supabase_formas", "supabase", () =>
        supabase
          .from("formas_pagamento")
          .select("id, permite_fiado")
          .eq("empresa_id", empresaId)
          .in("id", idsFormas)
      )
    );
    const leituraFiado = adiantar(async () => {
      const { data } = await leituraFormas;
      if (data?.some((forma) => forma.permite_fiado)) {
        await relogio.medir("supabase_permissao", "supabase", () =>
          exigirPermissao({ modulo: "pdv", acao: "usar_fiado" })
        );
      }
    });
    const leituraTeto = adiantar(() =>
      relogio.medir("supabase_teto", "supabase", () =>
        avaliarTetoPagamentosNoServidor({
          supabase,
          empresaId,
          itens: input.itens.map((item) => ({
            produtoId: item.produtoId,
            origem: item.origem,
            quantidade: item.quantidade,
            precoUnitarioCentavos: item.valorUnitarioCentavos,
          })),
          descontoCentavos: input.descontoCentavos,
          freteCentavos,
          acrescimoCentavos,
          pagamentos: input.pagamentos,
        })
      )
    );
    const leituraPix = adiantar(() =>
      relogio.medir("supabase_pix", "supabase", () =>
        validarPixNaFinalizacaoComercial({
          supabase,
          empresaId,
          pagamentos: input.pagamentos,
        })
      )
    );
    const validarTef = () =>
      relogio.medir("supabase_tef", "supabase", () =>
        validarTefNaFinalizacao({
          supabase,
          empresaId,
          usuarioId: String(claimsData.claims.sub),
          pagamentos: input.pagamentos,
          motorOrigem: input.motorOrigem,
          ambienteCobranca: input.ambienteCobranca,
        })
      );
    // Com cobrança TEF, a comprovação consulta o motor e só parte depois das
    // permissões. Sem cobrança, ela só lê a configuração da empresa.
    const leituraTefSemCobranca = input.pagamentos.some(
      (pagamento) => pagamento.motorChave || pagamento.tefOperacaoId
    )
      ? null
      : adiantar(validarTef);
    const leituraEstoque = adiantar(() =>
      relogio.medir("supabase_estoque", "supabase", () =>
        validarEstoqueNaFinalizacaoPdv({
          supabase,
          empresaId,
          itens: input.itens,
        })
      )
    );
    const fluxoExigeCaixa = opcoes?.exigirCaixaAberto === true;
    const leituraControleCaixa = fluxoExigeCaixa
      ? adiantar(() =>
          relogio.medir("supabase_caixa", "supabase", () =>
            controleCaixaAtivo(supabase, empresaId)
          )
        )
      : null;
    const leituraCaixaAberto = fluxoExigeCaixa
      ? adiantar(() =>
          relogio.medir("supabase_caixa", "supabase", () =>
            buscarCaixaAbertoEmpresa(supabase, empresaId, { semAviso: true })
          )
        )
      : null;

    // Só é lida se uma conferência recusar: a chave pode já ter gravado a venda
    // numa tentativa cuja resposta não chegou ao caixa.
    let vendaDaChave: string | null = null;
    const vendaJaGravada = async () => {
      vendaDaChave ??= await buscarVendaRegistradaPelaChave({
        empresaId,
        idempotencyKey: input.idempotencyKey,
      });
      return vendaDaChave;
    };

    try {
      await leituraOperacional;
    } catch (error) {
      if (error instanceof ErroAssinaturaRestrita) {
        return { ok: false, erro: error.message };
      }
      throw error;
    }

    try {
      await leituraOperacao;
    } catch (error) {
      const negacao = resultadoNegacaoPdv(error);
      if (negacao) {
        return negacao;
      }
      throw error;
    }

    if (leituraDesconto) {
      try {
        await leituraDesconto;
      } catch (error) {
        if (error instanceof ErroPermissao) {
          return { ok: false, erro: error.message };
        }
        throw error;
      }
    }

    try {
      await leituraFiado;
    } catch (error) {
      if (error instanceof ErroPermissao) {
        return { ok: false, erro: error.message };
      }
      throw error;
    }

    let pedidoJaConvertidoNestaVenda = false;
    if (
      input.catalogoPedidoId &&
      uuidValido(input.catalogoPedidoId)
    ) {
      const { data: pedidoOrigem } =
        await relogio.medir("supabase_pedido", "supabase", () =>
          supabase
          .from("catalogo_pedidos")
          .select("id, status, venda_id")
          .eq(
            "empresa_id",
            vinculo.empresa_id
          )
          .eq(
            "id",
            input.catalogoPedidoId
          )
          .maybeSingle()
        );

      if (!pedidoOrigem) {
        return {
          ok: false,
          erro:
            "Pedido online não encontrado.",
        };
      }

      if (
        pedidoOrigem.venda_id ||
        pedidoOrigem.status ===
          "CONVERTIDO"
      ) {
        const gravada = await vendaJaGravada();
        pedidoJaConvertidoNestaVenda =
          gravada !== null && String(pedidoOrigem.venda_id ?? "") === gravada;
        if (!pedidoJaConvertidoNestaVenda) {
          return {
            ok: false,
            erro:
              "Este pedido já foi convertido em outra venda.",
          };
        }
      }

      if (
        pedidoOrigem.status ===
        "CANCELADO"
      ) {
        return {
          ok: false,
          erro:
            "Este pedido foi cancelado.",
        };
      }
    }

    const teto = await leituraTeto;

    if (!teto.ok) {
      return {
        ok: false,
        erro: teto.erro,
      };
    }

    const pixModo = await leituraPix;

    if (!pixModo.ok) {
      return {
        ok: false,
        erro: pixModo.erro,
      };
    }

    const tef = await (leituraTefSemCobranca ?? validarTef());

    if (!tef.ok) {
      return {
        ok: false,
        erro: tef.erro,
      };
    }

    if ("vendaJaRegistradaId" in tef && tef.vendaJaRegistradaId) {
      const { data: existente } = await supabase
        .from("vendas")
        .select("id, numero, valor_total, empresa_id")
        .eq("empresa_id", vinculo.empresa_id)
        .eq("id", tef.vendaJaRegistradaId)
        .maybeSingle();
      if (!existente || !registroPertenceAEmpresaAtiva(existente, vinculo.empresa_id)) {
        return {
          ok: false,
          erro: "Este pagamento confirmado já está vinculado a uma venda. Ele não pode ser usado em outra venda. Nenhuma nova cobrança foi iniciada.",
        };
      }
      if ("motorComprovado" in tef && tef.motorComprovado === true && input.motorOrigem) {
        const ambienteMotor = "ambienteMotor" in tef && tef.ambienteMotor === "producao" ? 0 : 1;
        for (const pagamento of input.pagamentos) {
          if (!pagamento.motorChave) continue;
          await vincularJournalNaVenda({
            origem: input.motorOrigem,
            empresaId: String(vinculo.empresa_id),
            chave: pagamento.motorChave,
            vendaId: String(existente.id),
            valorCentavos: pagamento.valorCentavos,
            ambiente: ambienteMotor,
          }).catch(() => false);
        }
      }
      const fiscaisJaRegistrados = "fiscaisMotor" in tef && Array.isArray(tef.fiscaisMotor) ? tef.fiscaisMotor : [];
      if (fiscaisJaRegistrados.length > 0) {
        await gravarFiscalMotorNaVenda({
          empresaId: String(vinculo.empresa_id),
          vendaId: String(existente.id),
          itens: fiscaisJaRegistrados,
        }).catch(() => undefined);
      }
      return {
        ok: true,
        vendaId: String(existente.id),
        numero: Number(existente.numero),
        valorTotalCentavos: Math.round(Number(existente.valor_total ?? 0) * 100),
        suprimirNfceComercial: "suprimirNfceComercial" in tef && tef.suprimirNfceComercial === true,
        ...("ambienteMotor" in tef && (tef.ambienteMotor === "producao" || tef.ambienteMotor === "homologacao")
          ? { ambienteMotor: tef.ambienteMotor }
          : {}),
      };
    }

    for (const ajuste of tef.ajustes) {
      const linha = pagamentos[ajuste.indice] as { forma_pagamento_id?: string } | undefined;
      if (linha) {
        linha.forma_pagamento_id = ajuste.formaPagamentoId;
      }
      const origem = input.pagamentos[ajuste.indice];
      if (origem) {
        origem.formaPagamentoId = ajuste.formaPagamentoId;
      }
    }

    if (tef.operacaoIds.length > 0) {
      try {
        await relogio.medir("supabase_reserva_tef", "supabase", () =>
          reservarOperacoesTefParaVenda({
          empresaId: String(vinculo.empresa_id),
          usuarioId: String(claimsData.claims.sub),
          idempotencyKey: input.idempotencyKey,
          operacaoIds: tef.operacaoIds,
        })
        );
      } catch (error) {
        return {
          ok: false,
          erro: error instanceof ErroTef ? error.message : "Não foi possível reservar o TEF.",
        };
      }
      try {
        const fiscais = await relogio.medir("supabase_dados_fiscais_tef", "supabase", () =>
          listarDadosFiscaisTefPorIds(
          String(vinculo.empresa_id),
          tef.operacaoIds
        )
        );
        input.pagamentos.forEach((origem, indice) => {
          const fiscal = fiscais.find((item) => item.id === origem.tefOperacaoId);
          const linha = pagamentos[indice] as {
            autorizacao?: string;
            bandeira?: string;
          };
          if (!fiscal || !linha) {
            return;
          }
          if (fiscal.autorizacao) {
            linha.autorizacao = fiscal.autorizacao;
          }
          if (fiscal.bandeiraNome) {
            linha.bandeira = fiscal.bandeiraNome;
          }
        });
      } catch {
        // A venda segue. A NFC-e bloqueia se a credenciadora ou a bandeira não estiverem gravadas.
      }
    }

    if ("fiscaisMotor" in tef && Array.isArray(tef.fiscaisMotor)) {
      for (const fiscal of tef.fiscaisMotor) {
        const indice = input.pagamentos.findIndex((pagamento) => pagamento.motorChave === fiscal.chave);
        const linha = pagamentos[indice] as { autorizacao?: string; bandeira?: string } | undefined;
        if (!linha) {
          continue;
        }
        if (fiscal.fiscal.autorizacao) {
          linha.autorizacao = fiscal.fiscal.autorizacao;
        }
        if (fiscal.fiscal.bandeiraNome) {
          linha.bandeira = fiscal.fiscal.bandeiraNome;
        }
      }
    }

    const controleAtivo = leituraControleCaixa ? await leituraControleCaixa : false;
    const usarLivroCaixa = deveUsarLivroCaixa({
      controleAtivo,
      fluxoExigeCaixa,
    });

    const estoque = await leituraEstoque;
    if (!estoque.ok && !(await vendaJaGravada())) {
      return {
        ok: false,
        erro: estoque.erro,
      };
    }

    if (usarLivroCaixa) {
      const caixaAberto = await leituraCaixaAberto;
      if (!caixaAberto && !(await vendaJaGravada())) {
        return {
          ok: false,
          erro: MENSAGEM_CAIXA_FECHADO_FINALIZAR,
          codigo: "CAIXA_FECHADO",
        };
      }
    }

    let documentoCliente: string | null = null;
    if (input.usarDocumentoClienteNaNota) {
      if (!input.clienteId) {
        return {
          ok: false,
          erro: MENSAGEM_CLIENTE_DOCUMENTO_EXIGE_CLIENTE,
        };
      }

      const { data: clienteDocumento } = await relogio.medir(
        "supabase_cliente_documento",
        "supabase",
        () =>
          supabase
            .from("clientes")
            .select("id, empresa_id, cpf_cnpj")
            .eq("empresa_id", vinculo.empresa_id)
            .eq("id", input.clienteId)
            .maybeSingle()
      );

      if (
        !clienteDocumento ||
        !registroPertenceAEmpresaAtiva(clienteDocumento, vinculo.empresa_id)
      ) {
        return {
          ok: false,
          erro: MENSAGEM_CLIENTE_DOCUMENTO_EXIGE_CLIENTE,
        };
      }

      documentoCliente = clienteDocumento.cpf_cnpj ?? null;
    }

    const documentoFiscal = resolverDocumentoDestinatarioPdv({
      cpfNaNota: input.usarDocumentoClienteNaNota ? null : input.cpfNaNota,
      usarDocumentoClienteNaNota: Boolean(input.usarDocumentoClienteNaNota),
      documentoCliente,
    });

    if (!documentoFiscal.ok) {
      return { ok: false, erro: documentoFiscal.erro };
    }

    // PDV web e Nova NF-e → Venda nova: exigirCaixaAberto true.
    // Só usa o livro se o controle da empresa estiver ativo.
    // Mobile omite a flag e permanece em rpc_finalizar_venda.
    // A venda que a chave já gravou lançou no caixa na mesma transação: a
    // repetição só a devolve e não depende de o caixa continuar aberto.
    const rpcFinalizacao = usarLivroCaixa && !vendaDaChave
      ? "rpc_finalizar_venda_com_caixa"
      : "rpc_finalizar_venda";

    gravacaoIniciada = true;
    const {
      data,
      error,
    } = await relogio.medir(
      "supabase_rpc_finalizar",
      "supabase",
      () =>
        rpcServidor(
      String(claimsData.claims.sub),
      rpcFinalizacao,
      {
        p_empresa_id:
          vinculo.empresa_id,
        p_idempotency_key:
          input.idempotencyKey,
        p_cliente_id:
          input.clienteId,
        p_tipo_venda:
          "balcao",
        p_modelo_fiscal_intencao:
          null,
        p_desconto:
          centavosParaDecimal(
            input.descontoCentavos
          ),
        p_acrescimo: centavosParaDecimal(acrescimoCentavos),
        p_frete: centavosParaDecimal(freteCentavos),
        p_troco:
          centavosParaDecimal(
            teto.trocoCentavos
          ),
        p_observacao:
          input.observacao?.trim() ||
          null,
        p_itens: itens,
        p_pagamentos:
          pagamentos,
      },
      autorizacao.cabecalhos
        ),
      {
        rpc:
          rpcFinalizacao === "rpc_finalizar_venda_com_caixa"
            ? "rpc_finalizar_venda_com_caixa"
            : "rpc_finalizar_venda",
      }
    );

    if (error) {
      console.error(
        "ERRO RPC FINALIZAR VENDA:",
        error
      );

      // Recusa do banco traz código e desfaz a transação inteira. Sem código, a
      // resposta se perdeu no caminho e a venda pode ter sido gravada.
      if (!error.code) {
        return {
          ok: false,
          erro: MENSAGEM_VENDA_SEM_CONFIRMACAO,
          codigo: "RESULTADO_INCERTO",
        };
      }

      return {
        ok: false,
        erro: mensagemErroFinalizacaoPublica(
          error.message ||
            "Não foi possível finalizar a venda."
        ),
        codigo: recusaDoComputador(error),
      };
    }

    const registro =
      Array.isArray(data)
        ? data[0]
        : data;

    if (
      !registro?.venda_id ||
      registro.numero === null ||
      registro.numero === undefined
    ) {
      return {
        ok: false,
        erro:
          "A venda foi processada, mas o retorno ficou incompleto.",
        codigo: "RESULTADO_INCERTO",
      };
    }

    const { data: vendaSnapshot } = await relogio.medir(
      "supabase_snapshot",
      "supabase",
      () =>
        supabase
          .from("vendas")
          .select("id, empresa_id, snapshot_fiscal")
          .eq("empresa_id", vinculo.empresa_id)
          .eq("id", registro.venda_id)
          .maybeSingle()
    );

    if (
      vendaSnapshot &&
      registroPertenceAEmpresaAtiva(vendaSnapshot, vinculo.empresa_id)
    ) {
      const snapAtual = lerSnapshotDestinatarioFiscal(
        vendaSnapshot.snapshot_fiscal
      );
      if (!snapAtual.documentoDefinido) {
        const patchDestinatario = snapshotDestinatarioParaPersistir({
          consumidorFinal: true,
          origem: origemSnapshotAInicializar({ origemVenda: "pdv" }),
          indicadorIe: "9",
          documento: documentoFiscal.documento
            ? {
                numero: documentoFiscal.documento.numero,
                tipo: documentoFiscal.documento.tipo,
                origem: documentoFiscal.documento.origem,
              }
            : null,
        });
        const { error: snapErro } = await relogio.medir("supabase_snapshot", "supabase", () =>
          createAdminClient()
          .from("vendas")
          .update({
            snapshot_fiscal: mesclarSnapshotOperacao(
              vendaSnapshot.snapshot_fiscal,
              patchDestinatario
            ),
          })
          .eq("empresa_id", vinculo.empresa_id)
          .eq("id", registro.venda_id)
        );

        if (snapErro) {
          return {
            ok: false,
            erro:
              "A venda foi registrada, mas não foi possível gravar o destinatário fiscal.",
            codigo: "RESULTADO_INCERTO",
          };
        }
      }
    }

    if (
      input.catalogoPedidoId &&
      uuidValido(input.catalogoPedidoId) &&
      !pedidoJaConvertidoNestaVenda
    ) {
      const agora = new Date().toISOString();
      const usuarioId = String(claimsData.claims.sub);

      const primeiraTentativa = await supabase
        .from("catalogo_pedidos")
        .update({
          status: "CONVERTIDO",
          venda_id: registro.venda_id,
          convertido_em: agora,
          convertido_por: usuarioId,
          updated_at: agora,
        })
        .eq("empresa_id", vinculo.empresa_id)
        .eq("id", input.catalogoPedidoId)
        .is("venda_id", null)
        .in("status", ["NOVO", "EM_ATENDIMENTO", "ACEITO"])
        .select("id")
        .maybeSingle();

      let vinculado = primeiraTentativa.data;
      if (primeiraTentativa.error) {
        const fallback = await supabase
          .from("catalogo_pedidos")
          .update({
            status: "CONVERTIDO",
            venda_id: registro.venda_id,
            updated_at: agora,
          })
          .eq("empresa_id", vinculo.empresa_id)
          .eq("id", input.catalogoPedidoId)
          .is("venda_id", null)
          .in("status", ["NOVO", "EM_ATENDIMENTO", "ACEITO"])
          .select("id")
          .maybeSingle();

        vinculado = fallback.data;
      }

      if (!vinculado) {
        console.error(
          "VENDA CRIADA SEM VINCULO AO PEDIDO ONLINE:",
          input.catalogoPedidoId,
          registro.venda_id
        );
      }
    }

    const fiscaisMotor = "fiscaisMotor" in tef && Array.isArray(tef.fiscaisMotor) ? tef.fiscaisMotor : [];
    if (fiscaisMotor.length > 0) {
      await gravarFiscalMotorNaVenda({
        empresaId: String(vinculo.empresa_id),
        vendaId: String(registro.venda_id),
        itens: fiscaisMotor,
      }).catch(() => undefined);
    }

    if ("motorComprovado" in tef && tef.motorComprovado === true && input.motorOrigem) {
      const ambienteMotor = "ambienteMotor" in tef && tef.ambienteMotor === "producao" ? 0 : 1;
      for (const pagamento of input.pagamentos) {
        if (!pagamento.motorChave) continue;
        await vincularJournalNaVenda({
          origem: input.motorOrigem,
          empresaId: String(vinculo.empresa_id),
          chave: pagamento.motorChave,
          vendaId: String(registro.venda_id),
          valorCentavos: pagamento.valorCentavos,
          ambiente: ambienteMotor,
        }).catch(() => false);
      }
    }

    const vinculoTef = await relogio.medir("supabase_vinculo_tef", "supabase", () =>
      vincularTefNaVenda({
      empresaId: String(vinculo.empresa_id),
      vendaId: String(registro.venda_id),
      usuarioId: String(claimsData.claims.sub),
      operacaoIds: tef.operacaoIds,
      segredos: tef.segredos,
    })
    );

    relogio.definirVenda(String(registro.venda_id));
    medicaoOk = true;

    return {
      ok: true,
      vendaId:
        String(
          registro.venda_id
        ),
      numero:
        Number(
          registro.numero
        ),
      valorTotalCentavos:
        Math.round(
          Number(
            registro.valor_total ??
              0
          ) * 100
        ),
      tefConfirmacaoLiberada:
        tef.operacaoIds.length === 0
          ? undefined
          : vinculoTef.confirmacaoLiberada,
      suprimirNfceComercial:
        "suprimirNfceComercial" in tef && tef.suprimirNfceComercial === true,
      ...("ambienteMotor" in tef && (tef.ambienteMotor === "producao" || tef.ambienteMotor === "homologacao")
        ? { ambienteMotor: tef.ambienteMotor }
        : {}),
    };
  } catch (error) {
    console.error(
      "ERRO FINALIZAR VENDA PDV:",
      error
    );

    if (gravacaoIniciada) {
      return {
        ok: false,
        erro: MENSAGEM_VENDA_SEM_CONFIRMACAO,
        codigo: "RESULTADO_INCERTO",
      };
    }

    return {
      ok: false,
      erro: mensagemErroFinalizacaoPublica(error),
    };
  } finally {
    relogio.publicarResumo(medicaoOk);
  }
}

async function bancoRegistraPixMaquininha(supabase: Awaited<ReturnType<typeof createClient>>) {
  // Só responde true se a função da migration existir. Qualquer erro mantém
  // o bloqueio: na dúvida, não cobra.
  const { data, error } = await supabase.rpc("forma_pagamento_eh_pix_maquininha", {
    p_codigo: "PIX_MAQUININHA",
    p_tipo: "pix",
    p_nome: "PIX Maquininha",
    p_permite_fiado: false,
  });
  return !error && data === true;
}

export async function validarVendaPdvAntesDaCobranca(input: {
  descontoCentavos: number;
  itens: FinalizarVendaPdvInput["itens"];
  pagamentos: Array<{ formaPagamentoId: string; valorCentavos: number }>;
}): Promise<{ ok: true } | { ok: false; erro: string }> {
  const supabase = await createClient();
  const { data: claimsData, error: authError } = await obterClaimsSessao(supabase);
  if (authError || !claimsData?.claims?.sub) {
    return { ok: false, erro: "Não autenticado." };
  }

  const { data: vinculo } = await supabase
    .from("usuarios_empresas")
    .select("empresa_id")
    .eq("usuario_id", String(claimsData.claims.sub))
    .eq("principal", true)
    .eq("ativo", true)
    .maybeSingle();

  if (!vinculo?.empresa_id) {
    return { ok: false, erro: "Nenhuma empresa ativa encontrada." };
  }

  const empresaId = String(vinculo.empresa_id);
  const [teto, estoque, formas] = await Promise.all([
    avaliarTetoPagamentosNoServidor({
      supabase,
      empresaId,
      itens: input.itens.map((item) => ({
        produtoId: item.produtoId,
        origem: item.origem,
        quantidade: item.quantidade,
        precoUnitarioCentavos: item.valorUnitarioCentavos,
      })),
      descontoCentavos: input.descontoCentavos,
      pagamentos: input.pagamentos,
    }),
    validarEstoqueNaFinalizacaoPdv({
      supabase,
      empresaId,
      itens: input.itens,
    }),
    supabase
      .from("formas_pagamento")
      .select("id, codigo, nome, tipo, codigo_fiscal, permite_fiado")
      .eq("empresa_id", empresaId)
      .in("id", [
        ...new Set(input.pagamentos.map((pagamento) => pagamento.formaPagamentoId)),
      ]),
  ]);
  if (!teto.ok) {
    return { ok: false, erro: teto.erro };
  }
  if (!estoque.ok) {
    return estoque;
  }
  if (formas.error) {
    return { ok: false, erro: "Não foi possível validar as formas de pagamento." };
  }
  // Sem a migration 20261218120000 o banco só aceita PIX com recebimento do
  // próprio sistema: o da maquininha seria cobrado e a venda, recusada. Por
  // isso, enquanto ela não existir no banco, a recusa vem antes da cobrança.
  if (
    (formas.data ?? []).some((forma) => ehPixMaquininha(forma)) &&
    !(await bancoRegistraPixMaquininha(supabase))
  ) {
    return { ok: false, erro: MENSAGEM_PIX_MAQUININHA_SEM_REGISTRO };
  }

  // Pré-validação fiscal: com NFC-e automática, erro impeditivo bloqueia a
  // cobrança (o operador não ignora). Não toca no motor TEF.
  const fiscal = await preValidarCarrinhoPdvNoServidor(
    supabase,
    empresaId,
    normalizarItensPreValidacao(input.itens)
  );
  if (!fiscal.ok) {
    return {
      ok: false,
      erro: "erro" in fiscal ? fiscal.erro : mensagemBloqueioFiscalCobranca(fiscal.impeditivos),
    };
  }

  return estoque;
}

export async function finalizarVendaPdv(
  input: FinalizarVendaPdvInput
): Promise<FinalizarVendaPdvResultado> {
  const resultado = await executarFinalizacaoVendaPdv(input, {
    exigirCaixaAberto: true,
  });

  if (!resultado.ok && resultado.codigo === "NAO_AUTENTICADO") {
    redirect("/login");
  }

  if (!resultado.ok && resultado.codigo === "SEM_EMPRESA") {
    redirect("/onboarding");
  }

  // Sem revalidatePath: ele faria o Next renderizar a tela do PDV inteira antes
  // de responder ao operador. O Caixa é dinâmico e lê o banco a cada abertura, e
  // o PDV atualiza estoque e saldo em segundo plano (/api/pdv/catalogo).
  return resultado;
}
