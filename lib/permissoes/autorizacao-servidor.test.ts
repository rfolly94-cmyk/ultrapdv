import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { presetDoPerfil } from "./presets";
import { decidirAcessoRota } from "./rotas";

function fonte(relativo: string) {
  return readFileSync(path.join(process.cwd(), relativo), "utf8");
}

const ROTAS_COM_GUARD_PROPRIO = [
  "app/api/fiscal/configuracao/ambiente/route.ts",
  "app/api/fiscal/configuracao/contingencia/route.ts",
  "app/api/fiscal/configuracao/numeracao/route.ts",
  "app/api/fiscal/contingencia/[id]/arquivo/route.ts",
  "app/api/fiscal/emissoes/[id]/arquivo/route.ts",
  "app/api/fiscal/emissoes/[id]/descartar-reserva/route.ts",
  "app/api/fiscal/eventos/[id]/arquivo/route.ts",
  "app/api/fiscal/geranet/item-preview/route.ts",
  "app/api/fiscal/geranet/nfce-preview/route.ts",
  "app/api/impressao/carta-correcao/[id]/route.ts",
  "app/api/impressao/danfe/[id]/route.ts",
  "app/api/transportadoras/route.ts",
  "app/api/transportadoras/[id]/route.ts",
  "app/api/vendas/[id]/natureza/route.ts",
  "app/api/vendas/[id]/transporte/route.ts",
];

test("o proxy central existe na raiz e cobre páginas e APIs", () => {
  assert.equal(
    existsSync(path.join(process.cwd(), "proxy.ts")),
    true,
    "sem proxy.ts na raiz o Next não executa a proteção central"
  );
  const proxy = fonte("proxy.ts");
  assert.match(proxy, /export async function proxy\(/);
  assert.match(proxy, /updateSession\(request\)/);

  const matcher = proxy.match(/matcher:\s*\[\s*"([^"]+)"/)?.[1];
  assert.ok(matcher, "matcher estático do proxy");
  const regra = new RegExp(`^${JSON.parse(`"${matcher}"`)}$`);
  for (const rota of ["/painel", "/pdv", "/api/pdv/finalizar", "/api/fiscal/x"]) {
    assert.equal(regra.test(rota), true, rota);
  }
  assert.equal(regra.test("/_next/static/chunk.js"), false);
});

test("rotas sensíveis repetem permissão e assinatura antes de agir", () => {
  for (const arquivo of ROTAS_COM_GUARD_PROPRIO) {
    const src = fonte(arquivo);
    const guard = src.indexOf("await negarAcessoOperacional({");
    assert.ok(guard > 0, arquivo);
    assert.match(src.slice(guard, guard + 90), /empresaId: vinculo\.empresa_id/, arquivo);
    assert.match(src.slice(guard), /if \(negado\) \{\s*return /, arquivo);

    const vinculo = src.indexOf('"usuarios_empresas"');
    const inicio = vinculo > 0 ? vinculo : src.indexOf("buscarVinculoEmpresaAtiva<");
    assert.ok(guard > inicio, `${arquivo}: guard depois do vínculo`);
    assert.doesNotMatch(
      src.slice(inicio, guard),
      /admin\s*\.(from|rpc)\(/,
      `${arquivo}: nenhum acesso administrativo antes do guard`
    );
  }
});

test("actions fiscais não dependem da rota para autorizar", () => {
  for (const arquivo of [
    "app/fiscal/nfe/operacoes-actions.ts",
    "app/fiscal/entradas/actions.ts",
    "app/fiscal/entradas/devolucao-actions.ts",
  ]) {
    const src = fonte(arquivo);
    const contexto = src.slice(
      src.indexOf("async function getContexto("),
      src.indexOf("return {", src.indexOf("async function getContexto("))
    );
    assert.match(contexto, /await exigirAcessoOperacional\(\{/, arquivo);

    const actions = src.split(/export async function /).slice(1);
    assert.ok(actions.length > 0, arquivo);
    for (const action of actions) {
      assert.match(action, /await getContexto\(/, `${arquivo}: ${action.slice(0, 50)}`);
    }
  }
});

test("contingência em lote e motor TEF exigem a permissão da operação", () => {
  const lote = fonte("app/api/fiscal/contingencia/processar/route.ts");
  const guard = lote.indexOf('acao: "emitir_nfce"');
  assert.ok(guard > 0 && guard < lote.indexOf("await transmitirContingenciaNfce("));

  for (const arquivo of [
    "app/api/pdv/tef/motor/route.ts",
    "app/api/pdv/tef/motor/config/route.ts",
    "app/api/pdv/tef/motor/producao/route.ts",
  ]) {
    const src = fonte(arquivo);
    const permissao = src.indexOf(
      'if (!temPermissao(sessao.permissoes, "pdv", "finalizar_venda"))'
    );
    assert.ok(permissao > 0, arquivo);
    assert.ok(permissao < src.indexOf("await request.json()"), arquivo);
  }
});

test("DANFE: quem vende imprime; sem permissão relacionada, não", () => {
  const pathname = "/api/impressao/danfe/11111111-1111-4111-8111-111111111111";
  const pode = (permissoes: Parameters<typeof decidirAcessoRota>[0]["permissoes"], rota = pathname) =>
    decidirAcessoRota({ pathname: rota, permissoes }).ok;

  for (const perfil of ["administrador", "gerente", "vendedor", "caixa", "operador", "contador"]) {
    assert.equal(pode(presetDoPerfil(perfil)), true, perfil);
  }
  assert.equal(pode(null), false);

  const soEstoque = presetDoPerfil("perfil-inexistente");
  soEstoque.estoque.acessar = true;
  assert.equal(pode(soEstoque), false);

  assert.equal(
    pode(presetDoPerfil("caixa"), "/api/impressao/carta-correcao/x"),
    false,
    "a liberação vale só para o DANFE"
  );
});
