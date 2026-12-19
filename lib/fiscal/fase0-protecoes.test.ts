/**
 * Fase 0 do motor fiscal: proteções imediatas.
 *
 * Cenários com várias empresas fictícias (UF, regime e produto iguais ou
 * diferentes) para provar que a decisão fiscal depende só da configuração
 * da própria empresa e que bloqueios temporários são explícitos.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  cnpjValidoAlfanumerico,
  ehCnpjAlfanumerico,
  MENSAGEM_CNPJ_ALFANUMERICO_NAO_SUPORTADO,
} from "@/lib/fiscal/documento/cnpj-alfanumerico";
import { montarItemGeranet } from "@/lib/fiscal/geranet/montar-item";
import { montarPayloadNfceGeranet } from "@/lib/fiscal/geranet/montar-payload-nfce";
import {
  INICIO_IBSCBS_SIMPLES_NFE,
  resolverPoliticaIbscbs,
} from "@/lib/fiscal/geranet/resolver-politica-ibscbs";
import { gtinParaNotaFiscal, SEM_GTIN, validarGtin } from "@/lib/fiscal/gtin";
import {
  avaliarSuporteIcms,
  CSOSN_SUPORTADOS_ATUALMENTE,
  CST_ICMS_SUPORTADOS_ATUALMENTE,
} from "@/lib/fiscal/motor/suporte-icms";
import {
  validarTabelaVigenciasIbscbs,
  vigenciaIbscbsDoCrt,
  VIGENCIAS_IBSCBS,
} from "@/lib/fiscal/reforma/vigencias-ibscbs";
import { avaliarStatusFiscalProduto } from "@/lib/fiscal/status-fiscal-produto";
import { CSOSN, CST_ICMS } from "@/lib/fiscal/tabelas-fiscais";

type Empresa = {
  nome: string;
  uf: string;
  crt: 1 | 2 | 3 | 4;
  icms: string;
};

const EMPRESAS: Record<string, Empresa> = {
  simplesMt: { nome: "Loja A (MT, Simples)", uf: "MT", crt: 1, icms: "500" },
  simplesSp: { nome: "Loja B (SP, Simples)", uf: "SP", crt: 1, icms: "102" },
  meiBa: { nome: "MEI C (BA)", uf: "BA", crt: 4, icms: "102" },
  presumidoRs: { nome: "Indústria D (RS, Lucro Presumido)", uf: "RS", crt: 3, icms: "00" },
  realPr: { nome: "Distribuidora E (PR, Lucro Real)", uf: "PR", crt: 3, icms: "60" },
  sublimiteGo: { nome: "Atacado F (GO, excesso de sublimite)", uf: "GO", crt: 2, icms: "41" },
};

function montar(empresa: Empresa, extra: Record<string, unknown> = {}) {
  return montarItemGeranet({
    produto: {
      codigo: "P1",
      nome: "Produto idêntico em todas as empresas",
      unidadeMedida: "UN",
      codigoBarras: "",
      tipoItem: "00",
      precoVenda: 100,
    },
    fiscal: { ncm: "22021000", cest: "", origemProduto: "0" },
    grupo: {
      cfopInterno: "5102",
      cfopInterestadual: "6102",
      icmsCstCsosn: empresa.icms,
      pisCst: "49",
      pisAliquota: 0,
      cofinsCst: "49",
      cofinsAliquota: 0,
      cstIbscbs: "000",
      classificacaoIbscbs: "000001",
      aliquotaIbsUf: 0,
      aliquotaIbsMunicipio: 0,
      aliquotaCbs: 0,
      percentualReducaoIbsUf: 0,
      percentualReducaoIbsMunicipio: 0,
      percentualReducaoCbs: 0,
    },
    operacao: "interna",
    quantidade: 1,
    valorUnitario: 100,
    codigoRegimeTributario: empresa.crt,
    ambiente: "2",
    dataEmissao: "2026-12-18",
    modelo: "65",
    perfilIpi: "NAO_CONTRIBUINTE",
    ...extra,
  } as never) as { item: Record<string, unknown> };
}

// ---------------------------------------------------------------- vigências

test("vigências IBS/CBS: tabela sem conflito, um registro por CRT, todas com fonte", () => {
  assert.deepEqual(validarTabelaVigenciasIbscbs(), []);
  for (const regra of VIGENCIAS_IBSCBS) {
    assert.ok(regra.fonte.length > 20, regra.id);
  }
});

test("vigências IBS/CBS: conflito e ausência são detectados, nunca resolvidos por padrão", () => {
  const duplicada = [...VIGENCIAS_IBSCBS, { ...VIGENCIAS_IBSCBS[0]!, id: "outra" }];
  assert.match(validarTabelaVigenciasIbscbs(duplicada).join(";"), /CRT 3\/modelo 55 com 2 regras/);
  assert.throws(() => vigenciaIbscbsDoCrt(3, duplicada), /ambígua/);
  assert.throws(() => vigenciaIbscbsDoCrt(3, []), /não configurada/);
});

test("vigências IBS/CBS: Simples/MEI sem norma oficial cadastrada não ativam por data; só alertam a partir de 2027", () => {
  // Fase 4: a data de 01/03/2027 não foi confirmada em norma oficial, então não ativa nada.
  assert.equal(INICIO_IBSCBS_SIMPLES_NFE, null);
  for (const crt of [1, 2, 4] as const) {
    for (const modelo of ["55", "65"] as const) {
      for (const data of ["2026-12-31", "2027-01-04", "2027-03-01", "2028-01-01"]) {
        const politica = resolverPoliticaIbscbs({ codigoRegimeTributario: crt, dataEmissao: data, ambiente: "1", modelo });
        assert.equal(politica.incluirIbscbs, false, `CRT ${crt} ${modelo} ${data}`);
        assert.equal(Boolean(politica.alerta), data >= "2027-01-01", `alerta CRT ${crt} ${data}`);
      }
    }
  }
  // Uma linha oficial com data ativa a partir dela (por regime e modelo).
  const oficial = VIGENCIAS_IBSCBS.map((v) =>
    v.id === "ibscbs-simples-nacional-nfe-nfce" ? { ...v, inicio: "2027-05-01", grauConfirmacao: "oficial" as const } : v
  );
  assert.deepEqual(validarTabelaVigenciasIbscbs(oficial), []);
  assert.equal(vigenciaIbscbsDoCrt(1, oficial).inicio, "2027-05-01");
  // Linha pendente não pode carregar data de ativação.
  const invalida = VIGENCIAS_IBSCBS.map((v) => (v.id === "ibscbs-simples-nacional-nfe-nfce" ? { ...v, inicio: "2027-03-01" } : v));
  assert.match(validarTabelaVigenciasIbscbs(invalida).join(";"), /não oficial com data de ativação/);
});

test("vigências IBS/CBS: regime normal mantém o envio já existente em 2026", () => {
  const politica = resolverPoliticaIbscbs({ codigoRegimeTributario: 3, dataEmissao: "2026-12-18", ambiente: "1" });
  assert.equal(politica.incluirIbscbs, true);
  assert.equal(politica.modo, "normal");
});

test("vigências IBS/CBS: homologação forçada continua restrita ao ambiente 2", () => {
  const prod = resolverPoliticaIbscbs({ codigoRegimeTributario: 1, dataEmissao: "2026-12-18", ambiente: "1", forcarIbscbsHomologacao: true });
  const hom = resolverPoliticaIbscbs({ codigoRegimeTributario: 1, dataEmissao: "2026-12-18", ambiente: "2", forcarIbscbsHomologacao: true });
  assert.equal(prod.incluirIbscbs, false);
  assert.equal(hom.modo, "homologacao_forcada");
});

// ------------------------------------------------------ suporte de ICMS

test("suporte ICMS: listas atuais só têm códigos existentes nas tabelas oficiais", () => {
  for (const c of CSOSN_SUPORTADOS_ATUALMENTE) assert.ok(CSOSN.some((o) => o.codigo === c), c);
  for (const c of CST_ICMS_SUPORTADOS_ATUALMENTE) assert.ok(CST_ICMS.some((o) => o.codigo === c), c);
});

test("suporte ICMS: só os monofásicos próprios de combustíveis seguem bloqueados, com motivo", () => {
  const bloqueados = [...CSOSN, ...CST_ICMS].map((c) => c.codigo).filter((c) => !avaliarSuporteIcms(c).suportado);
  assert.deepEqual(bloqueados.sort(), ["02", "15", "53"]);
  for (const { codigo } of [...CSOSN, ...CST_ICMS]) {
    const r = avaliarSuporteIcms(codigo);
    if (r.suportado) continue;
    assert.equal(r.temporario, true);
    assert.match(r.mensagem, /temporariamente indisponível/);
    assert.match(r.mensagem, /fase futura/);
    assert.match(r.mensagem, /contador/);
    assert.doesNotMatch(r.mensagem, /ainda não calcula$/);
  }
});

test("multiempresa: mesmo produto, tributação diferente por empresa, sem interferência", () => {
  const a = montar(EMPRESAS.simplesMt!).item;
  const b = montar(EMPRESAS.simplesSp!).item;
  const c = montar(EMPRESAS.meiBa!).item;
  const e = montar(EMPRESAS.realPr!).item;
  const f = montar(EMPRESAS.sublimiteGo!).item;
  assert.equal(a.icmsCsosn, "500");
  assert.equal(b.icmsCsosn, "102");
  assert.equal(c.icmsCsosn, "102");
  assert.equal(e.icmsCst, "60");
  assert.equal(f.icmsCst, "41");
  // Montar a empresa bloqueada não altera o resultado das demais.
  assert.throws(() => montar(EMPRESAS.presumidoRs!), /CST 00/);
  assert.deepEqual(montar(EMPRESAS.simplesMt!).item, a);
});

test("Fase 2: CST 00/10/20/51/70 e CSOSN 101/201/202/203 não emitem sem os parâmetros da regra", () => {
  // Antes (Fase 0) eram bloqueados; agora são calculados, mas exigem alíquota, MVA, pCredSN etc.
  for (const icms of ["00", "10", "20", "51", "70"]) {
    assert.throws(() => montar({ ...EMPRESAS.presumidoRs!, icms }), /exige/, `CST ${icms}`);
  }
  for (const icms of ["101", "201", "202", "203"]) {
    assert.throws(() => montar({ ...EMPRESAS.simplesSp!, icms }), /exige/, `CSOSN ${icms}`);
  }
  // CST 90 e CSOSN 900 sem alíquota: sem ICMS destacado, sem valores inventados.
  assert.equal(montar({ ...EMPRESAS.presumidoRs!, icms: "90" }).item.icmsValor, undefined);
  assert.equal(montar({ ...EMPRESAS.simplesSp!, icms: "900" }).item.icmsValor, undefined);
});

test("código sem suporte (monofásico próprio) aparece no cadastro do produto, antes da venda", () => {
  const grupo = {
    id: "g1",
    nome: "Tributado com crédito",
    ativo: true,
    cfop_interno: "5102",
    cfop_interestadual: "6102",
    icms_cst_csosn: "02",
    icms_aliquota: 2,
    pis_cst: "49",
    pis_aliquota: 0,
    cofins_cst: "49",
    cofins_aliquota: 0,
    ipi_cst: null,
    ipi_aliquota: null,
    cst_ibscbs: null,
    classificacao_ibscbs: null,
    aliquota_ibs_uf: null,
    aliquota_ibs_municipio: null,
    aliquota_cbs: null,
  };
  const pendente = avaliarStatusFiscalProduto({ ncm: "22021000", grupo });
  assert.equal(pendente.ok, false);
  assert.match(pendente.motivos.join(" "), /CST 02/);
  const ok = avaliarStatusFiscalProduto({ ncm: "22021000", grupo: { ...grupo, icms_cst_csosn: "500" } });
  assert.equal(ok.ok, true);
});

// ------------------------------------------------------------------ GTIN

test("GTIN: válidos passam, inválidos e internos viram SEM GTIN", () => {
  assert.deepEqual(validarGtin("7891000315507"), { valido: true, gtin: "7891000315507" });
  assert.equal(gtinParaNotaFiscal("7891000315507"), "7891000315507"); // EAN-13
  assert.equal(gtinParaNotaFiscal("96385074"), "96385074"); // EAN-8
  assert.equal(gtinParaNotaFiscal("036000291452"), "036000291452"); // UPC-A
  assert.equal(gtinParaNotaFiscal("7891000315508"), SEM_GTIN); // DV errado
  assert.equal(gtinParaNotaFiscal("2000000000015"), SEM_GTIN); // uso interno (prefixo 2)
  assert.equal(gtinParaNotaFiscal("ABC123"), SEM_GTIN);
  assert.equal(gtinParaNotaFiscal("12345"), SEM_GTIN);
  assert.equal(gtinParaNotaFiscal("0000000000000"), SEM_GTIN);
  assert.equal(gtinParaNotaFiscal(""), SEM_GTIN);
  assert.equal(gtinParaNotaFiscal(null), SEM_GTIN);
});

test("GTIN: o item da nota só leva GTIN válido", () => {
  const comValido = montar(EMPRESAS.simplesMt!, {
    produto: { codigo: "P1", nome: "X", unidadeMedida: "UN", codigoBarras: "7891000315507", tipoItem: "00", precoVenda: 100 },
  }).item;
  const comInterno = montar(EMPRESAS.simplesMt!, {
    produto: { codigo: "P1", nome: "X", unidadeMedida: "UN", codigoBarras: "INT-0001", tipoItem: "00", precoVenda: 100 },
  }).item;
  assert.equal(comValido.eanProduto, "7891000315507");
  assert.equal(comInterno.eanProduto, SEM_GTIN);
});

// ------------------------------------------------------- CNPJ alfanumérico

test("CNPJ alfanumérico: DV oficial (exemplo da Receita 12.ABC.345/01DE-35)", () => {
  assert.equal(cnpjValidoAlfanumerico("12.ABC.345/01DE-35"), true);
  assert.equal(cnpjValidoAlfanumerico("12ABC34501DE36"), false);
  assert.equal(ehCnpjAlfanumerico("12ABC34501DE35"), true);
  // CNPJ numérico tradicional continua válido no mesmo algoritmo.
  assert.equal(cnpjValidoAlfanumerico("11.222.333/0001-81"), true);
  assert.equal(ehCnpjAlfanumerico("11222333000181"), false);
});

test("CNPJ alfanumérico: a emissão recusa em vez de apagar as letras", () => {
  const item = montar(EMPRESAS.simplesSp!).item;
  const montarComCnpj = (cnpj: string) =>
    montarPayloadNfceGeranet({
      emitente: {
        cnpj,
        inscricaoEstadual: "1",
        razaoSocial: "Empresa fictícia",
        nomeFantasia: "Empresa fictícia",
        logradouro: "Rua",
        numero: "1",
        bairro: "Centro",
        municipio: "São Paulo",
        codigoMunicipio: "3550308",
        uf: "SP",
        cep: "01000000",
        codigoRegimeTributario: 1,
      },
      config: {
        ambiente: "2",
        serie: 1,
        numeroNota: 1,
        idCsc: "1",
        indicadorPresenca: "1",
        indicativoIntermediador: "0",
        naturezaOperacao: "VENDA",
        dataEmissao: "2026-12-18 10:00:00",
        dataSaida: "2026-12-18 10:00:00",
        fusoHorario: "America/Sao_Paulo",
      },
      segredos: { certificado_a1: "00", senha_certificado: "fict", csc: "fict" },
      item,
      pagamento: { tipo: "01", valor: 100, indicadorPagamento: "0" },
      codigoNumerico: "12345678",
    } as never) as { nfe: { empresa: { cnpj: string } } };

  assert.throws(() => montarComCnpj("12.ABC.345/01DE-35"), { message: MENSAGEM_CNPJ_ALFANUMERICO_NAO_SUPORTADO });
  assert.equal(montarComCnpj("11.222.333/0001-81").nfe.empresa.cnpj, "11222333000181");
});
