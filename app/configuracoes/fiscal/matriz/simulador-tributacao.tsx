"use client";

import { useState, useTransition } from "react";

import type { ResultadoSimulacao } from "@/lib/fiscal/motor-tributario/simulador";

import { simularTributacaoAction, type EntradaSimulacao } from "./actions";
import type { OpcaoSelecao } from "./regra-matriz-form";

const inputClass =
  "mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm outline-none focus:border-zinc-900";

const ROTULOS: Record<string, string> = {
  icms: "ICMS",
  fcp: "FCP",
  st: "ICMS-ST",
  fcpSt: "FCP-ST",
  ipi: "IPI",
  pis: "PIS",
  cofins: "COFINS",
};

export function SimuladorTributacao({
  produtos,
  naturezas,
  ufEmitente,
}: {
  produtos: OpcaoSelecao[];
  naturezas: OpcaoSelecao[];
  ufEmitente: string;
}) {
  const [resultado, setResultado] = useState<ResultadoSimulacao | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [pendente, iniciar] = useTransition();

  function simular(formData: FormData) {
    const v = (n: string) => String(formData.get(n) ?? "").trim();
    const entrada: EntradaSimulacao = {
      produtoId: v("produto_id"),
      modelo: v("modelo") === "65" ? "65" : "55",
      ufDestino: v("uf_destino"),
      indicadorIe: (["1", "2", "9"].includes(v("indicador_ie")) ? v("indicador_ie") : "9") as "1" | "2" | "9",
      consumidorFinal: v("consumidor_final") === "true",
      naturezaOperacaoId: v("natureza_operacao_id") || null,
      dataEmissao: v("data_emissao") || undefined,
      quantidade: v("quantidade") || "1",
      valorUnitario: v("valor_unitario") || "0",
      desconto: v("desconto") || "0",
      frete: v("frete") || "0",
      difal:
        v("difal_inter") && v("difal_intra")
          ? {
              aliquotaInterestadual: v("difal_inter"),
              aliquotaInternaDestino: v("difal_intra"),
              aliquotaFcpDestino: v("difal_fcp") || "0",
              metodo: v("difal_metodo") === "base_dupla" ? "base_dupla" : "base_unica",
            }
          : null,
    };
    setErro(null);
    iniciar(async () => {
      const r = await simularTributacaoAction(entrada);
      if (!r.ok) {
        setResultado(null);
        setErro(r.erro);
        return;
      }
      setResultado(r.resultado);
    });
  }

  return (
    <section className="rounded-md border border-zinc-200 bg-white p-4">
      <h2 className="text-lg font-semibold">Simulador</h2>
      <p className="mt-1 text-sm text-zinc-500">
        Usa o mesmo motor da emissão, com o cadastro e a matriz atuais. Nada é gravado nem enviado à Geranet.
      </p>
      <form action={simular} className="mt-4 grid gap-4 md:grid-cols-4">
        <label className="text-sm md:col-span-2">
          Produto
          <select name="produto_id" required className={inputClass}>
            <option value="">Escolha</option>
            {produtos.map((p) => (
              <option key={p.id} value={p.id}>{p.nome}</option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          Modelo
          <select name="modelo" className={inputClass} defaultValue="55">
            <option value="55">55 - NF-e</option>
            <option value="65">65 - NFC-e</option>
          </select>
        </label>
        <label className="text-sm">
          Natureza
          <select name="natureza_operacao_id" className={inputClass}>
            <option value="">—</option>
            {naturezas.map((n) => (
              <option key={n.id} value={n.id}>{n.nome}</option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          UF de destino
          <input name="uf_destino" maxLength={2} defaultValue={ufEmitente} className={`${inputClass} uppercase`} />
        </label>
        <label className="text-sm">
          Destinatário
          <select name="indicador_ie" className={inputClass} defaultValue="9">
            <option value="1">Contribuinte do ICMS</option>
            <option value="2">Contribuinte isento</option>
            <option value="9">Não contribuinte</option>
          </select>
        </label>
        <label className="text-sm">
          Consumidor final
          <select name="consumidor_final" className={inputClass} defaultValue="true">
            <option value="true">Sim</option>
            <option value="false">Não</option>
          </select>
        </label>
        <label className="text-sm">
          Data da emissão
          <input type="date" name="data_emissao" className={inputClass} />
        </label>
        <label className="text-sm">
          Quantidade
          <input name="quantidade" inputMode="decimal" defaultValue="1" className={inputClass} />
        </label>
        <label className="text-sm">
          Valor unitário (R$)
          <input name="valor_unitario" inputMode="decimal" required className={inputClass} />
        </label>
        <label className="text-sm">
          Desconto (R$)
          <input name="desconto" inputMode="decimal" className={inputClass} />
        </label>
        <label className="text-sm">
          Frete (R$)
          <input name="frete" inputMode="decimal" className={inputClass} />
        </label>
        <details className="text-sm md:col-span-4">
          <summary className="cursor-pointer">Estimar DIFAL (opcional, não é enviado)</summary>
          <div className="mt-2 grid gap-4 md:grid-cols-4">
            <label>
              Alíquota interestadual (%)
              <input name="difal_inter" inputMode="decimal" className={inputClass} />
            </label>
            <label>
              Alíquota interna do destino (%)
              <input name="difal_intra" inputMode="decimal" className={inputClass} />
            </label>
            <label>
              FCP do destino (%)
              <input name="difal_fcp" inputMode="decimal" className={inputClass} />
            </label>
            <label>
              Base
              <select name="difal_metodo" className={inputClass}>
                <option value="base_unica">Base única</option>
                <option value="base_dupla">Base dupla</option>
              </select>
            </label>
          </div>
        </details>
        <div className="md:col-span-4 flex justify-end">
          <button type="submit" className="updv-btn updv-btn-primary" disabled={pendente}>
            {pendente ? "Simulando…" : "Simular"}
          </button>
        </div>
      </form>

      {erro ? <p role="alert" className="mt-4 rounded border border-red-200 bg-red-50 p-2 text-sm text-red-800">{erro}</p> : null}

      {resultado ? (
        <div className="mt-5 space-y-4 text-sm">
          <div className={`rounded border p-2 ${resultado.ok ? "border-emerald-200 bg-emerald-50" : "border-red-200 bg-red-50"}`}>
            <p className="font-medium">
              {resultado.ok ? "Tributação válida para emissão." : "Erro impeditivo: a emissão seria bloqueada."}
            </p>
            <p>
              Operação {resultado.operacao} · CFOP {resultado.cfop ?? "—"} · CST/CSOSN {resultado.codigoIcms ?? "—"}
            </p>
            {resultado.erros.length > 0 ? (
              <ul className="mt-1 list-disc pl-5">
                {resultado.erros.map((e) => <li key={e}>{e}</li>)}
              </ul>
            ) : null}
          </div>

          {resultado.avisos.length > 0 ? (
            <div className="rounded border border-amber-200 bg-amber-50 p-2">
              <p className="font-medium">Avisos</p>
              <ul className="list-disc pl-5">{resultado.avisos.map((a) => <li key={a}>{a}</li>)}</ul>
            </div>
          ) : null}

          <div>
            <p className="font-medium">Regras aplicadas</p>
            {resultado.regrasAplicadas.length === 0 ? (
              <p className="text-zinc-600">Nenhuma regra da matriz: vale o grupo fiscal do produto.</p>
            ) : (
              <ul className="list-disc pl-5">
                {resultado.regrasAplicadas.map((r) => (
                  <li key={r.id}>
                    {r.nome} (versão {r.versao}): {r.campos.join(", ")}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {resultado.valores ? (
            <div className="updv-table-shell">
              <table className="updv-table" style={{ minWidth: 520 }}>
                <thead>
                  <tr><th>Tributo</th><th>Base</th><th>Alíquota</th><th>Valor</th></tr>
                </thead>
                <tbody>
                  {Object.entries(ROTULOS).map(([chave, rotulo]) => {
                    const g = resultado.valores?.[chave as keyof typeof resultado.valores] as
                      | { bc: string; aliquota: string; valor: string }
                      | null;
                    return g ? (
                      <tr key={chave}><td>{rotulo}</td><td>{g.bc}</td><td>{g.aliquota}%</td><td>{g.valor}</td></tr>
                    ) : null;
                  })}
                  {resultado.valores.creditoSn ? <tr><td>Crédito do Simples</td><td colSpan={2}>—</td><td>{resultado.valores.creditoSn}</td></tr> : null}
                  {resultado.valores.desoneracao ? <tr><td>ICMS desonerado</td><td colSpan={2}>—</td><td>{resultado.valores.desoneracao}</td></tr> : null}
                  {resultado.valores.diferido ? <tr><td>ICMS diferido</td><td colSpan={2}>—</td><td>{resultado.valores.diferido}</td></tr> : null}
                </tbody>
              </table>
            </div>
          ) : null}

          {resultado.reforma ? (
            <div>
              <p className="font-medium">Campos da Reforma que seriam enviados</p>
              <pre className="mt-1 overflow-x-auto rounded bg-zinc-50 p-2 text-xs">{JSON.stringify(resultado.reforma, null, 2)}</pre>
            </div>
          ) : null}

          {resultado.difalEstimado ? (
            <div className="rounded border border-zinc-200 p-2">
              <p className="font-medium">DIFAL estimado</p>
              <p>Base {resultado.difalEstimado.base} · DIFAL {resultado.difalEstimado.difal} · FCP destino {resultado.difalEstimado.fcpDestino}</p>
              <p className="text-xs text-zinc-500">{resultado.difalEstimado.observacao}</p>
            </div>
          ) : null}

          {resultado.memoria.length > 0 ? (
            <details>
              <summary className="cursor-pointer font-medium">Memória de cálculo</summary>
              <ul className="mt-1 list-disc pl-5 text-zinc-700">{resultado.memoria.map((m, i) => <li key={i}>{m}</li>)}</ul>
            </details>
          ) : null}

          {Object.keys(resultado.origemCampos).length > 0 ? (
            <details>
              <summary className="cursor-pointer font-medium">Origem de cada campo</summary>
              <ul className="mt-1 list-disc pl-5 text-zinc-700">
                {Object.entries(resultado.origemCampos).map(([campo, origem]) => (
                  <li key={campo}>
                    {campo}: {origem === "base" ? "grupo fiscal" : `regra ${resultado.regrasAplicadas.find((r) => r.id === origem)?.nome ?? origem}`}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
