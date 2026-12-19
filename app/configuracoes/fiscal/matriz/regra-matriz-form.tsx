"use client";

import { useState } from "react";

import {
  campoVisivel,
  DEFINICOES_CAMPOS_REGRA,
  type SecaoCampo,
} from "@/lib/fiscal/motor-tributario/formulario-regra";

const inputClass =
  "mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm outline-none focus:border-zinc-900";

const SECOES: { secao: SecaoCampo; titulo: string; ajuda?: string }[] = [
  { secao: "resultado", titulo: "CFOP e informação adicional" },
  { secao: "icms", titulo: "ICMS" },
  { secao: "fcp", titulo: "FCP" },
  { secao: "st", titulo: "ICMS-ST e FCP-ST" },
  { secao: "beneficio", titulo: "Benefício e desoneração" },
  { secao: "pis_cofins", titulo: "PIS e COFINS" },
  { secao: "ipi", titulo: "IPI (NF-e)" },
  {
    secao: "reforma",
    titulo: "Reforma Tributária (IBS, CBS e Simples)",
    ajuda: "Só é enviado quando a vigência oficial do regime está ativa. Nenhuma alíquota é preenchida automaticamente.",
  },
];

export type OpcaoSelecao = { id: string; nome: string };
export type RegraEdicao = Record<string, string | number | boolean | null> & { id: string };

function valorInicial(regra: RegraEdicao | null | undefined, campo: string) {
  const v = regra?.[campo];
  return v === null || v === undefined ? "" : String(v);
}

export function RegraMatrizForm({
  action,
  regra,
  crtEmpresa,
  grupos,
  produtos,
  naturezas,
}: {
  action: (formData: FormData) => void | Promise<void>;
  regra?: RegraEdicao | null;
  crtEmpresa: number | null;
  grupos: OpcaoSelecao[];
  produtos: OpcaoSelecao[];
  naturezas: OpcaoSelecao[];
}) {
  const [crt, setCrt] = useState(valorInicial(regra, "crt") || (crtEmpresa ? String(crtEmpresa) : ""));
  const [codigoIcms, setCodigoIcms] = useState(valorInicial(regra, "icms_cst_csosn"));
  const [pisCst, setPisCst] = useState(valorInicial(regra, "pis_cst"));
  const ctx = { crt: crt ? Number(crt) : null, codigoIcms, pisCst };

  return (
    <form action={action} className="space-y-5 rounded-md border border-zinc-200 bg-white p-4">
      {regra?.id ? <input type="hidden" name="id" value={regra.id} /> : null}

      <div className="grid gap-4 md:grid-cols-3">
        <label className="text-sm md:col-span-2">
          Nome da regra
          <input name="nome" required maxLength={120} defaultValue={valorInicial(regra, "nome")} className={inputClass} />
        </label>
        <label className="text-sm">
          Vigência: início
          <input type="date" name="vigencia_inicio" required defaultValue={valorInicial(regra, "vigencia_inicio")} className={inputClass} />
        </label>
        <label className="text-sm md:col-span-2">
          Descrição
          <input name="descricao" maxLength={500} defaultValue={valorInicial(regra, "descricao")} className={inputClass} />
        </label>
        <label className="text-sm">
          Vigência: fim (opcional)
          <input type="date" name="vigencia_fim" defaultValue={valorInicial(regra, "vigencia_fim")} className={inputClass} />
        </label>
      </div>

      <fieldset className="rounded border border-zinc-200 p-3">
        <legend className="px-1 text-sm font-semibold">Quando aplicar (vazio = qualquer)</legend>
        <div className="grid gap-4 md:grid-cols-4">
          <label className="text-sm">
            Regime (CRT)
            <select name="crt" value={crt} onChange={(e) => setCrt(e.target.value)} className={inputClass}>
              <option value="">Qualquer</option>
              <option value="1">1 - Simples Nacional</option>
              <option value="2">2 - Simples, excesso de sublimite</option>
              <option value="3">3 - Regime Normal</option>
              <option value="4">4 - MEI</option>
            </select>
          </label>
          <label className="text-sm">
            Grupo fiscal
            <select name="grupo_fiscal_id" defaultValue={valorInicial(regra, "grupo_fiscal_id")} className={inputClass}>
              <option value="">Qualquer</option>
              {grupos.map((g) => (
                <option key={g.id} value={g.id}>{g.nome}</option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            Produto
            <select name="produto_id" defaultValue={valorInicial(regra, "produto_id")} className={inputClass}>
              <option value="">Qualquer</option>
              {produtos.map((p) => (
                <option key={p.id} value={p.id}>{p.nome}</option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            Natureza da operação
            <select name="natureza_operacao_id" defaultValue={valorInicial(regra, "natureza_operacao_id")} className={inputClass}>
              <option value="">Qualquer</option>
              {naturezas.map((n) => (
                <option key={n.id} value={n.id}>{n.nome}</option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            Prefixo do NCM
            <input name="ncm_prefixo" inputMode="numeric" maxLength={10} defaultValue={valorInicial(regra, "ncm_prefixo")} className={inputClass} />
          </label>
          <label className="text-sm">
            CEST
            <input name="cest" inputMode="numeric" maxLength={9} defaultValue={valorInicial(regra, "cest")} className={inputClass} />
          </label>
          <label className="text-sm">
            Origem do produto
            <select name="origem_produto" defaultValue={valorInicial(regra, "origem_produto")} className={inputClass}>
              <option value="">Qualquer</option>
              {["0", "1", "2", "3", "4", "5", "6", "7", "8"].map((o) => (
                <option key={o} value={o}>{o}</option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            Modelo
            <select name="modelo" defaultValue={valorInicial(regra, "modelo")} className={inputClass}>
              <option value="">NF-e e NFC-e</option>
              <option value="55">55 - NF-e</option>
              <option value="65">65 - NFC-e</option>
            </select>
          </label>
          <label className="text-sm">
            Finalidade
            <select name="finalidade" defaultValue={valorInicial(regra, "finalidade")} className={inputClass}>
              <option value="">Qualquer</option>
              <option value="1">1 - Normal</option>
              <option value="2">2 - Complementar</option>
              <option value="3">3 - Ajuste</option>
              <option value="4">4 - Devolução</option>
            </select>
          </label>
          <label className="text-sm">
            Operação
            <select name="operacao" defaultValue={valorInicial(regra, "operacao")} className={inputClass}>
              <option value="">Qualquer</option>
              <option value="interna">Interna</option>
              <option value="interestadual">Interestadual</option>
              <option value="exterior">Exterior</option>
            </select>
          </label>
          <label className="text-sm">
            UF de destino
            <input name="uf_destino" maxLength={2} defaultValue={valorInicial(regra, "uf_destino")} className={`${inputClass} uppercase`} />
          </label>
          <label className="text-sm">
            Município de destino (IBGE)
            <input name="codigo_municipio_destino" inputMode="numeric" maxLength={7} defaultValue={valorInicial(regra, "codigo_municipio_destino")} className={inputClass} />
          </label>
          <label className="text-sm">
            Destinatário
            <select name="tipo_destinatario" defaultValue={valorInicial(regra, "tipo_destinatario")} className={inputClass}>
              <option value="">Qualquer</option>
              <option value="contribuinte">Contribuinte do ICMS</option>
              <option value="isento">Contribuinte isento</option>
              <option value="nao_contribuinte">Não contribuinte</option>
            </select>
          </label>
          <label className="text-sm">
            Consumidor final
            <select name="consumidor_final" defaultValue={valorInicial(regra, "consumidor_final")} className={inputClass}>
              <option value="">Qualquer</option>
              <option value="true">Sim</option>
              <option value="false">Não</option>
            </select>
          </label>
        </div>
      </fieldset>

      {SECOES.map(({ secao, titulo, ajuda }) => {
        const campos = DEFINICOES_CAMPOS_REGRA.filter((d) => d.secao === secao && campoVisivel(d.campo, ctx));
        if (campos.length === 0) return null;
        return (
          <fieldset key={secao} className="rounded border border-zinc-200 p-3">
            <legend className="px-1 text-sm font-semibold">{titulo}</legend>
            {ajuda ? <p className="mb-2 text-xs text-zinc-500">{ajuda}</p> : null}
            <div className="grid gap-4 md:grid-cols-3">
              {campos.map((d) => {
                const comum = {
                  name: d.campo,
                  defaultValue: valorInicial(regra, d.campo),
                  className: inputClass,
                };
                const controle =
                  d.campo === "icms_cst_csosn" ? (
                    <input
                      name={d.campo}
                      inputMode="numeric"
                      maxLength={3}
                      value={codigoIcms}
                      onChange={(e) => setCodigoIcms(e.target.value.replace(/\D/g, ""))}
                      className={inputClass}
                    />
                  ) : d.campo === "pis_cst" ? (
                    <input
                      name={d.campo}
                      inputMode="numeric"
                      maxLength={2}
                      value={pisCst}
                      onChange={(e) => setPisCst(e.target.value.replace(/\D/g, ""))}
                      className={inputClass}
                    />
                  ) : d.opcoes ? (
                    <select {...comum}>
                      <option value="">Mantém a regra base</option>
                      {d.opcoes.map((o) => (
                        <option key={o.valor} value={o.valor}>{o.rotulo}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      {...comum}
                      inputMode={d.tipo === "percentual" || d.tipo === "valor" ? "decimal" : undefined}
                      maxLength={d.tipo === "texto" ? 500 : 20}
                    />
                  );
                return (
                  <label key={d.campo} className="text-sm">
                    {d.rotulo}
                    {controle}
                    {d.ajuda ? <span className="mt-1 block text-xs text-zinc-500">{d.ajuda}</span> : null}
                  </label>
                );
              })}
            </div>
          </fieldset>
        );
      })}

      <p className="text-xs text-zinc-500">
        Campo vazio mantém o valor do grupo fiscal. Alterar a regra não muda documentos já autorizados; uma venda já em
        emissão com tributação diferente exige revalidação antes de transmitir.
      </p>
      <div className="flex justify-end gap-2">
        <a href="/configuracoes/fiscal/matriz" className="updv-btn">Cancelar</a>
        <button type="submit" className="updv-btn updv-btn-primary">Salvar regra</button>
      </div>
    </form>
  );
}
