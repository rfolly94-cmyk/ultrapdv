import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { preferenciaComprovantesTefAusente, sanitizarPreferenciaComprovantesTef } from "@/lib/impressao/comprovantes-tef";
import { configuracaoPadrao } from "@/lib/impressao/regras";
import { filaImpressaoVazia, solicitarReimpressao, type FilaImpressaoPdv } from "@/lib/pdv/impressao-fila";
import { resolverExigenciaRota } from "@/lib/permissoes/rotas";
import {
  chaveCancelamentoValida,
  comprovanteDaOperacao,
  destinoComprovanteTef,
  executarImpressaoCancelamento,
  interpretarCancelamentos,
  mensagemImpressaoCancelamento,
  selecionarViasCancelamento,
} from "@/lib/pdv/tef/comprovante-cancelamento";

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const fonte = (arquivo: string) => readFileSync(resolve(raiz, arquivo), "utf8");

const LOJA = "   *** PAYGO ***   \r\nVIA ESTABELECIMENTO\r\n***CANCELAMENTO***";
const CLIENTE = "   *** PAYGO ***   \r\nVIA CLIENTE\r\n***CANCELAMENTO***";
const COMPROVANTE = interpretarCancelamentos([{
  chave: "adm:5894cf83-9ea2-400d-a63c-7d61b461e196",
  requisicao: "0000531176",
  valorCentavos: 101700,
  concluidoEm: "2026-12-17T18:27:42.621Z",
  vendaId: "f8e48965-6cd2-42cb-823e-da427d591312",
  viaEstabelecimento: LOJA,
  viaCliente: CLIENTE,
}])[0];

function impressora(falhar: string[] = []) {
  let fila = filaImpressaoVazia();
  const enviadas: string[] = [];
  return {
    enviadas,
    falhar,
    pedir: (modo: "automatica" | "reimpressao", preferencia = preferenciaComprovantesTefAusente(), empresaId = "empresa-a") =>
      executarImpressaoCancelamento({
        empresaId,
        comprovante: COMPROVANTE,
        preferencia,
        modo,
        ler: () => fila,
        gravar: (proxima: FilaImpressaoPdv) => { fila = proxima; },
        emCurso: new Set(),
        agora: () => "2026-12-17T18:28:00.000Z",
        imprimirVia: async (via) => {
          if (falhar.includes(via.destino)) return { ok: false, erro: "Impressora sem papel." };
          enviadas.push(via.texto);
          return { ok: true };
        },
      }),
    fila: () => fila,
    definir: (proxima: FilaImpressaoPdv) => { fila = proxima; },
  };
}

test("o texto original chega inteiro à impressora e a automática não repete", async () => {
  const uso = impressora();
  assert.equal((await uso.pedir("automatica")).impressas, 2);
  assert.deepEqual(uso.enviadas, [LOJA, CLIENTE]);
  const repetida = await uso.pedir("automatica");
  assert.equal(repetida.impressas, 0);
  assert.equal(repetida.jaImpressas, 2);
  assert.equal(uso.enviadas.length, 2);
});

test("falha de impressão preserva o cancelamento e a reimpressão funciona", async () => {
  const falhar = ["cliente"];
  const uso = impressora(falhar);
  const primeira = await uso.pedir("automatica");
  assert.equal(primeira.impressas, 1);
  assert.match(mensagemImpressaoCancelamento(primeira, "automatica"), /continua válido.*Impressora sem papel/);
  falhar.length = 0;
  assert.equal((await uso.pedir("reimpressao")).impressas, 2);
  assert.equal((await uso.pedir("reimpressao")).impressas, 2);
});

test("duas reimpressões ao mesmo tempo não duplicam a via", async () => {
  const uso = impressora();
  const [a, b] = await Promise.all([uso.pedir("reimpressao"), uso.pedir("reimpressao")]);
  assert.equal(uso.enviadas.filter((via) => via === LOJA).length, 1);
  assert.equal(a.impressas + b.impressas + a.jaImpressas + b.jaImpressas, 4);
});

test("impressão interrompida há mais de um minuto não bloqueia a reimpressão", async () => {
  const uso = impressora();
  const presa = solicitarReimpressao(uso.fila(), { vendaId: COMPROVANTE.chave, empresaId: "empresa-a", emissaoId: null, documento: "tef_estabelecimento", agora: "2026-12-17T18:20:00.000Z" });
  uso.definir(presa.fila);
  assert.equal((await uso.pedir("reimpressao")).impressas, 2);
});

test("muitas reimpressões seguidas continuam saindo", async () => {
  const uso = impressora();
  for (let i = 0; i < 30; i += 1) {
    assert.equal((await uso.pedir("reimpressao")).impressas, 2, `reimpressão ${i + 1}`);
  }
});

test("a fila de uma empresa não vale para outra", async () => {
  const uso = impressora();
  await uso.pedir("automatica");
  assert.equal((await uso.pedir("automatica", preferenciaComprovantesTefAusente(), "empresa-b")).impressas, 2);
});

test("vias, papel e impressora seguem a configuração do computador", async () => {
  const soCliente = sanitizarPreferenciaComprovantesTef({ impressoraNome: "Termica 58", papel: "58mm", viaCliente: true, viaEstabelecimento: false });
  assert.deepEqual(selecionarViasCancelamento(COMPROVANTE, soCliente, "automatica").map((via) => via.destino), ["cliente"]);
  assert.deepEqual(destinoComprovanteTef(soCliente, []), { papel: "58mm", impressora: "Termica 58" });
  const recibo = { ...configuracaoPadrao("recibo"), papel: "58mm" as const, impressoraNome: "Balcao" };
  assert.deepEqual(destinoComprovanteTef(preferenciaComprovantesTefAusente(), [recibo]), { papel: "58mm", impressora: "Balcao" });
  const nenhuma = sanitizarPreferenciaComprovantesTef({});
  const uso = impressora();
  const automatica = await uso.pedir("automatica", nenhuma);
  assert.equal(automatica.impressas, 0);
  assert.match(automatica.motivo, /pode ser reimpresso/);
  assert.equal((await uso.pedir("reimpressao", nenhuma)).impressas, 2);
});

test("via única ou repetida sai uma vez", () => {
  const igual = { viaEstabelecimento: LOJA, viaCliente: LOJA };
  assert.equal(selecionarViasCancelamento(igual, preferenciaComprovantesTefAusente(), "automatica").length, 1);
  assert.equal(comprovanteDaOperacao("adm:1", [CLIENTE], "2026-12-17T18:28:00.000Z")?.viaCliente, CLIENTE);
  assert.equal(comprovanteDaOperacao("adm:1", [CLIENTE], "2026-12-17T18:28:00.000Z")?.viaEstabelecimento, "");
  const soCliente = sanitizarPreferenciaComprovantesTef({ viaCliente: true });
  const rede = comprovanteDaOperacao("adm:1", ["REDE\r\nESTORNO\r\nESTORNO:818902"], "2026-12-17T18:28:00.000Z")!;
  assert.equal(selecionarViasCancelamento(rede, soCliente, "automatica").length, 1);
  assert.equal(selecionarViasCancelamento(rede, preferenciaComprovantesTefAusente(), "automatica").length, 1);
  assert.equal(comprovanteDaOperacao("adm:1", [], "2026-12-17T18:28:00.000Z"), null);
});

test("sem texto original ou com chave de venda nada é aceito", () => {
  const base = { chave: "adm:1", concluidoEm: "2026-12-17T18:28:00.000Z" };
  assert.deepEqual(interpretarCancelamentos([{ ...base, viaEstabelecimento: " ", viaCliente: "" }]), []);
  assert.deepEqual(interpretarCancelamentos([{ ...base, chave: "9681713a:debito:1", viaCliente: CLIENTE }]), []);
  assert.deepEqual(interpretarCancelamentos("x"), []);
  assert.equal(chaveCancelamentoValida("adm:../../x"), false);
});

test("a rota usa a empresa da sessão, repete a permissão e só consulta", () => {
  const rota = fonte("app/api/impressao/comprovante-cancelamento-tef/route.ts");
  const servidor = fonte("lib/pdv/tef/comprovante-cancelamento-servidor.ts");
  assert.match(rota, /obterPermissoesSessao/);
  assert.match(rota, /negarAcessoOperacional/);
  assert.match(rota, /origemLocalDoConector/);
  assert.doesNotMatch(rota, /corpo\??\.empresaId|viaCliente|viaEstabelecimento/);
  assert.deepEqual([...servidor.matchAll(/comando: "([a-z_]+)"/g)].map((item) => item[1]), ["comprovantes_cancelamento"]);
  assert.equal((servidor.match(/\.from\(/g) ?? []).length - (servidor.match(/admin\.from\(TABELA\)\.upsert/g) ?? []).length, (servidor.match(/\.eq\("empresa_id", (input\.)?empresaId\)/g) ?? []).length);
  const exigencia = resolverExigenciaRota("/api/impressao/comprovante-cancelamento-tef", "POST");
  assert.equal(exigencia?.tipo, "permissao_qualquer");
});

test("as três telas oferecem a reimpressão e nenhuma reexecuta o cancelamento", () => {
  assert.match(fonte("app/vendas/[id]/page.tsx"), /TefCancelamentoDaVenda/);
  assert.match(fonte("components/vendas/vendas-lista.tsx"), /ROTULO_REIMPRIMIR_CANCELAMENTO_TEF/);
  assert.match(fonte("app/configuracoes/financeiro/tef/page.tsx"), /TefHistoricoCancelamentos/);
  assert.match(fonte("components/pdv/tef-reimprimir-cancelamento.tsx"), /"Reimprimir comprovante de cancelamento TEF"/);
  for (const arquivo of ["components/pdv/tef-reimprimir-cancelamento.tsx", "components/pdv/tef-historico-cancelamentos.tsx", "lib/pdv/tef/imprimir-cancelamento-cliente.ts"]) {
    assert.doesNotMatch(fonte(arquivo), /cobrarPeloMotorCsharp|"administrar"|"cancelar"|"confirmar"/);
  }
});

test("a migration isola por empresa e não deixa regravar o texto", () => {
  const sql = fonte("supabase/migrations/20261217150000_tef_comprovantes_cancelamento.sql");
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /tem_acesso_empresa\(empresa_id\)/);
  assert.match(sql, /GRANT UPDATE \(venda_id\)/);
  assert.doesNotMatch(sql, /GRANT[^;]*(INSERT|UPDATE|DELETE)[^;]*TO authenticated/);
});
