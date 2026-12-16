"use client";

import { useEffect, useState } from "react";

import type { SituacaoAmbiente } from "@/lib/pdv/tef/nuvem/mensagens";
import { consultarEsteCaixa, listarCaixas, parearEsteComputador, revogarCaixa, type SituacaoCaixa } from "@/lib/pdv/tef/nuvem/navegador";
import type { CaixaPareado } from "@/lib/pdv/tef/nuvem/pareamento-servidor";

const PENDENCIAS = {
  resultado_desconhecido: "Há uma cobrança com resultado desconhecido.",
  executando: "Há uma cobrança em andamento.",
  aguardando_confirmacao: "Há uma cobrança aguardando confirmação.",
};

const BOTAO = "rounded-lg border border-zinc-300 px-3 py-2 text-sm font-semibold text-zinc-900 disabled:opacity-40";

function nomeCaixa(caixa: CaixaPareado) {
  return caixa.nome || `Caixa ${caixa.terminalId.slice(0, 8)}`;
}

function textoSituacao(ambiente: SituacaoAmbiente) {
  const partes = [ambiente.pontoInstalado ? "Ponto instalado." : "Ponto não instalado."];
  partes.push(ambiente.pendencia ? PENDENCIAS[ambiente.pendencia] : "Nenhuma cobrança pendente.");
  if (ambiente.pagamentosSemVenda > 0) partes.push(`Pagamentos confirmados sem venda: ${ambiente.pagamentosSemVenda}.`);
  return partes.join(" ");
}

export function TefCaixasPareados({ administrador }: { administrador: boolean }) {
  const [caixas, setCaixas] = useState<CaixaPareado[] | null>(null);
  const [nome, setNome] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [indisponivel, setIndisponivel] = useState("");
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [revogando, setRevogando] = useState("");
  const [consulta, setConsulta] = useState<SituacaoCaixa | null>(null);

  async function atualizar() {
    const lista = await listarCaixas();
    if (lista.ok) setCaixas(lista.caixas);
    else if (lista.codigo === "ESTRUTURA_AUSENTE") setIndisponivel(lista.erro);
    else setErro(lista.erro);
  }

  useEffect(() => {
    if (!administrador) return;
    let ativo = true;
    void listarCaixas().then((lista) => {
      if (!ativo) return;
      if (lista.ok) setCaixas(lista.caixas);
      else if (lista.codigo === "ESTRUTURA_AUSENTE") setIndisponivel(lista.erro);
      else setErro(lista.erro);
    });
    return () => {
      ativo = false;
    };
  }, [administrador]);

  async function executar(acao: () => Promise<string>) {
    setOcupado(true);
    setErro("");
    setAviso("");
    try {
      setAviso(await acao());
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : "Não foi possível concluir. Nada foi alterado.");
    } finally {
      setOcupado(false);
    }
  }

  const parear = () => executar(async () => {
    const resultado = await parearEsteComputador(nome);
    if (!resultado.ok) throw new Error(resultado.erro);
    setNome("");
    setConsulta(null);
    await atualizar();
    return "Este computador foi pareado. Nenhuma cobrança foi feita.";
  });

  const consultar = () => executar(async () => {
    setConsulta(null);
    const resultado = await consultarEsteCaixa();
    if (!resultado.ok) throw new Error(resultado.erro);
    setConsulta(resultado);
    return "";
  });

  const revogar = (terminalId: string) => executar(async () => {
    const resultado = await revogarCaixa(terminalId);
    setRevogando("");
    if (!resultado.ok) throw new Error(resultado.erro);
    setConsulta(null);
    await atualizar();
    return "O pareamento foi revogado. As operações anteriores deste caixa foram preservadas.";
  });

  return (
    <section className="mt-5 space-y-3 border-t border-zinc-200 pt-5">
      <h3 className="text-sm font-semibold text-zinc-950">Caixas pareados</h3>
      <p className="max-w-prose text-sm leading-6 text-zinc-600">
        O pareamento identifica cada computador que usa o TEF nesta empresa. Por enquanto, parear ou revogar não muda a forma de cobrar.
      </p>
      {indisponivel ? (
        <p className="rounded-lg bg-zinc-50 px-3 py-2 text-sm text-zinc-700">{indisponivel}</p>
      ) : (
        <>
          {caixas?.length === 0 ? <p className="text-sm text-zinc-600">Nenhum computador pareado.</p> : null}
          {caixas?.length ? (
            <ul className="space-y-2 text-sm">
              {caixas.map((caixa) => (
                <li key={caixa.terminalId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-zinc-50 px-3 py-2">
                  <span className="min-w-0 break-words text-zinc-900">
                    <span className="font-medium">{nomeCaixa(caixa)}</span>
                    <span className="text-zinc-600">
                      {caixa.revogado ? " · Revogado" : ` · Pareado em ${new Date(caixa.pareadoEm).toLocaleDateString("pt-BR")}`}
                    </span>
                  </span>
                  {caixa.revogado ? null : revogando === caixa.terminalId ? (
                    <span className="flex flex-wrap gap-2">
                      <button type="button" disabled={ocupado} className={BOTAO} onClick={() => setRevogando("")}>Manter</button>
                      <button type="button" disabled={ocupado} className="rounded-lg bg-red-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-40" onClick={() => void revogar(caixa.terminalId)}>
                        Confirmar revogação
                      </button>
                    </span>
                  ) : (
                    <button type="button" disabled={ocupado} aria-label={`Revogar ${nomeCaixa(caixa)}`} className={BOTAO} onClick={() => setRevogando(caixa.terminalId)}>Revogar</button>
                  )}
                </li>
              ))}
            </ul>
          ) : null}
          {administrador ? (
            <label className="block max-w-sm text-sm text-zinc-700">
              Nome deste caixa
              <input value={nome} maxLength={60} placeholder="Caixa 1" onChange={(evento) => setNome(evento.target.value)} className="mt-1 w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-950" />
            </label>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {administrador ? (
              <button type="button" disabled={ocupado} className="rounded-lg bg-zinc-900 px-3 py-2 text-sm font-semibold text-white disabled:opacity-40" onClick={() => void parear()}>
                Parear este computador
              </button>
            ) : null}
            <button type="button" disabled={ocupado} className={BOTAO} onClick={() => void consultar()}>Consultar este caixa</button>
          </div>
          <p className="text-xs text-zinc-500">O navegador pode pedir permissão para acessar a rede local. Ela é necessária para falar com o UltraPDV Connector.</p>
        </>
      )}
      {consulta ? (
        <dl className="grid gap-3 rounded-lg bg-zinc-50 px-3 py-2 text-sm sm:grid-cols-2">
          <div className="sm:col-span-2 font-medium text-zinc-950">{nomeCaixa(consulta.caixa)}{consulta.caixa.revogado ? " · Revogado" : ""}</div>
          <div><dt className="text-zinc-500">Produção</dt><dd className="text-zinc-950">{textoSituacao(consulta.situacao.producao)}</dd></div>
          <div><dt className="text-zinc-500">Homologação</dt><dd className="text-zinc-950">{textoSituacao(consulta.situacao.homologacao)}</dd></div>
        </dl>
      ) : null}
      <div aria-live="polite">
        {erro ? <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-900">{erro}</p> : null}
        {aviso ? <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-950">{aviso}</p> : null}
      </div>
    </section>
  );
}
