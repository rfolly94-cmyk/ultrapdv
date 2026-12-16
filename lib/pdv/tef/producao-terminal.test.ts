import assert from "node:assert/strict";
import test from "node:test";
import { fonte } from "../../multiempresa/fonte";
import { carregarLiberacaoCaixa, type CaixaTef } from "./producao-terminal";

const empresa = "11111111-1111-4111-8111-111111111111";
const outraEmpresa = "99999999-9999-4999-8999-999999999999";
const caixa1: CaixaTef = {
  empresaId: empresa,
  terminalId: "22222222-2222-4222-8222-222222222222",
  dispositivoId: "33333333-3333-4333-8333-333333333333",
  journalInstalacao: "instalacao-1",
};
const caixa2: CaixaTef = {
  empresaId: empresa,
  terminalId: "44444444-4444-4444-8444-444444444444",
  dispositivoId: "55555555-5555-4555-8555-555555555555",
  journalInstalacao: "instalacao-2",
};

type Linha = Record<string, unknown>;
type Tabelas = Record<string, Linha[] | { code: string }>;

/** Aplica de verdade os filtros e a ordem pedidos, para que esquecer um filtro apareça no teste. */
function banco(tabelas: Tabelas) {
  const from = (nome: string) => {
    const tabela = tabelas[nome];
    let linhas = Array.isArray(tabela) ? [...tabela] : [];
    const consulta = {
      select: () => consulta,
      eq: (campo: string, valor: unknown) => {
        linhas = linhas.filter((linha) => linha[campo] === valor);
        return consulta;
      },
      order: (campo: string) => {
        linhas.sort((a, b) => String(b[campo]).localeCompare(String(a[campo])));
        return consulta;
      },
      limit: (total: number) => {
        linhas = linhas.slice(0, total);
        return consulta;
      },
      maybeSingle: async () => Array.isArray(tabela)
        ? linhas.length > 1
          ? { data: null, error: { code: "PGRST116" } }
          : { data: linhas[0] ?? null, error: null }
        : { data: null, error: tabela ?? { code: "PGRST205" } },
    };
    return consulta;
  };
  return { from } as unknown as Parameters<typeof carregarLiberacaoCaixa>[0];
}

const pinpad = (caixa: CaixaTef, hora: string, codigo = 0): Linha => ({
  empresa_id: caixa.empresaId,
  terminal_id: caixa.terminalId,
  dispositivo_id: caixa.dispositivoId,
  journal_instalacao: caixa.journalInstalacao,
  codigo_nativo: codigo,
  aprovado: codigo === 0,
  created_at: `2026-12-16T${hora}:00Z`,
});

const aprovado = (caixa: CaixaTef, mudanca: Linha = {}): Linha => ({
  empresa_id: caixa.empresaId,
  terminal_id: caixa.terminalId,
  dispositivo_id: caixa.dispositivoId,
  producao_autorizada: true,
  producao_journal: caixa.journalInstalacao,
  producao_autorizada_em: "2026-12-16T12:00:00+00:00",
  ...mudanca,
});

const servidor = (validadoEm: string | null = "2026-12-16T09:00:00+00:00"): Linha[] => [
  { empresa_id: empresa, servidor_validado_em: validadoEm },
  { empresa_id: outraEmpresa, servidor_validado_em: "2026-12-16T09:00:00+00:00" },
];

const LIBERADO = { autorizada: true, pinpadAprovado: true };
const BLOQUEADO = { autorizada: false, pinpadAprovado: false };

test("testar o segundo caixa não derruba o primeiro nem libera o segundo", async () => {
  const admin = banco({
    tef_motor_terminais: [aprovado(caixa1)],
    tef_motor_pinpad_producao: [pinpad(caixa1, "10:00"), pinpad(caixa2, "11:00")],
    tef_motor_empresas: servidor(),
  });
  assert.deepEqual(await carregarLiberacaoCaixa(admin, caixa1, false), LIBERADO);
  assert.deepEqual(await carregarLiberacaoCaixa(admin, caixa2, true), { autorizada: false, pinpadAprovado: true });
});

test("os dois caixas podem ficar liberados ao mesmo tempo", async () => {
  const admin = banco({
    tef_motor_terminais: [aprovado(caixa1), aprovado(caixa2)],
    tef_motor_pinpad_producao: [pinpad(caixa1, "10:00"), pinpad(caixa2, "11:00")],
    tef_motor_empresas: servidor(),
  });
  assert.deepEqual(await carregarLiberacaoCaixa(admin, caixa1, false), LIBERADO);
  assert.deepEqual(await carregarLiberacaoCaixa(admin, caixa2, false), LIBERADO);
});

test("reinstalar o ponto, trocar de computador ou falhar no último PinPad bloqueia o caixa", async () => {
  const tabelas = (terminal: Linha, testes = [pinpad(caixa1, "10:00")]) => banco({
    tef_motor_terminais: [terminal],
    tef_motor_pinpad_producao: testes,
    tef_motor_empresas: servidor(),
  });
  const reinstalado = { ...caixa1, journalInstalacao: "instalacao-nova" };
  assert.deepEqual(await carregarLiberacaoCaixa(tabelas(aprovado(caixa1)), reinstalado, true), BLOQUEADO);
  const outroComputador = { ...caixa1, dispositivoId: caixa2.dispositivoId };
  assert.deepEqual(await carregarLiberacaoCaixa(tabelas(aprovado(caixa1)), outroComputador, true), BLOQUEADO);
  const falhou = await carregarLiberacaoCaixa(tabelas(aprovado(caixa1), [pinpad(caixa1, "10:00"), pinpad(caixa1, "11:00", -2100)]), caixa1, true);
  assert.equal(falhou.pinpadAprovado, false);
  const retirada = await carregarLiberacaoCaixa(tabelas(aprovado(caixa1, { producao_autorizada: false })), caixa1, true);
  assert.equal(retirada.autorizada, false);
});

test("validar outro servidor comercial exige nova aprovação", async () => {
  for (const validadoEm of ["2026-12-16T12:00:01+00:00", null, "invalido"]) {
    const admin = banco({
      tef_motor_terminais: [aprovado(caixa1)],
      tef_motor_pinpad_producao: [pinpad(caixa1, "10:00")],
      tef_motor_empresas: servidor(validadoEm),
    });
    assert.equal((await carregarLiberacaoCaixa(admin, caixa1, true)).autorizada, false, String(validadoEm));
  }
});

test("aprovação de outra empresa no mesmo computador não vale", async () => {
  const daOutra = { ...caixa1, empresaId: outraEmpresa };
  const admin = banco({
    tef_motor_terminais: [aprovado(daOutra)],
    tef_motor_pinpad_producao: [pinpad(daOutra, "10:00")],
    tef_motor_empresas: servidor(),
  });
  assert.deepEqual(await carregarLiberacaoCaixa(admin, daOutra, false), LIBERADO);
  assert.deepEqual(await carregarLiberacaoCaixa(admin, caixa1, true), BLOQUEADO);
});

test("falha de leitura nunca libera, mesmo com a empresa autorizada", async () => {
  const completo = {
    tef_motor_terminais: [aprovado(caixa1)],
    tef_motor_pinpad_producao: [pinpad(caixa1, "10:00")],
    tef_motor_empresas: servidor(),
  };
  const ler = (tabelas: Tabelas) => carregarLiberacaoCaixa(banco({ ...completo, ...tabelas }), caixa1, true);
  assert.deepEqual(await ler({ tef_motor_terminais: { code: "42501" } }), BLOQUEADO);
  assert.equal((await ler({ tef_motor_empresas: { code: "57014" } })).autorizada, false);
  assert.equal((await ler({ tef_motor_pinpad_producao: { code: "57014" } })).pinpadAprovado, false);
  const quebrado = { from: () => { throw new Error("rede"); } } as unknown as Parameters<typeof carregarLiberacaoCaixa>[0];
  assert.deepEqual(await carregarLiberacaoCaixa(quebrado, caixa1, true), BLOQUEADO);
  assert.deepEqual(await carregarLiberacaoCaixa(banco(completo), { ...caixa1, terminalId: "" }, true), BLOQUEADO);
});

test("antes da migration vale a regra atual: só o último caixa testado", async () => {
  const admin = banco({ tef_motor_pinpad_producao: [pinpad(caixa1, "10:00"), pinpad(caixa2, "11:00")] });
  assert.deepEqual(await carregarLiberacaoCaixa(admin, caixa1, true), { autorizada: true, pinpadAprovado: false });
  assert.deepEqual(await carregarLiberacaoCaixa(admin, caixa2, true), LIBERADO);
  assert.equal((await carregarLiberacaoCaixa(admin, caixa2, false)).autorizada, false);
});

test("a cobrança usa a liberação do caixa e nada liga a produção fora da aprovação", () => {
  assert.match(fonte("lib/pdv/tef/sinais-cobranca.ts"), /producaoAutorizada: liberacao\.autorizada/);
  const servidorFonte = fonte("lib/pdv/tef/autorizacao-producao-servidor.ts");
  const aprovacao = servidorFonte.slice(servidorFonte.indexOf("export async function autorizarProducao"));
  const antes = servidorFonte.slice(0, servidorFonte.indexOf("export async function autorizarProducao"));
  assert.doesNotMatch(antes, /producao_autorizada: true/);
  assert.ok(aprovacao.indexOf("if (!decisao.pode)") < aprovacao.indexOf("producao_autorizada: true"));
});
