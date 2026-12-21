"use client";

import Link from "next/link";
import { unstable_rethrow, useRouter } from "next/navigation";
import { flushSync } from "react-dom";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type CSSProperties,
} from "react";
import {
  Banknote,
  ChevronDown,
  CreditCard,
  LogOut,
  MoreHorizontal,
  Package,
  Plus,
  Search,
  Settings,
  Smartphone,
  UserRound,
  X,
} from "lucide-react";

import { renderizarQrBrCode } from "@/lib/pagamentos/pix/brcode/qr";
import { validarVendaPdvAntesDaCobranca } from "../../app/pdv/actions";
import { conferirComputadorAntesDeCobrar } from "@/lib/terminais/navegador";
import { CODIGO_COMPUTADOR } from "@/lib/terminais/operacao";
import { enviarVendaPdv } from "@/lib/terminais/operacoes-tela";
import { PdvCaixaFechado } from "@/components/pdv/pdv-caixa-fechado";
import { PdvConsumidorNota } from "@/components/pdv/pdv-consumidor-nota";
import { CampoValor } from "@/components/ui/campo-valor";
import {
  alternarFiadoPdv,
  liberarFormaUnicaPdv,
  liberarPreenchimentoPdv,
  aplicarDigitoMonetarioPdv,
  aplicarValorFormaPdv,
  atalhoCampoPagamentoPdv,
  escolherFormaDinheiroPdv,
  formaAposNavegacaoPdv,
  ordenarFormasCheckoutPdv,
  pagamentosAberturaPdv,
  preencherRestanteAoSelecionarPdv,
  sincronizarDinheiroResidualPdv,
} from "@/lib/pdv/distribuicao-pagamento-pdv";
import { CaixaAvisoReabertoFaixa } from "@/components/caixa/caixa-aviso-reaberto";
import type { CaixaAvisoReaberto } from "@/lib/caixa/tipos";
import {
  autorizarUsoConectorImpressaoAction,
  buscarConfiguracoesImpressaoAction,
} from "@/app/configuracoes/impressao/actions";
import { criarAutorizacaoConector } from "@/lib/impressao/autorizacao-conector";
import { preValidarTributacaoPdvAction } from "@/app/pdv/tributacao-actions";
import { obterDispositivoId } from "@/lib/impressao/dispositivo";
import { executarDestinoImpressao, imprimirPdfNoUltraPdvConector } from "@/lib/impressao/executar-cliente";
import { gerarPdfSimples } from "@/lib/impressao/pdf-simples";
import {
  configDoTipo,
  decidirDocumentoImpressao,
} from "@/lib/impressao/regras";
import type {
  ConfiguracaoImpressao,
  DestinoImpressaoAutomatica,
} from "@/lib/impressao/tipos";
import {
  chamarEmissaoNfceVenda,
  type ResultadoEmissaoNfceVenda,
} from "@/lib/fiscal/nfce/chamar-emissao-nfce-venda";
import { resolverAcoesPosVendaPdv } from "@/lib/pdv/acoes-pos-venda";
import {
  baixarEstoqueLocal,
  decidirEncerramentoPosVenda,
  decidirEnterPagamento,
  decidirTeclaResumoVenda,
  estadoDaImpressao,
  registrarPendenciaPosVenda,
  sugestoesDinheiroPdv,
  type EstadoFiscalVenda,
  type EstadoImpressaoVenda,
  type PendenciaPosVenda,
} from "@/lib/pdv/encerramento-pos-venda";
import { MENSAGEM_VENDA_VERIFICAR_PDV } from "@/lib/pdv/mensagem-erro-publica";
import {
  MENSAGEM_PAGAMENTOS_ULTRAPASSAM,
  avaliarPagamentosPdv,
  saldoRestanteParaParcela,
} from "@/lib/pdv/pagamentos-teto";
import {
  MENSAGEM_CONFIGURE_PIX,
  escolherFormaPixComercial,
  rotuloFormaCheckout,
} from "@/lib/pdv/formas-pagamento-checkout";
import { nomeProvedorPix } from "@/lib/pagamentos/pix/provedores-geranet";
import type { PedidoPdvInicial } from "@/lib/catalogo/tipos";
import { useTemPermissao } from "@/lib/permissoes/contexto-ui";
import { useRecursoLiberado } from "@/lib/plataforma/entitlements/contexto-ui";
import {
  cpfValido,
  MENSAGEM_CPF_INVALIDO,
  somenteDigitosDocumento,
} from "@/lib/fiscal/destinatario/documento";
import { MENSAGEM_CONECTOR_NAO_CONTRATADO } from "@/lib/impressao/mensagens";
import {
  decidirQrAposMudancaValorGeranet,
  MENSAGEM_PIX_GERANET_AGUARDANDO,
  MENSAGEM_PIX_GERANET_DESCARTAR,
  MENSAGEM_PIX_GERANET_PAGO_NAO_ALTERA,
} from "@/lib/pagamentos/pix/geranet-regras";
import {
  ehFormaPix,
  mensagemBloqueioPixPendente,
  mensagemPixConfirmadoNaoAltera,
  decidirQrAposMudancaValor,
} from "@/lib/pagamentos/pix/local-regras";
import {
  PixGeranetCheckout,
  type PixGeranetCheckoutState,
} from "./pix-geranet-checkout";
import {
  PixLocalCheckout,
  type PixLocalCheckoutState,
} from "./pix-local-checkout";
import {
  codigoPedidoAmigavel,
  formatarWhatsappExibicao,
  montarObservacaoPedidoPdv,
} from "@/lib/catalogo/regras";
import {
  aoCancelarClienteDoFiado,
  aoMarcarFiado,
  deveResetarPagamentosAposCliente,
  MENSAGEM_FIADO_EXIGE_CLIENTE,
  podeConcluirFiado,
  resetarPagamentosAposClienteFiado,
  type ContextoClientePdv,
} from "@/lib/pdv/fiado-cliente";
import {
  decidirAcaoEscPdv,
  DESTINO_FECHAR_PDV,
} from "@/lib/pdv/atalhos-esc";
import {
  PREFERENCIAS_PDV_PADRAO,
  deveMostrarFotoProduto,
  deveRenderizarLogoCentro,
  estiloTokensPdv,
  preferenciasAposCancelarPreview,
  type PreferenciasPdv,
} from "@/lib/pdv/preferencias";
import {
  MENSAGEM_PRODUTO_CODIGO_NAO_ENCONTRADO,
  decidirAcaoEnterBuscaPdv,
  detectorScannerVazio,
  indiceAposSetaBuscaPdv,
  indiceInicialBuscaPdv,
  pareceLeituraScanner,
  quantidadeAposAdicionarPdv,
  registrarTeclaBusca,
} from "@/lib/pdv/busca-produto";
import { urlPublicaCatalogo } from "@/lib/catalogo/storage";
import { salvarPreferenciasPdvAction } from "@/app/pdv/preferencias-actions";
import {
  ORIGEM_ITEM_AVULSO,
  ORIGEM_ITEM_PRODUTO,
  itemVendaEhAvulso,
} from "@/lib/pdv/item-avulso";
import { PdvPreferenciasModal } from "@/components/pdv/pdv-preferencias-modal";
import { PdvItemAvulsoModal } from "@/components/pdv/pdv-item-avulso-modal";
import { PdvBuscaResultados } from "@/components/pdv/pdv-busca-resultados";
import { avaliarQuantidadeEstoquePdv } from "@/lib/pdv/venda-sem-estoque";
import { descobrirUltraPdvConector } from "@/lib/impressao/descobrir";
import {
  confirmarTefAposVenda,
  desfazerCobrancasTef,
  reenviarProvaLocal,
  type CobrancaTefPronta,
} from "@/lib/pdv/tef/fluxo-cliente";
import {
  mensagemCobrancaNaoConcluida,
  type PoliticaCartaoTef,
} from "@/lib/pdv/tef/cartao-checkout";
import {
  escolherFormaTef,
  ehPixMaquininha,
  modalidadePinpadDaForma,
} from "@/lib/pdv/tef/atalhos-checkout";
import { TefPagamentosSemVenda, type PagamentoParaConcluir } from "@/components/pdv/tef-pagamentos-sem-venda";
import { consultarConfigTef, sincronizarPagamentosTef } from "@/lib/pdv/tef/nuvem/navegador";
import type { RetomadaVenda } from "@/lib/pdv/tef/nuvem/retomada";
import { cobrarPeloMotorCsharp, decidirProximaCobranca, faseDaCaptura, podeRetomarConfirmacao } from "@/lib/pdv/tef/motor-csharp";
import { MENSAGEM_RECUPERANDO, mensagemRecuperacao, recuperacaoLiberouTerminal } from "@/lib/pdv/tef/recuperacao-mensagens";
import { decidirNavegacaoPagamentoTef } from "@/lib/pdv/tef/navegacao-pagamento";
import { classificarAmbienteDaConclusao, decidirEmissaoAposConfirmacao, decidirFalhaFiscalMotor, decidirRetomadaMotor, gravarTentativaMotor, lerTentativaMotor, limparTentativaMotor } from "@/lib/pdv/tef/retomada-motor";
import { cobrancaRealBloqueada } from "@/lib/pdv/tef/motor";
import { contratoOficialAtual } from "@/lib/pdv/tef/contrato-oficial";
import {
  impedeFechamentoPagamento,
  liberacaoConformeDocumentacao,
  type EstadoConclusaoTef,
} from "@/lib/pdv/tef/concluir-venda-tef";
import { exibirTesteFinanceiroHomologacao } from "@/lib/pdv/tef/menu-homologacao-interface";
import { classificarDisponibilidadePdv } from "@/lib/pdv/tef/disponibilidade-pdv";
import {
  permitirReciboComercialNaVendaTef,
  preferenciaComprovantesTefAusente,
  viasAutomaticasTef,
  type PreferenciaComprovantesTef,
} from "@/lib/impressao/comprovantes-tef";
import { executarImpressaoComprovantesTef } from "@/lib/pdv/tef/comprovantes-impressao";
import {
  interpretarConsultaTef,
  type ConsultaTefCheckout,
} from "@/lib/pdv/tef/prontidao-connector";
import { classificarFormaTef } from "@/lib/pdv/tef/regras";
import {
  formaDaModalidadeEfetiva,
  mensagemFormaAusente,
} from "@/lib/pdv/tef/modalidade-efetiva";
import { criarCronometroFinalizacao } from "@/lib/pdv/desempenho/cronometro-finalizacao";
import {
  MENSAGEM_IMPRESSAO_INTERROMPIDA,
  conduzirImpressaoPdv,
  confirmacaoFinanceiraPendente,
  enfileirarImpressaoAutomatica,
  gravarFilaImpressaoPdv,
  iniciarImpressaoSemBloquear,
  lerFilaImpressaoPdv,
  planejarPosVenda,
  recuperarFilaImpressaoPdv,
  solicitarReimpressao,
  type TrabalhoImpressaoPdv,
} from "@/lib/pdv/impressao-fila";
import { executarAberturaGaveta } from "@/lib/caixa/abrir-gaveta-cliente";
import { deveAbrirGavetaAposVenda } from "@/lib/caixa/gaveta";
import {
  MENSAGEM_GAVETA_CAIXA_FECHADO,
  MENSAGEM_GAVETA_VENDA_SEM_ABRIR,
} from "@/lib/caixa/mensagens";

type Produto = {
  id: string;
  codigo: string;
  codigo_barras:
    | string
    | null;
  nome: string;
  unidade_medida: string;
  preco_venda:
    | number
    | string;
  catalogo_imagem_path?:
    | string
    | null;
  estoqueDisponivel?: number;
};

type Cliente = {
  id: string;
  nome: string;
  cpf_cnpj:
    | string
    | null;
  telefone:
    | string
    | null;
  limite_credito:
    | number
    | string;
  saldo_devedor:
    | number
    | string;
  bloqueado: boolean;
};

type FormaPagamento = {
  id: string;
  codigo: string;
  nome: string;
  tipo: string;
  codigo_fiscal:
    | string
    | null;
  permite_troco: boolean;
  permite_fiado: boolean;
  permite_parcelamento: boolean;
  ordem: number;
};

type ItemCarrinho = {
  linhaId: string;
  origem: "produto" | "avulso";
  produtoId: string | null;
  codigo: string;
  nome: string;
  unidadeMedida: string;
  quantidade: number;
  valorUnitarioCentavos: number;
};

type PagamentoDigitado = {
  formaPagamentoId: string;
  valorTexto: string;
};

type PixConfigPdv = {
  modo: "local_manual" | "geranet";
  provedor?: string | null;
} | null;

type Props = {
  empresaNome: string;
  empresaId?: string;
  usuarioNome?: string | null;
  /** Caixa aberto que recebe as vendas deste computador e deste operador. */
  caixaIdentificacao?: { numero: number; terminalNome: string | null } | null;
  logoUrl?: string | null;
  preferenciasIniciais?: PreferenciasPdv;
  permitirVendaSemEstoqueInicial?: boolean;
  permitirItemAvulsoInicial?: boolean;
  produtoFiscalPadraoItemAvulsoIdInicial?: string | null;
  produtos: Produto[];
  clientes: Cliente[];
  formasPagamento: FormaPagamento[];
  pedidoInicial?: PedidoPdvInicial | null;
  pixConfig?: PixConfigPdv;
  pixIntegradoLiberado?: boolean;
  emitirNfceAutomaticoPdv?: boolean;
  ambienteFiscal?: 1 | 2;
  caixaAberto: boolean;
  caixaSessaoAberta?: boolean;
  podeAbrirCaixa: boolean;
  caixaReabertoAviso?: CaixaAvisoReaberto | null;
  abrirGavetaAposVendaDinheiro?: boolean;
};

type ViasTefVenda = {
  viaEstabelecimento: string;
  viaCliente: string;
  rede: string;
  quando: string;
};

/** O que o encerramento automático precisa saber da venda que está na tela. */
type AndamentoPosVenda = {
  vendaId: string;
  imprimirMarcado: boolean;
  bloqueioFinanceiro: boolean;
  comercial: EstadoImpressaoVenda;
  tef: EstadoImpressaoVenda;
  erroTef: string | null;
};

type ResumoVendaConcluida = {
  vendaId: string;
  numero: number;
  totalCentavos: number;
  trocoCentavos: number;
  fiscal: FiscalUltimaVenda | null;
  avisoGaveta?: string | null;
  avisoModalidade?: string | null;
  avisoHomologacao?: string | null;
};

function estadoFiscalDaVenda(fiscal: FiscalUltimaVenda | null): EstadoFiscalVenda {
  if (!fiscal) {
    return "sem_emissao";
  }
  if (fiscal.emitindo) {
    return "emitindo";
  }
  return fiscal.kind === "autorizada" ? "autorizada" : "pendente";
}

type FiscalUltimaVenda = {
  emitindo: boolean;
  kind: ResultadoEmissaoNfceVenda["kind"] | null;
  status: string | null;
  mensagem: string;
  emissaoId: string | null;
  danfeDisponivel: boolean;
};

function paraCentavos(
  valor:
    | number
    | string
) {
  const numero =
    Number(valor);

  if (
    !Number.isFinite(
      numero
    )
  ) {
    return 0;
  }

  return Math.round(
    numero * 100
  );
}

function dinheiroCentavos(
  centavos: number
) {
  return (
    centavos /
    100
  ).toLocaleString(
    "pt-BR",
    {
      style: "currency",
      currency: "BRL",
    }
  );
}

function iconeFormaPagamento(forma: FormaPagamento) {
  const chave = `${forma.tipo} ${forma.codigo} ${forma.nome}`.toLowerCase();

  if (chave.includes("pix")) {
    return Smartphone;
  }

  if (
    chave.includes("cartao") ||
    chave.includes("cartão") ||
    chave.includes("credito") ||
    chave.includes("crédito") ||
    chave.includes("debito") ||
    chave.includes("débito")
  ) {
    return CreditCard;
  }

  return Banknote;
}

function normalizar(
  valor: string
) {
  return valor
    .normalize("NFD")
    .replace(
      /[\u0300-\u036f]/g,
      ""
    )
    .toLowerCase()
    .trim();
}

function textoParaCentavos(
  valor: string
) {
  let texto =
    valor.trim();

  if (!texto) {
    return 0;
  }

  if (
    texto.includes(".") &&
    texto.includes(",")
  ) {
    texto = texto
      .replace(/\./g, "")
      .replace(",", ".");
  } else if (
    texto.includes(",")
  ) {
    texto =
      texto.replace(
        ",",
        "."
      );
  }

  const numero =
    Number(texto);

  if (
    !Number.isFinite(
      numero
    ) ||
    numero < 0
  ) {
    return 0;
  }

  return Math.round(
    numero * 100
  );
}

function centavosParaInput(
  centavos: number
) {
  return (
    centavos /
    100
  ).toLocaleString(
    "pt-BR",
    {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
      useGrouping: false,
    }
  );
}

function documentoCurto(
  documento:
    | string
    | null
) {
  const digitos =
    String(
      documento ?? ""
    ).replace(
      /\D/g,
      ""
    );

  if (
    digitos.length ===
    11
  ) {
    return digitos.replace(
      /(\d{3})(\d{3})(\d{3})(\d{2})/,
      "$1.$2.$3-$4"
    );
  }

  if (
    digitos.length ===
    14
  ) {
    return digitos.replace(
      /(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/,
      "$1.$2.$3/$4-$5"
    );
  }

  return digitos;
}

function modalidadePendenciaTef(pendencia: {
  modalidade?: string;
  modalidadeEfetiva?: string | null;
}) {
  if (pendencia.modalidadeEfetiva === "credito" || pendencia.modalidade === "credito") {
    return "crédito";
  }
  if (pendencia.modalidadeEfetiva === "debito" || pendencia.modalidade === "debito") {
    return "débito";
  }
  return "cartão";
}

function mensagemPendenciasTef(
  pendencias: Array<{
    status?: string;
    modalidade?: string;
    modalidadeEfetiva?: string | null;
    diagnostico?: string;
    rotulo?: string;
    simulacao?: boolean;
    recuperarNoCaixa?: boolean;
  }>
) {
  const linhas = pendencias.map((pendencia) => {
    const modalidade = modalidadePendenciaTef(pendencia);
    if (pendencia.rotulo) {
      return pendencia.simulacao
        ? `${pendencia.rotulo}. TEF ${modalidade}.`
        : `TEF ${modalidade}. ${pendencia.rotulo}.`;
    }
    const situacao =
      pendencia.status === "reconciliacao"
        ? "em conciliação"
        : pendencia.status === "autorizada"
          ? "autorizada"
          : pendencia.status === "vinculada"
            ? "vinculada à venda"
            : pendencia.status || "pendente";
    const diagnostico = pendencia.diagnostico ? ` ${pendencia.diagnostico}` : "";
    return `TEF ${modalidade} ${situacao}.${diagnostico}`;
  });
  const cabeca = pendencias.every((pendencia) => pendencia.recuperarNoCaixa !== true)
    ? "Existe pendência TEF nesta empresa. Nenhuma nova cobrança foi iniciada."
    : "Existe autorização TEF pendente nesta venda. Nenhuma nova cobrança foi iniciada.";
  return `${cabeca}\n${linhas.join("\n")}`;
}

const impressoesEmCursoPdv = new Set<string>();

function armazenamentoImpressaoPdv() {
  if (typeof window === "undefined") {
    return null;
  }
  return window.localStorage;
}

function destinoDeTrabalho(trabalho: TrabalhoImpressaoPdv): DestinoImpressaoAutomatica | null {
  if (trabalho.documento === "danfe_nfce" && trabalho.emissaoId) {
    return { tipo: "danfe_nfce", emissaoId: trabalho.emissaoId };
  }
  if (trabalho.documento === "recibo") {
    return { tipo: "recibo", vendaId: trabalho.vendaId };
  }
  return null;
}

export function PdvShell({
  empresaNome,
  empresaId = "",
  usuarioNome = null,
  caixaIdentificacao = null,
  logoUrl = null,
  preferenciasIniciais = PREFERENCIAS_PDV_PADRAO,
  permitirVendaSemEstoqueInicial = false,
  permitirItemAvulsoInicial = true,
  produtoFiscalPadraoItemAvulsoIdInicial = null,
  produtos: produtosIniciais,
  clientes: clientesIniciais,
  formasPagamento,
  pedidoInicial = null,
  pixConfig = null,
  pixIntegradoLiberado = true,
  emitirNfceAutomaticoPdv = false,
  ambienteFiscal = 2,
  caixaAberto,
  caixaSessaoAberta = false,
  podeAbrirCaixa,
  caixaReabertoAviso = null,
  abrirGavetaAposVendaDinheiro = false,
}: Props) {
  const router = useRouter();
  const podeDesconto = useTemPermissao("pdv", "aplicar_desconto");
  const podeFiado = useTemPermissao("pdv", "usar_fiado");
  const conectorLiberado = useRecursoLiberado("impressao_automatica");

  // Catálogo local: a venda baixa o estoque na hora e a leitura do servidor
  // chega depois, sem recarregar a tela.
  const [produtos, setProdutos] = useState(produtosIniciais);
  const [clientes, setClientes] = useState(clientesIniciais);
  const [catalogoRecebido, setCatalogoRecebido] = useState({
    produtosIniciais,
    clientesIniciais,
  });
  if (
    catalogoRecebido.produtosIniciais !== produtosIniciais ||
    catalogoRecebido.clientesIniciais !== clientesIniciais
  ) {
    setCatalogoRecebido({ produtosIniciais, clientesIniciais });
    setProdutos(produtosIniciais);
    setClientes(clientesIniciais);
  }
  const leituraCatalogoRef = useRef(0);
  const [
    busca,
    setBusca,
  ] = useState("");

  const [
    indiceSelecionadoBusca,
    setIndiceSelecionadoBusca,
  ] = useState<number | null>(null);

  const [
    quantidadeDigitada,
    setQuantidadeDigitada,
  ] = useState("1");

  const [
    carrinho,
    setCarrinho,
  ] = useState<
    ItemCarrinho[]
  >([]);

  const [
    catalogoPedidoId,
    setCatalogoPedidoId,
  ] = useState<string | null>(
    pedidoInicial?.pedidoId ?? null
  );

  const [
    pedidoObservacao,
    setPedidoObservacao,
  ] = useState<string | null>(
    pedidoInicial?.observacao ?? null
  );

  const pedidoCarregadoRef = useRef(false);
  const tefLockRef = useRef(false);
  const retomadaTefRef = useRef("");
  const [versaoPagamentosTef, setVersaoPagamentosTef] = useState(0);

  const [
    clienteSelecionadoId,
    setClienteSelecionadoId,
  ] = useState<
    string | null
  >(null);

  const [
    buscaCliente,
    setBuscaCliente,
  ] = useState("");

  const [
    modalCliente,
    setModalCliente,
  ] = useState(false);

  const [
    modalDesconto,
    setModalDesconto,
  ] = useState(false);

  const [
    descontoTexto,
    setDescontoTexto,
  ] = useState("0,00");

  const [
    descontoCentavos,
    setDescontoCentavos,
  ] = useState(0);

  const [
    modalPagamento,
    setModalPagamento,
  ] = useState(false);

  const [
    cpfNaNotaAtivo,
    setCpfNaNotaAtivo,
  ] = useState(false);

  const [
    cpfNaNota,
    setCpfNaNota,
  ] = useState("");

  const [
    usarDocumentoClienteNaNota,
    setUsarDocumentoClienteNaNota,
  ] = useState(true);

  const [
    contextoCliente,
    setContextoCliente,
  ] = useState<ContextoClientePdv | null>(null);

  const [
    modalPreferencias,
    setModalPreferencias,
  ] = useState(false);

  const [
    menuUsuarioAberto,
    setMenuUsuarioAberto,
  ] = useState(false);

  const [
    preferenciasSalvas,
    setPreferenciasSalvas,
  ] = useState<PreferenciasPdv>(preferenciasIniciais);

  const [
    preferencias,
    setPreferencias,
  ] = useState<PreferenciasPdv>(preferenciasIniciais);

  const [
    salvandoPreferencias,
    setSalvandoPreferencias,
  ] = useState(false);

  const [
    permitirVendaSemEstoqueSalvo,
    setPermitirVendaSemEstoqueSalvo,
  ] = useState(permitirVendaSemEstoqueInicial);

  const [
    permitirVendaSemEstoque,
    setPermitirVendaSemEstoque,
  ] = useState(permitirVendaSemEstoqueInicial);

  const [
    permitirItemAvulsoSalvo,
    setPermitirItemAvulsoSalvo,
  ] = useState(permitirItemAvulsoInicial);

  const [
    permitirItemAvulso,
    setPermitirItemAvulso,
  ] = useState(permitirItemAvulsoInicial);

  const [
    produtoFiscalPadraoItemAvulsoIdSalvo,
    setProdutoFiscalPadraoItemAvulsoIdSalvo,
  ] = useState(produtoFiscalPadraoItemAvulsoIdInicial);

  const [
    produtoFiscalPadraoItemAvulsoId,
    setProdutoFiscalPadraoItemAvulsoId,
  ] = useState(produtoFiscalPadraoItemAvulsoIdInicial);

  const [
    modalItemAvulso,
    setModalItemAvulso,
  ] = useState(false);

  const [
    toastPdv,
    setToastPdv,
  ] = useState<string | null>(null);

  const [
    imprimirApos,
    setImprimirApos,
  ] = useState(true);

  const [
    usarFiado,
    setUsarFiado,
  ] = useState(false);

  const [
    pagamentos,
    setPagamentos,
  ] = useState<
    PagamentoDigitado[]
  >([]);

  const [dinheiroAutomatico, setDinheiroAutomatico] = useState(true);
  const [formaSelecionadaId, setFormaSelecionadaId] = useState<string | null>(
    null
  );
  const substituirDigitoRef = useRef(true);
  /** Valor que a tela pôs ao passar por uma forma; segue para a próxima escolhida. */
  const preenchimentoRef = useRef<PagamentoDigitado | null>(null);

  const [pixLocal, setPixLocal] =
    useState<PixLocalCheckoutState | null>(null);

  const [pixGeranet, setPixGeranet] =
    useState<PixGeranetCheckoutState | null>(null);

  const [tefHabilitado, setTefHabilitado] = useState(false);
  const [tefAmbiente, setTefAmbiente] = useState<"" | "homologacao" | "producao">("");
  const [politicaCartao, setPoliticaCartao] = useState<PoliticaCartaoTef>({
    plataformaHabilitada: false,
    empresaHabilitada: false,
    permitirOperacaoManual: false,
  });
  const [consultaTefFalhou, setConsultaTefFalhou] = useState(false);
  const [consultaTefPendente, setConsultaTefPendente] = useState(false);
  const consultaTefRef = useRef<Promise<ConsultaTefCheckout> | null>(null);
  const [cartaoManualConfirmado, setCartaoManualConfirmado] = useState(false);
  const [conectorOrigem, setConectorOrigem] = useState<string | null>(null);
  const [estadosVendaTef, setEstadosVendaTef] = useState<string[]>([]);
  const capturaTefRef = useRef<{
    fase: "menu" | "digitado" | "pinpad" | "qrcode" | "exibicao";
    menu: { capturaId?: number; prompt?: string; opcoes?: Array<{ texto?: string; valor?: string }> } | null;
    mensagem: string;
    origem: string;
    dispositivoId: string;
    sessao: string;
    chave: string;
    oculto: boolean;
    valorCentavos: number;
    qrcode?: string;
  } | null>(null);
  const tefMotorConfirmadoRef = useRef<{ origem: string; chave: string; valorCentavos: number; producao: boolean } | null>(null);
  const comprovantesTefRef = useRef<ViasTefVenda | null>(null);
  const cobrancaProducaoRef = useRef(false);
  const [capturaTef, setCapturaTef] = useState(capturaTefRef.current);
  const autoMenuRef = useRef("");
  useEffect(() => {
    const atual = capturaTefRef.current;
    if (!atual || atual.fase !== "menu" || !atual.sessao) return;
    const opcoes = (atual.menu?.opcoes ?? []).filter((opcao) => String(opcao.valor ?? "").trim());
    if (opcoes.length !== 1) return;
    const marca = `${atual.sessao}:${opcoes[0]?.valor ?? ""}`;
    if (autoMenuRef.current === marca) return;
    autoMenuRef.current = marca;
    void responderCaptura(String(opcoes[0]?.valor ?? ""));
  }, [capturaTef]);
  const pagamentoTefConfirmadoRef = useRef(false);
  const respostaTefRef = useRef(false);
  const [estadoConclusaoTef, setEstadoConclusaoTef] = useState<EstadoConclusaoTef | "">("");
  const [tefPendencias, setTefPendencias] = useState<
    Array<{
      id: string;
      status?: string;
      identificador?: string;
      valorCentavos?: number;
      empresaId?: string;
      terminalCodigo?: string;
      modalidade?: string;
      modalidadeEfetiva?: string | null;
      diagnostico?: string;
      proibirDesfazimento?: boolean;
      origem?: string;
      rotulo?: string;
      simulacao?: boolean;
      recuperarNoCaixa?: boolean;
    }>
  >([]);
  const [tefEmpresaId, setTefEmpresaId] = useState<string | null>(null);
  const [tefEstabelecimento, setTefEstabelecimento] = useState("");

  const [descartarGeranetAberto, setDescartarGeranetAberto] =
    useState(false);

  const pixCheckoutKeyRef = useRef<string | null>(null);

  const [
    erroPagamento,
    setErroPagamento,
  ] = useState<
    string | null
  >(null);
  const [codigoErroPagamento, setCodigoErroPagamento] = useState("");
  const [encerrandoPendencia, setEncerrandoPendencia] = useState(false);
  const [recuperandoOperacao, setRecuperandoOperacao] = useState(false);

  const [
    ultimaVenda,
    setUltimaVenda,
  ] = useState<ResumoVendaConcluida | null>(null);
  // Venda cujo resumo está aberto. As respostas atrasadas conferem por aqui se
  // ainda falam da venda que o operador está vendo.
  const vendaNaTelaRef = useRef<string | null>(null);
  const [andamentoPosVenda, setAndamentoPosVenda] = useState<AndamentoPosVenda | null>(null);
  const viasTefDaVendaRef = useRef<{ vendaId: string; vias: ViasTefVenda } | null>(null);
  const [vendaAnterior, setVendaAnterior] = useState<ResumoVendaConcluida | null>(null);
  const [pendenciasPosVenda, setPendenciasPosVenda] = useState<PendenciaPosVenda[]>([]);
  const detectorResumoRef = useRef(detectorScannerVazio());
  const resumoRef = useRef<HTMLDivElement>(null);

  // A conexão caiu durante a gravação: a venda fica congelada até o servidor
  // responder, porque só o mesmo conteúdo com a mesma chave evita duplicar.
  const vendaIncertaRef = useRef(false);
  const [vendaIncerta, setVendaIncerta] = useState(false);
  // Carrinho que já virou venda. Um clique atrasado com a tela antiga para aqui.
  const carrinhoVendidoRef = useRef<ItemCarrinho[] | null>(null);
  const detectorPagamentoRef = useRef(detectorScannerVazio());
  const pagamentoAntesDaLeituraRef = useRef<{
    pagamentos: PagamentoDigitado[];
    dinheiroAutomatico: boolean;
  } | null>(null);
  const [indiceCliente, setIndiceCliente] = useState(0);
  const autorizarConectorRef = useRef(
    criarAutorizacaoConector(autorizarUsoConectorImpressaoAction)
  );

  const [avisoPagamento, setAvisoPagamento] = useState<string | null>(null);
  // Pré-validação fiscal (somente aviso): mostrada antes da cobrança, não
  // bloqueia a venda nem interfere no pagamento ou no TEF.
  const [avisoFiscalPagamento, setAvisoFiscalPagamento] = useState<string[] | null>(null);
  const preValidacaoFiscalRef = useRef(0);

  const [
    configsImpressao,
    setConfigsImpressao,
  ] = useState<ConfiguracaoImpressao[]>([]);
  const [preferenciaTef, setPreferenciaTef] = useState<PreferenciaComprovantesTef>(
    preferenciaComprovantesTefAusente()
  );

  const [
    impressaoPos,
    setImpressaoPos,
  ] = useState<{
    vendaId: string | null;
    status: "idle" | "imprimindo" | "ok" | "falha";
    erro: string | null;
    mensagem: string | null;
    destino: DestinoImpressaoAutomatica;
  }>({
    vendaId: null,
    status: "idle",
    erro: null,
    mensagem: null,
    destino: { tipo: "nenhum" },
  });
  const [avisoImpressaoInterrompida, setAvisoImpressaoInterrompida] = useState<string | null>(
    null
  );

  const [
    isPending,
    startTransition,
  ] = useTransition();

  const buscaRef =
    useRef<HTMLInputElement>(
      null
    );

  const detectorScannerRef = useRef(detectorScannerVazio());
  const chaveResultadosBuscaRef = useRef("");

  const idempotencyRef =
    useRef<string | null>(
      null
    );
  const chavesTefRef = useRef<Record<string, string>>({});
  const correlacaoFinalizacaoRef = useRef<string | null>(null);
  const marcoOperadorRef = useRef<number | null>(null);
  const medicaoAtualRef = useRef<ReturnType<typeof criarCronometroFinalizacao> | null>(
    null
  );
  const bloqueioFinanceiroRef = useRef<string | null>(null);
  const filaRecuperadaRef = useRef(false);
  const geracaoImpressaoRef = useRef(0);
  const pixInicioRef = useRef<number | null>(null);

  useEffect(() => {
    buscaRef.current?.focus();
  }, []);

  // Ao fechar o pagamento ou o resumo, o leitor já encontra o campo de busca.
  const telaCoberta = modalPagamento || Boolean(ultimaVenda);
  const telaCobertaAntesRef = useRef(false);
  useLayoutEffect(() => {
    if (telaCobertaAntesRef.current && !telaCoberta) {
      buscaRef.current?.focus();
    }
    telaCobertaAntesRef.current = telaCoberta;
  }, [telaCoberta]);

  const vendaNaTelaId = ultimaVenda?.vendaId ?? null;
  useLayoutEffect(() => {
    if (vendaNaTelaId) {
      detectorResumoRef.current = detectorScannerVazio();
      resumoRef.current?.focus();
    }
  }, [vendaNaTelaId]);

  // Pede a conferência do plano antes da primeira venda, fora do caminho dela.
  useEffect(() => {
    if (conectorLiberado) {
      autorizarConectorRef.current().catch(() => undefined);
    }
  }, [conectorLiberado]);

  useEffect(() => {
    if (!vendaIncerta && !capturaTef && !isPending) {
      return;
    }
    function avisarSaida(event: BeforeUnloadEvent) {
      event.preventDefault();
    }
    window.addEventListener("beforeunload", avisarSaida);
    return () => window.removeEventListener("beforeunload", avisarSaida);
  }, [vendaIncerta, capturaTef, isPending]);

  useEffect(() => {
    const status = pixGeranet?.status;
    if (status === "pendente") {
      if (!correlacaoFinalizacaoRef.current) {
        correlacaoFinalizacaoRef.current = crypto.randomUUID();
      }
      if (pixInicioRef.current == null) {
        pixInicioRef.current = performance.now();
      }
      return;
    }
    if (status === "paga" && pixInicioRef.current != null) {
      const duracaoMs = performance.now() - pixInicioRef.current;
      pixInicioRef.current = null;
      const correlacao = correlacaoFinalizacaoRef.current;
      if (correlacao) {
        criarCronometroFinalizacao(correlacao).marcar(
          "pix_autorizacao",
          "pix",
          duracaoMs,
          true
        );
      }
      return;
    }
    pixInicioRef.current = null;
  }, [pixGeranet?.status]);

  useEffect(() => {
    const id = obterDispositivoId();
    if (!id) {
      return;
    }
    void buscarConfiguracoesImpressaoAction(id).then((resultado) => {
      if (resultado.ok) {
        setConfigsImpressao(resultado.configs);
        setPreferenciaTef(resultado.comprovantesTef ?? preferenciaComprovantesTefAusente());
      }
    });
  }, []);

  async function atualizarCatalogo() {
    const leitura = ++leituraCatalogoRef.current;
    try {
      const resposta = await fetch("/api/pdv/catalogo", { cache: "no-store" });
      const corpo = (await resposta.json()) as {
        ok?: boolean;
        produtos?: Produto[];
        clientes?: Cliente[];
      };
      // Uma venda mais nova já baixou o estoque local: esta leitura é antiga.
      if (
        !resposta.ok ||
        corpo.ok !== true ||
        leitura !== leituraCatalogoRef.current
      ) {
        return;
      }
      if (Array.isArray(corpo.produtos)) {
        setProdutos(corpo.produtos);
      }
      if (Array.isArray(corpo.clientes)) {
        setClientes(corpo.clientes);
      }
    } catch {
      // A próxima venda tenta de novo. O servidor confere o estoque de toda forma.
    }
  }

  function anotarPendencia(
    venda: Pick<ResumoVendaConcluida, "vendaId" | "numero">,
    texto: string
  ) {
    setPendenciasPosVenda((atual) =>
      registrarPendenciaPosVenda(atual, {
        vendaId: venda.vendaId,
        numero: venda.numero,
        texto,
      })
    );
  }

  /** Única saída do resumo: botão, teclado, leitor e fechamento automático. */
  function iniciarNovaVenda() {
    if (bloqueioFinanceiroRef.current) {
      return false;
    }
    if (ultimaVenda) {
      setVendaAnterior(ultimaVenda);
    }
    vendaNaTelaRef.current = null;
    setUltimaVenda(null);
    setAndamentoPosVenda(null);
    geracaoImpressaoRef.current += 1;
    setImpressaoPos({
      vendaId: null,
      status: "idle",
      erro: null,
      mensagem: null,
      destino: { tipo: "nenhum" },
    });
    setBusca("");
    setQuantidadeDigitada("1");
    detectorScannerRef.current = detectorScannerVazio();
    return true;
  }

  async function imprimirViasTef(
    vendaId: string,
    vias: ViasTefVenda,
    tentarNovamente = false
  ): Promise<{ estado: EstadoImpressaoVenda; erro: string | null }> {
    const viasAuto = viasAutomaticasTef(preferenciaTef);
    if (!viasAuto.cliente && !viasAuto.estabelecimento) {
      return { estado: "nao_solicitada", erro: null };
    }
    if (!conectorLiberado) {
      return { estado: "nao_impressa", erro: MENSAGEM_CONECTOR_NAO_CONTRATADO };
    }
    const configRecibo = configDoTipo(configsImpressao, "recibo");
    const papelTef = preferenciaTef.cadastrada
      ? preferenciaTef.papel
      : configRecibo.papel === "58mm"
        ? "58mm"
        : "80mm";
    const impressoraTef = preferenciaTef.cadastrada && preferenciaTef.impressoraNome
      ? preferenciaTef.impressoraNome
      : configRecibo.impressoraNome;
    const resultado = await executarImpressaoComprovantesTef({
      empresaId,
      vendaId,
      status: "confirmada",
      pagamentoRecebido: true,
      transacaoConfirmada: true,
      viaEstabelecimento: vias.viaEstabelecimento,
      viaCliente: vias.viaCliente,
      imprimirViaCliente: viasAuto.cliente,
      imprimirViaEstabelecimento: viasAuto.estabelecimento,
      tentarNovamente,
      rede: vias.rede,
      quando: vias.quando,
      ler: () => lerFilaImpressaoPdv(armazenamentoImpressaoPdv()),
      gravar: (fila) => gravarFilaImpressaoPdv(fila, armazenamentoImpressaoPdv()),
      emCurso: impressoesEmCursoPdv,
      agora: () => new Date().toISOString(),
      imprimirVia: async (via) => {
        const pdf = gerarPdfSimples({
          papel: papelTef,
          linhas: via.linhas,
        });
        let binario = "";
        for (let i = 0; i < pdf.length; i += 0x8000) {
          binario += String.fromCharCode(...pdf.subarray(i, i + 0x8000));
        }
        const enviado = await imprimirPdfNoUltraPdvConector({
          pdfBase64: btoa(binario),
          tipoDocumento: via.documento,
          papel: papelTef,
          copias: 1,
          impressora: impressoraTef,
          autorizar: autorizarConectorRef.current,
        });
        return enviado.ok ? { ok: true } : { ok: false, erro: enviado.erro };
      },
    });
    return resultado.impresso
      ? { estado: "aceita", erro: null }
      : {
          estado: "falhou",
          erro: resultado.motivo || "Não foi possível imprimir o comprovante do cartão.",
        };
  }

  async function reimprimirViasTef() {
    const guardadas = viasTefDaVendaRef.current;
    if (!guardadas || vendaNaTelaRef.current !== guardadas.vendaId) {
      return;
    }
    setAndamentoPosVenda((atual) =>
      atual?.vendaId === guardadas.vendaId
        ? { ...atual, tef: "em_andamento", erroTef: null }
        : atual
    );
    const vias = await imprimirViasTef(guardadas.vendaId, guardadas.vias, true);
    setAndamentoPosVenda((atual) =>
      atual?.vendaId === guardadas.vendaId
        ? { ...atual, tef: vias.estado, erroTef: vias.erro }
        : atual
    );
  }

  /** Recibo ou DANFE pedido pelo operador no resumo. */
  function imprimirNoResumo() {
    const venda = ultimaVenda;
    if (
      !venda ||
      venda.fiscal?.emitindo ||
      andamentoPosVenda?.comercial === "em_andamento"
    ) {
      return;
    }
    const registrar = (comercial: EstadoImpressaoVenda) =>
      setAndamentoPosVenda((atual) =>
        atual?.vendaId === venda.vendaId ? { ...atual, comercial } : atual
      );
    registrar("em_andamento");
    tentarImpressaoPosVenda(venda.vendaId, venda.fiscal, true).then(registrar, () =>
      registrar("falhou")
    );
  }

  async function conduzirTrabalhoImpressao(
    trabalho: TrabalhoImpressaoPdv,
    destino: DestinoImpressaoAutomatica,
    fiscal: FiscalUltimaVenda | null,
    relogio: ReturnType<typeof criarCronometroFinalizacao> | null
  ): Promise<EstadoImpressaoVenda> {
    const geracao = geracaoImpressaoRef.current;
    function publicar(proximo: {
      vendaId: string | null;
      status: "idle" | "imprimindo" | "ok" | "falha";
      erro: string | null;
      mensagem: string | null;
      destino: DestinoImpressaoAutomatica;
    }) {
      setImpressaoPos((atual) => (geracaoImpressaoRef.current === geracao ? proximo : atual));
    }
    publicar({
      vendaId: trabalho.vendaId,
      status: "imprimindo",
      erro: null,
      mensagem: null,
      destino,
    });
    let pulou = false;
    let mensagemOk = "Enviado para impressão";
    const registrado = await conduzirImpressaoPdv({
      ler: () => lerFilaImpressaoPdv(armazenamentoImpressaoPdv()),
      gravar: (fila) => gravarFilaImpressaoPdv(fila, armazenamentoImpressaoPdv()),
      trabalho,
      emCurso: impressoesEmCursoPdv,
      agora: () => new Date().toISOString(),
      imprimir: async () => {
        const resultado = await executarDestinoImpressao({
          destino,
          configs: configsImpressao,
          forcar: true,
          conectorPermitido: conectorLiberado,
          medicao: relogio,
          autorizar: autorizarConectorRef.current,
        });
        if ("pulou" in resultado && resultado.pulou) {
          pulou = true;
          return { ok: true };
        }
        if (resultado.ok) {
          mensagemOk =
            "mensagem" in resultado && resultado.mensagem
              ? resultado.mensagem
              : "Enviado para impressão";
          return { ok: true };
        }
        const erroBase =
          "erro" in resultado
            ? resultado.erro
            : "Venda concluída, mas não foi possível imprimir.";
        return {
          ok: false,
          erro:
            fiscal?.kind === "autorizada"
              ? `NFC-e autorizada, mas não foi possível imprimir.\n${erroBase}`
              : erroBase,
        };
      },
    });
    if (pulou || registrado.saiu) {
      publicar({
        vendaId: trabalho.vendaId,
        status: pulou ? "idle" : "ok",
        erro: null,
        mensagem: pulou ? null : mensagemOk,
        destino,
      });
      return estadoDaImpressao({ ok: true, pulou });
    }
    publicar({
      vendaId: trabalho.vendaId,
      status: "falha",
      erro: registrado.erroEnvio,
      mensagem: null,
      destino,
    });
    return estadoDaImpressao({ ok: false });
  }

  async function tentarImpressaoPosVenda(
    vendaId: string,
    fiscal: FiscalUltimaVenda | null,
    pedidoPeloOperador = false,
    relogio: ReturnType<typeof criarCronometroFinalizacao> | null = null,
    suprimirReciboComercial = false
  ): Promise<EstadoImpressaoVenda> {
    const destino = decidirDocumentoImpressao({ vendaId, fiscal });
    if (destino.tipo !== "danfe_nfce" && destino.tipo !== "recibo") {
      return "nao_impressa";
    }
    if (suprimirReciboComercial && destino.tipo === "recibo") {
      return "nao_solicitada";
    }
    if (!conectorLiberado) {
      if (vendaNaTelaRef.current === vendaId) {
        setImpressaoPos({
          vendaId,
          status: "falha",
          erro: MENSAGEM_CONECTOR_NAO_CONTRATADO,
          mensagem: null,
          destino: { tipo: "nenhum" },
        });
      }
      return "nao_impressa";
    }

    const pedido = {
      vendaId,
      emissaoId: destino.tipo === "danfe_nfce" ? destino.emissaoId : null,
      documento: destino.tipo,
      agora: new Date().toISOString(),
    };
    const armazenamento = armazenamentoImpressaoPdv();
    const fila = lerFilaImpressaoPdv(armazenamento);
    const enfileirado = pedidoPeloOperador
      ? solicitarReimpressao(fila, pedido)
      : enfileirarImpressaoAutomatica(fila, pedido);
    if (!enfileirado.iniciar || !enfileirado.trabalho) {
      return "nao_impressa";
    }
    gravarFilaImpressaoPdv(enfileirado.fila, armazenamento);
    return conduzirTrabalhoImpressao(enfileirado.trabalho, destino, fiscal, relogio);
  }

  useEffect(() => {
    if (filaRecuperadaRef.current) {
      return;
    }
    const recuperado = recuperarFilaImpressaoPdv(
      lerFilaImpressaoPdv(armazenamentoImpressaoPdv()),
      new Date().toISOString(),
      impressoesEmCursoPdv
    );
    gravarFilaImpressaoPdv(recuperado.fila, armazenamentoImpressaoPdv());
    if (recuperado.interrompidos.length > 0) {
      setAvisoImpressaoInterrompida(MENSAGEM_IMPRESSAO_INTERROMPIDA);
    }
    if (
      recuperado.retomar.length > 0 &&
      (configsImpressao.length === 0 || !conectorLiberado)
    ) {
      return;
    }
    filaRecuperadaRef.current = true;
    for (const trabalho of recuperado.retomar) {
      const destino = destinoDeTrabalho(trabalho);
      if (!destino) {
        continue;
      }
      void conduzirTrabalhoImpressao(trabalho, destino, null, null);
    }
  }, [configsImpressao, conectorLiberado]);

  // O resumo fecha sozinho assim que tudo o que foi pedido terminou bem. Não há
  // espera fixa: quem decide é a resposta da impressora e da NFC-e.
  useEffect(() => {
    if (
      !ultimaVenda ||
      !andamentoPosVenda ||
      andamentoPosVenda.vendaId !== ultimaVenda.vendaId
    ) {
      return;
    }
    const encerramento = decidirEncerramentoPosVenda({
      imprimirMarcado: andamentoPosVenda.imprimirMarcado,
      bloqueioFinanceiro: andamentoPosVenda.bloqueioFinanceiro,
      fiscal: estadoFiscalDaVenda(ultimaVenda.fiscal),
      impressaoComercial: andamentoPosVenda.comercial,
      impressaoTef: andamentoPosVenda.tef,
    });
    if (encerramento.acao === "fechar") {
      iniciarNovaVenda();
    }
  }, [ultimaVenda, andamentoPosVenda]);

  useEffect(() => {
    if (!toastPdv) {
      return;
    }

    const timer = window.setTimeout(() => setToastPdv(null), 2800);
    return () => window.clearTimeout(timer);
  }, [toastPdv]);

  useEffect(() => {
    if (!pedidoInicial || pedidoCarregadoRef.current) {
      return;
    }

    pedidoCarregadoRef.current = true;
    setCatalogoPedidoId(pedidoInicial.pedidoId);
    setPedidoObservacao(
      montarObservacaoPedidoPdv({
        codigo: pedidoInicial.codigo,
        clienteNome: pedidoInicial.clienteNome,
        clienteWhatsapp: pedidoInicial.clienteWhatsapp,
        tipoEntrega: pedidoInicial.tipoEntrega,
        endereco: pedidoInicial.endereco,
        observacao: pedidoInicial.observacao,
      })
    );

    const itensPedido: ItemCarrinho[] = [];
    for (const item of pedidoInicial.itens) {
      const produto = produtos.find(
        (itemProduto) => itemProduto.id === item.produtoId
      );
      const checagem = avaliarQuantidadeEstoquePdv({
        permitirVendaSemEstoque: permitirVendaSemEstoqueInicial,
        disponivel: Number(produto?.estoqueDisponivel) || 0,
        quantidade: item.quantidade,
      });
      if (!checagem.ok) {
        setToastPdv(checagem.erro);
        continue;
      }
      itensPedido.push({
        linhaId: item.produtoId,
        origem: ORIGEM_ITEM_PRODUTO,
        produtoId: item.produtoId,
        codigo: item.codigo,
        nome: item.nome,
        unidadeMedida: item.unidadeMedida,
        quantidade: item.quantidade,
        valorUnitarioCentavos: Math.round(item.precoAtual * 100),
      });
    }
    setCarrinho(itensPedido);
  }, [pedidoInicial, permitirVendaSemEstoqueInicial, produtos]);

  const clienteSelecionado =
    useMemo(
      () =>
        clientes.find(
          (cliente) =>
            cliente.id ===
            clienteSelecionadoId
        ) ?? null,
      [
        clientes,
        clienteSelecionadoId,
      ]
    );

  const produtosFiltrados =
    useMemo(() => {
      const termo =
        normalizar(busca);

      if (!termo) {
        return produtos.slice(
          0,
          30
        );
      }

      return produtos
        .filter(
          (produto) => {
            const nome =
              normalizar(
                produto.nome
              );

            const codigo =
              normalizar(
                produto.codigo
              );

            const barras =
              normalizar(
                produto.codigo_barras ??
                  ""
              );

            return (
              nome.includes(
                termo
              ) ||
              codigo.includes(
                termo
              ) ||
              barras.includes(
                termo
              )
            );
          }
        )
        .slice(0, 50);
    }, [
      busca,
      produtos,
    ]);

  const produtosBuscaVisiveis = useMemo(
    () => produtosFiltrados.slice(0, 20),
    [produtosFiltrados]
  );
  const primeiroIdBusca = produtosBuscaVisiveis[0]?.id ?? null;
  const totalBuscaVisivel = produtosBuscaVisiveis.length;
  const chaveResultadosBusca = `${busca.trim()}|${primeiroIdBusca}|${totalBuscaVisivel}`;

  if (chaveResultadosBuscaRef.current !== chaveResultadosBusca) {
    chaveResultadosBuscaRef.current = chaveResultadosBusca;
    setIndiceSelecionadoBusca(
      !busca.trim() ? null : indiceInicialBuscaPdv(totalBuscaVisivel)
    );
  }

  const clientesFiltrados =
    useMemo(() => {
      const termo =
        normalizar(
          buscaCliente
        );

      if (!termo) {
        return clientes.slice(
          0,
          30
        );
      }

      const digitos =
        termo.replace(
          /\D/g,
          ""
        );

      return clientes
        .filter(
          (cliente) => {
            const nome =
              normalizar(
                cliente.nome
              );

            const documento =
              String(
                cliente.cpf_cnpj ??
                  ""
              ).replace(
                /\D/g,
                ""
              );

            const telefone =
              String(
                cliente.telefone ??
                  ""
              ).replace(
                /\D/g,
                ""
              );

            return (
              nome.includes(
                termo
              ) ||
              (
                digitos &&
                documento.includes(
                  digitos
                )
              ) ||
              (
                digitos &&
                telefone.includes(
                  digitos
                )
              )
            );
          }
        )
        .slice(0, 50);
    }, [
      buscaCliente,
      clientes,
    ]);

  const subtotalCentavos =
    carrinho.reduce(
      (
        acumulado,
        item
      ) =>
        acumulado +
        item.quantidade *
          item.valorUnitarioCentavos,
      0
    );

  const descontoAplicado =
    Math.min(
      descontoCentavos,
      subtotalCentavos
    );

  const totalCentavos =
    Math.max(
      0,
      subtotalCentavos -
        descontoAplicado
    );

  const pixLocalAtivo = pixConfig?.modo === "local_manual";

  const pixGeranetAtivo =
    pixConfig?.modo === "geranet" && pixIntegradoLiberado;
  const pixProvedorNome =
    pixGeranetAtivo && pixConfig.provedor
      ? nomeProvedorPix(pixConfig.provedor)
      : "";

  const pixHabilitado = pixLocalAtivo || pixGeranetAtivo;

  useEffect(() => {
    if (!modalPagamento) {
      setConsultaTefPendente(false);
      return;
    }
    let ativo = true;
    setConsultaTefPendente(true);
    const promessa = fetch("/api/pdv/tef/config")
      .then(async (resposta) => interpretarConsultaTef(resposta.ok, await resposta.json().catch(() => null)))
      .catch(() => interpretarConsultaTef(false, null));
    consultaTefRef.current = promessa;
    void promessa.then((consulta) => {
      if (!ativo) {
        return;
      }
      setConsultaTefPendente(false);
      setConsultaTefFalhou(!consulta.ok);
      setPoliticaCartao(consulta.politica);
      if (!consulta.politica.permitirOperacaoManual) {
        setCartaoManualConfirmado(false);
      }
      setTefHabilitado(false);
      setTefAmbiente(consulta.ambiente);
      setTefEmpresaId(consulta.empresaId);
      setTefEstabelecimento(consulta.estabelecimento);
      setTefPendencias(Array.isArray(consulta.pendencias) ? (consulta.pendencias as typeof tefPendencias) : []);
    });
    return () => {
      ativo = false;
    };
  }, [modalPagamento]);

  useEffect(() => {
    if (!modalPagamento) {
      retomadaTefRef.current = "";
      setCartaoManualConfirmado(false);
      return;
    }
    const vinculadas = tefPendencias.filter(
      (item) => item.status === "vinculada" && item.recuperarNoCaixa === true && item.simulacao !== true
    );
    const provas = tefPendencias.filter(
      (item) =>
        item.recuperarNoCaixa === true &&
        item.simulacao !== true &&
        (item.status === "iniciada" || item.status === "desconhecida")
    );
    if (!tefHabilitado || (vinculadas.length === 0 && provas.length === 0)) {
      return;
    }
    const chave = [...vinculadas, ...provas].map((item) => item.id).join(",");
    if (retomadaTefRef.current === chave) {
      return;
    }
    retomadaTefRef.current = chave;
    void (async () => {
      const descoberta = await descobrirUltraPdvConector();
      if (!descoberta.ok) {
        retomadaTefRef.current = "";
        return;
      }
      const terminalCodigo = vinculadas[0]?.terminalCodigo || tefPendencias[0]?.terminalCodigo || "";
      await reenviarProvaLocal({
        origem: descoberta.origem,
        empresaId: tefEmpresaId ?? "",
        terminalCodigo,
        estabelecimento: tefEstabelecimento,
        pendencias: tefPendencias,
      });
      if (vinculadas.length === 0) {
        return;
      }
      await desfazerCobrancasTef({
        origem: descoberta.origem,
        idempotencyKeyVenda: null,
        operacoes: vinculadas.map((pendencia) => ({
          formaPagamentoId: "",
          operacaoId: pendencia.id,
          valorCentavos: pendencia.valorCentavos ?? 0,
          identificador: "",
          empresaId: tefEmpresaId ?? "",
          terminalCodigo: pendencia.terminalCodigo ?? "",
          desafio: "",
          vinculoSegredo: "",
          autorizacao: "",
          estabelecimento: tefEstabelecimento,
        })),
      });
    })();
  }, [modalPagamento, tefHabilitado, tefPendencias, tefEmpresaId, tefEstabelecimento]);

  const formasPagas =
    formasPagamento.filter(
      (forma) => !forma.permite_fiado
    );

  const formaFiado =
    podeFiado
      ? formasPagamento.find(
          (forma) => forma.permite_fiado
        ) ?? null
      : null;

  function checkoutKeyPixGeranet() {
    if (!pixCheckoutKeyRef.current) {
      pixCheckoutKeyRef.current = crypto.randomUUID();
    }

    return pixCheckoutKeyRef.current;
  }

  function resetarCheckoutPixGeranet() {
    pixCheckoutKeyRef.current = null;
    setPixGeranet(null);
  }

  const formaPix = escolherFormaPixComercial(formasPagamento);

  const quantidadeTotal = carrinho.reduce(
    (acumulado, item) => acumulado + item.quantidade,
    0
  );

  const pagamentosCalculados =
    pagamentos
      .map(
        (pagamento) => ({
          ...pagamento,
          valorCentavos:
            textoParaCentavos(
              pagamento.valorTexto
            ),
          forma:
            formasPagamento.find(
              (forma) =>
                forma.id ===
                pagamento.formaPagamentoId
            ) ?? null,
        })
      )
      .filter(
        (pagamento) =>
          pagamento.valorCentavos >
          0
      );

  const avaliacaoPagamentos = avaliarPagamentosPdv({
    totalVendaCentavos: totalCentavos,
    pagamentos: pagamentosCalculados.map((pagamento) => ({
      valorCentavos: pagamento.valorCentavos,
      permiteTroco: pagamento.forma?.permite_troco === true,
    })),
  });

  const pagamentoExcedente = avaliacaoPagamentos.bloqueado;
  const totalInformado = avaliacaoPagamentos.totalInformadoCentavos;
  const trocoCentavos = avaliacaoPagamentos.trocoCentavos;
  const restanteCentavos = avaliacaoPagamentos.restanteCentavos;
  const valorPixInformado =
    pagamentosCalculados.find((pagamento) => ehFormaPix(pagamento.forma))
      ?.valorCentavos ?? 0;
  const saldoRestantePixCentavos = saldoRestanteParaParcela({
    totalVendaCentavos: totalCentavos,
    outrosPagamentosCentavos: totalInformado - valorPixInformado,
  });

  /**
   * Com o pinpad em uso, a gravação em curso ou a venda sem confirmação, o
   * conteúdo da venda não pode mudar.
   */
  function vendaCongelada() {
    return (
      isPending ||
      tefLockRef.current ||
      capturaTefRef.current !== null ||
      vendaIncertaRef.current
    );
  }

  /**
   * O estado do cartão pertence a uma venda só. O pagamento confirmado não é
   * apagado aqui: só a venda gravada o encerra.
   */
  function limparEstadoTefDaVenda() {
    capturaTefRef.current = null;
    setCapturaTef(null);
    autoMenuRef.current = "";
    tefMotorConfirmadoRef.current = null;
    comprovantesTefRef.current = null;
    cobrancaProducaoRef.current = false;
    setEstadoConclusaoTef("");
    setEstadosVendaTef([]);
    setCartaoManualConfirmado(false);
    setAvisoPagamento(null);
    setCodigoErroPagamento("");
  }

  function invalidarCheckout() {
    idempotencyRef.current =
      null;
    setErroPagamento(null);
  }

  function adicionarProduto(
    produto: Produto
  ) {
    const valor =
      paraCentavos(
        produto.preco_venda
      );

    const qtd = Math.max(
      1,
      Number(quantidadeDigitada.replace(",", ".")) || 1
    );
    const existente = carrinho.find(
      (item) =>
        item.origem === ORIGEM_ITEM_PRODUTO && item.produtoId === produto.id
    );
    const quantidadeNova = existente
      ? quantidadeAposAdicionarPdv(existente.quantidade, qtd)
      : qtd;
    const checagem = avaliarQuantidadeEstoquePdv({
      permitirVendaSemEstoque,
      disponivel: Number(produto.estoqueDisponivel) || 0,
      quantidade: quantidadeNova,
    });
    if (!checagem.ok) {
      setToastPdv(checagem.erro);
      return;
    }

    invalidarCheckout();
    setCarrinho(
      (atual) => {
        const jaExiste =
          atual.find(
            (item) =>
              item.origem === ORIGEM_ITEM_PRODUTO &&
              item.produtoId ===
              produto.id
          );

        if (jaExiste) {
          return atual.map(
            (item) =>
              item.origem === ORIGEM_ITEM_PRODUTO &&
              item.produtoId ===
              produto.id
                ? {
                    ...item,
                    quantidade: quantidadeAposAdicionarPdv(
                      item.quantidade,
                      qtd
                    ),
                  }
                : item
          );
        }

        return [
          ...atual,
          {
            linhaId: produto.id,
            origem: ORIGEM_ITEM_PRODUTO,
            produtoId:
              produto.id,
            codigo:
              produto.codigo,
            nome:
              produto.nome,
            unidadeMedida:
              produto.unidade_medida,
            quantidade: qtd,
            valorUnitarioCentavos:
              valor,
          },
        ];
      }
    );

    setBusca("");
    setQuantidadeDigitada("1");
    setIndiceSelecionadoBusca(null);
    detectorScannerRef.current = detectorScannerVazio();

    requestAnimationFrame(
      () =>
        buscaRef.current?.focus()
    );
  }

  function adicionarItemAvulso(item: {
    descricao: string;
    quantidade: number;
    valorUnitarioCentavos: number;
  }) {
    invalidarCheckout();
    setCarrinho((atual) => [
      ...atual,
      {
        linhaId: crypto.randomUUID(),
        origem: ORIGEM_ITEM_AVULSO,
        produtoId: null,
        codigo: "",
        nome: item.descricao,
        unidadeMedida: "UN",
        quantidade: item.quantidade,
        valorUnitarioCentavos: item.valorUnitarioCentavos,
      },
    ]);
    setModalItemAvulso(false);
  }

  function alterarQuantidade(
    linhaId: string,
    delta: number
  ) {
    if (delta > 0) {
      const item = carrinho.find((linha) => linha.linhaId === linhaId);
      if (item && !itemVendaEhAvulso(item) && item.produtoId) {
        const produto = produtos.find((linha) => linha.id === item.produtoId);
        const checagem = avaliarQuantidadeEstoquePdv({
          permitirVendaSemEstoque,
          disponivel: Number(produto?.estoqueDisponivel) || 0,
          quantidade: (item?.quantidade ?? 0) + delta,
        });
        if (!checagem.ok) {
          setToastPdv(checagem.erro);
          return;
        }
      }
    }

    invalidarCheckout();

    setCarrinho(
      (atual) =>
        atual
          .map(
            (item) =>
              item.linhaId ===
              linhaId
                ? {
                    ...item,
                    quantidade:
                      item.quantidade +
                      delta,
                  }
                : item
          )
          .filter(
            (item) =>
              item.quantidade > 0
          )
    );
  }

  function removerItem(
    linhaId: string
  ) {
    invalidarCheckout();

    setCarrinho(
      (atual) =>
        atual.filter(
          (item) =>
            item.linhaId !==
            linhaId
        )
    );
  }

  function limparCarrinho() {
    if (
      carrinho.length === 0
    ) {
      return;
    }

    const confirmou =
      window.confirm(
        "Limpar todos os itens do carrinho?"
      );

    if (!confirmou) {
      return;
    }

    invalidarCheckout();
    setCarrinho([]);
    setCatalogoPedidoId(null);
    setPedidoObservacao(null);
    setClienteSelecionadoId(
      null
    );
    setDescontoCentavos(0);
    setDescontoTexto("0,00");
    setPagamentos([]);
    setDinheiroAutomatico(true);
    setFormaSelecionadaId(null);
    buscaRef.current?.focus();
  }

  function aoPressionarBusca(
    event: React.KeyboardEvent<HTMLInputElement>
  ) {
    detectorScannerRef.current = registrarTeclaBusca(
      detectorScannerRef.current,
      event.key,
      event.timeStamp
    );

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      detectorScannerRef.current = detectorScannerVazio();
      if (!busca.trim() || produtosBuscaVisiveis.length === 0) {
        return;
      }
      setIndiceSelecionadoBusca((atual) =>
        indiceAposSetaBuscaPdv({
          tecla: event.key === "ArrowUp" ? "ArrowUp" : "ArrowDown",
          indiceAtual: atual,
          total: produtosBuscaVisiveis.length,
        })
      );
      return;
    }

    if (event.key !== "Enter") {
      return;
    }

    event.preventDefault();

    const leituraScanner = pareceLeituraScanner(
      detectorScannerRef.current,
      event.timeStamp
    );
    detectorScannerRef.current = detectorScannerVazio();

    const produtoSelecionado =
      indiceSelecionadoBusca == null
        ? null
        : produtosBuscaVisiveis[indiceSelecionadoBusca] ?? null;

    const acao = decidirAcaoEnterBuscaPdv({
      termo: busca,
      produtos,
      produtosFiltrados,
      leituraScanner,
      produtoSelecionado,
    });

    if (acao.tipo === "adicionar") {
      adicionarProduto(acao.produto as Produto);
      return;
    }

    if (acao.tipo === "nao-encontrado") {
      setToastPdv(MENSAGEM_PRODUTO_CODIGO_NAO_ENCONTRADO);
      setBusca("");
      requestAnimationFrame(() => buscaRef.current?.focus());
    }
  }

  function aplicarDesconto() {
    const valor =
      textoParaCentavos(
        descontoTexto
      );

    if (
      valor >
      subtotalCentavos
    ) {
      setToastPdv("O desconto não pode ser maior que o subtotal.");
      return;
    }
    if (vendaCongelada()) {
      setModalDesconto(false);
      return;
    }

    invalidarCheckout();
    setDescontoCentavos(
      valor
    );
    setModalDesconto(
      false
    );
  }

  function fecharPdv() {
    router.push(DESTINO_FECHAR_PDV);
  }

  async function salvarPreferencias(
    proxima: PreferenciasPdv,
    permitirSemEstoque: boolean,
    permitirAvulso: boolean,
    produtoFiscalPadraoId: string | null
  ) {
    setSalvandoPreferencias(true);
    const resultado = await salvarPreferenciasPdvAction({
      ...proxima,
      permitirVendaSemEstoque: permitirSemEstoque,
      permitirItemAvulso: permitirAvulso,
      produtoFiscalPadraoItemAvulsoId: produtoFiscalPadraoId,
    });
    setSalvandoPreferencias(false);

    if (!resultado.ok) {
      setToastPdv(resultado.erro);
      return;
    }

    setPreferencias(resultado.preferencias);
    setPreferenciasSalvas(resultado.preferencias);
    setPermitirVendaSemEstoque(resultado.permitirVendaSemEstoque);
    setPermitirVendaSemEstoqueSalvo(resultado.permitirVendaSemEstoque);
    setPermitirItemAvulso(resultado.permitirItemAvulso);
    setPermitirItemAvulsoSalvo(resultado.permitirItemAvulso);
    setProdutoFiscalPadraoItemAvulsoId(
      resultado.produtoFiscalPadraoItemAvulsoId
    );
    setProdutoFiscalPadraoItemAvulsoIdSalvo(
      resultado.produtoFiscalPadraoItemAvulsoId
    );
    setModalPreferencias(false);
    setToastPdv("Preferências do PDV salvas.");
  }

  async function abrirGavetaPdv() {
    setMenuUsuarioAberto(false);
    if (!caixaSessaoAberta) {
      setToastPdv(MENSAGEM_GAVETA_CAIXA_FECHADO);
      return;
    }
    const saida = await executarAberturaGaveta({ origem: "pdv" });
    setToastPdv(saida.ok ? saida.mensagem : saida.erro);
  }

  function abrirCliente(contexto: ContextoClientePdv = "manual") {
    if (vendaCongelada()) {
      return;
    }
    setIndiceCliente(0);
    setContextoCliente(contexto);
    setModalCliente(true);
  }

  function fecharModalCliente() {
    const cancelado = aoCancelarClienteDoFiado({
      contexto: contextoCliente,
    });

    setModalCliente(false);
    setBuscaCliente("");
    setContextoCliente(null);

    if (cancelado.usarFiado === false) {
      setUsarFiado(false);
      setErroPagamento(cancelado.mensagem);
      if (cancelado.reabrirPagamento) {
        setModalPagamento(true);
      }
    }
  }

  function abrirPagamento() {
    if (!caixaAberto || ultimaVenda) {
      return;
    }

    if (
      carrinho.length === 0
    ) {
      return;
    }

    setErroPagamento(
      null
    );
    setAvisoPagamento(null);
    // Recusa ou cancelamento de antes não acompanha um novo pagamento. Operação
    // sem resultado definitivo continua bloqueando.
    if (
      !vendaCongelada() &&
      !bloqueioFinanceiroRef.current &&
      !pagamentoTefConfirmadoRef.current &&
      (estadoConclusaoTef === "" ||
        estadoConclusaoTef === "recusada" ||
        estadoConclusaoTef === "cancelada")
    ) {
      limparEstadoTefDaVenda();
    }
    detectorPagamentoRef.current = detectorScannerVazio();
    pagamentoAntesDaLeituraRef.current = null;

    if (pagamentos.length === 0 && formasPagas.length > 0) {
      preenchimentoRef.current = null;
      const abertura = pagamentosAberturaPdv({
        formas: formasPagas,
        totalCentavos,
      });
      setPagamentos(abertura.pagamentos);
      setDinheiroAutomatico(abertura.dinheiroAutomatico);
      setFormaSelecionadaId(abertura.formaSelecionadaId);
    } else {
      const abertura = pagamentosAberturaPdv({
        formas: formasPagas,
        totalCentavos,
      });
      setFormaSelecionadaId(abertura.formaSelecionadaId);
      if (dinheiroAutomatico) {
        setPagamentos((atual) =>
          sincronizarDinheiroResidualPdv({
            formas: formasPagas,
            pagamentos: atual,
            totalCentavos,
          })
        );
      }
    }

    substituirDigitoRef.current = true;
    if (!correlacaoFinalizacaoRef.current) {
      correlacaoFinalizacaoRef.current = crypto.randomUUID();
    }
    marcoOperadorRef.current = performance.now();
    setModalPagamento(
      true
    );
    preValidarTributacaoAntesDaCobranca();
  }

  // Carrinho para a pré-validação fiscal (tela, TEF e PIX integrado). O
  // servidor usa os ids só como filtro e confere tudo contra a empresa ativa.
  function itensParaPreValidacaoFiscal() {
    return carrinho.map((item) => ({
      produtoId: itemVendaEhAvulso(item) ? null : item.produtoId,
      descricao: item.nome,
      avulso: itemVendaEhAvulso(item),
      quantidade: item.quantidade,
      valorUnitarioCentavos: item.valorUnitarioCentavos,
    }));
  }

  function preValidarTributacaoAntesDaCobranca() {
    const rodada = ++preValidacaoFiscalRef.current;
    setAvisoFiscalPagamento(null);
    if (!emitirNfceAutomaticoPdv || carrinho.length === 0) {
      return;
    }
    const itens = itensParaPreValidacaoFiscal();
    preValidarTributacaoPdvAction(itens).then(
      (resultado) => {
        if (rodada !== preValidacaoFiscalRef.current) return;
        if ("erro" in resultado) {
          setAvisoFiscalPagamento([`Não foi possível conferir a tributação antes da cobrança: ${resultado.erro}`]);
          return;
        }
        if (resultado.aplicavel && !resultado.ok) {
          setAvisoFiscalPagamento(resultado.impeditivos);
        }
      },
      () => {
        // Falha de rede na conferência não impede a venda; a emissão valida de novo.
      }
    );
  }

  function focarValorPagamento(formaId: string) {
    const seguro =
      typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(formaId)
        : formaId;
    const campo = document.querySelector<HTMLInputElement>(
      `[data-pagamento-valor="${seguro}"]`
    );
    campo?.focus();
    campo?.select();
  }

  const formaCreditoTef = escolherFormaTef(formasPagas, "credito");
  const formaDebitoTef = escolherFormaTef(formasPagas, "debito");
  const formaDinheiro = escolherFormaDinheiroPdv(formasPagas);
  const formasOrdenadas = ordenarFormasCheckoutPdv(formasPagas, {
    dinheiroId: formaDinheiro?.id,
    pixId: formaPix?.id,
    debitoId: formaDebitoTef?.id,
    creditoId: formaCreditoTef?.id,
  });

  function focarAtalhoPagamento(papel: "dinheiro" | "pix" | "debito" | "credito") {
    const id =
      papel === "dinheiro"
        ? formaDinheiro?.id
        : papel === "pix"
          ? formaPix?.id
          : papel === "debito"
            ? formaDebitoTef?.id
            : formaCreditoTef?.id;
    if (!id) return;
    selecionarFormaPagamento(id, true);
  }

  function selecionarFormaPagamento(formaId: string, trocarForma = false) {
    const forma = formasPagamento.find((item) => item.id === formaId);
    if ((ehFormaPix(forma ?? null) && !pixHabilitado) || vendaCongelada()) {
      return;
    }
    setFormaSelecionadaId(formaId);
    substituirDigitoRef.current = true;
    // Cobrança PIX já gerada não é trocada por atalho: o operador a cancela antes.
    // Tab e setas só passam pelas formas; quem troca o valor de lugar é o atalho.
    const podeTrocar = trocarForma && !pixLocal && !pixGeranet && !usarFiado;
    const semPreenchimento = podeTrocar
      ? liberarPreenchimentoPdv({
          pagamentos,
          preenchimento: preenchimentoRef.current,
          formaPagamentoId: formaId,
        })
      : pagamentos;
    const base =
      podeTrocar
        ? liberarFormaUnicaPdv({
            pagamentos: semPreenchimento,
            totalCentavos,
            formaPagamentoId: formaId,
          })
        : semPreenchimento;
    const preenchido = preencherRestanteAoSelecionarPdv({
      formas: formasPagas,
      pagamentos: base,
      totalCentavos,
      dinheiroAutomatico,
      formaPagamentoId: formaId,
    });
    setDinheiroAutomatico(preenchido.dinheiroAutomatico);
    setPagamentos(preenchido.pagamentos);
    const antes = base.find((item) => item.formaPagamentoId === formaId);
    const depois = preenchido.pagamentos.find((item) => item.formaPagamentoId === formaId);
    if (depois && depois.valorTexto !== antes?.valorTexto) {
      preenchimentoRef.current = depois;
    }
    requestAnimationFrame(() => focarValorPagamento(formaId));
  }

  function alternarFiado(marcado: boolean) {
    if (!formaFiado || !podeFiado || vendaCongelada()) {
      return;
    }

    const decisao = aoMarcarFiado({
      marcado,
      clienteId: clienteSelecionadoId,
    });

    if (decisao === "pedir_cliente") {
      setUsarFiado(false);
      setErroPagamento(MENSAGEM_FIADO_EXIGE_CLIENTE);
      abrirCliente("fiado");
      return;
    }

    setUsarFiado(marcado);
    invalidarCheckout();
    setPagamentos((atual) =>
      alternarFiadoPdv({
        formas: formasPagas,
        pagamentos: marcado
          ? liberarFormaUnicaPdv({
              pagamentos: atual,
              totalCentavos,
              formaPagamentoId: formaFiado.id,
            })
          : atual,
        totalCentavos,
        dinheiroAutomatico,
        fiadoId: formaFiado.id,
        marcado,
      })
    );
  }

  function atualizarPagamento(
    formaPagamentoId: string,
    valorTexto: string
  ) {
    if (vendaCongelada()) {
      return;
    }
    const forma = formasPagamento.find((item) => item.id === formaPagamentoId);
    if (ehFormaPix(forma ?? null) && !pixHabilitado) {
      setErroPagamento(MENSAGEM_CONFIGURE_PIX);
      return;
    }
    if (pixLocalAtivo && ehFormaPix(forma ?? null) && pixLocal) {
      const novoCentavos = textoParaCentavos(valorTexto);
      const decisao = decidirQrAposMudancaValor({
        status: pixLocal.status,
        valorQr: pixLocal.valorCentavos,
        valorNovo: novoCentavos,
      });

      if (decisao === "bloquear") {
        setErroPagamento(mensagemPixConfirmadoNaoAltera());
        return;
      }

      if (decisao === "descartar") {
        void fetch("/api/pagamentos/pix/local/descartar", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ recebimento_id: pixLocal.recebimentoId }),
        });
        setPixLocal(null);
      }
    }

    if (pixGeranetAtivo && ehFormaPix(forma ?? null) && pixGeranet) {
      const novoCentavos = textoParaCentavos(valorTexto);
      const decisao = decidirQrAposMudancaValorGeranet({
        status: pixGeranet.status,
        valorCobranca: pixGeranet.valorCentavos,
        valorNovo: novoCentavos,
      });

      if (decisao === "bloquear") {
        setErroPagamento(MENSAGEM_PIX_GERANET_PAGO_NAO_ALTERA);
        return;
      }

      if (decisao === "substituir") {
        setPixGeranet(null);
      }
    }

    invalidarCheckout();

    const participaDoResidual = formasPagas.some(
      (forma) => forma.id === formaPagamentoId
    );
    setPagamentos((atual) => {
      const distribuido = aplicarValorFormaPdv({
        formas: formasPagas,
        pagamentos: atual,
        totalCentavos,
        dinheiroAutomatico: false,
        formaPagamentoId,
        valorTexto: valorTexto.replace(/-/g, ""),
        ajustarDinheiro: false,
      });
      return distribuido.pagamentos;
    });
    if (participaDoResidual) {
      setDinheiroAutomatico(false);
    }
  }

  function usarRestante(
    formaPagamentoId: string,
    pagamentosBase = pagamentosCalculados
  ) {
    const outros =
      pagamentosBase
        .filter(
          (pagamento) =>
            pagamento.formaPagamentoId !==
            formaPagamentoId
        )
        .reduce(
          (
            acumulado,
            pagamento
          ) =>
            acumulado +
            pagamento.valorCentavos,
          0
        );

    const restante =
      Math.max(
        0,
        totalCentavos -
          outros
      );

    const valorTexto =
      centavosParaInput(
        restante
      );

    if (pagamentosBase.length === 0) {
      invalidarCheckout();
      setPagamentos([
        {
          formaPagamentoId,
          valorTexto,
        },
      ]);
      return;
    }

    atualizarPagamento(
      formaPagamentoId,
      valorTexto
    );
  }

  function selecionarCliente(
    clienteId: string
  ) {
    const resetar = deveResetarPagamentosAposCliente({
      contexto: contextoCliente,
      clienteSelecionado: true,
    });

    invalidarCheckout();
    setClienteSelecionadoId(
      clienteId
    );
    setModalCliente(false);
    setBuscaCliente("");

    if (resetar) {
      if (pixLocal) {
        void fetch("/api/pagamentos/pix/local/descartar", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ recebimento_id: pixLocal.recebimentoId }),
        });
        setPixLocal(null);
      }

      if (pixGeranet) {
        void fetch("/api/pagamentos/pix/geranet/cancelar", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ cobranca_id: pixGeranet.cobrancaId }),
        });
        resetarCheckoutPixGeranet();
      }

      setUsarFiado(true);
      if (formaFiado) {
        usarRestante(formaFiado.id, []);
      } else {
        setPagamentos(resetarPagamentosAposClienteFiado());
      }
      setErroPagamento(null);
      setModalPagamento(true);
      setContextoCliente(null);
      return;
    }

    setContextoCliente(null);
    buscaRef.current?.focus();
  }

  function removerCliente() {
    invalidarCheckout();
    setClienteSelecionadoId(
      null
    );
  }

  /** Remonta a venda de um pagamento já feito. Concluir usa a mesma chave: nada é cobrado de novo. */
  function retomarPagamentoTef({ pagamento, retomada }: PagamentoParaConcluir) {
    if (vendaCongelada()) return;
    if (carrinho.length > 0 && !window.confirm("O carrinho atual será trocado pelos itens da venda já paga. Continuar?")) return;
    limparEstadoTefDaVenda();
    pagamentoTefConfirmadoRef.current = false;
    const idempotencyKey = pagamento.chavePdv.split(":")[0];
    idempotencyRef.current = idempotencyKey;
    gravarTentativaMotor(sessionStorage, {
      idempotencyKey,
      chave: pagamento.chavePdv,
      valorCentavos: pagamento.valorCentavos,
      modalidade: pagamento.modalidade,
      origem: conectorOrigem ?? "nuvem",
      producao: pagamento.ambiente === "producao",
    });
    setCarrinho(retomada.itens);
    setCatalogoPedidoId(retomada.catalogoPedidoId);
    setPedidoObservacao(null);
    setClienteSelecionadoId(retomada.clienteId);
    setDescontoCentavos(retomada.descontoCentavos);
    setDescontoTexto(centavosParaInput(retomada.descontoCentavos));
    setUsarFiado(false);
    setDinheiroAutomatico(false);
    setPagamentos(retomada.pagamentos);
    setFormaSelecionadaId(retomada.pagamentos[0]?.formaPagamentoId ?? null);
    setErroPagamento(null);
    setAvisoPagamento("Este pagamento já foi feito na maquininha. Conclua a venda: nada será cobrado de novo.");
    setModalPagamento(true);
  }

  async function recuperarOperacaoTef() {
    if (!conectorOrigem || recuperandoOperacao) return;
    setRecuperandoOperacao(true);
    setErroPagamento(MENSAGEM_RECUPERANDO);
    try {
      const resultado = await cobrarPeloMotorCsharp({
        origem: conectorOrigem,
        comando: "recuperar_interrupcao",
      });
      setCodigoErroPagamento(resultado.codigo);
      setErroPagamento(mensagemRecuperacao(resultado.codigo) || resultado.erro);
      setVersaoPagamentosTef((atual) => atual + 1);
    } finally {
      setRecuperandoOperacao(false);
    }
  }

  async function encerrarPendenciaAdministrativa() {
    if (!conectorOrigem || encerrandoPendencia) return;
    setEncerrandoPendencia(true);
    try {
      const resultado = await cobrarPeloMotorCsharp({
        origem: conectorOrigem,
        comando: "encerrar_pendencia_administrativa",
      });
      setCodigoErroPagamento(resultado.codigo);
      setErroPagamento(resultado.erro);
    } finally {
      setEncerrandoPendencia(false);
    }
  }

  function concluirVenda(pagamentosInformados?: PagamentoDigitado[] | unknown) {
    const informados = Array.isArray(pagamentosInformados) ? pagamentosInformados : undefined;
    const pagamentosDaConclusao = informados
      ? informados
          .map((pagamento) => ({
            ...pagamento,
            valorCentavos: textoParaCentavos(pagamento.valorTexto),
            forma:
              formasPagamento.find((forma) => forma.id === pagamento.formaPagamentoId) ?? null,
          }))
          .filter((pagamento) => pagamento.valorCentavos > 0)
      : pagamentosCalculados;
    const inicioValidacao = performance.now();
    if (!caixaAberto) {
      return;
    }
    if (carrinhoVendidoRef.current === carrinho) {
      return;
    }

    setErroPagamento(
      null
    );
    setCodigoErroPagamento("");

    if (
      carrinho.length === 0
    ) {
      setErroPagamento(
        "Adicione ao menos um produto."
      );
      return;
    }

    for (const item of carrinho) {
      if (itemVendaEhAvulso(item) || !item.produtoId) {
        continue;
      }
      const produto = produtos.find((linha) => linha.id === item.produtoId);
      const checagem = avaliarQuantidadeEstoquePdv({
        permitirVendaSemEstoque,
        disponivel: Number(produto?.estoqueDisponivel) || 0,
        quantidade: item.quantidade,
      });
      if (!checagem.ok) {
        setErroPagamento(checagem.erro);
        return;
      }
    }

    if (
      !podeConcluirFiado({
        usarFiado,
        clienteId: clienteSelecionadoId,
      })
    ) {
      setErroPagamento(MENSAGEM_FIADO_EXIGE_CLIENTE);
      abrirCliente("fiado");
      return;
    }

    if (
      totalCentavos <= 0
    ) {
      setErroPagamento(
        "O total da venda deve ser maior que zero."
      );
      return;
    }

    const totalConferencia = informados
      ? pagamentosDaConclusao.reduce((soma, pagamento) => soma + pagamento.valorCentavos, 0)
      : totalInformado;
    const restanteConferencia = informados
      ? Math.max(0, totalCentavos - totalConferencia)
      : restanteCentavos;
    if (pagamentosDaConclusao.length === 0) {
      setErroPagamento(
        "Informe ao menos uma forma de pagamento."
      );
      return;
    }

    if (totalConferencia < totalCentavos) {
      setErroPagamento(
        `Ainda faltam ${dinheiroCentavos(
          restanteConferencia
        )}.`
      );
      return;
    }

    if (informados ? totalConferencia > totalCentavos : pagamentoExcedente) {
      setErroPagamento(
        avaliacaoPagamentos.mensagem ?? MENSAGEM_PAGAMENTOS_ULTRAPASSAM
      );
      return;
    }

    const documentoClienteDigitos = somenteDigitosDocumento(
      clienteSelecionado?.cpf_cnpj
    );
    const usarDocumentoCliente =
      Boolean(documentoClienteDigitos) && usarDocumentoClienteNaNota;
    if (cpfNaNotaAtivo && !usarDocumentoCliente) {
      const digitado = somenteDigitosDocumento(cpfNaNota);
      if (digitado && !cpfValido(digitado)) {
        setErroPagamento(MENSAGEM_CPF_INVALIDO);
        return;
      }
    }

    if (
      pagamentosDaConclusao.some(
        (pagamento) => ehFormaPix(pagamento.forma) && !ehPixMaquininha(pagamento.forma)
      ) &&
      !pixHabilitado
    ) {
      setErroPagamento(MENSAGEM_CONFIGURE_PIX);
      return;
    }

    if (pixLocalAtivo) {
      const pixPendente = pagamentosDaConclusao.find((pagamento) =>
        ehFormaPix(pagamento.forma) && !ehPixMaquininha(pagamento.forma)
      );

      if (pixPendente) {
        if (
          !pixLocal ||
          pixLocal.status !== "confirmado_manual" ||
          pixLocal.valorCentavos !== pixPendente.valorCentavos
        ) {
          setErroPagamento(
            mensagemBloqueioPixPendente(pixPendente.valorCentavos / 100)
          );
          return;
        }
      }
    }

    if (pixGeranetAtivo) {
      const pixPendente = pagamentosDaConclusao.find((pagamento) =>
        ehFormaPix(pagamento.forma) && !ehPixMaquininha(pagamento.forma)
      );

      if (pixPendente) {
        if (
          !pixGeranet ||
          pixGeranet.status !== "paga" ||
          pixGeranet.valorCentavos !== pixPendente.valorCentavos
        ) {
          setErroPagamento(
            pixGeranet?.status === "divergencia_valor"
              ? "PIX recebido com valor divergente. Verifique antes de continuar."
              : pixGeranet?.estado === "indeterminado"
                ? "Não foi possível confirmar automaticamente o pagamento."
                : MENSAGEM_PIX_GERANET_AGUARDANDO
          );
          return;
        }
      }
    }

    if (
      !idempotencyRef.current
    ) {
      idempotencyRef.current =
        crypto.randomUUID();
    }

    let idempotencyKey =
      idempotencyRef.current;

    if (capturaTefRef.current && !pagamentoTefConfirmadoRef.current) {
      setErroPagamento("A captura desta venda já está aberta. Escolha a opção apresentada. Nenhuma nova cobrança foi iniciada.");
      return;
    }
    if (tefLockRef.current) {
      if (bloqueioFinanceiroRef.current) {
        setErroPagamento(bloqueioFinanceiroRef.current);
      }
      return;
    }
    tefLockRef.current = true;
    let viasTefDestaVenda = comprovantesTefRef.current;
    comprovantesTefRef.current = null;

    startTransition(
      async () => {
        const correlacao =
          correlacaoFinalizacaoRef.current ?? crypto.randomUUID();
        correlacaoFinalizacaoRef.current = correlacao;
        const relogio = criarCronometroFinalizacao(correlacao, {
          incluirPdvLiberado: true,
        });
        medicaoAtualRef.current = relogio;
        if (marcoOperadorRef.current != null) {
          relogio.marcar(
            "interacao_operador",
            "operador",
            performance.now() - marcoOperadorRef.current,
            true
          );
          marcoOperadorRef.current = performance.now();
        }
        relogio.marcar(
          "validacao_frontend",
          "interface",
          performance.now() - inicioValidacao,
          true
        );
        let pdvLiberado = false;
        let vendaGravada = false;
        let cobrancaIniciada = false;
        let manterBloqueioFinanceiro = false;
        let suprimirNfceTef = false;
        const ambienteConclusao = classificarAmbienteDaConclusao({
          pagamentoJaConfirmado: pagamentoTefConfirmadoRef.current,
          producaoDaCobranca: cobrancaProducaoRef.current,
        });
        let cobrancaProducao = ambienteConclusao === "producao";
        try {
        const parcelasClassificadas = pagamentosDaConclusao.flatMap((pagamento) => {
          const modalidade = modalidadePinpadDaForma(pagamento.forma);
          if (!modalidade) {
            return [];
          }
          return [
            {
              formaPagamentoId: pagamento.formaPagamentoId,
              modalidade,
              valorCentavos: pagamento.valorCentavos,
            },
          ];
        });
        if (parcelasClassificadas.length > 1) {
          setEstadoConclusaoTef("recusada");
          setErroPagamento("Faça uma modalidade TEF por venda. Nenhuma cobrança foi iniciada.");
          return;
        }
        if (parcelasClassificadas.length === 1 && !pagamentoTefConfirmadoRef.current) {
          const previa = await validarVendaPdvAntesDaCobranca({
            descontoCentavos: descontoAplicado,
            itens: carrinho.map((item) =>
              itemVendaEhAvulso(item)
                ? {
                    origem: ORIGEM_ITEM_AVULSO,
                    descricao: item.nome,
                    quantidade: item.quantidade,
                    valorUnitarioCentavos: item.valorUnitarioCentavos,
                  }
                : {
                    origem: ORIGEM_ITEM_PRODUTO,
                    produtoId: item.produtoId as string,
                    quantidade: item.quantidade,
                  }
            ),
            pagamentos: pagamentosDaConclusao.map((pagamento) => ({
              formaPagamentoId: pagamento.formaPagamentoId,
              valorCentavos: pagamento.valorCentavos,
            })),
          });
          if (!previa.ok) {
            setEstadoConclusaoTef("recusada");
            setErroPagamento(previa.erro);
            return;
          }
          const computador = await conferirComputadorAntesDeCobrar();
          if (!computador.ok) {
            setEstadoConclusaoTef("recusada");
            setErroPagamento(computador.erro);
            return;
          }
          const parcela = parcelasClassificadas[0];
          let origemMotor = conectorOrigem;
          if (!origemMotor) {
            const descobertaMotor = await descobrirUltraPdvConector();
            if (!descobertaMotor.ok) {
              setEstadoConclusaoTef("recusada");
              setErroPagamento("O Connector local não está disponível. Nenhuma cobrança foi iniciada.");
              return;
            }
            origemMotor = descobertaMotor.origem;
            setConectorOrigem(descobertaMotor.origem);
          }
          const politicaMotor = await consultarConfigTef(origemMotor);
          cobrancaProducao = politicaMotor?.ambiente === "producao";
          cobrancaProducaoRef.current = cobrancaProducao;
          const requisitosProducao = Array.isArray(politicaMotor?.requisitosProducao)
            ? politicaMotor.requisitosProducao.filter((item: { id?: unknown; ok?: unknown }): item is { id: string; ok: boolean } => typeof item?.id === "string" && typeof item?.ok === "boolean")
            : [];
          let politicaAtual = politicaMotor;
          let proximaCobranca = decidirProximaCobranca({
            pendencia: typeof politicaAtual?.pendencia === "string" ? politicaAtual.pendencia : "",
            chavePendente: typeof politicaAtual?.chavePendente === "string" ? politicaAtual.chavePendente : "",
            modalidade: parcela.modalidade,
            valorCentavos: parcela.valorCentavos,
          });
          if (
            proximaCobranca.acao === "aguardar"
            && (politicaAtual?.pendencia === "executando" || politicaAtual?.pendencia === "resultado_desconhecido")
          ) {
            setErroPagamento(MENSAGEM_RECUPERANDO);
            const recuperada = await cobrarPeloMotorCsharp({
              origem: origemMotor,
              comando: "recuperar_interrupcao",
            });
            if (!recuperacaoLiberouTerminal(recuperada.codigo)) {
              setEstadoConclusaoTef("aguardando");
              setCodigoErroPagamento(recuperada.codigo);
              setErroPagamento(mensagemRecuperacao(recuperada.codigo) || recuperada.erro);
              return;
            }
            politicaAtual = await consultarConfigTef(origemMotor);
            proximaCobranca = decidirProximaCobranca({
              pendencia: typeof politicaAtual?.pendencia === "string" ? politicaAtual.pendencia : "",
              chavePendente: typeof politicaAtual?.chavePendente === "string" ? politicaAtual.chavePendente : "",
              modalidade: parcela.modalidade,
              valorCentavos: parcela.valorCentavos,
            });
          }
          if (proximaCobranca.acao === "aguardar") {
            setEstadoConclusaoTef("aguardando");
            setEstadosVendaTef([]);
            setErroPagamento(proximaCobranca.erro);
            return;
          }
          if (proximaCobranca.acao === "confirmar") {
            if (!podeRetomarConfirmacao(requisitosProducao, "aguardando_confirmacao")) {
              setEstadoConclusaoTef("recusada");
              setErroPagamento(politicaMotor?.mensagem || "A configuração TEF da empresa não autorizou a cobrança. Nenhuma cobrança foi iniciada.");
              return;
            }
            const idPendente = proximaCobranca.chave.split(":")[0] ?? "";
            idempotencyKey = idPendente;
            idempotencyRef.current = idPendente;
          } else if (!politicaMotor?.podeCobrar) {
            setEstadoConclusaoTef("recusada");
            setErroPagamento(politicaMotor?.mensagem || "A configuração TEF da empresa não autorizou a cobrança. Nenhuma cobrança foi iniciada.");
            return;
          }
          setEstadoConclusaoTef("executando");
          const chaveMotor = proximaCobranca.acao === "confirmar"
            ? proximaCobranca.chave
            : `${idempotencyKey}:${parcela.modalidade}:${parcela.valorCentavos}`;
          const retomada = decidirRetomadaMotor({
            tentativa: lerTentativaMotor(sessionStorage),
            modalidade: parcela.modalidade,
            valorCentavos: parcela.valorCentavos,
            ocupado: false,
          });
          if (proximaCobranca.acao !== "confirmar" && retomada.acao === "finalizar") {
            idempotencyKey = retomada.tentativa.idempotencyKey;
            idempotencyRef.current = idempotencyKey;
            cobrancaProducao = retomada.tentativa.producao;
            cobrancaProducaoRef.current = cobrancaProducao;
            pagamentoTefConfirmadoRef.current = true;
            tefMotorConfirmadoRef.current = {
              origem: retomada.tentativa.origem,
              chave: retomada.tentativa.chave,
              valorCentavos: retomada.tentativa.valorCentavos,
              producao: retomada.tentativa.producao,
            };
            if (!cobrancaProducao) suprimirNfceTef = true;
            setEstadoConclusaoTef("confirmada");
            setEstadosVendaTef([
              cobrancaProducao
                ? "O pagamento de produção já está confirmado. A venda será registrada sem nova cobrança."
                : "A homologação já confirmou a operação. Nenhuma nova cobrança foi iniciada.",
            ]);
          } else {
          cobrancaIniciada = true;
          let resultadoMotor = proximaCobranca.acao === "confirmar"
            ? await cobrarPeloMotorCsharp({
                origem: origemMotor,
                comando: "confirmar",
                chave: proximaCobranca.chave,
              })
            : await relogio.medir("tef_pagamento", "tef", () => cobrarPeloMotorCsharp({
                origem: origemMotor,
                comando: "vender",
                modalidade: parcela.modalidade,
                valorCentavos: parcela.valorCentavos,
                parcelas: 1,
                chave: chaveMotor,
                retomada: {
                  versao: 1,
                  itens: carrinho,
                  clienteId: clienteSelecionadoId,
                  descontoCentavos: descontoAplicado,
                  catalogoPedidoId,
                  pagamentos: pagamentosDaConclusao.map((pagamento) => ({
                    formaPagamentoId: pagamento.formaPagamentoId,
                    valorTexto: pagamento.valorTexto,
                  })),
                } satisfies RetomadaVenda,
              }));
          if (resultadoMotor.fase === "captura") {
            const proxima = {
              fase: faseDaCaptura(resultadoMotor.tipoDado, resultadoMotor.opcoes),
              menu: { prompt: resultadoMotor.prompt, opcoes: resultadoMotor.opcoes },
              mensagem: resultadoMotor.erro,
              origem: origemMotor,
              dispositivoId: "",
              sessao: resultadoMotor.sessao ?? "",
              chave: chaveMotor,
              oculto: resultadoMotor.oculto,
              valorCentavos: parcela.valorCentavos,
              qrcode: resultadoMotor.qrcode || undefined,
            };
            capturaTefRef.current = proxima;
            setCapturaTef(proxima);
            setErroPagamento(null);
            return;
          }
          if (resultadoMotor.codigo === "aguardando_confirmacao" && resultadoMotor.nativo) {
            resultadoMotor = await cobrarPeloMotorCsharp({
              origem: origemMotor,
              comando: "confirmar",
              chave: resultadoMotor.chave ?? chaveMotor,
            });
          }
          if (!resultadoMotor.pagamentoRecebido) {
            setEstadoConclusaoTef(resultadoMotor.codigo.includes("desconhecido") ? "resultado_desconhecido" : "recusada");
            setCodigoErroPagamento(resultadoMotor.codigo);
            setErroPagamento(resultadoMotor.erro);
            return;
          }
          pagamentoTefConfirmadoRef.current = true;
          tefMotorConfirmadoRef.current = {
            origem: origemMotor,
            chave: resultadoMotor.chave ?? chaveMotor,
            valorCentavos: parcela.valorCentavos,
            producao: cobrancaProducao,
          };
          if (resultadoMotor.comprovantes) {
            viasTefDestaVenda = resultadoMotor.comprovantes;
          }
          if (parcela.modalidade === "debito" || parcela.modalidade === "credito" || parcela.modalidade === "pix") {
            gravarTentativaMotor(sessionStorage, {
              idempotencyKey,
              chave: resultadoMotor.chave ?? chaveMotor,
              valorCentavos: parcela.valorCentavos,
              modalidade: parcela.modalidade,
              origem: origemMotor,
              producao: cobrancaProducao,
            });
          }
          if (!cobrancaProducao) suprimirNfceTef = true;
          setEstadoConclusaoTef("confirmada");
          setEstadosVendaTef([
            cobrancaProducao
              ? "A operação TEF de produção foi confirmada."
              : "A homologação confirmou a operação. A NFC-e comercial não será emitida.",
          ]);
          }
        }
        if (pagamentoTefConfirmadoRef.current && !cobrancaProducao) {
          suprimirNfceTef = true;
        }
        const cobrancasTef: CobrancaTefPronta[] = [];
        const origemTef = conectorOrigem;

        const avisoAutorizacao =
          cobrancasTef.map((item) => item.avisoModalidade).find((item) => item) ?? null;
        if (avisoAutorizacao) {
          setAvisoPagamento(avisoAutorizacao);
        }
        let indiceEfeito = 0;
        let formaAutorizadaAusente: "debito" | "credito" | null = null;
        let operacaoFormaAusente: string | null = null;
        const parcelasVenda = pagamentosDaConclusao.map((pagamento) => {
          const solicitada = classificarFormaTef(pagamento.forma);
          if (!solicitada) {
            return pagamento;
          }
          const efeito = cobrancasTef[indiceEfeito++];
          if (
            !efeito?.modalidadeEfetiva ||
            efeito.modalidadeEfetiva === solicitada
          ) {
            return pagamento;
          }
          const forma = formaDaModalidadeEfetiva(
            formasPagamento,
            efeito.modalidadeEfetiva,
            pagamento.formaPagamentoId
          );
          if (!forma) {
            formaAutorizadaAusente = efeito.modalidadeEfetiva;
            operacaoFormaAusente = efeito.operacaoId;
            return pagamento;
          }
          return { ...pagamento, formaPagamentoId: forma.id, forma };
        });
        if (formaAutorizadaAusente) {
          if (operacaoFormaAusente) {
            await fetch("/api/pdv/tef/pendencia-forma", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ operacaoId: operacaoFormaAusente }),
            }).catch(() => undefined);
          }
          setErroPagamento(mensagemFormaAusente(formaAutorizadaAusente));
          return;
        }
        if (
          parcelasVenda.some(
            (pagamento, indice) =>
              pagamento.formaPagamentoId !== pagamentosDaConclusao[indice]?.formaPagamentoId
          )
        ) {
          setPagamentos(
            parcelasVenda.map((pagamento) => ({
              formaPagamentoId: pagamento.formaPagamentoId,
              valorTexto: pagamento.valorTexto,
            }))
          );
        }

        let indiceCartaoTef = 0;
        const gravacao =
          await relogio.medir("persistencia_venda", "supabase", () =>
            enviarVendaPdv(
            {
              idempotencyKey,
              clienteId:
                clienteSelecionadoId,
              descontoCentavos:
                descontoAplicado,
              trocoCentavos,
              itens:
                carrinho.map(
                  (item) =>
                    itemVendaEhAvulso(item)
                      ? {
                          origem: ORIGEM_ITEM_AVULSO,
                          descricao: item.nome,
                          quantidade: item.quantidade,
                          valorUnitarioCentavos: item.valorUnitarioCentavos,
                        }
                      : {
                          origem: ORIGEM_ITEM_PRODUTO,
                          produtoId: item.produtoId as string,
                          quantidade: item.quantidade,
                        }
                ),
              pagamentos:
                parcelasVenda.map(
                  (pagamento) => {
                    const modalidadeTef = classificarFormaTef(pagamento.forma);
                    const modalidadePinpad = modalidadePinpadDaForma(pagamento.forma);
                    const cobrancaTef = modalidadeTef
                      ? cobrancasTef[indiceCartaoTef++]
                      : undefined;
                    const motorConfirmado = tefMotorConfirmadoRef.current;
                    return {
                    formaPagamentoId:
                      pagamento.formaPagamentoId,
                    valorCentavos:
                      pagamento.valorCentavos,
                    pixLocalRecebimentoId:
                      pixLocalAtivo &&
                      ehFormaPix(pagamento.forma) &&
                      pixLocal?.status === "confirmado_manual"
                        ? pixLocal.recebimentoId
                        : pixGeranetAtivo &&
                            ehFormaPix(pagamento.forma) &&
                            pixGeranet?.status === "paga"
                          ? pixGeranet.cobrancaId
                          : null,
                    tefOperacaoId: cobrancaTef?.operacaoId ?? null,
                    tefVinculoSegredo: cobrancaTef?.vinculoSegredo ?? null,
                    cartaoManual:
                      Boolean(modalidadeTef) &&
                      cartaoManualConfirmado &&
                      !cobrancaTef,
                    motorChave:
                      modalidadePinpad &&
                      motorConfirmado !== null &&
                      motorConfirmado.valorCentavos === pagamento.valorCentavos
                        ? motorConfirmado.chave
                        : null,
                    };
                  }
                ),
              observacao: pedidoObservacao,
              catalogoPedidoId,
              cpfNaNota:
                cpfNaNotaAtivo &&
                !usarDocumentoCliente
                  ? cpfNaNota
                  : null,
              usarDocumentoClienteNaNota: usarDocumentoCliente,
              motorOrigem: tefMotorConfirmadoRef.current?.origem ?? null,
              ambienteCobranca: tefMotorConfirmadoRef.current
                ? tefMotorConfirmadoRef.current.producao
                  ? "producao"
                  : "homologacao"
                : null,
              correlacao,
            }
            )
          ).catch((error: unknown) => {
            // Sessão encerrada redireciona pelo próprio Next.
            unstable_rethrow(error);
            return null;
          });

        // Sem resposta, a venda pode existir. Carrinho, pagamentos e chave ficam
        // como estão: a nova tentativa envia a mesma venda e o banco a devolve.
        if (!gravacao || (!gravacao.ok && gravacao.codigo === "RESULTADO_INCERTO")) {
          vendaIncertaRef.current = true;
          setVendaIncerta(true);
          setErroPagamento(MENSAGEM_VENDA_VERIFICAR_PDV);
          return;
        }
        const resultado = gravacao;
        vendaIncertaRef.current = false;
        setVendaIncerta(false);

        if (!resultado.ok) {
          if (cobrancasTef.length > 0 && origemTef && !tefMotorConfirmadoRef.current) {
            await desfazerCobrancasTef({
              operacoes: cobrancasTef,
              origem: origemTef,
              idempotencyKeyVenda: idempotencyKey,
              medicao: relogio,
            });
          }
          if (tefMotorConfirmadoRef.current) {
            setEstadoConclusaoTef("confirmada");
          }
          setErroPagamento(
            resultado.codigo === CODIGO_COMPUTADOR &&
              (tefMotorConfirmadoRef.current ||
                pagamentosDaConclusao.some((item) => ehFormaPix(item.forma)))
              ? `${resultado.erro} O pagamento já recebido está guardado: conclua de novo nesta tela, sem cobrar outra vez.`
              : resultado.erro
          );
          return;
        }

        let avisoTef: string | null = null;
        if (cobrancasTef.length > 0 && origemTef) {
          if (resultado.tefConfirmacaoLiberada) {
            const confirmacao = await confirmarTefAposVenda({
              vendaId: resultado.vendaId,
              operacoes: cobrancasTef,
              origem: origemTef,
              medicao: relogio,
            });
            if (!confirmacao.ok) {
              setEstadoConclusaoTef("resultado_desconhecido");
              avisoTef = confirmacao.erro;
            } else {
              setEstadoConclusaoTef("confirmada");
            }
          } else {
            avisoTef =
              "A venda foi registrada, mas a confirmação TEF não foi liberada. Não cobre novamente.";
          }
        }

        const vendaId = resultado.vendaId;
        const houveMotor = tefMotorConfirmadoRef.current !== null;
        const pagamentosDaVenda = parcelasVenda;
        const emissaoFiscal = decidirEmissaoAposConfirmacao({
          emitirAutomatico: Boolean(emitirNfceAutomaticoPdv),
          temMotor: houveMotor,
          supressaoLocal: suprimirNfceTef,
          ambienteLocal: ambienteConclusao,
          supressaoServidor: resultado.suprimirNfceComercial === true,
          ambienteServidor: resultado.ambienteMotor === "producao" || resultado.ambienteMotor === "homologacao"
            ? resultado.ambienteMotor
            : "",
        });
        const suprimirNfce = !emissaoFiscal.emitir;
        let avisoHomologacao: string | null = null;
        if (!emissaoFiscal.emitir) {
          avisoHomologacao = emissaoFiscal.avisoHomologacao
            ? "A homologação confirmou a operação. A NFC-e comercial não foi emitida."
            : null;
        }
        const houveTef = cobrancasTef.length > 0 || houveMotor;
        const confirmacaoLiberada = resultado.tefConfirmacaoLiberada === true || houveMotor;
        const bloqueioFinanceiro = confirmacaoFinanceiraPendente({
          houveTef,
          confirmacaoLiberada,
          confirmacaoOk: !avisoTef,
        });
        if (bloqueioFinanceiro) {
          manterBloqueioFinanceiro = true;
          bloqueioFinanceiroRef.current =
            avisoTef ||
            "A confirmação financeira ainda está pendente. Não inicie outra cobrança.";
        }

        // Daqui em diante a venda existe. Gaveta, NFC-e e papel correm fora desta
        // transição, sempre ligados a este vendaId.
        vendaGravada = true;
        const viasDaVenda = viasTefDestaVenda;
        viasTefDaVendaRef.current = viasDaVenda ? { vendaId, vias: viasDaVenda } : null;
        const inicioVisual = performance.now();
        const venda: ResumoVendaConcluida = {
          vendaId,
          numero:
            resultado.numero,
          totalCentavos:
            resultado.valorTotalCentavos,
          trocoCentavos,
          fiscal: suprimirNfce
            ? null
            : {
                emitindo: true,
                kind: null,
                status: null,
                mensagem: "Emitindo NFC-e...",
                emissaoId: null,
                danfeDisponivel: false,
              },
          avisoHomologacao,
          avisoGaveta: avisoTef,
          avisoModalidade: avisoAutorizacao,
        };
        vendaNaTelaRef.current = vendaId;
        carrinhoVendidoRef.current = carrinho;
        setUltimaVenda(venda);
        setVendaAnterior(null);
        setAndamentoPosVenda({
          vendaId,
          imprimirMarcado: imprimirApos,
          bloqueioFinanceiro,
          comercial: imprimirApos ? "em_andamento" : "nao_solicitada",
          tef: houveMotor ? "em_andamento" : "nao_solicitada",
          erroTef: null,
        });
        geracaoImpressaoRef.current += 1;
        setImpressaoPos({
          vendaId: null,
          status: "idle",
          erro: null,
          mensagem: null,
          destino: { tipo: "nenhum" },
        });

        const vendidos = carrinho.map((item) => ({
          produtoId: item.produtoId,
          quantidade: item.quantidade,
        }));
        setProdutos((atual) => baixarEstoqueLocal(atual, vendidos));
        setCarrinho([]);
        setCatalogoPedidoId(null);
        setPedidoObservacao(null);
        setClienteSelecionadoId(
          null
        );
        setDescontoCentavos(0);
        setDescontoTexto(
          "0,00"
        );
        setPagamentos([]);
        setDinheiroAutomatico(true);
        setFormaSelecionadaId(null);
        setPixLocal(null);
        resetarCheckoutPixGeranet();
        setUsarFiado(false);
        setCpfNaNotaAtivo(false);
        setCpfNaNota("");
        setUsarDocumentoClienteNaNota(true);
        setBusca("");
        setQuantidadeDigitada("1");
        setModalPagamento(
          false
        );
        setErroPagamento(
          null
        );
        relogio.definirVenda(vendaId);
        relogio.marcar(
          "atualizacao_visual",
          "interface",
          performance.now() - inicioVisual,
          true
        );

        idempotencyRef.current =
          null;
        chavesTefRef.current = {};
        pagamentoTefConfirmadoRef.current = false;
        limparEstadoTefDaVenda();
        limparTentativaMotor(sessionStorage);
        // Grava a venda no journal deste computador. Se falhar, a próxima conferência refaz.
        if (houveMotor) void sincronizarPagamentosTef().finally(() => setVersaoPagamentosTef((atual) => atual + 1));
        void atualizarCatalogo();

        const abrirGavetaDaVenda = async () => {
          let avisoGaveta: string | null = null;
          try {
            const gaveta = await relogio.medir("gaveta", "impressao", () =>
              executarAberturaGaveta({
                origem: "venda",
                vendaId,
                exigirCaixaAberto: false,
              })
            );
            if (!gaveta.ok) {
              avisoGaveta = MENSAGEM_GAVETA_VENDA_SEM_ABRIR;
            }
          } catch {
            avisoGaveta = MENSAGEM_GAVETA_VENDA_SEM_ABRIR;
          }
          if (avisoGaveta) {
            setUltimaVenda((atual) =>
              atual?.vendaId === vendaId ? { ...atual, avisoGaveta } : atual
            );
            setToastPdv(avisoGaveta);
          }
        };

        const registrarAndamento = (mudanca: Partial<AndamentoPosVenda>) =>
          setAndamentoPosVenda((atual) =>
            atual?.vendaId === vendaId ? { ...atual, ...mudanca } : atual
          );

        const acompanharPosVenda = async () => {
          let fiscalParaImpressao: FiscalUltimaVenda | null = null;
          if (emissaoFiscal.emitir) {
            const fiscal = await relogio.medir("nfce_emissao", "nfce", () =>
              chamarEmissaoNfceVenda({
                vendaId,
                ambiente: ambienteFiscal === 1 ? 1 : 2,
                correlacao,
              }).catch(() => ({
                ok: false,
                autorizada: false,
                status: "erro",
                mensagem: "A NFC-e não foi emitida. O pagamento permanece na venda e a emissão pode ser recuperada.",
                emissaoId: null,
                serie: null,
                numero: null,
                kind: "erro" as const,
              }))
            );
            const falhaFiscal = fiscal.autorizada ? null : decidirFalhaFiscalMotor();
            const danfeDisponivel =
              fiscal.kind === "autorizada" && Boolean(fiscal.emissaoId);
            fiscalParaImpressao = {
              emitindo: false,
              kind: fiscal.kind,
              status: fiscal.status,
              mensagem: falhaFiscal?.repetirCobranca
                ? "A emissão fiscal falhou, mas o pagamento confirmado não será repetido."
                : fiscal.mensagem,
              emissaoId: fiscal.emissaoId,
              danfeDisponivel,
            };
            const fiscalFinal = fiscalParaImpressao;
            if (vendaNaTelaRef.current === vendaId) {
              setUltimaVenda((atual) =>
                atual && atual.vendaId === vendaId
                  ? {
                      ...atual,
                      fiscal: fiscalFinal,
                    }
                  : atual
              );
            } else if (fiscal.kind !== "autorizada") {
              anotarPendencia(venda, `NFC-e não autorizada. ${fiscal.mensagem}`.trim());
            }
          }

          const plano = planejarPosVenda({
            houveTef,
            confirmacaoLiberada,
            confirmacaoOk: !avisoTef,
            emitirNfce: emissaoFiscal.emitir,
            nfceAutorizada:
              fiscalParaImpressao?.kind === "autorizada" &&
              fiscalParaImpressao.status === "autorizada",
            documentoDisponivel: Boolean(
              fiscalParaImpressao?.danfeDisponivel && fiscalParaImpressao.emissaoId
            ),
          });
          const corrida = iniciarImpressaoSemBloquear({
            liberarCaixa: plano.liberarCaixa,
            aoLiberar: () => {
              pdvLiberado = true;
            },
            imprimir: imprimirApos && plano.imprimirEmSegundoPlano
              ? () =>
                  tentarImpressaoPosVenda(
                    vendaId,
                    fiscalParaImpressao,
                    false,
                    relogio,
                    Boolean(viasDaVenda) && !permitirReciboComercialNaVendaTef(preferenciaTef)
                  )
              : null,
          });
          const comercial =
            (await corrida.impressao.catch(() => "falhou" as const)) ?? "nao_solicitada";
          registrarAndamento({ comercial });
          if (comercial === "falhou" && vendaNaTelaRef.current !== vendaId) {
            anotarPendencia(
              venda,
              fiscalParaImpressao?.kind === "autorizada"
                ? "O DANFE não foi impresso."
                : "O recibo não foi impresso."
            );
          }
        };

        // O comprovante do cartão não depende do recibo, da NFC-e nem da opção
        // Imprimir: segue só a configuração de vias do TEF.
        const imprimirComprovantesDoCartao = async () => {
          if (!houveMotor) {
            return;
          }
          const vias = viasDaVenda
            ? await imprimirViasTef(vendaId, viasDaVenda).catch(() => ({
                estado: "falhou" as const,
                erro: "Não foi possível imprimir o comprovante do cartão.",
              }))
            : {
                estado: "nao_impressa" as const,
                erro: "O comprovante do cartão não está nesta tela. Reimprima pelo menu TEF.",
              };
          registrarAndamento({ tef: vias.estado, erroTef: vias.erro });
          if (vias.estado === "falhou" && vendaNaTelaRef.current !== vendaId) {
            anotarPendencia(venda, "O comprovante do cartão não foi impresso.");
          }
        };

        if (
          deveAbrirGavetaAposVenda({
            configAtiva: abrirGavetaAposVendaDinheiro,
            pagamentos: pagamentosDaVenda,
          })
        ) {
          void abrirGavetaDaVenda();
        }
        void Promise.allSettled([
          acompanharPosVenda(),
          imprimirComprovantesDoCartao(),
        ]).then(() => relogio.publicarResumo(pdvLiberado));
        } catch (error) {
          unstable_rethrow(error);
          console.error("[pdv] falha ao concluir a venda", error);
          if (!vendaGravada) {
            if (pagamentoTefConfirmadoRef.current) {
              setEstadoConclusaoTef("confirmada");
              setErroPagamento(
                "O pagamento no cartão já foi aprovado, mas a venda ainda não foi registrada. Conclua de novo: nenhuma nova cobrança será feita."
              );
            } else if (cobrancaIniciada) {
              setEstadoConclusaoTef("resultado_desconhecido");
              setErroPagamento(
                "O cartão ficou com resultado desconhecido. Use Recuperar operação TEF. Nenhuma nova cobrança foi iniciada."
              );
            } else {
              setErroPagamento(
                "Não foi possível concluir a venda. Nenhuma cobrança foi iniciada. Tente novamente."
              );
            }
          }
        } finally {
          if (!vendaGravada) {
            relogio.publicarResumo(false);
            // A venda ainda vai ser registrada: os comprovantes continuam com ela.
            comprovantesTefRef.current ??= viasTefDestaVenda;
          } else if (!manterBloqueioFinanceiro) {
            correlacaoFinalizacaoRef.current = null;
            marcoOperadorRef.current = null;
            bloqueioFinanceiroRef.current = null;
          }
          medicaoAtualRef.current = null;
          if (!manterBloqueioFinanceiro) {
            tefLockRef.current = false;
          }
        }
      }
    );
  }

  async function responderCaptura(valor: string, cancelar = false) {
    const atual = capturaTefRef.current;
    if (!atual || respostaTefRef.current || !atual.sessao) {
      return;
    }
    respostaTefRef.current = true;
    if (cancelar) {
      setEstadosVendaTef(["Cancelando a operação. Aguarde o resultado da biblioteca."]);
    }
    try {
      let corpo = await cobrarPeloMotorCsharp({
        origem: atual.origem,
        comando: "responder",
        sessao: atual.sessao,
        valor,
        chave: atual.chave,
        ...(cancelar ? { cancelar: true } : {}),
      });
      if (corpo.fase === "captura" && !cancelar) {
        const proxima = {
          ...atual,
          fase: faseDaCaptura(corpo.tipoDado, corpo.opcoes),
          menu: { prompt: corpo.prompt, opcoes: corpo.opcoes },
          mensagem: corpo.erro,
          sessao: corpo.sessao ?? atual.sessao,
          oculto: corpo.oculto,
          qrcode: corpo.qrcode || undefined,
        };
        capturaTefRef.current = proxima;
        setCapturaTef(proxima);
        setEstadoConclusaoTef("executando");
        setEstadosVendaTef(proxima.fase === "menu" ? [] : [proxima.mensagem]);
        setErroPagamento(null);
        return;
      }
      if (!cancelar && corpo.codigo === "aguardando_confirmacao" && corpo.nativo) {
        corpo = await cobrarPeloMotorCsharp({
          origem: atual.origem,
          comando: "confirmar",
          chave: corpo.chave ?? atual.chave,
        });
      }
      capturaTefRef.current = null;
      setCapturaTef(null);
      if (corpo.pagamentoRecebido) {
        pagamentoTefConfirmadoRef.current = true;
        tefMotorConfirmadoRef.current = {
          origem: atual.origem,
          chave: corpo.chave ?? atual.chave,
          valorCentavos: atual.valorCentavos,
          producao: cobrancaProducaoRef.current,
        };
        if (corpo.comprovantes) {
          comprovantesTefRef.current = corpo.comprovantes;
        }
        const chaveConfirmada = corpo.chave ?? atual.chave;
        const partesChave = chaveConfirmada.split(":");
        const modalidadeConfirmada = partesChave.at(-2);
        const idempotenciaConfirmada = partesChave.slice(0, -2).join(":");
        if ((modalidadeConfirmada === "debito" || modalidadeConfirmada === "credito" || modalidadeConfirmada === "pix") && idempotenciaConfirmada) {
          gravarTentativaMotor(sessionStorage, {
            idempotencyKey: idempotenciaConfirmada,
            chave: chaveConfirmada,
            valorCentavos: atual.valorCentavos,
            modalidade: modalidadeConfirmada,
            origem: atual.origem,
            producao: cobrancaProducaoRef.current,
          });
        }
        setEstadoConclusaoTef("confirmada");
        setEstadosVendaTef(["Pagamento aprovado. Registrando a venda."]);
        concluirVenda();
        return;
      }
      const cancelada = cancelar || corpo.codigo === "interrompida" || /cancelad/i.test(corpo.erro);
      setEstadoConclusaoTef(
        corpo.codigo.includes("desconhecido")
          ? "resultado_desconhecido"
          : corpo.codigo === "aguardando_confirmacao"
            ? "aguardando_confirmacao"
            : cancelada
              ? "cancelada"
              : "recusada"
      );
      const erroCaptura = corpo.erro || "";
      setErroPagamento(
        corpo.codigo === "resultado_desconhecido" ||
        /aguardando confirmação|nenhuma nova cobrança foi iniciada|nenhuma cobrança foi iniciada/i.test(erroCaptura)
          ? erroCaptura
          : mensagemCobrancaNaoConcluida(erroCaptura)
      );
    } finally {
      respostaTefRef.current = false;
    }
  }

  async function pedirInterrupcaoCaptura() {
    const atual = capturaTefRef.current;
    if (!atual?.sessao) {
      setErroPagamento("Não há captura aberta para interromper.");
      return;
    }
    if (pagamentoTefConfirmadoRef.current || estadoConclusaoTef === "aguardando_confirmacao" || estadoConclusaoTef === "confirmada") {
      setErroPagamento("O pagamento já foi autorizado. Voltar não cancela a venda. Nenhuma nova cobrança foi iniciada.");
      return;
    }
    setEstadosVendaTef(["Cancelamento solicitado. Aguarde o retorno da biblioteca. Nenhuma nova cobrança foi iniciada."]);
    if (respostaTefRef.current) {
      await cobrarPeloMotorCsharp({
        origem: atual.origem,
        comando: "responder",
        sessao: atual.sessao,
        valor: "",
        chave: atual.chave,
        cancelar: true,
      });
      return;
    }
    await responderCaptura("", true);
  }

  function solicitarSaidaPagamento() {
    if (vendaIncertaRef.current) {
      setErroPagamento(MENSAGEM_VENDA_VERIFICAR_PDV);
      return;
    }
    if (isPending) {
      return;
    }
    const navegacao = decidirNavegacaoPagamentoTef({
      fase: capturaTefRef.current?.fase ?? null,
      pagamentoConfirmado: pagamentoTefConfirmadoRef.current,
      estado: estadoConclusaoTef,
    });
    if (navegacao.acao === "cancelar-interacao") {
      void pedirInterrupcaoCaptura();
      return;
    }
    if (navegacao.acao !== "voltar") {
      setErroPagamento(navegacao.mensagem);
      return;
    }
    if (impedeFechamentoPagamento(estadoConclusaoTef)) {
      setErroPagamento("Há uma operação TEF em andamento. Aguarde o resultado. Nenhuma nova cobrança foi iniciada.");
      return;
    }
    if (pixGeranetAtivo && pixGeranet?.status === "pendente") {
      setDescartarGeranetAberto(true);
      return;
    }
    setModalPagamento(false);
  }

  function solicitarCancelamentoOperacao() {
    const navegacao = decidirNavegacaoPagamentoTef({
      fase: capturaTefRef.current?.fase ?? null,
      pagamentoConfirmado: pagamentoTefConfirmadoRef.current,
      estado: estadoConclusaoTef,
    });
    if (navegacao.acao === "cancelar-interacao") {
      void pedirInterrupcaoCaptura();
      return;
    }
    setErroPagamento(navegacao.acao === "voltar"
      ? "Não há operação TEF para cancelar."
      : navegacao.mensagem);
  }

  useEffect(() => {
    if (!modalPagamento || !dinheiroAutomatico) {
      return;
    }

    setPagamentos((atual) =>
      sincronizarDinheiroResidualPdv({
        formas: formasPagas,
        pagamentos: atual,
        totalCentavos,
      })
    );
  }, [modalPagamento, dinheiroAutomatico, totalCentavos]);

  useEffect(() => {
    if (
      !modalPagamento ||
      modalDesconto ||
      modalCliente ||
      !formaSelecionadaId
    ) {
      return;
    }

    const formaId = formaSelecionadaId;
    const frame = requestAnimationFrame(() => focarValorPagamento(formaId));
    return () => cancelAnimationFrame(frame);
  }, [modalPagamento, modalDesconto, modalCliente, formaSelecionadaId]);

  useEffect(() => {
    /** Resumo aberto: nenhuma tecla alcança a venda que está por trás. */
    function tecladoDoResumo(event: KeyboardEvent) {
      const alvo = event.target instanceof HTMLElement ? event.target : null;
      const detector = registrarTeclaBusca(
        detectorResumoRef.current,
        event.key,
        event.timeStamp
      );
      detectorResumoRef.current = detector;
      const acao = decidirTeclaResumoVenda({
        tecla: event.key,
        repetida: event.repeat,
        comModificador: event.ctrlKey || event.altKey || event.metaKey,
        focoEmBotao: Boolean(alvo?.closest("button, a")),
        leituraEmCurso: pareceLeituraScanner(detector, event.timeStamp),
        exigeAtencao: resumoExigeAtencao,
        bloqueioFinanceiro: Boolean(bloqueioFinanceiroRef.current),
      });

      if (acao === "padrao") {
        return;
      }
      if (acao === "nova-venda-digitando") {
        // O campo de busca precisa existir para o teclado antes de a tecla ser
        // escrita; por isso a tela é atualizada agora, e não depois.
        flushSync(() => {
          iniciarNovaVenda();
        });
        buscaRef.current?.focus();
        detectorScannerRef.current = registrarTeclaBusca(
          detectorScannerVazio(),
          event.key,
          event.timeStamp
        );
        return;
      }
      event.preventDefault();
      if (acao === "nova-venda") {
        iniciarNovaVenda();
      } else if (acao === "imprimir") {
        imprimirNoResumo();
      }
    }

    function teclado(
      event: KeyboardEvent
    ) {
      if (caixaAberto && ultimaVenda) {
        tecladoDoResumo(event);
        return;
      }

      // Tecla presa não pode abrir o pagamento e já concluir a venda.
      if (event.repeat && /^(F\d+|Enter|Escape)$/.test(event.key)) {
        event.preventDefault();
        return;
      }

      if (!caixaAberto) {
        if (
          event.key === "F2" ||
          event.key === "F3" ||
          event.key === "F4" ||
          event.key === "F5"
        ) {
          event.preventDefault();
        }
        return;
      }

      if (
        modalPagamento &&
        !modalDesconto &&
        !modalCliente &&
        !descartarGeranetAberto
      ) {
        const atalho = atalhoCampoPagamentoPdv(event.key);
        if (atalho) {
          event.preventDefault();
          focarAtalhoPagamento(atalho);
          return;
        }
        if (event.key === "F8") {
          event.preventDefault();
          alternarFiado(!usarFiado);
          return;
        }
        if (event.key === "F9") {
          event.preventDefault();
          if (!isPending) {
            setImprimirApos((atual) => !atual);
          }
          return;
        }
        if (event.key === "F10") {
          event.preventDefault();
          if (!isPending) {
            concluirVenda();
          }
          return;
        }
      }

      if (
        modalPagamento &&
        !modalDesconto &&
        !modalCliente &&
        !descartarGeranetAberto &&
        event.key !== "F2" &&
        event.key !== "F3" &&
        event.key !== "F4" &&
        event.key !== "F5" &&
        event.key !== "Escape"
      ) {
        const alvo = event.target instanceof HTMLElement ? event.target : null;
        const campoLivre =
          Boolean(alvo?.closest("input, textarea, select")) &&
          !alvo?.closest("[data-pagamento-formas]");
        const noValor = Boolean(alvo?.closest("[data-pagamento-valor]"));
        const ids = formasOrdenadas.map((forma) => forma.id);

        const detector = registrarTeclaBusca(
          detectorPagamentoRef.current,
          event.key,
          event.timeStamp
        );
        detectorPagamentoRef.current = detector;
        if (event.key.length === 1 && detector.charsNoBurst === 1) {
          pagamentoAntesDaLeituraRef.current = { pagamentos, dinheiroAutomatico };
        }

        // Nas pontas da lista o Tab segue adiante: CPF na nota, Imprimir e
        // Concluir também são alcançados sem mouse.
        const ultimaPonta =
          event.key === "Tab" &&
          (!alvo?.closest("[data-pagamento-formas]") ||
            formaSelecionadaId === (event.shiftKey ? ids[0] : ids[ids.length - 1]));

        if (
          !campoLivre &&
          !ultimaPonta &&
          (event.key === "ArrowDown" ||
            event.key === "ArrowUp" ||
            event.key === "Tab")
        ) {
          event.preventDefault();
          const proxima = formaAposNavegacaoPdv(
            ids,
            formaSelecionadaId,
            event.key === "ArrowUp" || (event.key === "Tab" && event.shiftKey)
              ? "anterior"
              : "proxima"
          );
          if (proxima) {
            selecionarFormaPagamento(proxima);
          }
          return;
        }

        if (!campoLivre && event.key === "Enter" && !alvo?.closest("button")) {
          event.preventDefault();
          const leitura = pareceLeituraScanner(detector, event.timeStamp);
          detectorPagamentoRef.current = detectorScannerVazio();
          const acao = decidirEnterPagamento({
            leituraScanner: leitura,
            restanteCentavos,
            podeConcluir:
              !isPending &&
              !capturaTefRef.current &&
              totalCentavos > 0 &&
              !avaliacaoPagamentos.bloqueado,
          });
          if (leitura) {
            const antes = pagamentoAntesDaLeituraRef.current;
            if (antes && !vendaCongelada()) {
              setPagamentos(antes.pagamentos);
              setDinheiroAutomatico(antes.dinheiroAutomatico);
            }
            setToastPdv("Código lido durante o pagamento. Os valores não mudaram.");
            return;
          }
          if (acao === "concluir") {
            concluirVenda();
            return;
          }
          const proxima =
            acao === "proxima-forma"
              ? formaAposNavegacaoPdv(ids, formaSelecionadaId, "proxima")
              : null;
          if (proxima) {
            selecionarFormaPagamento(proxima);
          }
          return;
        }

        if (
          !campoLivre &&
          !noValor &&
          formaSelecionadaId &&
          (/^\d$/.test(event.key) ||
            event.key === "," ||
            event.key === "." ||
            event.key === "Backspace")
        ) {
          event.preventDefault();
          const atual =
            pagamentos.find(
              (pagamento) => pagamento.formaPagamentoId === formaSelecionadaId
            )?.valorTexto ?? "0,00";
          if (event.key === "Backspace") {
            substituirDigitoRef.current = true;
            atualizarPagamento(formaSelecionadaId, "");
            return;
          }
          const digitado = aplicarDigitoMonetarioPdv(
            atual,
            event.key,
            substituirDigitoRef.current
          );
          substituirDigitoRef.current = digitado.substituir;
          atualizarPagamento(formaSelecionadaId, digitado.texto);
          return;
        }
      }

      if (event.key === "F4") {
        event.preventDefault();
        if (!modalPagamento) {
          void abrirGavetaPdv();
        }
        return;
      }

      if (
        event.key === "F3"
      ) {
        event.preventDefault();

        if (
          carrinho.length >
          0 &&
          podeDesconto &&
          !modalCliente &&
          !vendaCongelada()
        ) {
          setDescontoTexto(
            centavosParaInput(
              descontoAplicado
            )
          );
          setModalDesconto(
            true
          );
        }
      }

      if (
        event.key === "F5"
      ) {
        event.preventDefault();
        if (!modalPagamento) {
          abrirCliente(
            contextoCliente === "fiado" ? "fiado" : "manual"
          );
        }
      }

      if (
        event.key === "F2"
      ) {
        event.preventDefault();
        if (modalPagamento) {
          concluirVenda();
        } else {
          abrirPagamento();
        }
      }

      if (
        event.key === "Escape"
      ) {
        event.preventDefault();
        const decisao = decidirAcaoEscPdv({
          "sucesso-venda": false,
          "descartar-pix": descartarGeranetAberto,
          preferencias: modalPreferencias,
          cliente: modalCliente,
          desconto: modalDesconto,
          pagamento: modalPagamento,
          "menu-usuario": menuUsuarioAberto,
        });

        if (decisao.acao === "sair-pdv") {
          fecharPdv();
          return;
        }


        if (decisao.overlay === "descartar-pix") {
          setDescartarGeranetAberto(false);
          return;
        }

        if (decisao.overlay === "preferencias") {
          setPreferencias(preferenciasSalvas);
          setPermitirVendaSemEstoque(permitirVendaSemEstoqueSalvo);
          setModalPreferencias(false);
          return;
        }

        if (decisao.overlay === "cliente") {
          fecharModalCliente();
          return;
        }

        if (decisao.overlay === "desconto") {
          setModalDesconto(false);
          return;
        }

        if (decisao.overlay === "pagamento") {
          solicitarSaidaPagamento();
          return;
        }

        setMenuUsuarioAberto(false);
      }
    }

    window.addEventListener(
      "keydown",
      teclado
    );

    return () =>
      window.removeEventListener(
        "keydown",
        teclado
      );
  });

  const acoesPosVenda = ultimaVenda
    ? resolverAcoesPosVendaPdv({
        emitirNfceAutomatico: Boolean(emitirNfceAutomaticoPdv && ultimaVenda.fiscal),
        vendaId: ultimaVenda.vendaId,
        imprimirApos: false,
        fiscal: ultimaVenda.fiscal,
      })
    : null;
  const impressaoDestaVenda =
    ultimaVenda && impressaoPos.vendaId === ultimaVenda.vendaId
      ? impressaoPos
      : {
          vendaId: ultimaVenda?.vendaId ?? null,
          status: "idle" as const,
          erro: null,
          mensagem: null,
          destino: { tipo: "nenhum" as const },
        };

  const andamentoDaTela =
    ultimaVenda && andamentoPosVenda?.vendaId === ultimaVenda.vendaId
      ? andamentoPosVenda
      : null;
  const viasTefDisponiveis =
    ultimaVenda !== null && viasTefDaVendaRef.current?.vendaId === ultimaVenda.vendaId;
  const pagamentoTravado = isPending || vendaIncerta || capturaTef !== null;
  const sugestoesDinheiro = sugestoesDinheiroPdv(
    totalCentavos -
      pagamentosCalculados
        .filter((pagamento) => pagamento.formaPagamentoId !== formaDinheiro?.id)
        .reduce((soma, pagamento) => soma + pagamento.valorCentavos, 0)
  );
  const resumoExigeAtencao = Boolean(
    ultimaVenda &&
      (andamentoDaTela?.comercial === "falhou" ||
        andamentoDaTela?.tef === "falhou" ||
        andamentoDaTela?.bloqueioFinanceiro ||
        estadoFiscalDaVenda(ultimaVenda.fiscal) === "pendente")
  );

  return (
    <div
      className="pdv-shell flex h-screen flex-col"
      data-pdv-palette={preferencias.paleta}
      style={estiloTokensPdv(preferencias.paleta) as CSSProperties}
    >
      <TefPagamentosSemVenda
        local="pdv"
        versao={versaoPagamentosTef}
        bloqueado={isPending || !caixaAberto || modalPagamento}
        aoConcluir={retomarPagamentoTef}
      />
      {!caixaAberto ? (
        <PdvCaixaFechado
          podeAbrir={podeAbrirCaixa}
          onSair={fecharPdv}
        />
      ) : null}
      {caixaAberto && caixaReabertoAviso ? (
        <CaixaAvisoReabertoFaixa aviso={caixaReabertoAviso} />
      ) : null}
      {avisoImpressaoInterrompida ? (
        <div className="flex items-start justify-between gap-3 border-b border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          <p>{avisoImpressaoInterrompida}</p>
          <button
            type="button"
            className="shrink-0 font-semibold underline"
            onClick={() => setAvisoImpressaoInterrompida(null)}
          >
            Fechar
          </button>
        </div>
      ) : null}
      {pendenciasPosVenda.map((pendencia) => (
        <div
          key={`${pendencia.vendaId}-${pendencia.texto}`}
          role="alert"
          className="flex items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-950"
        >
          <p>
            <strong>Venda #{pendencia.numero}:</strong> {pendencia.texto}
          </p>
          <span className="flex shrink-0 gap-4 font-semibold">
            <a
              href={`/vendas/${pendencia.vendaId}`}
              target="_blank"
              rel="noreferrer"
              className="underline"
            >
              Abrir venda
            </a>
            <button
              type="button"
              className="underline"
              onClick={() => {
                setPendenciasPosVenda((atual) =>
                  atual.filter((item) => item !== pendencia)
                );
                buscaRef.current?.focus();
              }}
            >
              Fechar
            </button>
          </span>
        </div>
      ))}
      {vendaAnterior && !ultimaVenda ? (
        <div
          role="status"
          data-venda-anterior
          className="flex items-center justify-between gap-3 border-b border-emerald-200 bg-emerald-50 px-4 py-1.5 text-sm text-emerald-950"
        >
          <p className="min-w-0 truncate">
            <span aria-hidden>✓ </span>
            <strong>Venda #{vendaAnterior.numero}</strong> concluída ·{" "}
            {dinheiroCentavos(vendaAnterior.totalCentavos)}
            {vendaAnterior.trocoCentavos > 0 ? (
              <strong> · Troco {dinheiroCentavos(vendaAnterior.trocoCentavos)}</strong>
            ) : null}
          </p>
          <button
            type="button"
            className="shrink-0 font-semibold underline"
            onClick={() => {
              vendaNaTelaRef.current = vendaAnterior.vendaId;
              // Reaberto pelo operador: só fecha quando ele mandar.
              setAndamentoPosVenda({
                vendaId: vendaAnterior.vendaId,
                imprimirMarcado: false,
                bloqueioFinanceiro: false,
                comercial: "nao_solicitada",
                tef: "nao_solicitada",
                erroTef: null,
              });
              setUltimaVenda(vendaAnterior);
            }}
          >
            Ver ou reimprimir
          </button>
        </div>
      ) : null}
      {ultimaVenda && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4">
          <div
            ref={resumoRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby="resumo-venda-titulo"
            className="max-h-full w-full max-w-md overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl outline-none"
          >
            <div className="flex items-center gap-3">
              <div
                aria-hidden
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-lg text-emerald-700"
              >
                ✓
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                  Venda finalizada
                </p>
                <h2
                  id="resumo-venda-titulo"
                  className="text-xl font-bold leading-tight text-zinc-950"
                >
                  Venda #{ultimaVenda.numero}
                </h2>
              </div>
            </div>

            <div className="mt-4 flex items-end justify-between gap-4 rounded-xl bg-zinc-50 px-4 py-3">
              <div>
                <p className="text-xs text-zinc-500">Total da venda</p>
                <p className="text-2xl font-bold text-zinc-950">
                  {dinheiroCentavos(ultimaVenda.totalCentavos)}
                </p>
              </div>
              {ultimaVenda.trocoCentavos > 0 ? (
                <div className="text-right">
                  <p className="text-xs font-semibold text-emerald-700">Troco</p>
                  <p className="text-3xl font-bold text-emerald-700">
                    {dinheiroCentavos(ultimaVenda.trocoCentavos)}
                  </p>
                </div>
              ) : null}
            </div>

            <div aria-live="polite">
              {ultimaVenda.avisoHomologacao ? (
                <p className="mt-3 text-sm text-zinc-700">
                  {ultimaVenda.avisoHomologacao}
                </p>
              ) : null}
              {ultimaVenda.avisoModalidade ? (
                <p className="mt-3 text-sm text-zinc-500">
                  {ultimaVenda.avisoModalidade}
                </p>
              ) : null}
              {ultimaVenda.avisoGaveta ? (
                <p className="mt-3 whitespace-pre-line text-sm text-amber-800">
                  {ultimaVenda.avisoGaveta}
                </p>
              ) : null}

              {impressaoDestaVenda.status === "imprimindo" ||
              andamentoDaTela?.tef === "em_andamento" ? (
                <p className="mt-3 text-sm text-zinc-500">Enviando para impressão...</p>
              ) : null}
              {impressaoDestaVenda.status === "ok" ? (
                <p className="mt-3 text-sm text-emerald-700">
                  {impressaoDestaVenda.mensagem || "Enviado para impressão"}
                </p>
              ) : null}
              {impressaoDestaVenda.status === "falha" ? (
                <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3">
                  <p className="text-sm font-semibold text-amber-950">
                    A venda está registrada. Só a impressão falhou.
                  </p>
                  <p className="mt-1 whitespace-pre-line text-sm text-amber-900">
                    {impressaoDestaVenda.erro ||
                      "Venda concluída, mas não foi possível imprimir."}
                  </p>
                  <button
                    type="button"
                    className="mt-2 inline-flex h-10 items-center justify-center rounded-xl border border-zinc-300 bg-white px-3 text-sm font-semibold text-zinc-800 hover:bg-zinc-100"
                    onClick={() => imprimirNoResumo()}
                  >
                    Tentar novamente (F9)
                  </button>
                </div>
              ) : null}
              {andamentoDaTela?.erroTef ? (
                <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3">
                  <p className="text-sm font-semibold text-amber-950">
                    O pagamento no cartão está confirmado. Falta o comprovante.
                  </p>
                  <p className="mt-1 whitespace-pre-line text-sm text-amber-900">
                    {andamentoDaTela.erroTef}
                  </p>
                  {viasTefDisponiveis && andamentoDaTela.tef === "falhou" ? (
                    <button
                      type="button"
                      className="mt-2 inline-flex h-10 items-center justify-center rounded-xl border border-zinc-300 bg-white px-3 text-sm font-semibold text-zinc-800 hover:bg-zinc-100"
                      onClick={() => void reimprimirViasTef()}
                    >
                      Imprimir comprovante do cartão
                    </button>
                  ) : null}
                </div>
              ) : null}

              {acoesPosVenda?.mostrarStatusFiscal ? (
                <div
                  className={`mt-3 rounded-xl border px-3 py-2 text-sm ${
                    ultimaVenda.fiscal?.emitindo
                      ? "border-zinc-200 bg-zinc-50 text-zinc-700"
                      : ultimaVenda.fiscal?.kind === "autorizada"
                        ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                        : "border-amber-200 bg-amber-50 text-amber-900"
                  }`}
                >
                  <p className="font-semibold">{acoesPosVenda.rotuloFiscal}</p>
                  {acoesPosVenda.detalheFiscal ? (
                    <p className="mt-0.5">{acoesPosVenda.detalheFiscal}</p>
                  ) : null}
                </div>
              ) : null}
            </div>

            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              <button
                type="button"
                disabled={Boolean(andamentoDaTela?.bloqueioFinanceiro)}
                onClick={() => iniciarNovaVenda()}
                className="pdv-btn-primary inline-flex h-12 items-center justify-center rounded-xl px-4 text-sm font-bold transition disabled:cursor-not-allowed disabled:opacity-60 sm:col-span-2"
              >
                Nova venda (Enter)
              </button>

              {acoesPosVenda?.mostrarImprimirNfce && ultimaVenda.fiscal?.emissaoId ? (
                <button
                  type="button"
                  disabled={impressaoDestaVenda.status === "imprimindo"}
                  onClick={() => imprimirNoResumo()}
                  className="inline-flex h-11 items-center justify-center rounded-xl border border-zinc-300 bg-white px-4 text-sm font-semibold text-zinc-800 transition hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  Imprimir NFC-e (F9)
                </button>
              ) : null}

              {acoesPosVenda?.mostrarImprimirNfce && acoesPosVenda.hrefDanfe ? (
                <a
                  href={acoesPosVenda.hrefDanfe}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-11 items-center justify-center rounded-xl border border-zinc-300 bg-white px-4 text-sm font-semibold text-zinc-800 transition hover:bg-zinc-100"
                >
                  Visualizar DANFE
                </a>
              ) : null}

              {acoesPosVenda?.mostrarVerSituacaoFiscal ? (
                <a
                  href={acoesPosVenda.hrefSituacaoFiscal}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-11 items-center justify-center rounded-xl border border-zinc-300 bg-white px-4 text-sm font-semibold text-zinc-800 transition hover:bg-zinc-100"
                >
                  Ver situação fiscal
                </a>
              ) : null}

              {acoesPosVenda?.mostrarImprimirReciboNormal ? (
                <button
                  type="button"
                  disabled={
                    impressaoDestaVenda.status === "imprimindo" ||
                    ultimaVenda.fiscal?.emitindo === true
                  }
                  onClick={() => imprimirNoResumo()}
                  className={`inline-flex h-11 items-center justify-center rounded-xl border border-zinc-300 bg-white px-4 text-sm font-semibold text-zinc-800 transition hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-60 ${
                    acoesPosVenda.mostrarVerSituacaoFiscal ? "" : "sm:col-span-2"
                  }`}
                >
                  {acoesPosVenda.rotuloBotaoRecibo} (F9)
                </button>
              ) : null}
            </div>

            {acoesPosVenda?.mostrarImprimirReciboNormal ? (
              <p className="mt-3 text-center text-xs leading-5 text-zinc-400">
                O recibo é comercial e não substitui NF-e, NFC-e ou DANFE.
              </p>
            ) : null}
          </div>
        </div>
      )}

      <div className="flex min-h-0 flex-1" inert={telaCoberta}>
        <section className="pdv-main relative flex min-w-0 flex-1 flex-col px-8 pt-6">
          {deveRenderizarLogoCentro({
            mostrarLogoCentro: preferencias.mostrarLogoCentro,
            logoUrl,
            carrinhoVazio: carrinho.length === 0,
            buscaAtiva: Boolean(busca.trim()),
            resultadosAbertos: Boolean(busca.trim()),
            buscaCarregando: false,
          }) ? (
            <div className="pdv-logo-centro" aria-hidden>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={logoUrl ?? ""}
                alt=""
              />
            </div>
          ) : null}
          <div className="relative z-[1] flex min-h-0 flex-1 flex-col">
          {pedidoInicial && (
            <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              <p className="font-semibold">
                Pedido Online {codigoPedidoAmigavel(pedidoInicial.codigo)}
              </p>
              <p className="mt-1 text-amber-800">
                Cliente: {pedidoInicial.clienteNome} · WhatsApp:{" "}
                {formatarWhatsappExibicao(pedidoInicial.clienteWhatsapp)}
              </p>
              <p className="mt-0.5 text-amber-800">
                {pedidoInicial.tipoEntrega === "entrega"
                  ? "Entrega"
                  : "Retirada"}
                {pedidoInicial.endereco
                  ? ` · ${pedidoInicial.endereco}`
                  : ""}
              </p>
              {pedidoInicial.observacao && (
                <p className="mt-1">Obs: {pedidoInicial.observacao}</p>
              )}
              {pedidoInicial.avisos.length > 0 && (
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  {pedidoInicial.avisos.map((aviso) => (
                    <li key={`${aviso.tipo}-${aviso.produtoId}`}>
                      {aviso.detalhe}
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-2 text-xs">
                Cliente do catálogo não foi cadastrado automaticamente.
                Vincule um cliente só se quiser. A venda só existe depois de
                Concluir Venda.
              </p>
            </div>
          )}

          <div className="relative flex items-center justify-between gap-3 border-b border-zinc-200 pb-3">
            <div className="min-w-0">
              <h1 className="text-xl font-bold leading-none text-zinc-950">
                Venda
              </h1>
              <p className="mt-1 truncate text-xs text-zinc-500">
                {carrinho.length} {carrinho.length === 1 ? "item" : "itens"}
                {clienteSelecionado ? ` · ${clienteSelecionado.nome}` : ""}
              </p>
            </div>
            <div className="relative flex items-center justify-end gap-2 text-zinc-400">
              <span className="hidden max-w-[180px] truncate text-right text-xs text-zinc-500 lg:inline">
                {empresaNome}
              </span>
              {usuarioNome ? (
                <span
                  data-pdv-operador="true"
                  title={`Operador: ${usuarioNome}${
                    caixaIdentificacao
                      ? ` · Caixa #${caixaIdentificacao.numero}${
                          caixaIdentificacao.terminalNome
                            ? ` · ${caixaIdentificacao.terminalNome}`
                            : ""
                        }`
                      : ""
                  }`}
                  className="inline-flex min-w-0 max-w-[60vw] items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800 sm:max-w-[320px]"
                >
                  <UserRound className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                  <span className="sr-only">Operador:</span>
                  <span className="truncate">{usuarioNome}</span>
                  {caixaIdentificacao ? (
                    <span className="hidden shrink-0 font-normal text-emerald-700 sm:inline">
                      · Caixa #{caixaIdentificacao.numero}
                      {caixaIdentificacao.terminalNome
                        ? ` · ${caixaIdentificacao.terminalNome}`
                        : ""}
                    </span>
                  ) : null}
                </span>
              ) : null}
              <div className="relative">
                <button
                  type="button"
                  className="rounded p-1 hover:bg-zinc-100"
                  aria-label="Mais opções"
                  onClick={() => setMenuUsuarioAberto((aberto) => !aberto)}
                >
                  <MoreHorizontal className="h-5 w-5" />
                </button>
                {menuUsuarioAberto ? (
                  <div className="absolute right-0 top-9 z-20 min-w-[180px] rounded-lg border border-zinc-200 bg-white py-1 shadow-lg">
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium text-zinc-800 hover:bg-zinc-50"
                      onClick={() => {
                        void abrirGavetaPdv();
                      }}
                    >
                      Abrir gaveta
                    </button>
                    <Link
                      href="/logout"
                      className="flex items-center gap-2 px-3 py-2 text-sm font-medium text-zinc-800 hover:bg-zinc-50"
                      onClick={() => setMenuUsuarioAberto(false)}
                    >
                      <LogOut className="h-4 w-4" />
                      Sair
                    </Link>
                  </div>
                ) : null}
              </div>
              <button
                type="button"
                className="rounded p-1 hover:bg-zinc-100"
                aria-label="Preferências do PDV"
                onClick={() => {
                  setMenuUsuarioAberto(false);
                  setModalPreferencias(true);
                }}
              >
                <Settings className="h-5 w-5" />
              </button>
            </div>
          </div>

          <div className="relative z-10 mt-4">
          <div className="flex items-center gap-2">
            <div className="flex h-14 flex-1 items-center rounded-xl border-2 border-zinc-300 bg-white px-4 shadow-sm focus-within:border-blue-500">
              <Search className="h-5 w-5 shrink-0 text-zinc-400" />
              <input
                ref={buscaRef}
                value={busca}
                onChange={(event) => setBusca(event.target.value)}
                onKeyDown={aoPressionarBusca}
                placeholder="Buscar produto, código ou código de barras"
                className="ml-3 h-full flex-1 border-0 bg-transparent text-base outline-none"
                autoComplete="off"
              />
              <span className="hidden items-center border-l border-zinc-200 pl-3 text-sm font-medium text-zinc-600 sm:flex">
                Qtd
                <CampoValor
                  value={quantidadeDigitada}
                  onChange={(event) =>
                    setQuantidadeDigitada(event.target.value)
                  }
                  inputMode="decimal"
                  className="ml-1 w-12 border-0 bg-transparent p-0 text-center text-base font-semibold outline-none"
                />
              </span>
            </div>
            <div className="flex h-14 items-center rounded-xl border border-zinc-200 bg-white px-3 text-sm font-medium text-zinc-700 sm:hidden">
              Qtd
              <CampoValor
                value={quantidadeDigitada}
                onChange={(event) =>
                  setQuantidadeDigitada(event.target.value)
                }
                inputMode="decimal"
                className="ml-1 w-10 border-0 bg-transparent p-0 text-center text-sm font-semibold outline-none"
              />
            </div>
            {permitirItemAvulso ? (
              <button
                type="button"
                onClick={() => setModalItemAvulso(true)}
                className="flex h-10 shrink-0 items-center gap-1 rounded-full border border-zinc-200 bg-white px-3 text-sm font-semibold text-zinc-800 hover:bg-zinc-50"
              >
                <Plus className="h-4 w-4" />
                Item avulso
              </button>
            ) : null}
          </div>

          {busca.trim() ? (
            <div className="pdv-busca-resultados mt-2 max-h-64 overflow-y-auto rounded-xl border border-zinc-200">
              <PdvBuscaResultados
                produtos={produtosBuscaVisiveis}
                produtoSelecionadoId={
                  indiceSelecionadoBusca == null
                    ? null
                    : produtosBuscaVisiveis[indiceSelecionadoBusca]?.id ?? null
                }
                onEscolher={adicionarProduto}
              />
            </div>
          ) : null}
          </div>

          <div className="relative z-[1] mt-6 min-h-0 flex-1 overflow-auto">
            <div className="grid grid-cols-[48px_72px_minmax(0,1fr)_160px] gap-2 px-1 text-[11px] font-medium uppercase tracking-wide text-zinc-400">
              <span>Nº</span>
              <span>Qtd</span>
              <span>Produto</span>
              <span className="text-right">Preço</span>
            </div>
            <div className="mt-2 border-t border-zinc-200">
              {carrinho.length === 0 ? (
                busca.trim() ? null : produtos.length === 0 ? (
                <div className="py-16 text-center">
                  <p className="text-sm text-zinc-500">
                    Nenhum produto cadastrado
                  </p>
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    <Link
                      href="/produtos?novo=1"
                      className="rounded-md border border-zinc-200 px-3 py-2 text-sm font-semibold text-zinc-800 hover:bg-zinc-50"
                    >
                      Cadastrar produto
                    </Link>
                    {permitirItemAvulso ? (
                      <button
                        type="button"
                        onClick={() => setModalItemAvulso(true)}
                        className="pdv-btn-primary rounded-md px-3 py-2 text-sm font-semibold"
                      >
                        + Vender item avulso
                      </button>
                    ) : null}
                  </div>
                </div>
                ) : (
                <p className="py-16 text-center text-sm text-zinc-400">
                  Busque um produto para iniciar a venda.
                </p>
                )
              ) : (
                carrinho.map((item, index) => (
                  <div
                    key={item.linhaId}
                    className="grid grid-cols-[48px_72px_minmax(0,1fr)_160px] items-start gap-2 border-b border-zinc-100 py-4"
                  >
                    <span className="pt-3 text-sm text-zinc-400">
                      #{index + 1}
                    </span>
                    <div className="pt-2">
                      <div className="inline-flex items-center overflow-hidden rounded border border-zinc-200">
                        <button
                          type="button"
                          onClick={() =>
                            alterarQuantidade(item.linhaId, -1)
                          }
                          className="px-1.5 py-0.5 text-zinc-500 hover:bg-zinc-50"
                        >
                          −
                        </button>
                        <span className="min-w-8 border-x border-zinc-200 px-1 text-center text-sm font-bold">
                          {item.quantidade}x
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            alterarQuantidade(item.linhaId, 1)
                          }
                          className="px-1.5 py-0.5 text-zinc-500 hover:bg-zinc-50"
                        >
                          +
                        </button>
                      </div>
                    </div>
                    <div className="flex min-w-0 items-start gap-3">
                      {(() => {
                        const produto = item.produtoId
                          ? produtos.find(
                          (itemProduto) => itemProduto.id === item.produtoId
                        )
                          : undefined;
                        const foto =
                          produto &&
                          deveMostrarFotoProduto({
                            mostrarFotosProdutos:
                              preferencias.mostrarFotosProdutos,
                            imagemPath: produto.catalogo_imagem_path,
                            empresaId,
                          })
                            ? urlPublicaCatalogo(produto.catalogo_imagem_path)
                            : null;

                        if (foto) {
                          return (
                            <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-md bg-zinc-100">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={foto}
                                alt=""
                                width={48}
                                height={48}
                                loading="lazy"
                                decoding="async"
                                className="h-12 w-12 object-contain"
                              />
                            </span>
                          );
                        }

                        return (
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-md bg-zinc-100 text-zinc-400">
                        <Package className="h-5 w-5" />
                      </div>
                        );
                      })()}
                      <div className="min-w-0">
                        <p className="truncate text-[15px] font-bold text-zinc-950">
                          {item.nome}
                        </p>
                        <p className="mt-0.5 text-sm text-zinc-400">
                          {item.quantidade} x{" "}
                          {dinheiroCentavos(item.valorUnitarioCentavos)}
                        </p>
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="flex items-start justify-end gap-2">
                        <span className="pt-0.5 text-[15px] font-bold text-zinc-950">
                          {dinheiroCentavos(
                            item.quantidade * item.valorUnitarioCentavos
                          )}
                        </span>
                        <button
                          type="button"
                          onClick={() => removerItem(item.linhaId)}
                          className="text-zinc-400 hover:text-red-600"
                          aria-label="Remover"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                      {podeDesconto && (
                      <button
                        type="button"
                        onClick={() => {
                          setDescontoTexto(
                            centavosParaInput(descontoAplicado)
                          );
                          setModalDesconto(true);
                        }}
                        className="mt-1 text-xs text-zinc-400 hover:text-zinc-700"
                      >
                        Aplicar desconto
                      </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="flex h-20 shrink-0 items-center justify-between">
            <button
              type="button"
              onClick={abrirPagamento}
              disabled={carrinho.length === 0 || isPending}
              className="pdv-btn-primary h-12 rounded-md px-7 text-sm font-bold uppercase tracking-wide disabled:bg-zinc-300"
            >
              {isPending ? "Finalizando..." : "Concluir venda - F2"}
            </button>
            <p className="text-[28px] font-bold text-zinc-950">
              Total: {dinheiroCentavos(totalCentavos)}
            </p>
          </div>
          </div>
        </section>

        <aside className="pdv-sidebar hidden w-64 shrink-0 flex-col border-l border-zinc-200 lg:flex">
          <div className="flex items-start justify-between px-5 pt-6">
            <div>
              <p className="text-2xl font-bold text-zinc-950">
                {carrinho.length} item{carrinho.length === 1 ? "" : "s"}
              </p>
              <p className="mt-1 text-sm text-zinc-500">
                Quantidade: {quantidadeTotal}
              </p>
            </div>
            <Link
              href={DESTINO_FECHAR_PDV}
              className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
              aria-label="Fechar"
            >
              <X className="h-5 w-5" />
            </Link>
          </div>

          <div className="mt-6 divide-y divide-zinc-200 border-y border-zinc-200 text-[15px] font-semibold text-zinc-950">
            <button
              type="button"
              onClick={() =>
                abrirCliente(contextoCliente === "fiado" ? "fiado" : "manual")
              }
              className="block w-full px-5 py-3.5 text-left hover:bg-zinc-50"
            >
              {clienteSelecionado
                ? clienteSelecionado.nome
                : "Cliente"}{" "}
              - F5
            </button>
            <button
              type="button"
              disabled={carrinho.length === 0}
              onClick={() => {
                setDescontoTexto(centavosParaInput(descontoAplicado));
                setModalDesconto(true);
              }}
              className="block w-full px-5 py-3.5 text-left hover:bg-zinc-50 disabled:opacity-40"
            >
              Desconto - F3
            </button>
            <button
              type="button"
              onClick={limparCarrinho}
              disabled={carrinho.length === 0}
              className="block w-full px-5 py-3.5 text-left text-red-600 hover:bg-red-50 disabled:opacity-30"
            >
              Limpar
            </button>
          </div>

          {clienteSelecionado && (
            <button
              type="button"
              onClick={removerCliente}
              className="px-5 pt-2 text-left text-xs font-medium text-red-600"
            >
              Remover cliente
            </button>
          )}

          <div className="mt-auto px-5 py-5 text-xs text-zinc-500">
            <p className="mb-2 font-semibold uppercase tracking-wide text-zinc-400">
              Atalhos
            </p>
            <p>F2 Concluir venda</p>
            <p>F3 Desconto</p>
            <p>F4 Abrir gaveta</p>
            <p>F5 Cliente</p>
            <p>Esc fecha janela / sai do PDV</p>
            {descontoAplicado > 0 && (
              <p className="mt-3 font-medium text-zinc-700">
                Desconto: {dinheiroCentavos(descontoAplicado)}
              </p>
            )}
          </div>
        </aside>
      </div>

      {modalCliente && (
        <Modal
          titulo="Selecionar cliente"
          onClose={fecharModalCliente}
        >
          {contextoCliente === "fiado" ? (
            <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              {MENSAGEM_FIADO_EXIGE_CLIENTE}
            </p>
          ) : null}
          <input
            autoFocus
            value={
              buscaCliente
            }
            onChange={(
              event
            ) =>
              {
                setBuscaCliente(event.target.value);
                setIndiceCliente(0);
              }
            }
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                setIndiceCliente((atual) =>
                  indiceAposSetaBuscaPdv({
                    tecla: event.key === "ArrowUp" ? "ArrowUp" : "ArrowDown",
                    indiceAtual: atual,
                    total: clientesFiltrados.length,
                  }) ?? 0
                );
                return;
              }
              const escolhido = clientesFiltrados[indiceCliente];
              if (event.key === "Enter" && escolhido) {
                event.preventDefault();
                selecionarCliente(escolhido.id);
              }
            }}
            placeholder="Nome, CPF/CNPJ ou telefone (↑ ↓ e Enter)"
            className={inputClass}
          />

          <div className="mt-4 max-h-[55vh] overflow-y-auto rounded-xl border border-zinc-200">
            {clientesFiltrados.length ===
            0 ? (
              <div className="p-8 text-center text-sm text-zinc-500">
                Nenhum cliente encontrado.
              </div>
            ) : (
              <div className="divide-y divide-zinc-100">
                {clientesFiltrados.map(
                  (
                    cliente,
                    indice
                  ) => (
                    <button
                      key={
                        cliente.id
                      }
                      type="button"
                      onClick={() =>
                        selecionarCliente(
                          cliente.id
                        )
                      }
                      ref={(elemento) => {
                        if (elemento && indice === indiceCliente) {
                          elemento.scrollIntoView({ block: "nearest" });
                        }
                      }}
                      className={`flex w-full items-center justify-between gap-4 px-4 py-3 text-left hover:bg-zinc-50 ${
                        indice === indiceCliente ? "bg-blue-50" : ""
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium">
                          {
                            cliente.nome
                          }
                        </p>

                        <p className="mt-1 text-xs text-zinc-500">
                          {documentoCurto(
                            cliente.cpf_cnpj
                          ) ||
                            "Sem documento"}
                          {cliente.telefone
                            ? ` • ${cliente.telefone}`
                            : ""}
                        </p>
                      </div>

                      {cliente.bloqueado && (
                        <span className="shrink-0 rounded-full bg-red-100 px-2 py-1 text-xs font-medium text-red-700">
                          Fiado bloqueado
                        </span>
                      )}
                    </button>
                  )
                )}
              </div>
            )}
          </div>

          <div className="mt-4 flex justify-between">
            <Link
              href="/clientes"
              className="text-sm font-medium text-zinc-600 hover:text-zinc-900"
            >
              Cadastrar cliente
            </Link>

            {clienteSelecionado && contextoCliente !== "fiado" && (
              <button
                type="button"
                onClick={() => {
                  removerCliente();
                  setModalCliente(
                    false
                  );
                }}
                className="text-sm font-medium text-red-600"
              >
                Venda sem cliente
              </button>
            )}
          </div>
        </Modal>
      )}

      {modalDesconto && (
        <Modal
          titulo="Desconto da venda"
          onClose={() =>
            setModalDesconto(
              false
            )
          }
        >
          <label className="text-sm font-medium text-zinc-700">
            Desconto em R$
          </label>

          <CampoValor
            autoFocus
            value={
              descontoTexto
            }
            onChange={(
              event
            ) =>
              setDescontoTexto(
                event.target.value
              )
            }
            onKeyDown={(
              event
            ) => {
              if (
                event.key ===
                "Enter"
              ) {
                event.preventDefault();
                aplicarDesconto();
              }
            }}
            inputMode="decimal"
            className={inputClass}
          />

          <div className="mt-5 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                invalidarCheckout();
                setDescontoCentavos(
                  0
                );
                setDescontoTexto(
                  "0,00"
                );
                setModalDesconto(
                  false
                );
              }}
              className="rounded-lg border border-zinc-300 px-4 py-2 text-sm font-medium hover:bg-zinc-50"
            >
              Remover desconto
            </button>

            <button
              type="button"
              onClick={
                aplicarDesconto
              }
              className="rounded-lg bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-800"
            >
              Aplicar
            </button>
          </div>
        </Modal>
      )}

      {modalPagamento && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Pagamento"
          className="pdv-modal-box fixed inset-0 z-50 flex h-dvh w-full flex-col"
        >
            <div className="flex shrink-0 items-center justify-between gap-4 border-b border-zinc-200 px-5 py-3">
              <div>
                <h2 className="text-2xl font-bold leading-none text-zinc-950">
                  Total: {dinheiroCentavos(totalCentavos)}
                </h2>
                <p className="mt-1 text-xs text-zinc-500">
                  {quantidadeTotal} {quantidadeTotal === 1 ? "unidade" : "unidades"}
                  {descontoAplicado > 0
                    ? ` · desconto de ${dinheiroCentavos(descontoAplicado)}`
                    : ""}
                  {clienteSelecionado ? ` · ${clienteSelecionado.nome}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {podeDesconto ? (
                  <button
                    type="button"
                    disabled={carrinho.length === 0 || pagamentoTravado}
                    onClick={() => {
                      setDescontoTexto(centavosParaInput(descontoAplicado));
                      setModalDesconto(true);
                    }}
                    className="h-9 rounded-md border border-zinc-300 bg-white px-3 text-sm font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
                  >
                    Desconto (F3)
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={pagamentoTravado}
                  onClick={solicitarSaidaPagamento}
                  className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 disabled:opacity-40"
                  aria-label="Fechar"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            <div className="mx-auto grid w-full max-w-5xl gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="min-w-0">
            <div
              data-pagamento-formas
              className="grid grid-cols-1 gap-2 sm:grid-cols-2"
            >
              {formasOrdenadas.map((forma) => {
                const atual = pagamentos.find(
                  (pagamento) => pagamento.formaPagamentoId === forma.id
                );
                const selecionada = forma.id === formaSelecionadaId;
                const Icone = iconeFormaPagamento(forma);
                const valorExibido = atual?.valorTexto
                  ? atual.valorTexto
                  : "0,00";

                const atalho =
                  forma.id === formaDinheiro?.id
                    ? "F4"
                    : forma.id === formaPix?.id
                      ? "F5"
                      : forma.id === formaDebitoTef?.id
                        ? "F6"
                        : forma.id === formaCreditoTef?.id
                          ? "F7"
                          : "";

                return (
                  <div
                    key={forma.id}
                    onClick={() => {
                      if (ehFormaPix(forma) && !pixHabilitado) {
                        return;
                      }
                      selecionarFormaPagamento(forma.id);
                    }}
                    className={`rounded-lg border px-3 py-2 ${
                      selecionada ? "border-blue-500 bg-blue-50" : "border-zinc-200 bg-white"
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2 text-sm font-medium text-zinc-900">
                        <Icone
                          className={`h-4 w-4 ${
                            selecionada ? "text-emerald-600" : "text-zinc-500"
                          }`}
                        />
                        {rotuloFormaCheckout(forma)}
                      </span>
                      {atalho ? (
                        <span className="text-[11px] font-semibold text-zinc-400">{atalho}</span>
                      ) : null}
                    </div>
                    <CampoValor
                      data-pagamento-valor={forma.id}
                      value={valorExibido}
                      onChange={(event) => {
                        substituirDigitoRef.current = false;
                        atualizarPagamento(forma.id, event.target.value);
                      }}
                      onFocus={() => {
                        if (ehFormaPix(forma) && !pixHabilitado) {
                          return;
                        }
                        setFormaSelecionadaId(forma.id);
                        substituirDigitoRef.current = true;
                      }}
                      onBlur={(event) => {
                        const formatado = centavosParaInput(
                          textoParaCentavos(event.target.value)
                        );
                        if (event.target.value !== formatado) {
                          atualizarPagamento(forma.id, formatado);
                        }
                      }}
                      inputMode="decimal"
                      placeholder="0,00"
                      disabled={ehFormaPix(forma) && !pixHabilitado}
                      readOnly={
                        (pixLocalAtivo &&
                          ehFormaPix(forma) &&
                          pixLocal?.status === "confirmado_manual") ||
                        (pixGeranetAtivo &&
                          ehFormaPix(forma) &&
                          pixGeranet?.status === "paga") ||
                        pagamentoTravado
                      }
                      className={`h-10 w-full rounded border px-2 text-right text-base outline-none ${
                        ehFormaPix(forma) && !pixHabilitado
                          ? "cursor-not-allowed border-zinc-200 bg-zinc-100 text-zinc-400"
                          : selecionada
                            ? "border-blue-500 bg-white"
                            : "border-zinc-200 bg-white"
                      }`}
                    />
                  </div>
                );
              })}
            </div>

            {!pixHabilitado && formaPix && (
              <p className="mt-3 text-sm text-zinc-500">
                {MENSAGEM_CONFIGURE_PIX}
              </p>
            )}

            {pixLocalAtivo &&
              formaPix &&
              (pagamentosCalculados.find(
                (pagamento) => pagamento.formaPagamentoId === formaPix.id
              )?.valorCentavos ?? 0) > 0 && (
              <PixLocalCheckout
                formaPagamentoId={formaPix.id}
                valorCentavos={
                  pagamentosCalculados.find(
                    (pagamento) => pagamento.formaPagamentoId === formaPix.id
                  )?.valorCentavos ?? 0
                }
                saldoRestanteCentavos={saldoRestantePixCentavos}
                state={
                  pixLocal?.formaPagamentoId === formaPix.id ? pixLocal : null
                }
                ocupado={isPending}
                onState={setPixLocal}
                onErro={setErroPagamento}
              />
            )}

            {pixGeranetAtivo &&
              formaPix &&
              (pagamentosCalculados.find(
                (pagamento) => pagamento.formaPagamentoId === formaPix.id
              )?.valorCentavos ?? 0) > 0 && (
              <PixGeranetCheckout
                formaPagamentoId={formaPix.id}
                valorCentavos={
                  pagamentosCalculados.find(
                    (pagamento) => pagamento.formaPagamentoId === formaPix.id
                  )?.valorCentavos ?? 0
                }
                saldoRestanteCentavos={saldoRestantePixCentavos}
                checkoutKey={checkoutKeyPixGeranet()}
                clienteId={clienteSelecionadoId}
                provedorNome={pixProvedorNome}
                state={
                  pixGeranet?.formaPagamentoId === formaPix.id
                    ? pixGeranet
                    : null
                }
                ocupado={isPending}
                itensFiscais={itensParaPreValidacaoFiscal()}
                onState={setPixGeranet}
                onErro={setErroPagamento}
              />
            )}

            {avisoPagamento && (
              <p className="mt-3 text-sm text-zinc-700">{avisoPagamento}</p>
            )}

            {avisoFiscalPagamento && avisoFiscalPagamento.length > 0 && (
              <div
                role="alert"
                className="mt-3 rounded border border-amber-300 bg-amber-50 p-2 text-sm text-amber-950"
              >
                <p className="font-medium">
                  Erro fiscal impeditivo: a NFC-e desta venda seria inválida com a configuração atual.
                </p>
                <ul className="mt-1 list-disc space-y-0.5 pl-5">
                  {avisoFiscalPagamento.slice(0, 5).map((mensagem) => (
                    <li key={mensagem}>{mensagem}</li>
                  ))}
                </ul>
                {avisoFiscalPagamento.length > 5 && (
                  <p className="mt-1">E mais {avisoFiscalPagamento.length - 5} pendência(s).</p>
                )}
                <p className="mt-1">
                  Cobrança no cartão (TEF) e PIX integrado ficam bloqueadas até a correção do cadastro fiscal.
                </p>
              </div>
            )}

            {estadosVendaTef.length > 0 && (
              <ol className="mt-3 space-y-1 rounded border border-sky-200 bg-sky-50 p-2 text-sm text-sky-950">
                {estadosVendaTef.map((estado, indice) => (
                  <li key={`${indice}-${estado}`}>{estado}</li>
                ))}
              </ol>
            )}

            {(capturaTef || estadoConclusaoTef === "executando" || estadoConclusaoTef === "aguardando_confirmacao") && (
              <p className="mt-3 rounded border border-sky-300 bg-sky-50 px-3 py-2 text-sm font-semibold text-sky-950">
                Operação TEF em andamento. Nenhuma nova cobrança será iniciada até o resultado definitivo.
              </p>
            )}

            {capturaTef?.fase === "menu" && (capturaTef.menu?.opcoes?.length ?? 0) > 0 && (
              <div className="mt-3 space-y-2 rounded border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950">
                <p className="font-semibold">{capturaTef.menu?.prompt || capturaTef.mensagem}</p>
                <div className="flex flex-wrap gap-2">
                  {capturaTef.menu?.opcoes?.map((opcao, indice) => (
                    <button
                      key={`${opcao.valor}-${opcao.texto}`}
                      type="button"
                      autoFocus={indice === 0}
                      className="rounded border border-sky-300 bg-white px-3 py-2 font-medium"
                      onClick={() => void responderCaptura(String(opcao.valor ?? ""))}
                    >
                      {opcao.texto || opcao.valor}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {capturaTef?.fase === "digitado" && (
              <form
                className="mt-3 space-y-2 rounded border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950"
                onSubmit={(event) => {
                  event.preventDefault();
                  const campo = new FormData(event.currentTarget).get("captura");
                  void responderCaptura(String(campo ?? ""));
                }}
              >
                <p className="font-semibold">{capturaTef.menu?.prompt || capturaTef.mensagem}</p>
                <input
                  name="captura"
                  autoFocus
                  type={capturaTef.oculto ? "password" : "text"}
                  autoComplete="off"
                  className="h-10 w-full rounded border border-sky-300 px-3"
                />
                <button type="submit" className="rounded bg-zinc-900 px-3 py-2 font-semibold text-white">
                  Continuar
                </button>
              </form>
            )}

            {capturaTef?.fase === "pinpad" && (
              <p className="mt-3 rounded border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950">
                {capturaTef.menu?.prompt || capturaTef.mensagem || "Siga as instruções no PinPad."}
              </p>
            )}

            {(capturaTef?.fase === "qrcode" || capturaTef?.fase === "exibicao") && (
              <div className="mt-3 space-y-2 rounded border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950">
                <p className="font-semibold">
                  {capturaTef.fase === "qrcode"
                    ? "QR Code solicitado pela biblioteca PayGo"
                    : "A biblioteca pediu para exibir este dado"}
                </p>
                {capturaTef.qrcode ? <QrBiblioteca payload={capturaTef.qrcode} /> : null}
                <p className="whitespace-pre-wrap break-all text-sm">
                  {capturaTef.menu?.prompt || capturaTef.mensagem}
                </p>
                <button
                  type="button"
                  className="rounded bg-zinc-900 px-3 py-2 font-semibold text-white"
                  onClick={() => void responderCaptura("exibido")}
                >
                  Continuar
                </button>
              </div>
            )}

            {erroPagamento && (
              <div className="mt-3 whitespace-pre-line rounded border border-red-200 bg-red-50 p-2 text-sm text-red-700">
                {erroPagamento}
                {codigoErroPagamento === "pendencia_administrativa" ? (
                  <button
                    type="button"
                    disabled={encerrandoPendencia}
                    className="mt-3 block rounded bg-zinc-900 px-3 py-2 font-semibold text-white disabled:bg-zinc-400"
                    onClick={() => void encerrarPendenciaAdministrativa()}
                  >
                    {encerrandoPendencia ? "Encerrando..." : "Encerrar pendência administrativa"}
                  </button>
                ) : null}
                {(erroPagamento.includes("em andamento") || erroPagamento.includes("resultado desconhecido") || erroPagamento.includes("resultado financeiro")) ? (
                  <button
                    type="button"
                    disabled={recuperandoOperacao}
                    className="mt-3 block rounded bg-zinc-900 px-3 py-2 font-semibold text-white disabled:bg-zinc-400"
                    onClick={() => void recuperarOperacaoTef()}
                  >
                    {recuperandoOperacao ? "Recuperando operação interrompida..." : "Recuperar operação TEF"}
                  </button>
                ) : null}
                {tefPendencias.length > 0 ? (
                  <p className="mt-2">Cobrança bloqueada. A pendência permanece. A conferência fica em Configurações, Financeiro, TEF.</p>
                ) : null}
              </div>
            )}

            {exibirTesteFinanceiroHomologacao({
              habilitado: tefHabilitado,
              ambiente: tefAmbiente,
              cobrancaBloqueada: cobrancaRealBloqueada() && !contratoOficialAtual().ok,
            }) && (
              <div className="mt-3 rounded border border-sky-300 bg-sky-50 p-3 text-sm text-sky-950">
                <p className="font-semibold">Cobrança indisponível</p>
                <p className="mt-1">Nenhuma cobrança começa neste caixa enquanto o TEF estiver bloqueado.</p>
              </div>
            )}

            {(() => {
              const ambienteDisponibilidade =
                tefAmbiente === "homologacao" || tefAmbiente === "producao" ? tefAmbiente : "";
              const liberacao = liberacaoConformeDocumentacao(ambienteDisponibilidade);
              const disponibilidade = classificarDisponibilidadePdv({
                habilitado: tefHabilitado,
                ambiente: ambienteDisponibilidade,
                credenciaisCompletas: tefAmbiente === "homologacao" || tefAmbiente === "producao" ? null : false,
                pontoInstalado: null,
                terminalVinculado: null,
                connectorPresente: null,
                connectorCompativel: null,
                bibliotecaPresente: null,
                pinpadDisponivel: null,
                ambienteCompativel: tefAmbiente === "" || tefAmbiente === "homologacao" || tefAmbiente === "producao",
                cobrancaRealBloqueada: liberacao.cobrancaRealBloqueada,
                ativacaoExplicita: liberacao.ativacaoExplicita,
                transacaoEmAndamento: false,
                recuperacaoNecessaria: tefPendencias.length > 0,
              });
              if (
                disponibilidade.estado === "tef_desabilitado" ||
                disponibilidade.estado === "homologacao_disponivel_para_testes" ||
                disponibilidade.estado === "tef_operacional"
              ) {
                return null;
              }
              return (
                <div className="mt-3 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
                  <p className="font-semibold">{disponibilidade.rotulo}</p>
                  <p className="mt-1">{disponibilidade.motivo}</p>
                </div>
              );
            })()}

            </div>

            <div className="min-w-0">
            <div
              role="status"
              className={`rounded-xl border p-4 text-sm ${
                pagamentoExcedente
                  ? "border-red-300 bg-red-50 text-red-800"
                  : "border-zinc-200 bg-zinc-50 text-zinc-700"
              }`}
            >
              <p className="flex justify-between gap-3">
                <span>Recebido</span>
                <span className="font-semibold">{dinheiroCentavos(totalInformado)}</span>
              </p>
              {usarFiado ? (
                <p className="mt-1 flex justify-between gap-3">
                  <span>Fiado incluído</span>
                  <span className="font-semibold">
                    {dinheiroCentavos(
                      pagamentosCalculados.find(
                        (pagamento) => pagamento.formaPagamentoId === formaFiado?.id
                      )?.valorCentavos ?? 0
                    )}
                  </span>
                </p>
              ) : null}
              {pagamentoExcedente ? (
                <p className="mt-2 whitespace-pre-line font-semibold">
                  {avaliacaoPagamentos.somaNaoTrocoCentavos > totalCentavos
                    ? "Os pagamentos que não são em dinheiro ultrapassam o total da venda."
                    : MENSAGEM_PAGAMENTOS_ULTRAPASSAM}
                </p>
              ) : (
                <div className="mt-2 flex items-end justify-between gap-3 border-t border-zinc-200 pt-2">
                  <span className="font-semibold">
                    {trocoCentavos > 0 ? "Troco" : "Falta"}
                  </span>
                  <span
                    className={`text-3xl font-bold leading-none ${
                      trocoCentavos > 0
                        ? "text-emerald-700"
                        : restanteCentavos > 0
                          ? "text-amber-700"
                          : "text-zinc-400"
                    }`}
                  >
                    {dinheiroCentavos(trocoCentavos > 0 ? trocoCentavos : restanteCentavos)}
                  </span>
                </div>
              )}
            </div>

            {formaDinheiro &&
            formaSelecionadaId === formaDinheiro.id &&
            !pagamentoTravado &&
            sugestoesDinheiro.length > 0 ? (
              <div className="mt-3">
                <p className="text-xs font-medium text-zinc-500">Dinheiro entregue</p>
                <div className="mt-1 grid grid-cols-4 gap-2">
                  {sugestoesDinheiro.map((valor) => (
                    <button
                      key={valor}
                      type="button"
                      tabIndex={-1}
                      onClick={() => {
                        atualizarPagamento(formaDinheiro.id, centavosParaInput(valor));
                        requestAnimationFrame(() => focarValorPagamento(formaDinheiro.id));
                      }}
                      className="h-10 rounded-md border border-zinc-300 bg-white text-sm font-semibold text-zinc-800 hover:bg-zinc-50"
                    >
                      {valor / 100}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            <PdvConsumidorNota
              clienteDocumento={clienteSelecionado?.cpf_cnpj ?? null}
              usarDocumentoCliente={usarDocumentoClienteNaNota}
              onUsarDocumentoCliente={setUsarDocumentoClienteNaNota}
              cpfNaNotaAtivo={cpfNaNotaAtivo}
              onCpfNaNotaAtivo={setCpfNaNotaAtivo}
              cpfNaNota={cpfNaNota}
              onCpfNaNota={setCpfNaNota}
            />


            <div className="mt-3 space-y-2 rounded-md border border-zinc-200 bg-white p-3 text-sm text-zinc-800">
              <label className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={imprimirApos}
                    disabled={isPending}
                    onChange={(event) =>
                      setImprimirApos(event.target.checked)
                    }
                  />
                  Imprimir
                </span>
                <span className="text-[11px] font-semibold text-zinc-400">F9</span>
              </label>
              <p className="pl-5 text-xs text-zinc-500">
                {imprimirApos
                  ? "Imprime e já abre a próxima venda."
                  : "O resumo fica aberto ao terminar."}
              </p>
              {formaFiado && podeFiado && (
                <label className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={usarFiado}
                      disabled={pagamentoTravado}
                      onChange={(event) =>
                        alternarFiado(event.target.checked)
                      }
                    />
                    Fiado (pagar depois)
                  </span>
                  <span className="text-[11px] font-semibold text-zinc-400">F8</span>
                </label>
              )}
            </div>
            {politicaCartao.permitirOperacaoManual &&
            politicaCartao.empresaHabilitada &&
            pagamentosCalculados.some((pagamento) =>
              classificarFormaTef(pagamento.forma)
            ) ? (
              <label className="mt-4 flex items-start gap-2 text-sm text-zinc-800">
                <input
                  type="checkbox"
                  checked={cartaoManualConfirmado}
                  onChange={(event) =>
                    setCartaoManualConfirmado(event.target.checked)
                  }
                />
                <span>
                  Operação manual de cartão, sem pinpad. A NFC-e não recebe NSU,
                  autorização nem dados da adquirente.
                </span>
              </label>
            ) : null}

            </div>
            </div>
            </div>

            <div className="flex shrink-0 items-center gap-2 border-t border-zinc-200 bg-white px-5 py-3">
            <button
              type="button"
              onClick={solicitarSaidaPagamento}
              disabled={isPending || vendaIncerta}
              className="h-12 rounded-md border border-zinc-300 px-4 text-sm font-semibold text-zinc-800 disabled:opacity-50"
            >
              <span>Voltar</span>
              <span className="ml-1 font-normal text-zinc-500">(Esc)</span>
            </button>
            {capturaTef ? (
              <button
                type="button"
                onClick={solicitarCancelamentoOperacao}
                className="h-12 rounded-md border border-red-300 px-4 text-sm font-semibold text-red-800"
              >
                Cancelar operação
              </button>
            ) : null}
            <button
              type="button"
              onClick={concluirVenda}
              disabled={isPending || Boolean(capturaTef) || totalCentavos <= 0 || avaliacaoPagamentos.bloqueado}
              className="pdv-btn-primary h-12 min-w-0 flex-1 rounded-md text-sm font-bold uppercase tracking-wide disabled:bg-zinc-300"
            >
              {isPending
                ? "Finalizando..."
                : vendaIncerta
                  ? "Verificar venda (F10)"
                  : "Concluir venda (F10)"}
            </button>
            </div>
          </div>
      )}

      {toastPdv ? (
        <div className="fixed bottom-6 left-1/2 z-[90] max-w-sm -translate-x-1/2 whitespace-pre-line rounded-2xl bg-zinc-950 px-4 py-2 text-center text-sm font-medium text-white shadow-lg">
          {toastPdv}
        </div>
      ) : null}

      {modalPreferencias ? (
        <PdvPreferenciasModal
          inicial={preferencias}
          permitirVendaSemEstoque={permitirVendaSemEstoque}
          permitirItemAvulso={permitirItemAvulso}
          produtoFiscalPadraoItemAvulsoId={produtoFiscalPadraoItemAvulsoId}
          produtos={produtos}
          salvando={salvandoPreferencias}
          onPreview={setPreferencias}
          onPermitirVendaSemEstoque={setPermitirVendaSemEstoque}
          onPermitirItemAvulso={setPermitirItemAvulso}
          onProdutoFiscalPadraoItemAvulso={setProdutoFiscalPadraoItemAvulsoId}
          onCancelar={() => {
            setPreferencias(
              preferenciasAposCancelarPreview(preferenciasSalvas, preferencias)
            );
            setPermitirVendaSemEstoque(permitirVendaSemEstoqueSalvo);
            setPermitirItemAvulso(permitirItemAvulsoSalvo);
            setProdutoFiscalPadraoItemAvulsoId(
              produtoFiscalPadraoItemAvulsoIdSalvo
            );
            setModalPreferencias(false);
          }}
          onSalvar={(
            proxima,
            permitirSemEstoque,
            permitirAvulso,
            produtoFiscalPadraoId
          ) => {
            void salvarPreferencias(
              proxima,
              permitirSemEstoque,
              permitirAvulso,
              produtoFiscalPadraoId
            );
          }}
        />
      ) : null}

      {modalItemAvulso ? (
        <PdvItemAvulsoModal
          onCancelar={() => setModalItemAvulso(false)}
          onConfirmar={adicionarItemAvulso}
        />
      ) : null}

      {descartarGeranetAberto && pixGeranet && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
          <button
            type="button"
            aria-label="Fechar"
            className="absolute inset-0 bg-black/40"
            onClick={() => setDescartarGeranetAberto(false)}
          />
          <div className="relative z-10 w-full max-w-md rounded-xl bg-white p-5 shadow-2xl">
            <h3 className="text-lg font-bold text-zinc-950">
              {MENSAGEM_PIX_GERANET_DESCARTAR}
            </h3>
            <p className="mt-2 text-sm text-zinc-600">
              A cobrança pendente será cancelada no banco, se ainda estiver
              aberta.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDescartarGeranetAberto(false)}
                className="rounded-md px-3 py-2 text-sm font-medium text-zinc-600 hover:bg-zinc-100"
              >
                Manter
              </button>
              <button
                type="button"
                onClick={() => {
                  void fetch("/api/pagamentos/pix/geranet/cancelar", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      cobranca_id: pixGeranet.cobrancaId,
                    }),
                  });
                  resetarCheckoutPixGeranet();
                  setDescartarGeranetAberto(false);
                  setModalPagamento(false);
                }}
                className="rounded-md bg-zinc-900 px-3 py-2 text-sm font-semibold text-white"
              >
                Descartar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Modal({
  titulo,
  children,
  onClose,
  largura = "max-w-xl",
}: {
  titulo: string;
  children: React.ReactNode;
  onClose: () => void;
  largura?: string;
}) {
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
      <button
        type="button"
        aria-label="Fechar"
        onClick={
          onClose
        }
        className="absolute inset-0 bg-black/40"
      />

      <div
        className={`pdv-modal-box relative z-10 w-full ${largura} rounded-2xl p-5 shadow-2xl md:p-6`}
      >
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-xl font-bold">
            {titulo}
          </h2>

          <button
            type="button"
            onClick={
              onClose
            }
            className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
            aria-label="Fechar"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5">
          {children}
        </div>
      </div>
    </div>
  );
}

const inputClass =
  "mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2.5 text-sm text-zinc-900 outline-none focus:border-zinc-500 focus:ring-2 focus:ring-zinc-100";

function QrBiblioteca({ payload }: { payload: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let ativo = true;
    void renderizarQrBrCode(payload)
      .then((imagem) => {
        if (ativo) {
          setUrl(imagem);
        }
      })
      .catch(() => {
        if (ativo) {
          setUrl(null);
        }
      });
    return () => {
      ativo = false;
    };
  }, [payload]);
  if (!url) {
    return null;
  }
  return (
    <img
      src={url}
      alt="QR Code apresentado pela biblioteca"
      className="h-56 w-56 bg-white p-2"
    />
  );
}
