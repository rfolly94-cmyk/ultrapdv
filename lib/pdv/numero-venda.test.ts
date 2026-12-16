import assert from "node:assert/strict";
import { test } from "node:test";

import { fonte } from "@/lib/multiempresa/fonte";

const MIGRATION = "supabase/migrations/20261112150000_venda_numero_atomico.sql";
const AVULSO = "supabase/migrations/20260910120000_pdv_item_avulso.sql";
const CAIXA = "supabase/migrations/20260825130000_caixa_afeta_fisico.sql";

type Contador = {
  proximo: number;
  maximo: number;
};

function reservarNumero(estado: Contador) {
  let numero = estado.proximo;
  if (numero <= estado.maximo) {
    numero = estado.maximo + 1;
  }
  estado.proximo = numero + 1;
  estado.maximo = numero;
  return numero;
}

function reservarComFila(estado: Contador, quantidade: number) {
  const numeros: number[] = [];
  for (let i = 0; i < quantidade; i += 1) {
    numeros.push(reservarNumero(estado));
  }
  return numeros;
}

test("contador atrás do maior número avança sem reutilizar venda existente", () => {
  const estado = { proximo: 135, maximo: 137 };
  assert.deepEqual(reservarComFila(estado, 3), [138, 139, 140]);
  assert.equal(estado.maximo, 140);
  assert.equal(estado.proximo, 141);
});

test("dois caixas na mesma empresa recebem números distintos", () => {
  const estado = { proximo: 3, maximo: 2 };
  const caixaA = reservarNumero(estado);
  const caixaB = reservarNumero(estado);
  assert.equal(caixaA, 3);
  assert.equal(caixaB, 4);
  assert.notEqual(caixaA, caixaB);
});

test("empresas diferentes não compartilham a sequência", () => {
  const empresaA = { proximo: 138, maximo: 137 };
  const empresaB = { proximo: 3, maximo: 2 };
  assert.equal(reservarNumero(empresaA), 138);
  assert.equal(reservarNumero(empresaB), 3);
  assert.equal(empresaA.proximo, 139);
  assert.equal(empresaB.proximo, 4);
});

test("a mesma finalização devolve a venda já registrada", () => {
  const vendas = new Map<string, { vendaId: string; numero: number }>();
  function finalizar(chave: string, numero: number) {
    const existente = vendas.get(chave);
    if (existente) {
      return existente;
    }
    const criada = { vendaId: `venda-${vendas.size + 1}`, numero };
    vendas.set(chave, criada);
    return criada;
  }

  const primeira = finalizar("chave-caixa-1", 138);
  const repetida = finalizar("chave-caixa-1", 999);
  const outra = finalizar("chave-caixa-2", 139);
  assert.equal(repetida.vendaId, primeira.vendaId);
  assert.equal(repetida.numero, 138);
  assert.notEqual(outra.vendaId, primeira.vendaId);
  assert.equal(vendas.size, 2);
});

test("migration reserva número na trava da empresa e mantém o índice único", () => {
  const sql = fonte(MIGRATION);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.reservar_numero_venda/);
  assert.match(sql, /pg_advisory_xact_lock\(hashtext\(p_empresa_id::text\)\)/);
  assert.match(sql, /FOR UPDATE/);
  assert.match(sql, /IF v_numero <= v_max THEN/);
  assert.match(sql, /v_numero := v_max \+ 1/);
  assert.match(sql, /proximo_numero = v_numero \+ 1/);
  assert.match(sql, /finalizar_venda_comercial_com_avulsos_interno/);
  assert.match(sql, /finalizar_venda_comercial_interno_v1/);
  assert.match(sql, /ux_vendas_empresa_numero não pode ser removido/);
  assert.doesNotMatch(sql, /DROP INDEX/);
  assert.doesNotMatch(sql, /UPDATE public\.vendas v\s+SET/);
  assert.doesNotMatch(sql, /DELETE FROM public\.vendas/);
  assert.doesNotMatch(sql, /INSERT INTO public\.vendas_pagamentos \(/);
  assert.doesNotMatch(sql, /UPDATE public\.vendas_pagamentos/);
  assert.doesNotMatch(sql, /tef_operacoes/);
  assert.doesNotMatch(sql, /cobrancas_pix/);
  assert.doesNotMatch(sql, /CREATE OR REPLACE FUNCTION public\.rpc_finalizar_venda\(/);
  assert.doesNotMatch(
    sql,
    /CREATE OR REPLACE FUNCTION public\.finalizar_venda_comercial_interno\(/
  );
});

test("dinheiro, PIX, cartão, fiado e TEF continuam na mesma finalização", () => {
  const actions = fonte("app/pdv/actions.ts");
  const dispatcher = fonte(AVULSO);
  const caixa = fonte(CAIXA);
  assert.match(actions, /validarTefNaFinalizacao/);
  assert.match(actions, /p_idempotency_key:\s*input\.idempotencyKey/);
  assert.match(actions, /rpc_finalizar_venda_com_caixa/);
  assert.match(actions, /rpc_finalizar_venda/);
  assert.match(caixa, /FROM public\.rpc_finalizar_venda\(/);
  assert.match(dispatcher, /pix_local_validar_na_finalizacao|pix_geranet_validar_na_finalizacao/);
  assert.match(dispatcher, /finalizar_venda_comercial_com_avulsos_interno\(/);
  assert.match(dispatcher, /finalizar_venda_comercial_interno_v1\(/);
  assert.match(fonte("components/pdv/pdv-shell.tsx"), /idempotencyRef\.current/);
});
