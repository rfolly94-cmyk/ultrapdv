/**
 * 26 estados + DF × CRT 1–4 × NF-e/NFC-e × interna/interestadual × datas da
 * transição, do motor ao item enviado à Geranet, com conferência do XML.
 * As alíquotas de ICMS, CBS de 2027 e do Simples são PARÂMETROS DE TESTE
 * ("regra da empresa"), não valores legais.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { montarItemDevolucaoFornecedor } from "@/lib/fiscal/entrada/montar-item-devolucao";
import { montarItemGeranet, type ItemGeranet } from "@/lib/fiscal/geranet/montar-item";
import { aplicarMotorTributarioNaEmissao } from "@/lib/fiscal/motor-tributario/aplicar-emissao";
import { fixo } from "@/lib/fiscal/motor-tributario/calculo/decimal";
import type { ContextoOperacaoFiscal, Crt, RegraMatrizTributaria } from "@/lib/fiscal/motor-tributario/tipos";
import {
  montarSnapshotTributarioDoCadastro,
  ORIGEM_SNAPSHOT_FALLBACK_LEGADO,
} from "@/lib/fiscal/snapshot-tributario-venda";

import { calcularValoresIbscbs } from "./base-ibscbs";
import { validarXmlIbscbs } from "./validar-xml-ibscbs";

const UFS = [
  "AC", "AL", "AM", "AP", "BA", "CE", "DF", "ES", "GO", "MA", "MG", "MS", "MT", "PA",
  "PB", "PE", "PI", "PR", "RJ", "RN", "RO", "RR", "RS", "SC", "SE", "SP", "TO",
] as const;
const DATAS = ["2026-12-31", "2027-01-01", "2027-02-28", "2027-03-01"] as const;
const CBS_TESTE = "7.7700";

/** Cadastro típico de 2026: 0,1 / 0 / 0,9 e PIS/COFINS preenchidos. */
const snapshot2026 = (crt: Crt) =>
  montarSnapshotTributarioDoCadastro({
    item: {},
    grupo: {
      id: "22222222-0000-4000-8000-000000000001",
      nome: "Grupo 2026",
      ativo: true,
      cfop_interno: "5102",
      cfop_interestadual: "6102",
      icms_cst_csosn: crt === 1 || crt === 4 ? "102" : "00",
      icms_aliquota: crt === 1 || crt === 4 ? 0 : 18,
      pis_cst: "01",
      pis_aliquota: 1.65,
      cofins_cst: "01",
      cofins_aliquota: 7.6,
      cst_ibscbs: "000",
      classificacao_ibscbs: "000001",
      aliquota_ibs_uf: 0.1,
      aliquota_ibs_municipio: 0,
      aliquota_cbs: 0.9,
    },
    fiscalProduto: { ncm: "85171231", cest: "", origem_produto: "0" },
    produto: { ativo: true, tipo_item: "00" },
    origem: ORIGEM_SNAPSHOT_FALLBACK_LEGADO,
  });

const regra = (over: Record<string, unknown>) =>
  ({ id: `r-${JSON.stringify(over).length}`, empresa_id: "e1", nome: "Regra", ativo: true, versao: 1, vigencia_inicio: "2026-01-01", ...over }) as unknown as RegraMatrizTributaria;

const REGRAS: RegraMatrizTributaria[] = [
  regra({ id: "cbs", nome: "CBS 2027 (teste)", vigencia_inicio: "2027-01-01", aliquota_cbs: CBS_TESTE }),
  regra({ id: "sn", nome: "Simples (teste)", crt: 1, c_ativ_sn: "01", ibs_sn_aliquota: "0.1", cbs_sn_aliquota: "0.7" }),
  regra({ id: "sn2", nome: "Sublimite (teste)", crt: 2, c_ativ_sn: "01", cbs_sn_aliquota: "0.7" }),
];

function emitir(p: { crt: Crt; uf: string; destino: string; modelo: "55" | "65"; data: string; regras?: RegraMatrizTributaria[] }) {
  const contexto: ContextoOperacaoFiscal = {
    empresaId: "e1", crt: p.crt, ufEmitente: p.uf, modelo: p.modelo, tipoNota: "1", finalidade: "1",
    dataEmissao: p.data, ambiente: "1", tpRegimeIbscbs: null,
    destinatario: { uf: p.destino, indicadorIe: "9", consumidorFinal: true },
  };
  const motor = aplicarMotorTributarioNaEmissao({
    contexto,
    regras: p.regras ?? REGRAS,
    item: { indice: 1, produtoId: "p1", snapshot: snapshot2026(p.crt), quantidade: 3, valorUnitario: "33.33", desconto: "0.99", frete: "0" },
  });
  if (!motor.ok) return { ok: false as const, mensagem: motor.mensagem };
  const { item } = montarItemGeranet({
    produto: { codigo: "1", codigoBarras: null, nome: "Produto", unidadeMedida: "UN", tipoItem: "00", precoVenda: 33.33 },
    fiscal: { ncm: "85171231", cest: null, origemProduto: "0" },
    grupo: motor.grupo,
    codigoRegimeTributario: p.crt,
    ambiente: "1",
    modelo: p.modelo,
    perfilIpi: "NAO_CONTRIBUINTE",
    dataEmissao: p.data,
    operacao: p.uf === p.destino ? "interna" : "interestadual",
    quantidade: 3,
    valorUnitario: 33.33,
    desconto: 0.99,
  } as Parameters<typeof montarItemGeranet>[0]);
  return { ok: true as const, item, resultado: motor.resultado };
}

/** XML mínimo com os valores que a Geranet deve calcular a partir do item. */
function xmlDoItem(item: ItemGeranet, p: { crt: Crt; modelo: string; data: string }) {
  const i = item as unknown as Record<string, string> & { gTribSN?: { gIBSSN?: { pIBSSN: string }; gCBSSN: { pCBSSN: string } } };
  const c = p.crt === 2 || p.crt === 3;
  const vProd = i.valorTotal!;
  const vICMS = c ? fixoCentavos(Number(vProd) * 100 - 99, 18) : "0.00";
  const pis = i.pisCst ? `<PIS><PISAliq><CST>${i.pisCst}</CST><vPIS>${fixoCentavos(9900, 1.65)}</vPIS></PISAliq></PIS><COFINS><COFINSAliq><CST>01</CST><vCOFINS>${fixoCentavos(9900, 7.6)}</vCOFINS></COFINSAliq></COFINS>` : "";
  let ibscbs = "";
  let totais = "";
  if (i.cstIbscbs) {
    const regular = i.aliquotaIbsUf !== undefined;
    const v = calcularValoresIbscbs({ base: i.baseCalculoIbscbs, ibsUf: i.aliquotaIbsUf, ibsMunicipio: i.aliquotaIbsMun, cbs: i.aliquotaCbs });
    const d = (x: Parameters<typeof fixo>[0]) => fixo(x, 2);
    const g = regular
      ? `<gIBSCBS><vBC>${i.baseCalculoIbscbs}</vBC><gIBSUF><pIBSUF>${i.aliquotaIbsUf}</pIBSUF><vIBSUF>${d(v.vIBSUF)}</vIBSUF></gIBSUF><gIBSMun><pIBSMun>${i.aliquotaIbsMun}</pIBSMun><vIBSMun>${d(v.vIBSMun)}</vIBSMun></gIBSMun><vIBS>${d(v.vIBS)}</vIBS><gCBS><pCBS>${i.aliquotaCbs}</pCBS><vCBS>${d(v.vCBS)}</vCBS></gCBS></gIBSCBS>`
      : "";
    const sn = i.gTribSN ? `<gTribSN><gCBSSN><pCBSSN>${i.gTribSN.gCBSSN.pCBSSN}</pCBSSN></gCBSSN></gTribSN>` : "";
    ibscbs = `<IBSCBS><CST>${i.cstIbscbs}</CST><cClassTrib>${i.cClassTribIbscbs}</cClassTrib>${g}${sn}</IBSCBS>`;
    if (regular) totais = `<IBSCBSTot><vBCIBSCBS>${i.baseCalculoIbscbs}</vBCIBSCBS><gIBS><gIBSUF><vIBSUF>${d(v.vIBSUF)}</vIBSUF></gIBSUF><gIBSMun><vIBSMun>${d(v.vIBSMun)}</vIBSMun></gIBSMun><vIBS>${d(v.vIBS)}</vIBS></gIBS><gCBS><vCBS>${d(v.vCBS)}</vCBS></gCBS></IBSCBSTot>`;
  }
  return `<NFe><infNFe><ide><mod>${p.modelo}</mod><dhEmi>${p.data}T10:00:00-03:00</dhEmi><finNFe>1</finNFe></ide><emit><CRT>${p.crt}</CRT></emit><det nItem="1"><prod><vProd>${vProd}</vProd><vDesc>0.99</vDesc></prod><imposto><ICMS><ICMS00><vICMS>${vICMS}</vICMS></ICMS00></ICMS>${pis}${ibscbs}</imposto>${i.valorTotalItemFiscal ? `<vItem>${i.valorTotalItemFiscal}</vItem>` : ""}</det><total>${totais}</total></infNFe></NFe>`;
}

function fixoCentavos(centavos: number, aliquota: number) {
  return (Math.round((Math.round(centavos) * aliquota * 100) / 10000) / 100).toFixed(2);
}

test("27 UFs × 4 regimes × 2 modelos × interna/interestadual × 4 datas: grupos, alíquotas, base e XML", () => {
  assert.equal(UFS.length, 27);
  let cenarios = 0;
  for (const uf of UFS) {
    for (const crt of [1, 2, 3, 4] as const) {
      for (const modelo of ["55", "65"] as const) {
        // NFC-e é sempre interna.
        const destinos = modelo === "65" ? [uf] : [uf, uf === "SP" ? "RJ" : "SP"];
        for (const destino of destinos) {
          for (const data of DATAS) {
            const nome = `${uf}→${destino} CRT ${crt} mod ${modelo} ${data}`;
            const r = emitir({ crt, uf, destino, modelo, data });
            assert.ok(r.ok, `${nome}: ${r.ok ? "" : r.mensagem}`);
            const i = r.item as unknown as Record<string, unknown>;
            const em2027 = data >= "2027-01-01";
            assert.equal(i.cfop, uf === destino ? "5102" : "6102", nome);
            assert.equal(i.valorTotal, "99.99", nome);
            assert.equal(i.pisCst ?? "", em2027 ? "" : "01", nome);
            assert.equal(i.cofinsCst ?? "", em2027 ? "" : "01", nome);

            const temGrupo = crt === 3 || (crt !== 4 && data >= "2027-03-01");
            assert.equal(Boolean(i.cstIbscbs), temGrupo, nome);
            if (temGrupo) assert.equal(i.valorTotalItemFiscal, "99.00", nome);
            if (crt === 3) {
              // 99,00 − ICMS 17,82 = 81,18; em 2026 também − PIS 1,63 − COFINS 7,52 = 72,03
              assert.equal(i.baseCalculoIbscbs, em2027 ? "81.18" : "72.03", nome);
              assert.deepEqual(
                [i.aliquotaIbsUf, i.aliquotaIbsMun, i.aliquotaCbs],
                em2027 ? ["0.0500", "0.0500", CBS_TESTE] : ["0.1000", "0.0000", "0.9000"],
                nome
              );
              assert.equal(i.gTribSN, undefined, nome);
            }
            if (crt === 1 && temGrupo) {
              assert.equal(i.aliquotaIbsUf, undefined, nome);
              assert.equal(i.baseCalculoIbscbs, "99.00", nome);
              assert.deepEqual(i.gTribSN, { gIBSSN: { pIBSSN: "0.1000" }, gCBSSN: { pCBSSN: "0.7000" } }, nome);
            }
            if (crt === 2 && temGrupo) {
              assert.deepEqual([i.aliquotaIbsUf, i.aliquotaIbsMun, i.aliquotaCbs], ["0.0500", "0.0500", "0.0000"], nome);
              assert.equal(i.baseCalculoIbscbs, "81.18", nome);
              // 99,00 × 0,7% = 0,693 → 0,69 (receita bruta, sem tirar o ICMS)
              assert.deepEqual(i.gTribSN, { gCBSSN: { pCBSSN: "0.7000", vCBSSN: "0.69" } }, nome);
            }
            const xml = validarXmlIbscbs(xmlDoItem(r.item, { crt, modelo, data }));
            assert.deepEqual(xml.divergencias, [], nome);
            cenarios += 1;
          }
        }
      }
    }
  }
  assert.equal(cenarios, 27 * 4 * 3 * 4);
});

test("sem a CBS de 2027 configurada, CRT 3 bloqueia antes de emitir; os outros regimes não dependem dela", () => {
  for (const uf of UFS) {
    const sem = REGRAS.filter((r) => r.id !== "cbs");
    assert.equal(emitir({ crt: 3, uf, destino: uf, modelo: "65", data: "2026-12-31", regras: sem }).ok, true, uf);
    const jan = emitir({ crt: 3, uf, destino: uf, modelo: "65", data: "2027-01-01", regras: sem });
    assert.equal(jan.ok, false, uf);
    assert.match(jan.ok ? "" : jan.mensagem, /CBS válida em 01\/01\/2027 não está configurada/);
    for (const crt of [1, 2, 4] as const) {
      assert.equal(emitir({ crt, uf, destino: uf, modelo: "65", data: "2027-03-01", regras: sem }).ok, true, `${uf} ${crt}`);
    }
  }
});

test("Simples sem cAtivSN: avisa em janeiro e fevereiro de 2027 e bloqueia em 01/03/2027", () => {
  const fev = emitir({ crt: 1, uf: "MT", destino: "MT", modelo: "65", data: "2027-02-28", regras: [] });
  assert.ok(fev.ok);
  assert.match(fev.resultado.avisos.join(" "), /01\/03\/2027.*cAtivSN/);
  const mar = emitir({ crt: 1, uf: "MT", destino: "MT", modelo: "65", data: "2027-03-01", regras: [] });
  assert.equal(mar.ok, false);
  const mei = emitir({ crt: 4, uf: "MT", destino: "MT", modelo: "65", data: "2027-03-01", regras: [] });
  assert.ok(mei.ok);
});

test("o snapshot da venda de dezembro não é alterado quando a nota sai em janeiro", () => {
  const snap = snapshot2026(3);
  const copia = structuredClone(snap);
  Object.freeze(snap);
  const r = aplicarMotorTributarioNaEmissao({
    contexto: {
      empresaId: "e1", crt: 3, ufEmitente: "PR", modelo: "65", tipoNota: "1", finalidade: "1", dataEmissao: "2027-01-02",
      ambiente: "1", destinatario: { uf: "PR", indicadorIe: "9", consumidorFinal: true },
    },
    regras: REGRAS,
    item: { indice: 1, produtoId: "p1", snapshot: snap, quantidade: 1, valorUnitario: "10.00" },
  });
  assert.ok(r.ok);
  assert.equal(r.resultado.tributacao?.pis_cst, null);
  assert.deepEqual(snap, copia);
});

test("validador de XML acusa alíquota velha, valor, total, base, PIS e falta de grupo", () => {
  const r = emitir({ crt: 3, uf: "SP", destino: "SP", modelo: "55", data: "2027-01-01" });
  assert.ok(r.ok);
  const xml = xmlDoItem(r.item, { crt: 3, modelo: "55", data: "2027-01-01" });
  const codigos = (x: string) => validarXmlIbscbs(x).divergencias.map((d) => `${d.codigo}:${d.rejeicao}`);
  assert.deepEqual(codigos(xml), []);
  assert.ok(codigos(xml.replace("<pIBSUF>0.0500", "<pIBSUF>0.1000")).includes("aliquota:1026"));
  assert.ok(codigos(xml.replace(/<vCBS>[\d.]+/, "<vCBS>9.99")).includes("valor:1069"));
  assert.ok(codigos(xml.replace(/<vCBS>[\d.]+(?=<\/vCBS><\/gCBS><\/IBSCBSTot>)/, "<vCBS>1.00")).includes("total:null"));
  assert.ok(codigos(xml.replaceAll("81.18", "99.99")).includes("base:null"));
  assert.ok(codigos(xml.replace("<IBSCBS>", "<PIS><CST>01</CST></PIS><IBSCBS>")).includes("pis_cofins:null"));
  assert.ok(codigos(xml.replace(/<IBSCBS>.*<\/IBSCBS>/, "")).includes("grupo_ausente:1115"));
  assert.ok(codigos(xml.replace("<vItem>99.00", "<vItem>99.99")).includes("vItem:1105"));
});

const impostoOriginal = (p: { pis: boolean; ibscbs?: string }) =>
  `<ICMS><ICMS00><orig>0</orig><CST>00</CST><vBC>200.00</vBC><pICMS>18</pICMS><vICMS>36.00</vICMS></ICMS00></ICMS>` +
  (p.pis ? `<PIS><PISAliq><CST>01</CST><pPIS>1.65</pPIS><vPIS>2.71</vPIS></PISAliq></PIS><COFINS><COFINSAliq><CST>01</CST><pCOFINS>7.60</pCOFINS><vCOFINS>12.46</vCOFINS></COFINSAliq></COFINS>` : "") +
  (p.ibscbs ?? "");
const grupoOriginal = (base: string, uf: string, mun: string, cbs: string) =>
  `<IBSCBS><CST>000</CST><cClassTrib>000001</cClassTrib><gIBSCBS><vBC>${base}</vBC><gIBSUF><pIBSUF>${uf}</pIBSUF></gIBSUF><gIBSMun><pIBSMun>${mun}</pIBSMun></gIBSMun><gCBS><pCBS>${cbs}</pCBS></gCBS></gIBSCBS></IBSCBS>`;

function devolver(p: { crt: 1 | 2 | 3 | 4; data: string; chaveMes: string; imposto: string }) {
  return montarItemDevolucaoFornecedor({
    descricao: "Produto", codigo: "1", unidade: "UN", ncm: "85171231", cfop: "5202", quantidade: 1, valorUnitario: 100,
    quantidadeOriginal: 2, dadosFiscaisOriginal: { imposto: { xml: p.imposto } },
    regraIcmsDevolucao: p.crt === 1 || p.crt === 4 ? "900" : "00", icmsCstCsosnGrupo: p.crt === 1 || p.crt === 4 ? "900" : "00",
    codigoRegimeTributario: p.crt, ambiente: "1", dataEmissao: p.data,
    ibs: { cstIbscbs: "000", classificacaoIbscbs: "000001", aliquotaIbsUf: 0.1, aliquotaIbsMunicipio: 0, aliquotaCbs: 0.9 },
    documentoFiscalReferenciado: { chaveAcesso: `35${p.chaveMes}12345678000155550010000000111234567890`, numeroItem: 1 },
  });
}

test("devolução em 2027 de nota de 2026: espelha alíquotas de 2026, meia base e mantém PIS/COFINS", () => {
  const r = devolver({ crt: 3, data: "2027-01-10", chaveMes: "2612", imposto: impostoOriginal({ pis: true, ibscbs: grupoOriginal("148.83", "0.1000", "0.0000", "0.9000") }) });
  assert.deepEqual(r.pendencias, []);
  const i = r.item as unknown as Record<string, string>;
  assert.equal(i.pisCst, "01");
  assert.equal(i.baseCalculoIbscbs, "74.42"); // 148,83 ÷ 2 = 74,415
  assert.deepEqual([i.aliquotaIbsUf, i.aliquotaIbsMun, i.aliquotaCbs], ["0.1000", "0.0000", "0.9000"]);
});

test("devolução de nota de 2027: sem PIS/COFINS, e o CST do ICMS não vaza para o PIS", () => {
  const r = devolver({ crt: 3, data: "2027-02-10", chaveMes: "2701", imposto: impostoOriginal({ pis: false, ibscbs: grupoOriginal("164.00", "0.0500", "0.0500", CBS_TESTE) }) });
  assert.deepEqual(r.pendencias, []);
  const i = r.item as unknown as Record<string, string>;
  assert.equal(i.pisCst, "");
  assert.equal(i.pisAliquota, "");
  assert.deepEqual([i.baseCalculoIbscbs, i.aliquotaCbs], ["82.00", CBS_TESTE]);
  // Nota de 2026 sem PIS continua sendo pendência.
  assert.match(devolver({ crt: 3, data: "2027-02-10", chaveMes: "2612", imposto: impostoOriginal({ pis: false }) }).pendencias.join(" "), /CST de PIS ausente/);
});

test("devolução de nota sem IBS/CBS: CRT 3 usa a alíquota da data da nota; MEI e Simples não criam grupo", () => {
  const n3 = devolver({ crt: 3, data: "2027-01-10", chaveMes: "2612", imposto: impostoOriginal({ pis: true }) });
  assert.deepEqual(n3.pendencias, []);
  const i = n3.item as unknown as Record<string, string>;
  assert.equal(i.aliquotaCbs, "0.9000");
  assert.equal(i.baseCalculoIbscbs, "74.42"); // 100 − (36 + 2,71 + 12,46) ÷ 2 = 74,415
  for (const crt of [1, 4] as const) {
    const r = devolver({ crt, data: "2027-03-10", chaveMes: "2612", imposto: impostoOriginal({ pis: true }) });
    assert.equal((r.item as unknown as Record<string, unknown> | undefined)?.cstIbscbs, undefined);
  }
});

test("devolução com grupo que o UltraPDV não reproduz bloqueia com explicação", () => {
  const mono = `<IBSCBS><CST>620</CST><cClassTrib>620001</cClassTrib><gIBSCBSMono><x>1</x></gIBSCBSMono></IBSCBS>`;
  assert.match(devolver({ crt: 3, data: "2027-01-10", chaveMes: "2612", imposto: impostoOriginal({ pis: true, ibscbs: mono }) }).pendencias.join(" "), /gIBSCBSMono/);
});
