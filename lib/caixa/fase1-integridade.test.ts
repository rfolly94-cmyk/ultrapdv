import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { sanitizarConferenciaCega } from "./conferencia";
import { totaisDoLivro } from "./saldo";
import { mensagemErroCaixa } from "./valor";

const raiz = process.cwd();
const fonte = (caminho: string) => readFileSync(join(raiz, caminho), "utf8");
const M1 = fonte("supabase/migrations/20261219120000_caixa_fase1_integridade.sql");
const M2 = fonte(
  "supabase/migrations/20261219130000_caixa_fase1_fechar_acesso_direto.sql"
);

const TERMINAIS = fonte(
  "supabase/migrations/20261220100000_terminais_identificacao.sql"
);
const POR_TERMINAL = fonte(
  "supabase/migrations/20261221100000_caixa_por_terminal.sql"
);

const ASSINADA = fonte(
  "supabase/migrations/20261223100000_venda_assinada_pelo_computador.sql"
);
const ENCERRAMENTO = fonte(
  "supabase/migrations/20261226100000_caixa_encerramento_administrativo.sql"
);
const TEF_NUVEM = fonte(
  "supabase/migrations/20261229100000_tef_nuvem_por_terminal.sql"
);
const USUARIOS = fonte(
  "supabase/migrations/20261227100000_usuarios_protecao_caixa_aberto.sql"
);
const PROVA = fonte(
  "supabase/migrations/20261222100000_terminais_prova_assinada.sql"
);

const RESTRITAS = [
  ...new Set(
    [...M2.matchAll(/'(rpc_[a-z_]+)'/g)].map((item) => item[1])
  ),
];

function arquivosTs(pasta: string): string[] {
  return readdirSync(join(raiz, pasta), { withFileTypes: true }).flatMap((item) => {
    const caminho = `${pasta}/${item.name}`;
    if (item.isDirectory()) {
      return arquivosTs(caminho);
    }
    return /\.tsx?$/.test(item.name) && !/\.test\.ts$/.test(item.name) ? [caminho] : [];
  });
}

test("nenhuma função restrita é chamada com o cliente do usuário", () => {
  assert.ok(RESTRITAS.length >= 17);
  for (const arquivo of ["app", "components", "lib"].flatMap(arquivosTs)) {
    const texto = fonte(arquivo);
    for (const nome of RESTRITAS) {
      assert.doesNotMatch(
        texto,
        new RegExp(`\\.rpc\\(\\s*["']${nome}["']`),
        `${arquivo} chama ${nome} direto`
      );
    }
    assert.doesNotMatch(
      texto,
      /\.rpc\(\s*(rpcFinalizacao|rpcReceber|rpcEstornar)\b/,
      arquivo
    );
  }
});

const DEVOLUCAO_MERCADORIA = fonte("supabase/migrations/20261230100000_devolucao_venda_mercadoria.sql");

test("toda função restrita usada pelo código tem porta srv_ no banco", () => {
  const helper = fonte("lib/supabase/rpc-servidor.ts");
  const nomes = [...helper.matchAll(/\| "(rpc_[a-z_]+)"/g)].map((item) => item[1]);
  assert.ok(nomes.length > 0);
  for (const nome of nomes) {
    assert.match(
      M1 + TERMINAIS + POR_TERMINAL + PROVA + ASSINADA + ENCERRAMENTO + USUARIOS + TEF_NUVEM + DEVOLUCAO_MERCADORIA,
      new RegExp(`FUNCTION public\\.${nome.replace("rpc_", "srv_")}\\(\\s*p_usuario_id uuid`),
      nome
    );
  }
  assert.match(M1, /GRANT EXECUTE ON FUNCTION %s TO service_role/);
});

test("vendas, itens e pagamentos não são gravados com o cliente do usuário", () => {
  assert.match(M2, /REVOKE INSERT, UPDATE, DELETE[\s\S]*public\.vendas_pagamentos/);
  for (const arquivo of ["app", "lib"].flatMap(arquivosTs)) {
    assert.doesNotMatch(
      fonte(arquivo),
      /\bsupabase\s*\.from\(\s*"(vendas|vendas_itens|vendas_pagamentos|cobrancas_pix)"\s*\)\s*\.(insert|update|upsert|delete)\(/,
      arquivo
    );
  }
});

test("edição e devolução de venda entram nos totais do livro", () => {
  const fisico = { afeta_caixa_fisico_snapshot: true, forma_tipo: "dinheiro" };
  const totais = totaisDoLivro([
    { tipo: "abertura", entrada: 100, saida: 0 },
    { tipo: "venda", entrada: 40, saida: 0, ...fisico },
    { tipo: "ajuste_venda", entrada: 0, saida: 10, ...fisico },
    { tipo: "estorno_venda", entrada: 0, saida: 30, ...fisico },
  ]);
  assert.equal(totais.saldoAtual, 100);
  assert.equal(totais.vendasTotal, 30);
  assert.equal(totais.estornos, 30);
});

test("conferência cega não envia valores que permitam calcular o dinheiro", () => {
  const cega = sanitizarConferenciaCega({
    fechamento_cego: true,
    dinheiro_fisico_esperado: 50,
    vendas_liquidas: 80,
    recebimentos_carteira: 5,
    estornos: 2,
    meios: [],
  });
  for (const chave of [
    "dinheiro_fisico_esperado",
    "vendas_liquidas",
    "recebimentos_carteira",
    "estornos",
  ]) {
    assert.equal(chave in cega, false, chave);
  }
});

test("cancelamento comercial só exige caixa quando o dinheiro sai agora", () => {
  const corpo = M1.slice(M1.indexOf("FUNCTION public.srv_cancelar_venda_comercial"));
  assert.match(corpo, /IF v_devolver AND public\.caixa_controle_ativo_interno/);
  const rota = fonte("app/api/vendas/[id]/cancelar/route.ts");
  assert.match(rota, /p_devolver_dinheiro:\s*dinheiroEntregue/);
  assert.match(rota, /acao: "movimentar"/);
});

test("a recusa do banco chega ao operador; erro técnico não", () => {
  const motivo = "O caixa recebeu novas movimentações. Atualize a conferência antes de fechar.";
  assert.equal(mensagemErroCaixa({ code: "P0001", message: motivo }, "Falhou."), motivo);
  assert.equal(
    mensagemErroCaixa({ code: "23505", message: "duplicate key value" }, "Falhou."),
    "Falhou."
  );
  assert.equal(mensagemErroCaixa(null, "Falhou."), "Falhou.");
});
