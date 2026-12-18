"use client";

import { useMemo, useRef, useState, useTransition } from "react";

import {
  gerarPdfTesteReciboVendaAction,
  removerLogoPersonalizadaReciboAction,
  salvarLayoutReciboAction,
  salvarLogoPersonalizadaReciboAction,
} from "@/app/configuracoes/impressao/recibo-actions";
import { ReciboTermico } from "@/components/impressao/recibo-termico";
import { PageAlert } from "@/components/ui/page-alert";
import { buscarConfiguracoesImpressaoAction } from "@/app/configuracoes/impressao/actions";
import { obterDispositivoId } from "@/lib/impressao/dispositivo";
import { imprimirPdfNaConfiguracao } from "@/lib/impressao/executar-cliente";
import { prepararArquivoLogoRecibo } from "@/lib/impressao/logo-recibo-arquivo";
import {
  LARGURA_COLUNA_CODIGO,
  LARGURA_COLUNA_TOTAL,
  TEXTO_CABECALHO_ITENS_MAX,
  TEXTO_LIVRE_RECIBO_MAX,
  layoutReciboPreset,
  textoCabecalhoItensPadrao,
  montarReciboVenda,
  reciboVendaExemplo,
  urlLogoReciboEfetiva,
  type ReciboLayoutConfig,
  type ReciboVendaCompleto,
  type PresetRecibo,
} from "@/lib/impressao/recibo-layout";
import { configDoTipo } from "@/lib/impressao/regras";

function SwitchLinha({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (valor: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 py-1.5 text-[13px] text-zinc-800">
      <span>{label}</span>
      <input
        type="checkbox"
        className="h-4 w-4 accent-zinc-950"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  );
}

function SelectLinha<T extends string>({
  label,
  value,
  opcoes,
  onChange,
}: {
  label: string;
  value: T;
  opcoes: ReadonlyArray<readonly [T, string]>;
  onChange: (valor: T) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-3 py-2 text-[13px] text-zinc-800">
      {label}
      <select
        className="updv-input w-48"
        value={value}
        onChange={(event) => {
          const escolhido = opcoes.find(([chave]) => chave === event.target.value);
          if (escolhido) onChange(escolhido[0]);
        }}
      >
        {opcoes.map(([chave, rotulo]) => (
          <option key={chave} value={chave}>
            {rotulo}
          </option>
        ))}
      </select>
    </label>
  );
}

function FaixaLinha({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (valor: number) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-3 py-2 text-[13px] text-zinc-800">
      <span>{label}</span>
      <span className="flex items-center gap-2">
        <input
          type="range"
          className="w-36 accent-zinc-950"
          min={min}
          max={max}
          step={1}
          value={value}
          onChange={(event) => onChange(Number(event.target.value))}
        />
        <span className="w-10 text-right tabular-nums text-zinc-600">{value}%</span>
      </span>
    </label>
  );
}

function Grupo({
  titulo,
  children,
}: {
  titulo: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-lg border border-zinc-200 bg-white p-4">
      <h2 className="text-[13px] font-semibold text-zinc-950">{titulo}</h2>
      <div className="mt-2 divide-y divide-zinc-100">{children}</div>
    </section>
  );
}

export function ReciboLayoutWorkspace({
  layoutInicial,
  empresa,
}: {
  layoutInicial: ReciboLayoutConfig;
  empresa: ReciboVendaCompleto["empresa"];
}) {
  const [layout, setLayout] = useState(layoutInicial);
  const [pending, start] = useTransition();
  const [mensagem, setMensagem] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [previewLocal, setPreviewLocal] = useState<string | null>(null);
  const [logoPersonalizadaUrl, setLogoPersonalizadaUrl] = useState(
    empresa.logoPersonalizadaUrl ?? null
  );
  const arquivoRef = useRef<HTMLInputElement>(null);

  const empresaPreview = useMemo(
    () => ({
      ...empresa,
      logoEmpresaUrl: empresa.logoEmpresaUrl ?? empresa.logoUrl,
      logoPersonalizadaUrl: previewLocal || logoPersonalizadaUrl,
    }),
    [empresa, logoPersonalizadaUrl, previewLocal]
  );
  const dados = useMemo(
    () => reciboVendaExemplo(empresaPreview),
    [empresaPreview]
  );
  const montado = useMemo(
    () => montarReciboVenda(dados, layout, { papel: layout.papel }),
    [dados, layout]
  );

  function patch<K extends keyof ReciboLayoutConfig>(
    secao: K,
    parcial: Partial<ReciboLayoutConfig[K]>
  ) {
    setLayout((atual) => ({
      ...atual,
      [secao]: { ...(atual[secao] as object), ...parcial },
    }));
  }

  function aplicarPreset(nome: PresetRecibo) {
    const proximo = layoutReciboPreset(nome);
    setLayout({
      ...proximo,
      cabecalho: {
        ...proximo.cabecalho,
        logoPersonalizadaPath: layout.cabecalho.logoPersonalizadaPath,
        logoFonte: layout.cabecalho.logoFonte,
        logoTamanho: layout.cabecalho.logoTamanho,
        logoAlinhamento: layout.cabecalho.logoAlinhamento,
      },
    });
    setMensagem(`Preset ${nome} aplicado. Salve para persistir.`);
    setErro(null);
  }

  /** Disposição da referência: código e quantidade à esquerda, descrição ao centro, total à direita. */
  function aplicarModeloColunas() {
    setLayout((atual) => ({
      ...atual,
      itens: {
        ...atual.itens,
        modelo: "colunas",
        codigo: true,
        quantidade: true,
        valorUnitario: true,
        totalItem: true,
        mostrarCabecalho: true,
        textoCabecalho: "",
        descricaoNegrito: true,
        totalNegrito: true,
        alinhamentoCodigo: "esquerda",
        alinhamentoValores: "direita",
      },
      totais: {
        ...atual.totais,
        alinhamento: "colunas",
        totalNegrito: true,
        totalFonte: "grande",
      },
    }));
    setMensagem("Modelo em colunas aplicado. Ajuste o que quiser e salve.");
    setErro(null);
  }

  function escolherImagem() {
    arquivoRef.current?.click();
  }

  async function aoEscolherArquivo(arquivo: File | undefined) {
    if (!arquivo) {
      return;
    }
    const local = URL.createObjectURL(arquivo);
    setPreviewLocal((atual) => {
      if (atual) {
        URL.revokeObjectURL(atual);
      }
      return local;
    });
    patch("cabecalho", {
      logo: true,
      logoFonte: "personalizada",
    });
    start(async () => {
      try {
        const preparado = await prepararArquivoLogoRecibo(arquivo);
        const form = new FormData();
        form.set("logo", preparado);
        const saida = await salvarLogoPersonalizadaReciboAction(form);
        if (!saida.ok) {
          setErro(saida.erro);
          setMensagem(null);
          return;
        }
        setLayout((atual) => ({
          ...atual,
          cabecalho: {
            ...atual.cabecalho,
            logo: true,
            logoFonte: "personalizada",
            logoPersonalizadaPath: saida.layout.cabecalho.logoPersonalizadaPath,
          },
        }));
        setLogoPersonalizadaUrl(saida.logoUrl);
        setPreviewLocal((atual) => {
          if (atual) {
            URL.revokeObjectURL(atual);
          }
          return null;
        });
        setErro(null);
        setMensagem("Logo personalizada do recibo atualizada.");
      } catch (error) {
        setErro(
          error instanceof Error
            ? error.message
            : "Não foi possível enviar a logo do recibo."
        );
        setMensagem(null);
      }
    });
  }

  function removerPersonalizada() {
    start(async () => {
      const saida = await removerLogoPersonalizadaReciboAction();
      if (!saida.ok) {
        setErro(saida.erro);
        setMensagem(null);
        return;
      }
      setLayout((atual) => ({
        ...atual,
        cabecalho: {
          ...atual.cabecalho,
          logoFonte: "empresa",
          logoPersonalizadaPath: null,
        },
      }));
      setLogoPersonalizadaUrl(null);
      setPreviewLocal((atual) => {
        if (atual) {
          URL.revokeObjectURL(atual);
        }
        return null;
      });
      setErro(null);
      setMensagem("Logo personalizada removida. O recibo volta a usar a logo da empresa.");
    });
  }

  function salvar() {
    start(async () => {
      const saida = await salvarLayoutReciboAction(layout);
      if (!saida.ok) {
        setErro(saida.erro);
        setMensagem(null);
        return;
      }
      setLayout(saida.layout);
      setErro(null);
      setMensagem("Configuração do recibo salva.");
    });
  }

  function imprimirTeste() {
    start(async () => {
      setErro(null);
      setMensagem(null);
      const dispositivoId = obterDispositivoId();
      const configs = await buscarConfiguracoesImpressaoAction(dispositivoId);
      if (!configs.ok) {
        setErro(configs.erro);
        return;
      }
      const config = configDoTipo(configs.configs, "recibo");
      if (!config.impressoraNome) {
        setErro("Selecione a impressora do recibo em Impressão.");
        return;
      }
      const pdf = await gerarPdfTesteReciboVendaAction({
        layout,
        papel: config.papel,
      });
      if (!pdf.ok) {
        setErro(pdf.erro);
        return;
      }
      const resultado = await imprimirPdfNaConfiguracao(config, pdf.pdfBase64);
      if (!resultado.ok) {
        setErro(resultado.erro);
        return;
      }
      setMensagem(resultado.mensagem || "Enviado para impressão");
    });
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(280px,340px)]">
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          {(["compacto", "padrao", "completo"] as const).map((preset) => (
            <button
              key={preset}
              type="button"
              className="updv-btn updv-btn-ghost capitalize"
              onClick={() => aplicarPreset(preset)}
            >
              {preset === "padrao" ? "Padrão" : preset}
            </button>
          ))}
        </div>

        {erro ? (
          <PageAlert type="erro" className="mx-0">
            {erro}
          </PageAlert>
        ) : null}
        {mensagem ? (
          <PageAlert type="sucesso" className="mx-0">
            {mensagem}
          </PageAlert>
        ) : null}

        <Grupo titulo="Cabeçalho">
          <SwitchLinha
            label="Mostrar logo"
            checked={layout.cabecalho.logo}
            onChange={(logo) => patch("cabecalho", { logo })}
          />
          {layout.cabecalho.logo ? (
            <div className="space-y-3 py-3">
              <label className="flex cursor-pointer items-center gap-2 text-[13px] text-zinc-800">
                <input
                  type="radio"
                  name="logo-fonte-recibo"
                  className="accent-zinc-950"
                  checked={layout.cabecalho.logoFonte === "empresa"}
                  onChange={() => patch("cabecalho", { logoFonte: "empresa" })}
                />
                Usar logo da empresa
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-[13px] text-zinc-800">
                <input
                  type="radio"
                  name="logo-fonte-recibo"
                  className="accent-zinc-950"
                  checked={layout.cabecalho.logoFonte === "personalizada"}
                  onChange={() =>
                    patch("cabecalho", { logoFonte: "personalizada" })
                  }
                />
                Usar logo personalizada no recibo
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={arquivoRef}
                  type="file"
                  accept="image/png,image/jpeg,image/jpg,image/webp,.png,.jpg,.jpeg,.webp"
                  className="hidden"
                  onChange={(event) => {
                    const arquivo = event.target.files?.[0];
                    event.target.value = "";
                    void aoEscolherArquivo(arquivo);
                  }}
                />
                <button
                  type="button"
                  className="updv-btn updv-btn-ghost"
                  disabled={pending}
                  onClick={escolherImagem}
                >
                  Escolher imagem
                </button>
                {layout.cabecalho.logoPersonalizadaPath ||
                logoPersonalizadaUrl ||
                previewLocal ? (
                  <button
                    type="button"
                    className="updv-btn updv-btn-ghost"
                    disabled={pending}
                    onClick={removerPersonalizada}
                  >
                    Remover logo personalizada
                  </button>
                ) : null}
              </div>
              {(previewLocal || logoPersonalizadaUrl) &&
              layout.cabecalho.logoFonte === "personalizada" ? (
                <div className="flex justify-center rounded-md border border-zinc-200 bg-zinc-50 p-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={previewLocal || logoPersonalizadaUrl || ""}
                    alt="Logo personalizada do recibo"
                    className="max-h-16 w-auto object-contain"
                  />
                </div>
              ) : null}
              <label className="flex items-center justify-between gap-3 text-[13px]">
                Tamanho da logo
                <select
                  className="updv-input w-40"
                  value={layout.cabecalho.logoTamanho}
                  onChange={(event) =>
                    patch("cabecalho", {
                      logoTamanho:
                        event.target.value === "pequena" ||
                        event.target.value === "grande"
                          ? event.target.value
                          : "media",
                    })
                  }
                >
                  <option value="pequena">Pequena</option>
                  <option value="media">Média</option>
                  <option value="grande">Grande</option>
                </select>
              </label>
              <label className="flex items-center justify-between gap-3 text-[13px]">
                Alinhamento
                <select
                  className="updv-input w-40"
                  value={layout.cabecalho.logoAlinhamento}
                  onChange={(event) =>
                    patch("cabecalho", {
                      logoAlinhamento:
                        event.target.value === "esquerda" ||
                        event.target.value === "direita"
                          ? event.target.value
                          : "centro",
                    })
                  }
                >
                  <option value="esquerda">Esquerda</option>
                  <option value="centro">Centro</option>
                  <option value="direita">Direita</option>
                </select>
              </label>
            </div>
          ) : null}
          <SwitchLinha
            label="Nome fantasia"
            checked={layout.cabecalho.nomeFantasia}
            onChange={(nomeFantasia) => patch("cabecalho", { nomeFantasia })}
          />
          <SwitchLinha
            label="Razão social"
            checked={layout.cabecalho.razaoSocial}
            onChange={(razaoSocial) => patch("cabecalho", { razaoSocial })}
          />
          <SwitchLinha
            label="CNPJ/CPF"
            checked={layout.cabecalho.documento}
            onChange={(documento) => patch("cabecalho", { documento })}
          />
          <SwitchLinha
            label="Inscrição estadual"
            checked={layout.cabecalho.inscricaoEstadual}
            onChange={(inscricaoEstadual) =>
              patch("cabecalho", { inscricaoEstadual })
            }
          />
          <SwitchLinha
            label="Endereço"
            checked={layout.cabecalho.endereco}
            onChange={(endereco) => patch("cabecalho", { endereco })}
          />
          <SwitchLinha
            label="Telefone"
            checked={layout.cabecalho.telefone}
            onChange={(telefone) => patch("cabecalho", { telefone })}
          />
          <SwitchLinha
            label="WhatsApp"
            checked={layout.cabecalho.whatsapp}
            onChange={(whatsapp) => patch("cabecalho", { whatsapp })}
          />
          <SwitchLinha
            label="E-mail"
            checked={layout.cabecalho.email}
            onChange={(email) => patch("cabecalho", { email })}
          />
          <label className="block py-2 text-[13px] text-zinc-800">
            Texto acima do recibo
            <textarea
              className="updv-input mt-1 min-h-[64px] w-full"
              maxLength={240}
              value={layout.cabecalho.textoAcima}
              onChange={(event) =>
                patch("cabecalho", { textoAcima: event.target.value })
              }
            />
          </label>
          <label className="flex items-center justify-between gap-3 py-2 text-[13px]">
            Alinhamento do cabeçalho
            <select
              className="updv-input w-40"
              value={layout.cabecalho.alinhamento}
              onChange={(event) =>
                patch("cabecalho", {
                  alinhamento: event.target.value === "esquerda" ? "esquerda" : "centro",
                })
              }
            >
              <option value="centro">Centralizado</option>
              <option value="esquerda">Esquerda</option>
            </select>
          </label>
        </Grupo>

        <Grupo titulo="Venda">
          <SwitchLinha
            label="Número da venda"
            checked={layout.venda.numero}
            onChange={(numero) => patch("venda", { numero })}
          />
          <SwitchLinha
            label="Data"
            checked={layout.venda.data}
            onChange={(data) => patch("venda", { data })}
          />
          <SwitchLinha
            label="Hora"
            checked={layout.venda.hora}
            onChange={(hora) => patch("venda", { hora })}
          />
          <SwitchLinha
            label="Vendedor"
            checked={layout.venda.vendedor}
            onChange={(vendedor) => patch("venda", { vendedor })}
          />
          <SwitchLinha
            label="Cliente"
            checked={layout.venda.cliente}
            onChange={(cliente) => patch("venda", { cliente })}
          />
          <SwitchLinha
            label="CPF/CNPJ do cliente"
            checked={layout.venda.documentoCliente}
            onChange={(documentoCliente) => patch("venda", { documentoCliente })}
          />
          <SwitchLinha
            label="Telefone do cliente"
            checked={layout.venda.telefoneCliente}
            onChange={(telefoneCliente) => patch("venda", { telefoneCliente })}
          />
          <SwitchLinha
            label="Observação da venda"
            checked={layout.venda.observacao}
            onChange={(observacao) => patch("venda", { observacao })}
          />
        </Grupo>

        <Grupo titulo="Produtos">
          <SelectLinha
            label="Modelo de exibição"
            value={layout.itens.modelo}
            opcoes={[
              ["atual", "Modelo atual"],
              ["colunas", "Em colunas"],
              ["compacto", "Compacto (economiza papel)"],
            ]}
            onChange={(modelo) => patch("itens", { modelo })}
          />
          <div className="py-2">
            <button
              type="button"
              className="updv-btn updv-btn-ghost"
              onClick={aplicarModeloColunas}
            >
              Aplicar modelo em colunas completo
            </button>
            <p className="mt-1 text-[12px] text-zinc-500">
              Código e quantidade à esquerda, descrição e unitário ao centro,
              total à direita em negrito, e totais alinhados em colunas.
            </p>
          </div>
          <SwitchLinha
            label="Mostrar cabeçalho dos itens"
            checked={layout.itens.mostrarCabecalho}
            onChange={(mostrarCabecalho) => patch("itens", { mostrarCabecalho })}
          />
          {layout.itens.mostrarCabecalho ? (
            <label className="block py-2 text-[13px] text-zinc-800">
              Texto do cabeçalho
              <input
                className="updv-input mt-1 w-full"
                maxLength={TEXTO_CABECALHO_ITENS_MAX}
                value={layout.itens.textoCabecalho}
                placeholder={textoCabecalhoItensPadrao(layout.itens.modelo)}
                onChange={(event) =>
                  patch("itens", { textoCabecalho: event.target.value })
                }
              />
              <span className="mt-1 block text-[12px] text-zinc-500">
                Vazio usa o texto padrão do modelo.
              </span>
            </label>
          ) : null}
          <SwitchLinha
            label="Mostrar código do produto"
            checked={layout.itens.codigo}
            onChange={(codigo) => patch("itens", { codigo })}
          />
          <SwitchLinha
            label="Mostrar quantidade"
            checked={layout.itens.quantidade}
            onChange={(quantidade) => patch("itens", { quantidade })}
          />
          <SwitchLinha
            label="Mostrar valor unitário"
            checked={layout.itens.valorUnitario}
            onChange={(valorUnitario) => patch("itens", { valorUnitario })}
          />
          <SwitchLinha
            label="Mostrar desconto individual"
            checked={layout.itens.descontoItem}
            onChange={(descontoItem) => patch("itens", { descontoItem })}
          />
          <SwitchLinha
            label="Mostrar valor total do item"
            checked={layout.itens.totalItem}
            onChange={(totalItem) => patch("itens", { totalItem })}
          />
          <SwitchLinha
            label="Descrição em negrito"
            checked={layout.itens.descricaoNegrito}
            onChange={(descricaoNegrito) => patch("itens", { descricaoNegrito })}
          />
          <SwitchLinha
            label="Valor total em negrito"
            checked={layout.itens.totalNegrito}
            onChange={(totalNegrito) => patch("itens", { totalNegrito })}
          />
          <SwitchLinha
            label="Separador entre produtos"
            checked={layout.itens.separador}
            onChange={(separador) => patch("itens", { separador })}
          />
          <SelectLinha
            label="Tamanho da fonte"
            value={layout.itens.fonte}
            opcoes={[
              ["pequena", "Pequena"],
              ["normal", "Normal"],
              ["grande", "Grande"],
            ]}
            onChange={(fonte) => patch("itens", { fonte })}
          />
          <SelectLinha
            label="Espaçamento entre produtos"
            value={layout.itens.espacamento}
            opcoes={[
              ["nenhum", "Nenhum"],
              ["pequeno", "Pequeno"],
              ["grande", "Grande"],
            ]}
            onChange={(espacamento) => patch("itens", { espacamento })}
          />
          {layout.itens.modelo === "colunas" ? (
            <>
              <FaixaLinha
                label="Largura da coluna código/qtd"
                value={layout.itens.larguraCodigo}
                min={LARGURA_COLUNA_CODIGO.min}
                max={LARGURA_COLUNA_CODIGO.max}
                onChange={(larguraCodigo) => patch("itens", { larguraCodigo })}
              />
              <FaixaLinha
                label="Largura da coluna do total"
                value={layout.itens.larguraTotal}
                min={LARGURA_COLUNA_TOTAL.min}
                max={LARGURA_COLUNA_TOTAL.max}
                onChange={(larguraTotal) => patch("itens", { larguraTotal })}
              />
              <SelectLinha
                label="Alinhamento do código/qtd"
                value={layout.itens.alinhamentoCodigo}
                opcoes={[
                  ["esquerda", "Esquerda"],
                  ["centro", "Centro"],
                ]}
                onChange={(alinhamentoCodigo) => patch("itens", { alinhamentoCodigo })}
              />
              <p className="pb-2 text-[12px] text-zinc-500">
                A descrição ocupa o espaço restante. Se um valor não couber, a
                coluna é alargada automaticamente; nada é cortado.
              </p>
            </>
          ) : null}
          <SelectLinha
            label="Alinhamento do valor total"
            value={layout.itens.alinhamentoValores}
            opcoes={[
              ["direita", "Direita"],
              ["esquerda", "Esquerda"],
            ]}
            onChange={(alinhamentoValores) => patch("itens", { alinhamentoValores })}
          />
        </Grupo>

        <Grupo titulo="Totais">
          <SwitchLinha
            label="Subtotal"
            checked={layout.totais.subtotal}
            onChange={(subtotal) => patch("totais", { subtotal })}
          />
          <SwitchLinha
            label="Desconto"
            checked={layout.totais.desconto}
            onChange={(desconto) => patch("totais", { desconto })}
          />
          <SwitchLinha
            label="Acréscimo"
            checked={layout.totais.acrescimo}
            onChange={(acrescimo) => patch("totais", { acrescimo })}
          />
          <SwitchLinha
            label="Total final"
            checked={layout.totais.totalFinal}
            onChange={(totalFinal) => patch("totais", { totalFinal })}
          />
          <SelectLinha
            label="Alinhamento dos totais"
            value={layout.totais.alinhamento}
            opcoes={[
              ["atual", "Texto corrido (atual)"],
              ["colunas", "Descrição à esquerda, valor à direita"],
            ]}
            onChange={(alinhamento) => patch("totais", { alinhamento })}
          />
          <SwitchLinha
            label="Total a pagar em negrito"
            checked={layout.totais.totalNegrito}
            onChange={(totalNegrito) => patch("totais", { totalNegrito })}
          />
          <SelectLinha
            label="Tamanho do total a pagar"
            value={layout.totais.totalFonte}
            opcoes={[
              ["normal", "Normal"],
              ["grande", "Grande"],
              ["extra", "Extra grande"],
            ]}
            onChange={(totalFonte) => patch("totais", { totalFonte })}
          />
          <p className="pb-2 text-[12px] text-zinc-500">
            Só muda a aparência. Os valores vêm da venda e não são recalculados.
          </p>
        </Grupo>

        <Grupo titulo="Pagamentos">
          <SwitchLinha
            label="Formas de pagamento"
            checked={layout.pagamentos.formas}
            onChange={(formas) => patch("pagamentos", { formas })}
          />
          <SwitchLinha
            label="Valor de cada forma"
            checked={layout.pagamentos.valorForma}
            onChange={(valorForma) => patch("pagamentos", { valorForma })}
          />
          <SwitchLinha
            label="Valor recebido"
            checked={layout.pagamentos.valorRecebido}
            onChange={(valorRecebido) => patch("pagamentos", { valorRecebido })}
          />
          <SwitchLinha
            label="Troco"
            checked={layout.pagamentos.troco}
            onChange={(troco) => patch("pagamentos", { troco })}
          />
          <SwitchLinha
            label="Parcelas / cartão"
            checked={layout.pagamentos.parcelas}
            onChange={(parcelas) => patch("pagamentos", { parcelas })}
          />
          <SwitchLinha
            label="PIX quando utilizado"
            checked={layout.pagamentos.pix}
            onChange={(pix) => patch("pagamentos", { pix })}
          />
        </Grupo>

        <Grupo titulo="Carteira / Fiado">
          <SwitchLinha
            label="Mostrar Carteira/Fiado"
            checked={layout.carteira.mostrar}
            onChange={(mostrar) => patch("carteira", { mostrar })}
          />
          <SwitchLinha
            label="Valor fiado desta venda"
            checked={layout.carteira.valorFiado}
            onChange={(valorFiado) => patch("carteira", { valorFiado })}
          />
          <SwitchLinha
            label="Vencimento"
            checked={layout.carteira.vencimento}
            onChange={(vencimento) => patch("carteira", { vencimento })}
          />
          <SwitchLinha
            label="Saldo anterior"
            checked={layout.carteira.saldoAnterior}
            onChange={(saldoAnterior) => patch("carteira", { saldoAnterior })}
          />
          <SwitchLinha
            label="Novo saldo devedor"
            checked={layout.carteira.novoSaldo}
            onChange={(novoSaldo) => patch("carteira", { novoSaldo })}
          />
          <SwitchLinha
            label="Limite/crédito disponível"
            checked={layout.carteira.limite}
            onChange={(limite) => patch("carteira", { limite })}
          />
        </Grupo>

        <Grupo titulo="Rodapé">
          <SwitchLinha
            label="Mostrar texto personalizado"
            checked={layout.rodape.mostrarTextoPersonalizado}
            onChange={(mostrarTextoPersonalizado) =>
              patch("rodape", { mostrarTextoPersonalizado })
            }
          />
          <label className="block py-2 text-[13px] text-zinc-800">
            Texto personalizado do rodapé
            <textarea
              className="updv-input mt-1 min-h-[96px] w-full"
              maxLength={TEXTO_LIVRE_RECIBO_MAX}
              value={layout.rodape.textoPersonalizado}
              onChange={(event) =>
                patch("rodape", { textoPersonalizado: event.target.value })
              }
              placeholder="Obrigado pela preferência!"
            />
            <span className="mt-1 block text-[12px] text-zinc-500">
              {layout.rodape.textoPersonalizado.length}/{TEXTO_LIVRE_RECIBO_MAX}
            </span>
          </label>
          <label className="flex items-center justify-between gap-3 py-2 text-[13px]">
            Alinhamento do texto
            <select
              className="updv-input w-40"
              value={layout.rodape.alinhamentoTexto}
              onChange={(event) =>
                patch("rodape", {
                  alinhamentoTexto:
                    event.target.value === "esquerda" ? "esquerda" : "centro",
                })
              }
            >
              <option value="centro">Centralizado</option>
              <option value="esquerda">Esquerda</option>
            </select>
          </label>
          <label className="block py-2 text-[13px]">
            Política de troca
            <input
              className="updv-input mt-1 w-full"
              value={layout.rodape.politicaTroca}
              onChange={(event) =>
                patch("rodape", { politicaTroca: event.target.value })
              }
            />
          </label>
          <label className="block py-2 text-[13px]">
            Garantia
            <input
              className="updv-input mt-1 w-full"
              value={layout.rodape.garantia}
              onChange={(event) =>
                patch("rodape", { garantia: event.target.value })
              }
            />
          </label>
          <SwitchLinha
            label="Telefone no rodapé"
            checked={layout.rodape.telefone}
            onChange={(telefone) => patch("rodape", { telefone })}
          />
          <SwitchLinha
            label="WhatsApp no rodapé"
            checked={layout.rodape.whatsapp}
            onChange={(whatsapp) => patch("rodape", { whatsapp })}
          />
          <label className="block py-2 text-[13px]">
            Instagram
            <input
              className="updv-input mt-1 w-full"
              value={layout.rodape.instagram}
              onChange={(event) =>
                patch("rodape", { instagram: event.target.value })
              }
              placeholder="@minhaloja"
            />
          </label>
          <label className="block py-2 text-[13px]">
            Site
            <input
              className="updv-input mt-1 w-full"
              value={layout.rodape.site}
              onChange={(event) => patch("rodape", { site: event.target.value })}
              placeholder="https://"
            />
          </label>
          <SwitchLinha
            label="QR Code (somente com URL válida)"
            checked={layout.rodape.mostrarQr}
            onChange={(mostrarQr) => patch("rodape", { mostrarQr })}
          />
          <label className="block py-2 text-[13px]">
            URL do QR Code
            <input
              className="updv-input mt-1 w-full"
              value={layout.rodape.qrUrl}
              onChange={(event) => patch("rodape", { qrUrl: event.target.value })}
              placeholder="https://..."
            />
          </label>
          <SwitchLinha
            label={'Mostrar "Emitido pelo UltraPDV"'}
            checked={layout.rodape.emitidoUltraPdv}
            onChange={(emitidoUltraPdv) => patch("rodape", { emitidoUltraPdv })}
          />
          <SwitchLinha
            label="Data/hora da impressão"
            checked={layout.rodape.dataHoraImpressao}
            onChange={(dataHoraImpressao) =>
              patch("rodape", { dataHoraImpressao })
            }
          />
        </Grupo>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="updv-btn updv-btn-primary"
            disabled={pending}
            onClick={() => salvar()}
          >
            {pending ? "Salvando..." : "Salvar"}
          </button>
          <button
            type="button"
            className="updv-btn updv-btn-ghost"
            disabled={pending}
            onClick={() => imprimirTeste()}
          >
            Imprimir teste
          </button>
        </div>
      </div>

      <aside className="lg:sticky lg:top-20 h-fit space-y-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[13px] font-medium text-zinc-700">Preview</p>
          <select
            className="updv-input w-28"
            value={layout.papel}
            onChange={(event) =>
              setLayout((atual) => ({
                ...atual,
                papel: event.target.value === "58mm" ? "58mm" : "80mm",
              }))
            }
          >
            <option value="80mm">80 mm</option>
            <option value="58mm">58 mm</option>
          </select>
        </div>
        <ReciboTermico
          blocos={montado.blocos}
          papel={layout.papel}
          logoUrl={urlLogoReciboEfetiva(layout, empresaPreview)}
        />
        <p className="text-[12px] text-zinc-500">
          O preview usa dados de exemplo com o cadastro real da empresa. A
          impressão de teste usa a impressora já selecionada para o recibo.
        </p>
      </aside>
    </div>
  );
}
