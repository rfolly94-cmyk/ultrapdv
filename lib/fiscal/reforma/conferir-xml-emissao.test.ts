import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { conferirXmlIbscbs, lerConferenciaXmlIbscbs } from "./conferir-xml-emissao";

const ler = (arquivo: string) => readFileSync(path.join(process.cwd(), arquivo), "utf8");

const nota = (grupo: string) =>
  `<nfeProc><NFe><infNFe Id="NFe51270111222333000155550010000000011123456780"><ide><mod>55</mod><finNFe>1</finNFe><dhEmi>2027-01-10T10:00:00-04:00</dhEmi></ide><emit><CRT>3</CRT></emit><det nItem="1"><prod><vProd>100.00</vProd></prod><imposto><ICMS><ICMS00><vICMS>0.00</vICMS></ICMS00></ICMS>${grupo}</imposto></det></infNFe></NFe></nfeProc>`;

test("XML de CRT 3 em 2027 sem o grupo IBS/CBS gera divergência 1115", () => {
  const r = conferirXmlIbscbs(nota(""), new Date("2027-01-10T15:00:00Z"));
  assert.ok(r);
  assert.equal(r?.ok, false);
  assert.ok(r?.divergencias.some((d) => d.codigo === "grupo_ausente" && d.rejeicao === "1115"));
  // Aceita o XML em hex, como está gravado em fiscal_emissoes.xml_hex.
  const hex = Buffer.from(nota(""), "utf8").toString("hex");
  assert.equal(conferirXmlIbscbs(hex)?.ok, false);
});

test("sem XML ou XML que não é nota não grava conferência", () => {
  assert.equal(conferirXmlIbscbs(null), null);
  assert.equal(conferirXmlIbscbs("<procEventoNFe/>"), null);
  assert.equal(lerConferenciaXmlIbscbs({}), null);
});

test("conferência só lê: não muda status nem reenvia", () => {
  const modulo = ler("lib/fiscal/reforma/conferir-xml-emissao.ts");
  assert.doesNotMatch(modulo, /status:|chamarGeranet|rpc_reservar|claimTentativa/);
  assert.match(modulo, /update\(\{ conferencia_xml_ibscbs: conferencia \}\)/);
  const reconciliar = ler("lib/fiscal/reconciliar-emissao.ts");
  assert.match(reconciliar, /registrarConferenciaXmlEmissao/);
  assert.doesNotMatch(reconciliar, /reenviou: true/);
  assert.match(ler("lib/fiscal/emissao-tentativas.ts"), /registrarConferenciaXmlEmissao/);
});
