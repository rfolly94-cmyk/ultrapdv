import { logoUrlUtilizavel } from "@/lib/empresa/logo-url";
import { colunasPapel, separadorTermico } from "./dimensoes-papel";
import {
  alinhamentoLogoRecibo,
  fonteLogoRecibo,
  tamanhoLogoRecibo,
  type AlinhamentoLogoRecibo,
  type FonteLogoRecibo,
  type TamanhoLogoRecibo,
} from "./logo-recibo-personalizada";

export const RECIBO_LAYOUT_VERSAO = 1;
export const TEXTO_LIVRE_RECIBO_MAX = 800;
export const TEXTO_CURTO_RECIBO_MAX = 240;

export const PAPEIS_RECIBO = ["80mm", "58mm"] as const;
export type PapelRecibo = (typeof PAPEIS_RECIBO)[number];

export const ALINHAMENTOS_RECIBO = ["centro", "esquerda"] as const;
export type AlinhamentoRecibo = (typeof ALINHAMENTOS_RECIBO)[number];

export const PRESETS_RECIBO = ["compacto", "padrao", "completo"] as const;
export type PresetRecibo = (typeof PRESETS_RECIBO)[number];

export const MENSAGEM_LAYOUT_RECIBO_INVALIDO =
  "A configuração do recibo é inválida.";

/** Disposição dos produtos. "atual" é o recibo de sempre. */
export const MODELOS_ITENS_RECIBO = ["atual", "colunas", "compacto"] as const;
export type ModeloItensRecibo = (typeof MODELOS_ITENS_RECIBO)[number];

export const FONTES_ITENS_RECIBO = ["pequena", "normal", "grande"] as const;
export type FonteItensRecibo = (typeof FONTES_ITENS_RECIBO)[number];

export const FONTES_TOTAL_RECIBO = ["normal", "grande", "extra"] as const;
export type FonteTotalRecibo = (typeof FONTES_TOTAL_RECIBO)[number];

export const ESPACAMENTOS_ITENS_RECIBO = ["nenhum", "pequeno", "grande"] as const;
export type EspacamentoItensRecibo = (typeof ESPACAMENTOS_ITENS_RECIBO)[number];

export const ALINHAMENTOS_TOTAIS_RECIBO = ["atual", "colunas"] as const;
export type AlinhamentoTotaisRecibo = (typeof ALINHAMENTOS_TOTAIS_RECIBO)[number];

export type AlinhamentoCelulaRecibo = "esquerda" | "centro" | "direita";

export const TEXTO_CABECALHO_ITENS_MAX = 48;
/** Larguras das colunas laterais do modelo em colunas, em % da largura útil. */
export const LARGURA_COLUNA_CODIGO = { min: 10, max: 35, padrao: 18 } as const;
export const LARGURA_COLUNA_TOTAL = { min: 15, max: 40, padrao: 26 } as const;

/** Fator sobre a fonte da bobina (7 pt em 58 mm, 8 pt em 80 mm). */
export const ESCALA_FONTE_RECIBO: Record<FonteItensRecibo | FonteTotalRecibo, number> = {
  pequena: 0.875,
  normal: 1,
  grande: 1.25,
  extra: 1.5,
};

const ESPACO_ENTRE_ITENS: Record<EspacamentoItensRecibo, number> = {
  nenhum: 0,
  pequeno: 0.35,
  grande: 0.8,
};

export function textoCabecalhoItensPadrao(modelo: ModeloItensRecibo) {
  if (modelo === "colunas") return "Descrição / Qtd X Unitário";
  if (modelo === "compacto") return "Item";
  return "Item / Qtd x Unitário";
}


export type ReciboLayoutConfig = {
  versao: number;
  papel: PapelRecibo;
  cabecalho: {
    logo: boolean;
    logoFonte: FonteLogoRecibo;
    logoTamanho: TamanhoLogoRecibo;
    logoAlinhamento: AlinhamentoLogoRecibo;
    logoPersonalizadaPath: string | null;
    nomeFantasia: boolean;
    razaoSocial: boolean;
    documento: boolean;
    inscricaoEstadual: boolean;
    endereco: boolean;
    telefone: boolean;
    whatsapp: boolean;
    email: boolean;
    textoAcima: string;
    alinhamento: AlinhamentoRecibo;
  };
  venda: {
    numero: boolean;
    data: boolean;
    hora: boolean;
    vendedor: boolean;
    cliente: boolean;
    documentoCliente: boolean;
    telefoneCliente: boolean;
    observacao: boolean;
  };
  itens: {
    codigo: boolean;
    quantidade: boolean;
    valorUnitario: boolean;
    descontoItem: boolean;
    totalItem: boolean;
    modelo: ModeloItensRecibo;
    mostrarCabecalho: boolean;
    /** Vazio usa o texto padrão do modelo. */
    textoCabecalho: string;
    descricaoNegrito: boolean;
    totalNegrito: boolean;
    separador: boolean;
    fonte: FonteItensRecibo;
    espacamento: EspacamentoItensRecibo;
    /** % da largura útil; o motor alarga se o conteúdo não couber. */
    larguraCodigo: number;
    larguraTotal: number;
    alinhamentoCodigo: "esquerda" | "centro";
    alinhamentoValores: "direita" | "esquerda";
  };
  totais: {
    subtotal: boolean;
    desconto: boolean;
    acrescimo: boolean;
    totalFinal: boolean;
    /** "colunas": descrição à esquerda e valor à direita. */
    alinhamento: AlinhamentoTotaisRecibo;
    totalNegrito: boolean;
    totalFonte: FonteTotalRecibo;
  };
  pagamentos: {
    formas: boolean;
    valorForma: boolean;
    valorRecebido: boolean;
    troco: boolean;
    parcelas: boolean;
    pix: boolean;
  };
  carteira: {
    mostrar: boolean;
    valorFiado: boolean;
    saldoAnterior: boolean;
    novoSaldo: boolean;
    vencimento: boolean;
    limite: boolean;
  };
  rodape: {
    textoPersonalizado: string;
    mostrarTextoPersonalizado: boolean;
    alinhamentoTexto: AlinhamentoRecibo;
    politicaTroca: string;
    garantia: string;
    telefone: boolean;
    whatsapp: boolean;
    instagram: string;
    site: string;
    qrUrl: string;
    mostrarQr: boolean;
    emitidoUltraPdv: boolean;
    dataHoraImpressao: boolean;
  };
};

export type ReciboItemDados = {
  codigo: string;
  nome: string;
  quantidade: number;
  valorUnitario: number;
  desconto: number;
  total: number;
};

export type ReciboPagamentoDados = {
  nome: string;
  valor: number;
  parcelas: number | null;
  bandeira: string | null;
  pix: boolean;
  fiado: boolean;
};

export type ReciboCarteiraDados = {
  temFiado: boolean;
  valorFiado: number;
  vencimento: string | null;
  saldoDevedor: number | null;
  saldoAnterior: number | null;
  limiteCredito: number | null;
  creditoDisponivel: number | null;
};

export type ReciboVendaCompleto = {
  vendaId: string;
  numero: string;
  dataIso: string | null;
  observacao: string | null;
  clienteNome: string;
  clienteDocumento: string;
  clienteTelefone: string;
  vendedorNome: string;
  empresa: {
    nomeFantasia: string;
    razaoSocial: string;
    documento: string;
    ie: string;
    endereco: string;
    telefone: string;
    email: string;
    whatsapp: string;
    logoUrl: string | null;
    logoEmpresaUrl?: string | null;
    logoPersonalizadaUrl?: string | null;
  };
  itens: ReciboItemDados[];
  pagamentos: ReciboPagamentoDados[];
  valorProdutos: number;
  desconto: number;
  acrescimo: number;
  frete: number;
  total: number;
  diagnosticoComposicao?: string | null;
  troco: number;
  carteira: ReciboCarteiraDados | null;
};

export type BlocoRecibo =
  | {
      tipo: "logo";
      alinhamento: AlinhamentoLogoRecibo;
      tamanho: TamanhoLogoRecibo;
    }
  | { tipo: "qr"; url: string }
  | { tipo: "sep"; leve?: boolean }
  /** Respiro vertical, em linhas da fonte da bobina. */
  | { tipo: "espaco"; linhas: number }
  | {
      tipo: "linha";
      texto: string;
      alinhamento: AlinhamentoRecibo;
      destaque?: boolean;
      escala?: number;
    }
  /** Descrição à esquerda e valor encostado à direita, sem sobrepor. */
  | {
      tipo: "par";
      rotulo: string;
      valor: string;
      negritoRotulo?: boolean;
      negritoValor?: boolean;
      escala?: number;
    }
  /**
   * Colunas de um produto. Colunas com `fracao` têm largura pedida (o motor
   * alarga até caber); a coluna sem `fracao` ocupa o resto e quebra linha.
   * Blocos com o mesmo `grupo` usam as mesmas larguras.
   */
  | {
      tipo: "celulas";
      grupo: string;
      escala?: number;
      colunas: ColunaReciboBloco[];
    };

export type ColunaReciboBloco = {
  fracao: number | null;
  alinhamento: AlinhamentoCelulaRecibo;
  vertical: "topo" | "base";
  /** Se não couber ao lado, vai para uma linha própria abaixo. */
  empilhavel?: boolean;
  linhas: Array<{ texto: string; negrito?: boolean }>;
};

function objeto(valor: unknown): Record<string, unknown> | null {
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) {
    return null;
  }
  return valor as Record<string, unknown>;
}

function bool(valor: unknown, padrao: boolean) {
  return typeof valor === "boolean" ? valor : padrao;
}

function opcao<T extends string>(valor: unknown, lista: readonly T[], padrao: T): T {
  return typeof valor === "string" && (lista as readonly string[]).includes(valor)
    ? (valor as T)
    : padrao;
}

function inteiroEntre(valor: unknown, faixa: { min: number; max: number; padrao: number }) {
  const n = Math.round(Number(valor));
  if (!Number.isFinite(n)) return faixa.padrao;
  return Math.min(faixa.max, Math.max(faixa.min, n));
}

function papelRecibo(valor: unknown): PapelRecibo {
  return valor === "58mm" ? "58mm" : "80mm";
}

function alinhamento(valor: unknown, padrao: AlinhamentoRecibo): AlinhamentoRecibo {
  return valor === "esquerda" || valor === "centro" ? valor : padrao;
}

export function urlHttpValida(valor: unknown) {
  const texto = String(valor ?? "").trim();
  if (!texto || texto.length > 500) {
    return "";
  }
  try {
    const url = new URL(texto);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return "";
    }
    return url.toString();
  } catch {
    return "";
  }
}

function pathLogoReciboSanitizado(valor: unknown) {
  const arquivo = String(valor ?? "").trim();
  if (!arquivo || arquivo.startsWith("http://") || arquivo.startsWith("https://")) {
    return null;
  }
  if (arquivo.includes("..") || arquivo.includes("\\")) {
    return null;
  }
  return /^[0-9a-f-]{36}\/logo-[a-zA-Z0-9-]+\.(png|jpg|jpeg|webp)$/i.test(arquivo)
    ? arquivo
    : null;
}

export function urlLogoReciboEfetiva(
  layout: ReciboLayoutConfig,
  empresa: ReciboVendaCompleto["empresa"]
) {
  if (!layout.cabecalho.logo) {
    return null;
  }
  if (layout.cabecalho.logoFonte === "personalizada") {
    const personalizada = String(empresa.logoPersonalizadaUrl ?? "").trim();
    if (personalizada.startsWith("blob:")) {
      return personalizada;
    }
    return logoUrlUtilizavel(personalizada);
  }
  return logoUrlUtilizavel(empresa.logoEmpresaUrl ?? empresa.logoUrl);
}

export function textoPuroRecibo(valor: unknown, max: number) {
  return String(valor ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/javascript:/gi, "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .slice(0, max);
}

export function layoutReciboPadrao(): ReciboLayoutConfig {
  return {
    versao: RECIBO_LAYOUT_VERSAO,
    papel: "80mm",
    cabecalho: {
      logo: true,
      logoFonte: "empresa",
      logoTamanho: "media",
      logoAlinhamento: "centro",
      logoPersonalizadaPath: null,
      nomeFantasia: true,
      razaoSocial: false,
      documento: true,
      inscricaoEstadual: false,
      endereco: true,
      telefone: true,
      whatsapp: false,
      email: false,
      textoAcima: "",
      alinhamento: "centro",
    },
    venda: {
      numero: true,
      data: true,
      hora: true,
      vendedor: false,
      cliente: true,
      documentoCliente: false,
      telefoneCliente: false,
      observacao: true,
    },
    itens: {
      codigo: false,
      quantidade: true,
      valorUnitario: true,
      descontoItem: true,
      totalItem: true,
      modelo: "atual",
      mostrarCabecalho: false,
      textoCabecalho: "",
      descricaoNegrito: true,
      totalNegrito: false,
      separador: false,
      fonte: "normal",
      espacamento: "nenhum",
      larguraCodigo: LARGURA_COLUNA_CODIGO.padrao,
      larguraTotal: LARGURA_COLUNA_TOTAL.padrao,
      alinhamentoCodigo: "esquerda",
      alinhamentoValores: "direita",
    },
    totais: {
      subtotal: true,
      desconto: true,
      acrescimo: true,
      totalFinal: true,
      alinhamento: "atual",
      totalNegrito: true,
      totalFonte: "normal",
    },
    pagamentos: {
      formas: true,
      valorForma: true,
      valorRecebido: true,
      troco: true,
      parcelas: true,
      pix: true,
    },
    carteira: {
      mostrar: true,
      valorFiado: true,
      saldoAnterior: false,
      novoSaldo: false,
      vencimento: true,
      limite: false,
    },
    rodape: {
      textoPersonalizado: "",
      mostrarTextoPersonalizado: true,
      alinhamentoTexto: "centro",
      politicaTroca: "",
      garantia: "",
      telefone: false,
      whatsapp: false,
      instagram: "",
      site: "",
      qrUrl: "",
      mostrarQr: false,
      emitidoUltraPdv: true,
      dataHoraImpressao: false,
    },
  };
}

export function layoutReciboPreset(nome: PresetRecibo): ReciboLayoutConfig {
  const base = layoutReciboPadrao();
  if (nome === "compacto") {
    return {
      ...base,
      papel: "80mm",
      cabecalho: {
        ...base.cabecalho,
        logo: false,
        razaoSocial: false,
        inscricaoEstadual: false,
        endereco: false,
        telefone: false,
        whatsapp: false,
        email: false,
      },
      venda: {
        ...base.venda,
        hora: false,
        vendedor: false,
        cliente: false,
        documentoCliente: false,
        telefoneCliente: false,
        observacao: false,
      },
      itens: {
        ...base.itens,
        codigo: false,
        valorUnitario: false,
        descontoItem: false,
      },
      totais: {
        ...base.totais,
        subtotal: false,
        desconto: true,
        acrescimo: false,
      },
      pagamentos: {
        ...base.pagamentos,
        valorRecebido: false,
        parcelas: false,
        pix: true,
      },
      carteira: {
        ...base.carteira,
        mostrar: true,
        valorFiado: true,
        vencimento: false,
      },
      rodape: {
        ...base.rodape,
        emitidoUltraPdv: false,
        dataHoraImpressao: false,
      },
    };
  }

  if (nome === "completo") {
    return {
      ...base,
      cabecalho: {
        ...base.cabecalho,
        razaoSocial: true,
        inscricaoEstadual: true,
        whatsapp: true,
        email: true,
      },
      venda: {
        ...base.venda,
        vendedor: true,
        documentoCliente: true,
        telefoneCliente: true,
      },
      itens: {
        ...base.itens,
        codigo: true,
      },
      rodape: {
        ...base.rodape,
        telefone: true,
        whatsapp: true,
        dataHoraImpressao: true,
      },
    };
  }

  return base;
}

export function sanitizarLayoutRecibo(
  valor: unknown
): { ok: true; valor: ReciboLayoutConfig } | { ok: false; erro: string } {
  const raiz = objeto(valor);
  if (!raiz) {
    return { ok: false, erro: MENSAGEM_LAYOUT_RECIBO_INVALIDO };
  }

  const cabecalho = objeto(raiz.cabecalho) ?? {};
  const venda = objeto(raiz.venda) ?? {};
  const itens = objeto(raiz.itens) ?? {};
  const totais = objeto(raiz.totais) ?? {};
  const pagamentos = objeto(raiz.pagamentos) ?? {};
  const carteira = objeto(raiz.carteira) ?? {};
  const rodape = objeto(raiz.rodape) ?? {};
  const padrao = layoutReciboPadrao();

  const versao = Number(raiz.versao ?? 0);
  if (!Number.isFinite(versao) || versao < 1 || versao > RECIBO_LAYOUT_VERSAO) {
    return { ok: false, erro: MENSAGEM_LAYOUT_RECIBO_INVALIDO };
  }

  if (raiz.html || raiz.javascript || cabecalho.html || rodape.html) {
    return { ok: false, erro: MENSAGEM_LAYOUT_RECIBO_INVALIDO };
  }

  return {
    ok: true,
    valor: {
      versao: RECIBO_LAYOUT_VERSAO,
      papel: papelRecibo(raiz.papel),
      cabecalho: {
        logo: bool(cabecalho.logo, padrao.cabecalho.logo),
        logoFonte: fonteLogoRecibo(cabecalho.logoFonte),
        logoTamanho: tamanhoLogoRecibo(cabecalho.logoTamanho),
        logoAlinhamento: alinhamentoLogoRecibo(cabecalho.logoAlinhamento),
        logoPersonalizadaPath: pathLogoReciboSanitizado(
          cabecalho.logoPersonalizadaPath
        ),
        nomeFantasia: bool(cabecalho.nomeFantasia, padrao.cabecalho.nomeFantasia),
        razaoSocial: bool(cabecalho.razaoSocial, padrao.cabecalho.razaoSocial),
        documento: bool(cabecalho.documento, padrao.cabecalho.documento),
        inscricaoEstadual: bool(
          cabecalho.inscricaoEstadual,
          padrao.cabecalho.inscricaoEstadual
        ),
        endereco: bool(cabecalho.endereco, padrao.cabecalho.endereco),
        telefone: bool(cabecalho.telefone, padrao.cabecalho.telefone),
        whatsapp: bool(cabecalho.whatsapp, padrao.cabecalho.whatsapp),
        email: bool(cabecalho.email, padrao.cabecalho.email),
        textoAcima: textoPuroRecibo(cabecalho.textoAcima, TEXTO_CURTO_RECIBO_MAX),
        alinhamento: alinhamento(
          cabecalho.alinhamento,
          padrao.cabecalho.alinhamento
        ),
      },
      venda: {
        numero: bool(venda.numero, padrao.venda.numero),
        data: bool(venda.data, padrao.venda.data),
        hora: bool(venda.hora, padrao.venda.hora),
        vendedor: bool(venda.vendedor, padrao.venda.vendedor),
        cliente: bool(venda.cliente, padrao.venda.cliente),
        documentoCliente: bool(
          venda.documentoCliente,
          padrao.venda.documentoCliente
        ),
        telefoneCliente: bool(
          venda.telefoneCliente,
          padrao.venda.telefoneCliente
        ),
        observacao: bool(venda.observacao, padrao.venda.observacao),
      },
      itens: {
        codigo: bool(itens.codigo, padrao.itens.codigo),
        quantidade: bool(itens.quantidade, padrao.itens.quantidade),
        valorUnitario: bool(itens.valorUnitario, padrao.itens.valorUnitario),
        descontoItem: bool(itens.descontoItem, padrao.itens.descontoItem),
        totalItem: bool(itens.totalItem, padrao.itens.totalItem),
        modelo: opcao(itens.modelo, MODELOS_ITENS_RECIBO, padrao.itens.modelo),
        mostrarCabecalho: bool(itens.mostrarCabecalho, padrao.itens.mostrarCabecalho),
        textoCabecalho: textoPuroRecibo(itens.textoCabecalho, TEXTO_CABECALHO_ITENS_MAX)
          .replace(/[\r\n]+/g, " ")
          .trim(),
        descricaoNegrito: bool(itens.descricaoNegrito, padrao.itens.descricaoNegrito),
        totalNegrito: bool(itens.totalNegrito, padrao.itens.totalNegrito),
        separador: bool(itens.separador, padrao.itens.separador),
        fonte: opcao(itens.fonte, FONTES_ITENS_RECIBO, padrao.itens.fonte),
        espacamento: opcao(
          itens.espacamento,
          ESPACAMENTOS_ITENS_RECIBO,
          padrao.itens.espacamento
        ),
        larguraCodigo: inteiroEntre(itens.larguraCodigo, LARGURA_COLUNA_CODIGO),
        larguraTotal: inteiroEntre(itens.larguraTotal, LARGURA_COLUNA_TOTAL),
        alinhamentoCodigo: opcao(
          itens.alinhamentoCodigo,
          ["esquerda", "centro"] as const,
          padrao.itens.alinhamentoCodigo
        ),
        alinhamentoValores: opcao(
          itens.alinhamentoValores,
          ["direita", "esquerda"] as const,
          padrao.itens.alinhamentoValores
        ),
      },
      totais: {
        subtotal: bool(totais.subtotal, padrao.totais.subtotal),
        desconto: bool(totais.desconto, padrao.totais.desconto),
        acrescimo: bool(totais.acrescimo, padrao.totais.acrescimo),
        totalFinal: bool(totais.totalFinal, padrao.totais.totalFinal),
        alinhamento: opcao(
          totais.alinhamento,
          ALINHAMENTOS_TOTAIS_RECIBO,
          padrao.totais.alinhamento
        ),
        totalNegrito: bool(totais.totalNegrito, padrao.totais.totalNegrito),
        totalFonte: opcao(totais.totalFonte, FONTES_TOTAL_RECIBO, padrao.totais.totalFonte),
      },
      pagamentos: {
        formas: bool(pagamentos.formas, padrao.pagamentos.formas),
        valorForma: bool(pagamentos.valorForma, padrao.pagamentos.valorForma),
        valorRecebido: bool(
          pagamentos.valorRecebido,
          padrao.pagamentos.valorRecebido
        ),
        troco: bool(pagamentos.troco, padrao.pagamentos.troco),
        parcelas: bool(pagamentos.parcelas, padrao.pagamentos.parcelas),
        pix: bool(pagamentos.pix, padrao.pagamentos.pix),
      },
      carteira: {
        mostrar: bool(carteira.mostrar, padrao.carteira.mostrar),
        valorFiado: bool(carteira.valorFiado, padrao.carteira.valorFiado),
        saldoAnterior: bool(
          carteira.saldoAnterior,
          padrao.carteira.saldoAnterior
        ),
        novoSaldo: bool(carteira.novoSaldo, padrao.carteira.novoSaldo),
        vencimento: bool(carteira.vencimento, padrao.carteira.vencimento),
        limite: bool(carteira.limite, padrao.carteira.limite),
      },
      rodape: {
        textoPersonalizado: textoPuroRecibo(
          rodape.textoPersonalizado,
          TEXTO_LIVRE_RECIBO_MAX
        ),
        mostrarTextoPersonalizado: bool(
          rodape.mostrarTextoPersonalizado,
          padrao.rodape.mostrarTextoPersonalizado
        ),
        alinhamentoTexto: alinhamento(
          rodape.alinhamentoTexto,
          padrao.rodape.alinhamentoTexto
        ),
        politicaTroca: textoPuroRecibo(
          rodape.politicaTroca,
          TEXTO_CURTO_RECIBO_MAX
        ),
        garantia: textoPuroRecibo(rodape.garantia, TEXTO_CURTO_RECIBO_MAX),
        telefone: bool(rodape.telefone, padrao.rodape.telefone),
        whatsapp: bool(rodape.whatsapp, padrao.rodape.whatsapp),
        instagram: textoPuroRecibo(rodape.instagram, 80),
        site: urlHttpValida(rodape.site) || textoPuroRecibo(rodape.site, 120),
        qrUrl: urlHttpValida(rodape.qrUrl),
        mostrarQr: bool(rodape.mostrarQr, padrao.rodape.mostrarQr),
        emitidoUltraPdv: bool(
          rodape.emitidoUltraPdv,
          padrao.rodape.emitidoUltraPdv
        ),
        dataHoraImpressao: bool(
          rodape.dataHoraImpressao,
          padrao.rodape.dataHoraImpressao
        ),
      },
    },
  };
}

export function larguraCharsRecibo(papel: unknown): number {
  return colunasPapel(papel === "58mm" ? "58mm" : "80mm");
}

export function quebrarLinhaRecibo(texto: string, largura: number) {
  const bruto = String(texto ?? "").replace(/\s+$/g, "");
  if (!bruto) {
    return [""];
  }
  const linhas: string[] = [];
  for (const paragrafo of bruto.split(/\r?\n/)) {
    const palavras = paragrafo.split(/\s+/).filter(Boolean);
    if (palavras.length === 0) {
      linhas.push("");
      continue;
    }
    let atual = "";
    for (const palavra of palavras) {
      const candidato = atual ? `${atual} ${palavra}` : palavra;
      if (candidato.length <= largura) {
        atual = candidato;
        continue;
      }
      if (atual) {
        linhas.push(atual);
      }
      if (palavra.length <= largura) {
        atual = palavra;
        continue;
      }
      for (let i = 0; i < palavra.length; i += largura) {
        const fatia = palavra.slice(i, i + largura);
        if (i + largura < palavra.length) {
          linhas.push(fatia);
        } else {
          atual = fatia;
        }
      }
    }
    if (atual) {
      linhas.push(atual);
    }
  }
  return linhas.length > 0 ? linhas : [""];
}

export function centralizarLinhaRecibo(texto: string, largura: number) {
  const t = texto.slice(0, largura);
  const pad = Math.max(0, Math.floor((largura - t.length) / 2));
  return `${" ".repeat(pad)}${t}`;
}

const moeda = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

function dinheiro(valor: number) {
  return moeda.format(Number.isFinite(valor) ? valor : 0);
}

function formatarDocumento(valor: string) {
  const d = String(valor ?? "").replace(/\D/g, "");
  if (d.length === 11) {
    return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  }
  if (d.length === 14) {
    return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5");
  }
  return String(valor ?? "").trim();
}

function sep(papel: PapelRecibo) {
  return separadorTermico(papel);
}

function empurrar(
  blocos: BlocoRecibo[],
  texto: string,
  largura: number,
  alinhamentoLinha: AlinhamentoRecibo,
  destaque = false
) {
  for (const linha of quebrarLinhaRecibo(texto, largura)) {
    blocos.push({
      tipo: "linha",
      texto: linha,
      alinhamento: alinhamentoLinha,
      destaque,
    });
  }
}

export function montarReciboVenda(
  dados: ReciboVendaCompleto,
  layoutBruto: ReciboLayoutConfig,
  opcoes?: { papel?: PapelRecibo | "a4"; agora?: Date }
) {
  const sanitizado = sanitizarLayoutRecibo(layoutBruto);
  const layout = sanitizado.ok ? sanitizado.valor : layoutReciboPadrao();
  const papel: PapelRecibo =
    opcoes?.papel === "58mm" || opcoes?.papel === "80mm"
      ? opcoes.papel
      : layout.papel;
  const largura = larguraCharsRecibo(papel);
  const alinhamentoCab = layout.cabecalho.alinhamento;
  const blocos: BlocoRecibo[] = [];
  const empresa = dados.empresa;

  if (layout.cabecalho.textoAcima.trim()) {
    empurrar(
      blocos,
      layout.cabecalho.textoAcima,
      largura,
      alinhamentoCab
    );
  }

  if (layout.cabecalho.logo && urlLogoReciboEfetiva(layout, empresa)) {
    blocos.push({
      tipo: "logo",
      alinhamento: layout.cabecalho.logoAlinhamento,
      tamanho: layout.cabecalho.logoTamanho,
    });
  }

  if (layout.cabecalho.nomeFantasia && empresa.nomeFantasia) {
    empurrar(blocos, empresa.nomeFantasia, largura, alinhamentoCab, true);
  }
  if (
    layout.cabecalho.razaoSocial &&
    empresa.razaoSocial &&
    empresa.razaoSocial !== empresa.nomeFantasia
  ) {
    empurrar(blocos, empresa.razaoSocial, largura, alinhamentoCab);
  }
  if (layout.cabecalho.documento && empresa.documento) {
    const doc = formatarDocumento(empresa.documento);
    empurrar(
      blocos,
      doc.length === 14 || empresa.documento.replace(/\D/g, "").length === 14
        ? `CNPJ ${doc}`
        : `CNPJ/CPF ${doc}`,
      largura,
      alinhamentoCab
    );
  }
  if (layout.cabecalho.inscricaoEstadual && empresa.ie) {
    empurrar(blocos, `IE ${empresa.ie}`, largura, alinhamentoCab);
  }
  if (layout.cabecalho.endereco && empresa.endereco) {
    empurrar(blocos, empresa.endereco, largura, alinhamentoCab);
  }
  if (layout.cabecalho.telefone && empresa.telefone) {
    empurrar(blocos, `Tel. ${empresa.telefone}`, largura, alinhamentoCab);
  }
  if (layout.cabecalho.whatsapp && empresa.whatsapp) {
    empurrar(blocos, `WhatsApp ${empresa.whatsapp}`, largura, alinhamentoCab);
  }
  if (layout.cabecalho.email && empresa.email) {
    empurrar(blocos, empresa.email, largura, alinhamentoCab);
  }

  blocos.push({ tipo: "sep" });
  empurrar(blocos, "RECIBO DE VENDA", largura, "centro", true);

  const dataVenda = dados.dataIso ? new Date(dados.dataIso) : null;
  const dataOk = dataVenda && !Number.isNaN(dataVenda.getTime()) ? dataVenda : null;
  if (layout.venda.numero) {
    empurrar(blocos, `Venda nº ${dados.numero || "—"}`, largura, "centro");
  }
  if (dataOk && (layout.venda.data || layout.venda.hora)) {
    const partes: string[] = [];
    if (layout.venda.data) {
      partes.push(
        new Intl.DateTimeFormat("pt-BR", { dateStyle: "short" }).format(dataOk)
      );
    }
    if (layout.venda.hora) {
      partes.push(
        new Intl.DateTimeFormat("pt-BR", { timeStyle: "short" }).format(dataOk)
      );
    }
    empurrar(blocos, partes.join(" "), largura, "centro");
  }
  if (layout.venda.vendedor && dados.vendedorNome) {
    empurrar(blocos, `Vendedor: ${dados.vendedorNome}`, largura, "esquerda");
  }
  if (layout.venda.cliente && dados.clienteNome) {
    empurrar(blocos, `Cliente: ${dados.clienteNome}`, largura, "esquerda");
  }
  if (layout.venda.documentoCliente && dados.clienteDocumento) {
    empurrar(
      blocos,
      `CPF/CNPJ ${formatarDocumento(dados.clienteDocumento)}`,
      largura,
      "esquerda"
    );
  }
  if (layout.venda.telefoneCliente && dados.clienteTelefone) {
    empurrar(blocos, `Tel. ${dados.clienteTelefone}`, largura, "esquerda");
  }
  if (layout.venda.observacao && dados.observacao) {
    empurrar(blocos, dados.observacao, largura, "esquerda");
  }

  blocos.push({ tipo: "sep" });

  montarItensRecibo(blocos, dados.itens, layout, largura);

  blocos.push({ tipo: "sep" });

  // Só apresentação: os valores vêm prontos da venda, nada é recalculado.
  const emColunas = layout.totais.alinhamento === "colunas";
  const valorTotal = (rotulo: string, valor: number) => {
    if (emColunas) {
      blocos.push({ tipo: "par", rotulo, valor: dinheiro(valor) });
    } else {
      empurrar(blocos, `${rotulo} ${dinheiro(valor)}`, largura, "esquerda");
    }
  };
  if (layout.totais.subtotal) {
    valorTotal("Subtotal", dados.valorProdutos);
  }
  if (layout.totais.desconto && dados.desconto > 0) {
    valorTotal("Desconto", dados.desconto);
  }
  if (layout.totais.acrescimo && dados.acrescimo > 0) {
    valorTotal("Acrescimo", dados.acrescimo);
  }
  if (dados.frete > 0) {
    valorTotal("Frete", dados.frete);
  }
  if (layout.totais.totalFinal) {
    const escalaTotal = escalaOpcional(ESCALA_FONTE_RECIBO[layout.totais.totalFonte]);
    if (emColunas) {
      blocos.push({
        tipo: "par",
        rotulo: "TOTAL",
        valor: dinheiro(dados.total),
        negritoRotulo: layout.totais.totalNegrito,
        negritoValor: layout.totais.totalNegrito,
        escala: escalaTotal,
      });
    } else {
      blocos.push({
        tipo: "linha",
        texto: `TOTAL ${dinheiro(dados.total)}`,
        alinhamento: "esquerda",
        destaque: layout.totais.totalNegrito,
        escala: escalaTotal,
      });
    }
  }

  const pagamentos = dados.pagamentos;
  const fiados = pagamentos.filter((item) => item.fiado);
  const pagos = pagamentos.filter((item) => !item.fiado);
  const temPagamentoVisivel =
    layout.pagamentos.formas ||
    layout.pagamentos.valorRecebido ||
    layout.pagamentos.troco;

  if (temPagamentoVisivel && pagamentos.length > 0) {
    blocos.push({ tipo: "sep" });
    if (layout.pagamentos.formas) {
      for (const pagamento of pagamentos) {
        if (pagamento.fiado && layout.carteira.mostrar) {
          continue;
        }
        const extras: string[] = [];
        if (layout.pagamentos.pix && pagamento.pix) {
          extras.push("PIX");
        }
        if (layout.pagamentos.parcelas && (pagamento.parcelas ?? 0) > 1) {
          extras.push(`${pagamento.parcelas}x`);
        }
        if (layout.pagamentos.parcelas && pagamento.bandeira) {
          extras.push(pagamento.bandeira);
        }
        const nome = extras.length
          ? `${pagamento.nome} (${extras.join(" ")})`
          : pagamento.nome;
        const valor = layout.pagamentos.valorForma
          ? dinheiro(pagamento.valor)
          : "";
        if (emColunas && valor) {
          blocos.push({ tipo: "par", rotulo: nome, valor });
        } else {
          empurrar(
            blocos,
            valor ? `${nome} ${valor}` : nome,
            largura,
            "esquerda"
          );
        }
      }
    }
    if (layout.pagamentos.valorRecebido) {
      const recebido =
        pagos.reduce((soma, item) => soma + item.valor, 0) +
        (dados.troco > 0 ? dados.troco : 0);
      if (recebido > 0) {
        valorTotal("Recebido", recebido);
      }
    }
    if (layout.pagamentos.troco && dados.troco > 0) {
      valorTotal("Troco", dados.troco);
    }
  }

  const carteira = dados.carteira;
  const temFiado =
    Boolean(carteira?.temFiado) ||
    fiados.reduce((soma, item) => soma + item.valor, 0) > 0;
  if (layout.carteira.mostrar && temFiado) {
    blocos.push({ tipo: "sep" });
    empurrar(blocos, "Carteira / Fiado", largura, "esquerda", true);
    const valorFiado =
      carteira?.valorFiado && carteira.valorFiado > 0
        ? carteira.valorFiado
        : fiados.reduce((soma, item) => soma + item.valor, 0);
    if (layout.carteira.valorFiado && valorFiado > 0) {
      empurrar(
        blocos,
        `Fiado desta venda ${dinheiro(valorFiado)}`,
        largura,
        "esquerda"
      );
    }
    if (layout.carteira.vencimento && carteira?.vencimento) {
      const venc = new Date(`${carteira.vencimento}T12:00:00`);
      const vencTxt = Number.isNaN(venc.getTime())
        ? carteira.vencimento
        : new Intl.DateTimeFormat("pt-BR", { dateStyle: "short" }).format(venc);
      empurrar(blocos, `Vencimento ${vencTxt}`, largura, "esquerda");
    }
    if (
      layout.carteira.saldoAnterior &&
      carteira?.saldoAnterior != null
    ) {
      empurrar(
        blocos,
        `Saldo anterior ${dinheiro(carteira.saldoAnterior)}`,
        largura,
        "esquerda"
      );
    }
    if (layout.carteira.novoSaldo && carteira?.saldoDevedor != null) {
      empurrar(
        blocos,
        `Saldo devedor ${dinheiro(carteira.saldoDevedor)}`,
        largura,
        "esquerda"
      );
    }
    if (layout.carteira.limite && carteira?.creditoDisponivel != null) {
      empurrar(
        blocos,
        `Limite disponivel ${dinheiro(carteira.creditoDisponivel)}`,
        largura,
        "esquerda"
      );
    }
  }

  blocos.push({ tipo: "sep" });

  const alinhamentoRodape = layout.rodape.alinhamentoTexto;
  if (
    layout.rodape.mostrarTextoPersonalizado &&
    layout.rodape.textoPersonalizado.trim()
  ) {
    empurrar(
      blocos,
      layout.rodape.textoPersonalizado,
      largura,
      alinhamentoRodape
    );
  }
  if (layout.rodape.politicaTroca.trim()) {
    empurrar(blocos, layout.rodape.politicaTroca, largura, alinhamentoRodape);
  }
  if (layout.rodape.garantia.trim()) {
    empurrar(blocos, layout.rodape.garantia, largura, alinhamentoRodape);
  }
  if (layout.rodape.telefone && empresa.telefone) {
    empurrar(blocos, `Tel. ${empresa.telefone}`, largura, alinhamentoRodape);
  }
  if (layout.rodape.whatsapp && empresa.whatsapp) {
    empurrar(
      blocos,
      `WhatsApp ${empresa.whatsapp}`,
      largura,
      alinhamentoRodape
    );
  }
  if (layout.rodape.instagram.trim()) {
    empurrar(
      blocos,
      layout.rodape.instagram.trim().startsWith("@")
        ? layout.rodape.instagram.trim()
        : `Instagram ${layout.rodape.instagram.trim()}`,
      largura,
      alinhamentoRodape
    );
  }
  if (layout.rodape.site.trim()) {
    empurrar(blocos, layout.rodape.site.trim(), largura, alinhamentoRodape);
  }

  const qrUrl =
    layout.rodape.mostrarQr && layout.rodape.qrUrl
      ? layout.rodape.qrUrl
      : "";
  if (qrUrl) {
    blocos.push({ tipo: "qr", url: qrUrl });
    empurrar(blocos, qrUrl, largura, "centro");
  }

  if (layout.rodape.emitidoUltraPdv) {
    empurrar(blocos, "Emitido pelo UltraPDV", largura, "centro");
  }
  if (layout.rodape.dataHoraImpressao) {
    const agora = opcoes?.agora ?? new Date();
    empurrar(
      blocos,
      `Impresso em ${new Intl.DateTimeFormat("pt-BR", {
        dateStyle: "short",
        timeStyle: "short",
      }).format(agora)}`,
      largura,
      "centro"
    );
  }

  empurrar(blocos, "Sem valor fiscal", largura, "centro");

  const linhasPdf = linhasTextoDosBlocos(blocos, papel, largura);

  return { blocos, linhasPdf, papel, largura, layout };
}

function escalaOpcional(escala: number) {
  return escala === 1 ? undefined : escala;
}

function quantidadeRecibo(quantidade: number) {
  return Number.isInteger(quantidade)
    ? String(quantidade)
    : quantidade.toLocaleString("pt-BR", { maximumFractionDigits: 3 });
}

/** Itens nos três modelos. Só apresentação: os valores vêm da venda. */
function montarItensRecibo(
  blocos: BlocoRecibo[],
  itens: ReciboItemDados[],
  layout: ReciboLayoutConfig,
  largura: number
) {
  const cfg = layout.itens;
  const escala = escalaOpcional(ESCALA_FONTE_RECIBO[cfg.fonte]);
  const textoCabecalho = cfg.textoCabecalho || textoCabecalhoItensPadrao(cfg.modelo);
  const espaco = ESPACO_ENTRE_ITENS[cfg.espacamento];

  if (cfg.mostrarCabecalho && itens.length > 0) {
    blocos.push({
      tipo: "par",
      rotulo: textoCabecalho,
      valor: cfg.totalItem ? "Total" : "",
      negritoRotulo: true,
      negritoValor: true,
      escala,
    });
    blocos.push({ tipo: "sep", leve: true });
  }

  itens.forEach((item, indice) => {
    if (indice > 0) {
      if (espaco > 0) blocos.push({ tipo: "espaco", linhas: espaco });
      if (cfg.separador) blocos.push({ tipo: "sep", leve: true });
      if (espaco > 0 && cfg.separador) blocos.push({ tipo: "espaco", linhas: espaco });
    }
    const total = cfg.totalItem ? dinheiro(item.total) : "";
    const desconto =
      cfg.descontoItem && item.desconto > 0 ? dinheiro(item.desconto) : "";

    if (cfg.modelo === "colunas") {
      const temEsquerda = cfg.codigo || cfg.quantidade;
      const esquerda: ColunaReciboBloco | null = temEsquerda
        ? {
            fracao: cfg.larguraCodigo / 100,
            alinhamento: cfg.alinhamentoCodigo,
            vertical: "topo",
            linhas: [],
          }
        : null;
      const direita: ColunaReciboBloco | null = cfg.totalItem
        ? {
            fracao: cfg.larguraTotal / 100,
            alinhamento: cfg.alinhamentoValores,
            vertical: "base",
            empilhavel: true,
            linhas: [],
          }
        : null;
      const linhaColunas = (
        meio: ColunaReciboBloco["linhas"],
        esq: ColunaReciboBloco["linhas"],
        dir: ColunaReciboBloco["linhas"]
      ) => {
        blocos.push({
          tipo: "celulas",
          grupo: "itens",
          escala,
          colunas: [
            ...(esquerda ? [{ ...esquerda, linhas: esq }] : []),
            {
              fracao: null,
              alinhamento: "esquerda" as const,
              vertical: "topo" as const,
              linhas: meio,
            },
            ...(direita ? [{ ...direita, linhas: dir }] : []),
          ],
        });
      };
      linhaColunas(
        [
          { texto: item.nome, negrito: cfg.descricaoNegrito },
          ...(cfg.valorUnitario ? [{ texto: dinheiro(item.valorUnitario) }] : []),
        ],
        [
          ...(cfg.codigo && item.codigo ? [{ texto: item.codigo }] : []),
          ...(cfg.quantidade ? [{ texto: `${quantidadeRecibo(item.quantidade)}x` }] : []),
        ],
        total ? [{ texto: total, negrito: cfg.totalNegrito }] : []
      );
      if (desconto) {
        linhaColunas([{ texto: `Desconto -${desconto}` }], [], []);
      }
      return;
    }

    if (cfg.modelo === "compacto") {
      const partes = [
        cfg.codigo && item.codigo ? item.codigo : "",
        cfg.quantidade ? `${quantidadeRecibo(item.quantidade)}x` : "",
        item.nome,
        cfg.valorUnitario ? `(${dinheiro(item.valorUnitario)})` : "",
      ].filter(Boolean);
      blocos.push({
        tipo: "par",
        rotulo: partes.join(" "),
        valor: total,
        negritoRotulo: cfg.descricaoNegrito,
        negritoValor: cfg.totalNegrito,
        escala,
      });
      if (desconto) {
        blocos.push({
          tipo: "linha",
          texto: `Desc. ${desconto}`,
          alinhamento: "esquerda",
          escala,
        });
      }
      return;
    }

    // Modelo atual: mesmas linhas de sempre.
    blocos.push({
      tipo: "linha",
      texto: cfg.codigo && item.codigo ? `${item.codigo} ${item.nome}` : item.nome,
      alinhamento: "esquerda",
      destaque: cfg.descricaoNegrito,
      escala,
    });
    const qtd = cfg.quantidade ? `${item.quantidade}` : "";
    const unit = cfg.valorUnitario ? dinheiro(item.valorUnitario) : "";
    const meio = qtd && unit ? `${qtd} x ${unit}` : qtd || unit;
    if (meio && total && cfg.totalNegrito) {
      // Só o valor em negrito: ele vai para a direita da mesma linha.
      blocos.push({ tipo: "par", rotulo: meio, valor: total, negritoValor: true, escala });
    } else if (meio || total) {
      // Como sempre saiu: "1 x R$ 45,00 R$ 40,00", ou em duas linhas se não couber.
      const juntos = meio && total && largura - meio.length - total.length >= 1;
      for (const texto of juntos ? [`${meio} ${total}`] : [meio, total].filter(Boolean)) {
        blocos.push({ tipo: "linha", texto, alinhamento: "esquerda", escala });
      }
    }
    if (desconto) {
      blocos.push({
        tipo: "linha",
        texto: `Desc. item ${desconto}`,
        alinhamento: "esquerda",
        escala,
      });
    }
  });
}

/** Texto corrido do recibo, em colunas de caracteres (busca, testes e A4 antigo). */
function linhasTextoDosBlocos(
  blocos: BlocoRecibo[],
  papel: PapelRecibo,
  largura: number
) {
  const par = (rotulo: string, valor: string) => {
    if (!valor) return rotulo ? quebrarLinhaRecibo(rotulo, largura) : [];
    if (!rotulo) return quebrarLinhaRecibo(valor, largura);
    const espaco = largura - rotulo.length - valor.length;
    if (espaco >= 1) return [`${rotulo}${" ".repeat(espaco)}${valor}`];
    return [...quebrarLinhaRecibo(rotulo, largura), ...quebrarLinhaRecibo(valor, largura)];
  };
  return blocos.flatMap((bloco): string[] => {
    if (bloco.tipo === "sep") {
      return [sep(papel)];
    }
    if (bloco.tipo === "logo" || bloco.tipo === "qr" || bloco.tipo === "espaco") {
      return [];
    }
    if (bloco.tipo === "par") {
      return par(bloco.rotulo, bloco.valor);
    }
    if (bloco.tipo === "celulas") {
      const fixas = bloco.colunas.filter((coluna) => coluna.fracao !== null);
      const valor = fixas.at(-1)?.empilhavel
        ? fixas.at(-1)!.linhas.map((linha) => linha.texto).join(" ")
        : "";
      const rotulo = bloco.colunas
        .filter((coluna) => !(coluna.empilhavel && coluna === fixas.at(-1)))
        .flatMap((coluna) => coluna.linhas.map((linha) => linha.texto))
        .join(" ");
      return par(rotulo, valor);
    }
    return quebrarLinhaRecibo(bloco.texto, largura).map((linha) =>
      bloco.alinhamento === "centro" ? centralizarLinhaRecibo(linha, largura) : linha
    );
  });
}

export function reciboVendaExemplo(empresa?: ReciboVendaCompleto["empresa"]): ReciboVendaCompleto {
  return {
    vendaId: "exemplo",
    numero: "128",
    dataIso: "2026-08-26T15:30:00-04:00",
    observacao: "Entregar no balcão.",
    clienteNome: "Maria Silva",
    clienteDocumento: "39053344705",
    clienteTelefone: "(65) 99999-0000",
    vendedorNome: "Ana",
    empresa: empresa ?? {
      nomeFantasia: "Minha Loja",
      razaoSocial: "Minha Loja LTDA",
      documento: "04252011000110",
      ie: "13.885.672-9",
      endereco: "Rua das Flores, 100 - Centro",
      telefone: "(65) 3333-0000",
      email: "contato@loja.com",
      whatsapp: "(65) 99999-1111",
      logoUrl: null,
      logoEmpresaUrl: null,
      logoPersonalizadaUrl: null,
    },
    itens: [
      {
        codigo: "001",
        nome: "Pelicula 3D",
        quantidade: 1,
        valorUnitario: 45,
        desconto: 5,
        total: 40,
      },
      {
        codigo: "002",
        nome: "Capa silicone",
        quantidade: 2,
        valorUnitario: 25,
        desconto: 0,
        total: 50,
      },
    ],
    pagamentos: [
      {
        nome: "Dinheiro",
        valor: 60,
        parcelas: 1,
        bandeira: null,
        pix: false,
        fiado: false,
      },
      {
        nome: "PIX",
        valor: 20,
        parcelas: 1,
        bandeira: null,
        pix: true,
        fiado: false,
      },
      {
        nome: "Fiado",
        valor: 10,
        parcelas: null,
        bandeira: null,
        pix: false,
        fiado: true,
      },
    ],
    valorProdutos: 95,
    desconto: 5,
    acrescimo: 0,
    frete: 0,
    total: 90,
    troco: 0,
    carteira: {
      temFiado: true,
      valorFiado: 10,
      vencimento: "2026-09-10",
      saldoDevedor: 85,
      saldoAnterior: 75,
      limiteCredito: 300,
      creditoDisponivel: 215,
    },
  };
}
