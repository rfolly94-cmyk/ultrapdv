"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";

import { postarAssinado } from "@/lib/terminais/operacoes-tela";
import { valorDevolucaoItem } from "@/lib/vendas/devolucao";

type ItemPreflight = {
  venda_item_id: string;
  produto_nome: string | null;
  unidade: string | null;
  quantidade_vendida: number;
  quantidade_devolvida: number;
  quantidade_disponivel: number;
  cancelado: boolean;
  movimenta_estoque: boolean;
  valor_total_linha: number;
  valor_ja_devolvido: number;
};

type Preflight = {
  numero: number | string | null;
  cliente_identificado: boolean;
  permite_credito: boolean;
  frete_nao_restituido: number;
  itens: ItemPreflight[];
  fator: number;
  pagamentos: Array<{ pagamento_id: string; forma: string; dinheiro: boolean; disponivel: number }>;
  fiado_aberto: number;
  possui_fiado: boolean;
  pode_entregar_dinheiro: boolean;
  fiscal: { bloqueado: boolean; exige_nfe_devolucao: boolean; modelo: string | null; numero: number | null };
};

type Resposta = {
  ok?: boolean;
  erro?: string;
  resultado?: {
    reutilizada?: boolean;
    valor_total?: number;
    valor_abatido_carteira?: number;
    valor_credito?: number;
    valor_restituicao?: number;
    restituicao_pendente?: number;
    restituicao_registrada?: number;
    situacao_fiscal?: string;
  };
};

function dinheiro(valor: number | null | undefined) {
  return Number(valor ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function quantidade(valor: number) {
  return Number(valor).toLocaleString("pt-BR", { maximumFractionDigits: 4 });
}

/** Devolução total ou parcial dos itens de uma venda finalizada. */
export function DevolverItensVenda({ vendaId, numero }: { vendaId: string; numero: number | string | null }) {
  const router = useRouter();
  const [aberto, setAberto] = useState(false);
  const [carregando, setCarregando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [preflight, setPreflight] = useState<Preflight | null>(null);
  const [quantidades, setQuantidades] = useState<Record<string, string>>({});
  const [motivo, setMotivo] = useState("");
  const [destino, setDestino] = useState<"DEVOLUCAO" | "CREDITO">("DEVOLUCAO");
  const [entregarAgora, setEntregarAgora] = useState(false);
  // Uma chave por abertura: reenviar (clique duplo, rede lenta) não duplica a devolução.
  const [chave, setChave] = useState("");
  const [mensagem, setMensagem] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState(false);

  async function abrir() {
    setAberto(true);
    setCarregando(true);
    setMensagem(null);
    setSucesso(false);
    setQuantidades({});
    setMotivo("");
    setEntregarAgora(false);
    setChave(crypto.randomUUID());
    try {
      const resposta = await fetch(`/api/vendas/${vendaId}/devolucao`, { cache: "no-store" });
      const dados = (await resposta.json()) as { ok?: boolean; erro?: string; preflight?: Preflight };
      if (!resposta.ok || !dados.ok || !dados.preflight) {
        setMensagem(dados.erro ?? "Não foi possível carregar a devolução.");
        setPreflight(null);
        return;
      }
      setPreflight(dados.preflight);
      setDestino("DEVOLUCAO");
    } catch {
      setMensagem("Falha ao carregar a devolução.");
    } finally {
      setCarregando(false);
    }
  }

  function fechar() {
    setAberto(false);
    setPreflight(null);
  }

  const itensPedido = useMemo(
    () =>
      (preflight?.itens ?? [])
        .map((item) => ({ item, qtd: Number(String(quantidades[item.venda_item_id] ?? "").replace(",", ".")) }))
        .filter(({ qtd }) => Number.isFinite(qtd) && qtd > 0),
    [preflight, quantidades]
  );

  const estimado = useMemo(
    () =>
      itensPedido.reduce(
        (total, { item, qtd }) =>
          total +
          valorDevolucaoItem({
            valorTotalLinha: item.valor_total_linha,
            fator: preflight?.fator ?? 0,
            quantidadeVendida: item.quantidade_vendida,
            quantidadeJaDevolvida: item.quantidade_devolvida,
            valorJaDevolvido: item.valor_ja_devolvido,
            quantidade: qtd,
          }),
        0
      ),
    [itensPedido, preflight]
  );

  const excedeu = itensPedido.some(({ item, qtd }) => qtd > item.quantidade_disponivel + 1e-9);

  function devolverTudo() {
    setQuantidades(
      Object.fromEntries((preflight?.itens ?? []).map((item) => [item.venda_item_id, String(item.quantidade_disponivel)]))
    );
  }

  async function confirmar() {
    if (!preflight) return;
    if (itensPedido.length === 0) {
      setMensagem("Informe a quantidade de pelo menos um item.");
      return;
    }
    if (excedeu) {
      setMensagem("Há item com quantidade acima do que ainda pode ser devolvido.");
      return;
    }
    if (motivo.trim().length < 5) {
      setMensagem("Informe o motivo com pelo menos 5 caracteres.");
      return;
    }
    const tratamento =
      destino === "CREDITO"
        ? "O valor que não abater fiado em aberto vira crédito do cliente."
        : entregarAgora
          ? "O valor em dinheiro sai do caixa agora; as demais formas ficam pendentes para restituição no Caixa."
          : "A restituição fica pendente no Caixa até ser registrada.";
    if (
      !window.confirm(
        `Devolver ${itensPedido.length} item(ns) da venda #${numero ?? "—"}, valor estimado de ${dinheiro(estimado)}?\n\nO estoque volta na mesma transação. ${tratamento}`
      )
    ) {
      return;
    }
    setEnviando(true);
    setMensagem(null);
    try {
      const dados = await postarAssinado<Resposta>(`/api/vendas/${vendaId}/devolucao`, "devolver", chave, { vendaId }, {
        idempotency_key: chave,
        motivo: motivo.trim(),
        destino,
        itens: itensPedido.map(({ item, qtd }) => ({ venda_item_id: item.venda_item_id, quantidade: qtd })),
        dinheiro_entregue: destino === "DEVOLUCAO" && entregarAgora,
      });
      if (!dados.ok) {
        setMensagem(dados.erro ?? "Não foi possível registrar a devolução.");
        return;
      }
      const r = dados.resultado ?? {};
      const partes = [r.reutilizada ? "Esta devolução já estava registrada." : `Devolução registrada: ${dinheiro(r.valor_total)}.`];
      if (Number(r.valor_abatido_carteira) > 0) partes.push(`${dinheiro(r.valor_abatido_carteira)} abatidos do fiado.`);
      if (Number(r.valor_credito) > 0) partes.push(`${dinheiro(r.valor_credito)} em crédito do cliente.`);
      if (Number(r.restituicao_registrada) > 0) partes.push(`${dinheiro(r.restituicao_registrada)} lançados como saída do caixa.`);
      if (Number(r.restituicao_pendente) > 0) partes.push(`${dinheiro(r.restituicao_pendente)} pendentes de restituição no Caixa.`);
      if (r.situacao_fiscal === "pendente") partes.push("Gere a NF-e de devolução no histórico da venda.");
      setSucesso(true);
      setMensagem(partes.join(" "));
      setAberto(false);
      router.refresh();
    } catch (error) {
      setMensagem(error instanceof Error ? error.message : "Falha inesperada na devolução.");
    } finally {
      setEnviando(false);
    }
  }

  if (!aberto) {
    return (
      <div className="space-y-2">
        <button type="button" onClick={abrir} className="updv-btn updv-btn-ghost">
          Devolver itens
        </button>
        {mensagem && (
          <p className={["max-w-xl text-sm", sucesso ? "text-emerald-700" : "text-red-700"].join(" ")}>{mensagem}</p>
        )}
      </div>
    );
  }

  const disponivelRestituir = (preflight?.pagamentos ?? []).reduce((total, p) => total + p.disponivel, 0);
  const temDinheiro = (preflight?.pagamentos ?? []).some((p) => p.dinheiro && p.disponivel > 0);

  return (
    <div className="w-full max-w-3xl rounded-xl border border-zinc-200 bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-zinc-950">Devolução de mercadoria</h3>
          <p className="mt-1 text-sm text-zinc-600">
            Venda #{numero ?? "—"}. Devolução total ou parcial: o estoque volta e o valor é abatido do fiado, vira
            crédito ou fica para restituição na forma em que foi pago.
          </p>
        </div>
        <button type="button" onClick={fechar} className="updv-btn updv-btn-ghost">
          Fechar
        </button>
      </div>

      {carregando && <p className="mt-4 text-sm text-zinc-600">Carregando itens e pagamentos...</p>}

      {!carregando && preflight?.fiscal.bloqueado && (
        <p className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          O documento fiscal desta venda ainda está em processamento. Conclua a emissão ou a reconciliação antes da
          devolução.
        </p>
      )}

      {!carregando && preflight && !preflight.fiscal.bloqueado && (
        <>
          {preflight.fiscal.exige_nfe_devolucao && (
            <p className="mt-4 rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950">
              Esta venda tem {preflight.fiscal.modelo === "65" ? "NFC-e" : "NF-e"} nº {preflight.fiscal.numero} autorizada.
              Depois de registrar, gere a NF-e de devolução referenciando essa nota.
              {!preflight.cliente_identificado &&
                " A venda não tem cliente identificado: a NF-e de devolução precisa do destinatário."}
            </p>
          )}

          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-zinc-500">
                <tr>
                  <th className="py-2 pr-3">Item</th>
                  <th className="py-2 pr-3 text-right">Vendido</th>
                  <th className="py-2 pr-3 text-right">Já devolvido</th>
                  <th className="py-2 pr-3 text-right">Pode devolver</th>
                  <th className="py-2 text-right">Devolver</th>
                </tr>
              </thead>
              <tbody>
                {preflight.itens.map((item) => (
                  <tr key={item.venda_item_id} className="border-t border-zinc-100">
                    <td className="py-2 pr-3">
                      {item.produto_nome ?? "Item"}
                      {item.cancelado && <span className="ml-2 text-xs text-red-700">cancelado</span>}
                      {!item.movimenta_estoque && <span className="ml-2 text-xs text-zinc-500">sem estoque</span>}
                    </td>
                    <td className="py-2 pr-3 text-right">{quantidade(item.quantidade_vendida)}</td>
                    <td className="py-2 pr-3 text-right">{quantidade(item.quantidade_devolvida)}</td>
                    <td className="py-2 pr-3 text-right">{quantidade(item.quantidade_disponivel)}</td>
                    <td className="py-2 text-right">
                      <input
                        type="number"
                        inputMode="decimal"
                        min={0}
                        max={item.quantidade_disponivel}
                        step="any"
                        disabled={item.quantidade_disponivel <= 0 || enviando}
                        value={quantidades[item.venda_item_id] ?? ""}
                        onChange={(evento) =>
                          setQuantidades((atual) => ({ ...atual, [item.venda_item_id]: evento.target.value }))
                        }
                        className="updv-input w-24 text-right"
                        aria-label={`Quantidade a devolver de ${item.produto_nome ?? "item"}`}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm">
            <button type="button" onClick={devolverTudo} className="updv-btn updv-btn-ghost" disabled={enviando}>
              Devolver tudo o que resta
            </button>
            <p>
              Valor estimado: <strong>{dinheiro(estimado)}</strong>
              {preflight.frete_nao_restituido > 0 && (
                <span className="ml-2 text-xs text-zinc-500">
                  (frete de {dinheiro(preflight.frete_nao_restituido)} não entra)
                </span>
              )}
            </p>
          </div>
          {excedeu && <p className="mt-1 text-sm text-red-700">Quantidade acima do que ainda pode ser devolvido.</p>}

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <fieldset className="space-y-2 text-sm">
              <legend className="text-xs text-zinc-500">O que fazer com o valor</legend>
              {preflight.possui_fiado && preflight.fiado_aberto > 0 && (
                <p className="text-xs text-zinc-600">
                  Fiado em aberto ({dinheiro(preflight.fiado_aberto)}) é abatido primeiro, nos dois casos.
                </p>
              )}
              <label className="flex items-center gap-2">
                <input type="radio" checked={destino === "DEVOLUCAO"} onChange={() => setDestino("DEVOLUCAO")} />
                Restituir na forma de pagamento (até {dinheiro(disponivelRestituir)})
              </label>
              <label className={["flex items-center gap-2", preflight.permite_credito ? "" : "text-zinc-400"].join(" ")}>
                <input
                  type="radio"
                  checked={destino === "CREDITO"}
                  disabled={!preflight.permite_credito}
                  onChange={() => setDestino("CREDITO")}
                />
                Gerar crédito para o cliente {!preflight.permite_credito && "(exige cliente)"}
              </label>
              {destino === "DEVOLUCAO" && temDinheiro && (
                <label className={["flex items-center gap-2", preflight.pode_entregar_dinheiro ? "" : "text-zinc-400"].join(" ")}>
                  <input
                    type="checkbox"
                    checked={entregarAgora}
                    disabled={!preflight.pode_entregar_dinheiro}
                    onChange={(evento) => setEntregarAgora(evento.target.checked)}
                  />
                  Entregar o dinheiro agora (sai do caixa aberto)
                </label>
              )}
              {destino === "DEVOLUCAO" && (
                <p className="text-xs text-zinc-500">
                  PIX, cartão e outras formas ficam pendentes no Caixa: registre lá quando o estorno for feito.
                </p>
              )}
            </fieldset>
            <label className="block text-sm">
              <span className="text-xs text-zinc-500">Motivo</span>
              <textarea
                value={motivo}
                onChange={(evento) => setMotivo(evento.target.value)}
                rows={3}
                maxLength={500}
                className="updv-input mt-1 w-full"
                placeholder="Ex.: produto com defeito"
              />
            </label>
          </div>

          <div className="mt-4 flex justify-end gap-2">
            <button type="button" onClick={fechar} className="updv-btn updv-btn-ghost" disabled={enviando}>
              Voltar
            </button>
            <button type="button" onClick={confirmar} className="updv-btn updv-btn-primary" disabled={enviando}>
              {enviando ? "Registrando..." : "Registrar devolução"}
            </button>
          </div>
        </>
      )}

      {mensagem && <p className={["mt-3 text-sm", sucesso ? "text-emerald-700" : "text-red-700"].join(" ")}>{mensagem}</p>}
    </div>
  );
}
