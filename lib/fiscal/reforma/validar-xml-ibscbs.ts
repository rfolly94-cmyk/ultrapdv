/**
 * Confere o grupo IBS/CBS de um XML de NF-e/NFC-e (gerado pela Geranet) com
 * as regras da NT 2025.002 v1.61 e da NT 2026.005 v1.01: presença por regime,
 * alíquota da data, valores, base e totais. Só lê: não altera nem reenvia
 * documento. Cada divergência traz a rejeição correspondente da SEFAZ, quando há.
 */

import {
  arredondar,
  dec,
  fixo,
  percentual,
  soma,
  sub,
  ZERO,
  type Decimal,
} from "@/lib/fiscal/motor-tributario/calculo/decimal";

import { aliquotaLegalNaData, CCLASSTRIB_ALIQUOTA_ZERO, dataDaChaveAcesso, type AliquotaLegal } from "./aliquotas-ibscbs";
import { aliquotaEfetiva, CST_COM_GRUPO_IBSCBS } from "./base-ibscbs";
import { diaFiscal } from "./data-fiscal";
import { pisCofinsExtintoNoDocumento } from "./pis-cofins-2027";
import { vigenciaAtiva, vigenciaIbscbsDoCrt, type CrtVigencia } from "./vigencias-ibscbs";

export type DivergenciaXml = {
  item: number | null;
  codigo:
    | "xml_invalido"
    | "grupo_ausente"
    | "grupo_indevido"
    | "aliquota"
    | "valor"
    | "base"
    | "total"
    | "simples"
    | "pis_cofins"
    | "vItem";
  rejeicao: string | null;
  mensagem: string;
};

const TOLERANCIA = dec("0.01");

function tag(xml: string, nome: string) {
  const m = new RegExp(`<(?:[\\w.-]+:)?${nome}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w.-]+:)?${nome}>`).exec(xml);
  return m ? m[1]!.trim() : "";
}

const n = (xml: string, nome: string) => dec(tag(xml, nome) || "0");
const difere = (a: Decimal, b: Decimal) => sub(a, b).v > TOLERANCIA.v || sub(b, a).v > TOLERANCIA.v;

function itensDoXml(xml: string) {
  return [...xml.matchAll(/<(?:[\w.-]+:)?det\s[^>]*nItem="(\d+)"[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?det>/g)].map((m) => ({
    numero: Number(m[1]),
    xml: m[2]!,
  }));
}

export function validarXmlIbscbs(
  xmlNota: string,
  opcoes?: { tabela?: readonly AliquotaLegal[] }
): { ok: boolean; divergencias: DivergenciaXml[] } {
  const divergencias: DivergenciaXml[] = [];
  const falha = (item: number | null, codigo: DivergenciaXml["codigo"], rejeicao: string | null, mensagem: string) =>
    divergencias.push({ item, codigo, rejeicao, mensagem });

  const ide = tag(xmlNota, "ide");
  const emit = tag(xmlNota, "emit");
  const data = diaFiscal(tag(ide, "dhEmi"));
  const crt = Number(tag(emit, "CRT")) as CrtVigencia;
  const modelo = tag(ide, "mod") === "65" ? "65" : "55";
  const finalidade = tag(ide, "finNFe") || "1";
  const tp = tag(emit, "tpRegimeIBSCBS");
  const itens = itensDoXml(xmlNota);
  if (!data || ![1, 2, 3, 4].includes(crt) || itens.length === 0) {
    falha(null, "xml_invalido", null, "XML sem data de emissão, CRT ou itens.");
    return { ok: false, divergencias };
  }

  const espelhaOutraNota = finalidade === "2" || finalidade === "4";
  const dataReferencia = dataDaChaveAcesso(tag(ide, "refNFe"));
  const dataAliquota = espelhaOutraNota ? dataReferencia : data;
  const vigente = vigenciaAtiva(vigenciaIbscbsDoCrt(crt, undefined, modelo), data);
  const optanteRegular = tp === "1";
  const tot = { base: ZERO, ibsUf: ZERO, ibsMun: ZERO, ibs: ZERO, cbs: ZERO };
  let algumRegular = false;

  for (const item of itens) {
    const imposto = tag(item.xml, "imposto");
    const grupo = tag(imposto, "IBSCBS");
    const simples = tag(imposto, "gTribSN");

    if (pisCofinsExtintoNoDocumento({ dataEmissao: data, finalidade, dataReferencia }) && (tag(imposto, "PIS") || tag(imposto, "COFINS"))) {
      falha(item.numero, "pis_cofins", null, "PIS/COFINS presente em documento de 2027 em diante.");
    }
    if (!grupo) {
      if (vigente && !espelhaOutraNota) {
        falha(item.numero, "grupo_ausente", crt === 3 ? "1115" : null, "Item sem o grupo IBSCBS.");
      }
      continue;
    }
    if (crt === 4) {
      falha(item.numero, "grupo_indevido", null, "MEI não deve informar o grupo IBSCBS.");
      continue;
    }
    const g = tag(grupo, "gIBSCBS");
    const cst = tag(grupo, "CST");
    const soSimples = crt === 1 && !optanteRegular;
    if (!espelhaOutraNota) {
      if (soSimples && g) falha(item.numero, "simples", null, "CRT 1 sem opção pelo regime regular não informa gIBSCBS, só gTribSN.");
      if ((crt === 1 || crt === 2) && !optanteRegular && !simples) {
        falha(item.numero, "simples", null, "Emitente do Simples sem o grupo gTribSN.");
      }
      if (!soSimples && CST_COM_GRUPO_IBSCBS.has(cst) && !g) {
        falha(item.numero, "grupo_ausente", null, `CST ${cst} exige o grupo gIBSCBS.`);
      }
    }
    if (!g) continue;
    algumRegular = true;

    const base = n(g, "vBC");
    const partes = [
      { nome: "IBS da UF", xml: tag(g, "gIBSUF"), p: "pIBSUF", v: "vIBSUF", tributo: "ibs_uf", rejAliq: "1026", rejValor: "1041" },
      { nome: "IBS do município", xml: tag(g, "gIBSMun"), p: "pIBSMun", v: "vIBSMun", tributo: "ibs_municipio", rejAliq: "1036", rejValor: "1052" },
      { nome: "CBS", xml: tag(g, "gCBS"), p: "pCBS", v: "vCBS", tributo: "cbs", rejAliq: "1037", rejValor: "1069" },
    ] as const;
    const zeroPermitido = CCLASSTRIB_ALIQUOTA_ZERO.has(tag(grupo, "cClassTrib"));
    for (const x of partes) {
      const p = n(x.xml, x.p);
      const cbsNoDas = x.tributo === "cbs" && crt === 2 && !optanteRegular && p.v === ZERO.v;
      const legal = dataAliquota ? aliquotaLegalNaData(x.tributo, dataAliquota, opcoes?.tabela) : null;
      if (["000", "200", "510", "515"].includes(cst) && legal?.aliquota && !zeroPermitido && !cbsNoDas && p.v !== dec(legal.aliquota).v) {
        falha(item.numero, "aliquota", x.rejAliq, `Alíquota de ${x.nome} ${fixo(p, 4)} difere da oficial ${fixo(dec(legal.aliquota), 4)}.`);
      }
      const red = tag(x.xml, "gRed");
      const efetiva = red ? aliquotaEfetiva(p, n(red, "pRedAliq")) : p;
      if (red && difere(efetiva, n(red, "pAliqEfet"))) {
        falha(item.numero, "aliquota", null, `Alíquota efetiva de ${x.nome} não confere com a redução.`);
      }
      const esperado = arredondar(
        sub(sub(percentual(base, efetiva), n(tag(x.xml, "gDif"), "vDif")), n(tag(x.xml, "gDevTrib"), "vDevTrib")),
        2
      );
      if (difere(esperado, n(x.xml, x.v))) {
        falha(item.numero, "valor", x.rejValor, `Valor de ${x.nome} ${fixo(n(x.xml, x.v), 2)}; esperado ${fixo(esperado, 2)}.`);
      }
    }
    const ibsUf = n(partes[0].xml, "vIBSUF");
    const ibsMun = n(partes[1].xml, "vIBSMun");
    // vIBS do item fica fora de gIBSUF/gIBSMun; a leitura direta não colide com vIBSUF.
    if (tag(g, "vIBS") && difere(soma(ibsUf, ibsMun), n(g, "vIBS"))) {
      falha(item.numero, "valor", "1150", "vIBS do item não é a soma de vIBSUF e vIBSMun.");
    }
    tot.base = soma(tot.base, base);
    tot.ibsUf = soma(tot.ibsUf, ibsUf);
    tot.ibsMun = soma(tot.ibsMun, ibsMun);
    tot.ibs = soma(tot.ibs, tag(g, "vIBS") ? n(g, "vIBS") : soma(ibsUf, ibsMun));
    tot.cbs = soma(tot.cbs, n(partes[2].xml, "vCBS"));

    if (!espelhaOutraNota) {
      const prod = tag(item.xml, "prod");
      const icms = tag(imposto, "ICMS");
      const deson = tag(icms, "indDeduzDeson") === "1" ? n(icms, "vICMSDeson") : ZERO;
      const operacao = sub(soma(n(prod, "vProd"), n(prod, "vFrete"), n(prod, "vSeg"), n(prod, "vOutro")), soma(n(prod, "vDesc"), deson));
      const fora = soma(n(icms, "vICMS"), n(icms, "vFCP"), n(tag(imposto, "PIS"), "vPIS"), n(tag(imposto, "COFINS"), "vCOFINS"));
      const baseEsperada = sub(operacao, fora);
      if (difere(base, baseEsperada.v > ZERO.v ? baseEsperada : ZERO)) {
        falha(item.numero, "base", null, `Base de IBS/CBS ${fixo(base, 2)}; pela LC 214/2025, art. 12, seria ${fixo(baseEsperada, 2)}.`);
      }
      const vItem = tag(item.xml, "vItem");
      const esperadoItem = soma(operacao, n(icms, "vICMSST"), n(icms, "vFCPST"), n(tag(imposto, "IPI"), "vIPI"));
      if (vItem && difere(dec(vItem), esperadoItem)) {
        falha(item.numero, "vItem", "1105", `vItem ${fixo(dec(vItem), 2)}; esperado ${fixo(esperadoItem, 2)}.`);
      }
    }
  }

  if (algumRegular) {
    const total = tag(xmlNota, "IBSCBSTot");
    if (!total) {
      falha(null, "total", null, "Nota com IBS/CBS sem o grupo de totais IBSCBSTot.");
    } else {
      const gIBS = tag(total, "gIBS");
      const conferir = (nome: string, esperado: Decimal, lido: Decimal) => {
        if (difere(esperado, lido)) falha(null, "total", null, `Total ${nome} ${fixo(lido, 2)}; soma dos itens ${fixo(esperado, 2)}.`);
      };
      // vBCIBSCBS (W35) é facultativo desde a NT 2025.002 v1.61.
      if (tag(total, "vBCIBSCBS")) conferir("vBCIBSCBS", tot.base, n(total, "vBCIBSCBS"));
      conferir("vIBSUF", tot.ibsUf, n(tag(gIBS, "gIBSUF"), "vIBSUF"));
      conferir("vIBSMun", tot.ibsMun, n(tag(gIBS, "gIBSMun"), "vIBSMun"));
      conferir("vIBS", tot.ibs, n(gIBS.replace(/<gIBSUF>[\s\S]*?<\/gIBSUF>|<gIBSMun>[\s\S]*?<\/gIBSMun>/g, ""), "vIBS"));
      conferir("vCBS", tot.cbs, n(tag(total, "gCBS"), "vCBS"));
    }
  }
  return { ok: divergencias.length === 0, divergencias };
}
