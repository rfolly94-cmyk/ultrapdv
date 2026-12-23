"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import {
  carregarItensNotaParaComplementoAction,
  gerarNfeComplementarAction,
  type ItemNotaOriginalParaComplemento,
} from "@/app/fiscal/nfe/devolucao-venda-actions";

function dinheiro(valor: number) {
  return Number(valor ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

/**
 * NF-e complementar de valor (finNFe 2) sobre uma NF-e autorizada. Cria só o
 * rascunho: a transmissão segue pelo editor da NF-e, com verificação.
 */
export function GerarNfeComplementar({ emissaoId }: { emissaoId: string }) {
  const router = useRouter();
  const [aberto, setAberto] = useState(false);
  const [itens, setItens] = useState<ItemNotaOriginalParaComplemento[]>([]);
  const [valores, setValores] = useState<Record<number, string>>({});
  // Vazio = complemento de preço (mesma quantidade da nota); preenchido = quantidade que faltou faturar.
  const [quantidades, setQuantidades] = useState<Record<number, string>>({});
  const [motivo, setMotivo] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [pendente, iniciar] = useTransition();

  function abrir() {
    setAberto(true);
    setErro(null);
    setValores({});
    setMotivo("");
    iniciar(async () => {
      const resultado = await carregarItensNotaParaComplementoAction({ emissaoId });
      if (!resultado.ok) {
        setErro(resultado.erro);
        setItens([]);
        return;
      }
      setItens(resultado.itens);
    });
  }

  function gerar() {
    setErro(null);
    const pedidos = itens
      .map((item) => {
        const quantidadeTexto = String(quantidades[item.numeroItem] ?? "").trim().replace(",", ".");
        return {
          numeroItem: item.numeroItem,
          valor: Number(String(valores[item.numeroItem] ?? "").replace(",", ".")),
          quantidade: quantidadeTexto === "" ? null : Number(quantidadeTexto),
        };
      })
      .filter((item) => Number.isFinite(item.valor) && item.valor > 0);
    iniciar(async () => {
      const resultado = await gerarNfeComplementarAction({ emissaoId, itens: pedidos, motivo });
      if (!resultado.ok) {
        setErro(resultado.erro);
        return;
      }
      router.push(`/fiscal/nfe/${resultado.operacaoId}/editar`);
    });
  }

  if (!aberto) {
    return (
      <button type="button" onClick={abrir} className="updv-btn updv-btn-ghost">
        NF-e complementar
      </button>
    );
  }

  return (
    <div className="w-full max-w-2xl rounded-md border border-zinc-200 bg-white p-3 text-[13px]">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-semibold text-zinc-900">NF-e complementar</p>
          <p className="text-zinc-600">
            Acréscimo de valor por erro de preço ou de quantidade, com o CFOP e a tributação da nota original. Deixe a
            quantidade em branco para complementar só o preço. Não movimenta estoque nem financeiro. Complemento só de
            imposto não é feito aqui: consulte a contabilidade.
          </p>
        </div>
        <button type="button" onClick={() => setAberto(false)} className="updv-btn updv-btn-ghost">
          Fechar
        </button>
      </div>
      {pendente && itens.length === 0 && <p className="mt-2 text-zinc-600">Lendo a nota original...</p>}
      {itens.length > 0 && (
        <table className="mt-2 w-full">
          <thead className="text-left text-xs text-zinc-500">
            <tr>
              <th className="py-1 pr-2">Item</th>
              <th className="py-1 pr-2 text-right">Qtd.</th>
              <th className="py-1 pr-2 text-right">Valor original</th>
              <th className="py-1 pr-2 text-right">Qtd. a complementar</th>
              <th className="py-1 text-right">Complemento</th>
            </tr>
          </thead>
          <tbody>
            {itens.map((item) => (
              <tr key={item.numeroItem} className="border-t border-zinc-100">
                <td className="py-1 pr-2">
                  {item.numeroItem}. {item.descricao} <span className="text-xs text-zinc-500">CFOP {item.cfop}</span>
                </td>
                <td className="py-1 pr-2 text-right">{item.quantidade.toLocaleString("pt-BR")}</td>
                <td className="py-1 pr-2 text-right">{dinheiro(item.valorTotal)}</td>
                <td className="py-1 pr-2 text-right">
                  <input
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="any"
                    placeholder="—"
                    value={quantidades[item.numeroItem] ?? ""}
                    onChange={(evento) => setQuantidades((atual) => ({ ...atual, [item.numeroItem]: evento.target.value }))}
                    className="updv-input w-24 text-right"
                    aria-label={`Quantidade a complementar do item ${item.numeroItem}`}
                  />
                </td>
                <td className="py-1 text-right">
                  <input
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="0.01"
                    value={valores[item.numeroItem] ?? ""}
                    onChange={(evento) => setValores((atual) => ({ ...atual, [item.numeroItem]: evento.target.value }))}
                    className="updv-input w-28 text-right"
                    aria-label={`Complemento do item ${item.numeroItem}`}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {itens.length > 0 && (
        <label className="mt-2 block">
          <span className="text-xs text-zinc-500">Motivo (mínimo de 15 caracteres)</span>
          <textarea
            value={motivo}
            onChange={(evento) => setMotivo(evento.target.value)}
            rows={2}
            maxLength={500}
            className="updv-input mt-1 w-full"
          />
        </label>
      )}
      {erro && <p className="mt-2 text-red-700">{erro}</p>}
      {itens.length > 0 && (
        <div className="mt-2 flex justify-end">
          <button type="button" onClick={gerar} disabled={pendente} className="updv-btn updv-btn-primary">
            {pendente ? "Preparando..." : "Criar rascunho da NF-e complementar"}
          </button>
        </div>
      )}
    </div>
  );
}
