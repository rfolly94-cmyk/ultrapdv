# Devolução de venda, NF-e complementar e conferência do XML: implantação e reversão

Situação em 23/12/2026: **implementado e testado neste computador, em commit local.** Não houve push, publicação, migration aplicada nem emissão fiscal. Os testes de banco estão em `scripts/testes-postgres-local/` e o resultado em `scripts/testes-postgres-local/resultados/2026-12-23.md`.

## 1. O que muda

| Parte | Mudança |
|---|---|
| Banco | `20261230100000_devolucao_venda_mercadoria.sql`: tabelas da devolução, RPC `srv_registrar_devolucao_mercadoria`, travas contra cancelar ou editar venda devolvida, tipos `devolucao_venda` e `complementar` em `fiscal_operacoes` e índice contra complementar duplicada |
| Banco | `20261230110000_conferencia_xml_ibscbs.sql`: coluna informativa `fiscal_emissoes.conferencia_xml_ibscbs` |
| Site | Devolução total e parcial na tela da venda (`/api/vendas/[id]/devolucao`), NF-e de devolução e NF-e complementar (valor ou quantidade) e conferência do XML de IBS/CBS depois da emissão e da reconciliação |

### Regra aprovada: de onde sai o dinheiro

A restituição em dinheiro movimenta o caixa do **operador e do terminal que registram a devolução**, não o caixa em que a venda foi feita. O registro guarda:

| Onde | O que identifica |
|---|---|
| `vendas_devolucoes_mercadoria` | `criado_por` (operador), `terminal_id` (terminal confirmado, nulo sem caixa por terminal), `caixa_id` (quando o dinheiro sai na hora), `venda_id`, `venda_numero`, valores totais, abatidos, de crédito e de restituição, e a nota original |
| `vendas_devolucoes_mercadoria_itens` | Item da venda, quantidade, valor e a entrada de estoque |
| `vendas_devolucoes` | Uma linha por pagamento restituído: valor, forma, `criado_por`, `registrado_por` e `movimento_id` |
| `caixa_movimentacoes` (`estorno_venda`) | Caixa e operador que pagaram, `venda_id`, `venda_numero` e `estorno_de_id`, que aponta o recebimento original no caixa da venda |
| `estoque_movimentacoes` (`DEVOLUCAO_VENDA`) | Operador, venda, item e saldo anterior e posterior |

Os cenários S11 conferem cada um desses campos, inclusive quando o operador do terminal 2 devolve uma venda do terminal 1.

## 2. Compatibilidade com a versão publicada

Conferida em 23/12/2026, só com leitura e totais agregados do banco publicado:

- **Migrations:** a última aplicada é a `20261229100000`. As duas novas são as únicas pendentes.
- **Objetos novos:** nenhuma tabela, coluna ou índice novo existe ainda.
- **Dados atuais:**
  - os dados atuais respeitam todas as restrições novas;
  - os tipos de estoque em uso (`AJUSTE_POSITIVO`, `CANCELAMENTO_VENDA`, `ENTRADA`, `ESTORNO_EDICAO`, `VENDA`) seguem permitidos;
  - `vendas_devolucoes` só tem a origem `pagamento_venda`;
  - `fiscal_operacoes` só tem o tipo `venda`.
- **Função reescrita:** `fiscal_operacoes_assert_mesma_empresa` está idêntica à testada (md5 `c693233f1919a67e362915d2302faad0`). Se mudar antes da aplicação, a migration se desfaz inteira.
- **Tamanho das tabelas alteradas:** 309 movimentos de estoque, 192 itens de venda, 58 operações fiscais e 4 restituições. As travas duram milissegundos.
- **Transação longa:** `SET LOCAL lock_timeout = '5s'` faz a migration desistir inteira, em vez de segurar as vendas. Isso foi testado no S16.
- **Código publicado com as migrations novas:** continua funcionando. Elas só acrescentam:
  - colunas que aceitam vazio;
  - tipos novos nas listas permitidas;
  - triggers que só disparam quando já há devolução de mercadoria, que só o código novo cria.

  Os cenários S5 a S10 rodaram venda, cancelamento, edição e recebimento de fiado depois das migrations.
- **Código novo sem as migrations: não pode ser publicado.** Além da devolução e da complementar, dois fluxos que já existem leem colunas novas e param:
  - a emissão de NF-e por operação (venda, bonificação, transferência): `app/api/fiscal/geranet/nfe-emitir-operacao/route.ts` e `lib/fiscal/nfe55/preparar-nfe-operacao.ts` leem `emissao_origem_id`, `chave_documento_origem` e `devolucao_mercadoria_id`;
  - o cancelamento de NF-e e NFC-e: `app/api/fiscal/emissoes/[id]/cancelar/route.ts` confere se há devolução ou complementar ligada à nota. Se a consulta falha, recusa o cancelamento, por segurança.

  A tela da venda abre mesmo sem as tabelas. Por isso **as migrations vêm antes do push, sempre**, e a reversão do banco só depois de voltar o código.

## 3. Antes de começar

1. Autorização explícita para aplicar as migrations e, em separado, para o push que publica o site.
2. Conferir se a Supabase tem backup recente do projeto (painel → Database → Backups).
3. Escolher um horário de pouco movimento. A aplicação é rápida, mas troca triggers de `vendas`, `vendas_itens` e `estoque_movimentacoes`.
4. `git status` limpo neste branch e os testes da seção 7 aprovados.

Este branch tem dois commits locais além do publicado (`cc02dfe`). Um é o `72f9923`, com os avisos fiscais e o fuso horário; o outro é o desta entrega. O push publica os dois.

## 4. Implantação

1. **Conferir as pendências, só leitura:**

   ```powershell
   npx supabase migration list --linked
   ```

   Devem aparecer pendentes só `20261230100000` e `20261230110000`.

2. **Aplicar as migrations:**

   ```powershell
   npx supabase db push --linked
   ```

   Se der `lock timeout`, nada mudou. Espere o movimento cair e repita.

3. **Conferir o resultado, só leitura.** Rode `scripts/testes-postgres-local/extrair-estrutura.sql` ou a consulta abaixo:

   ```sql
   begin read only;
   select
     to_regclass('public.vendas_devolucoes_mercadoria') is not null as tabela_devolucao,
     to_regprocedure('public.srv_registrar_devolucao_mercadoria(uuid,uuid,uuid,uuid,jsonb,text,text,jsonb,boolean)') is not null as rpc,
     has_function_privilege('authenticated', 'public.srv_registrar_devolucao_mercadoria(uuid,uuid,uuid,uuid,jsonb,text,text,jsonb,boolean)', 'EXECUTE') as aberta_ao_navegador,
     exists (select 1 from information_schema.columns where table_name = 'fiscal_emissoes' and column_name = 'conferencia_xml_ibscbs') as coluna_conferencia,
     (select count(*) from pg_trigger where tgname in ('vendas_trava_devolucao', 'vendas_itens_trava_devolucao', 'estoque_movimentacoes_trava_devolucao')) as travas;
   rollback;
   ```

   Esperado: `true, true, false, true, 3`.

4. **Publicar o código:** fazer o push deste branch. A Vercel publica sozinha. Acompanhe o build até ficar pronto.

5. **Cadastrar as naturezas**, empresa por empresa (Configurações → Fiscal → Naturezas):
   - "Devolução de venda": tipo `devolucao_venda`, entrada (tpNF 0), finalidade 4;
   - "NF-e complementar": tipo `complementar`, finalidade 2.

   Sem elas a tela avisa e não gera a NF-e. CFOP e tributação são definidos pela contabilidade.

6. **Conferência sem emissão:**
   - abrir uma venda finalizada e o diálogo "Devolver itens", sem confirmar;
   - abrir a tela da NF-e e conferir se a opção complementar só aparece para NF-e autorizada.

   Uma devolução real de teste só numa empresa interna de teste, com autorização. Devoluções são prova comercial e bloqueiam a reversão do banco.

## 5. Reversão

### Código (primeira opção)

Na Vercel, promova de novo o deployment anterior (Deployments → anterior → Promote / Instant Rollback). O código anterior convive com as migrations novas, então o banco fica como está.

### Banco (só se for indispensável)

`sql/reverter_devolucao_venda_mercadoria.sql`, com autorização e **depois** de voltar o código:

- confere sob trava se existe alguma devolução de mercadoria, NF-e de devolução, NF-e complementar, restituição ou entrada de estoque desse tipo. Se existir, **para sem mudar nada**: os registros são prova comercial e fiscal, e a correção é para frente;
- sem uso, apaga o que as duas migrations criaram, restaura as restrições e a função `fiscal_operacoes_assert_mesma_empresa` como estavam e mantém as linhas de `fiscal_tipos_operacao`, que já existiam;
- depois:

  ```powershell
  npx supabase migration repair --status reverted 20261230110000 20261230100000
  ```

A reversão foi testada no banco local. Com devolução registrada, ela para. Sem uso, a estrutura volta idêntica à de antes das migrations, objeto por objeto (cenário S16).

## 6. Riscos

- **Devolução de consumidor não identificado** com nota autorizada: a devolução comercial funciona, mas a NF-e de devolução exige cliente. A contabilidade orienta caso a caso.
- **Dinheiro em outro caixa:** a restituição sai do caixa de quem devolve. O fechamento do caixa da venda não muda. O do caixa que pagou mostra a saída com o número da venda.
- **A conferência do XML** só registra; não bloqueia nem reenvia.
- **Ainda dependem da GeraNet** (homologação, seção 3a de `docs/motor-fiscal/06-roteiro-homologacao.md`):
  - chave de NFC-e na NF-e de devolução;
  - complementar de quantidade;
  - complemento só de imposto (não implementado).

## 7. Testes desta entrega

```powershell
node --import ./lib/pdv/tef/register.mjs --test "lib/**/*.test.ts" "app/**/*.test.ts" "components/**/*.test.ts"
npx tsc --noEmit --incremental false
npx next build
$env:PG_BIN = "C:\caminho\pgsql\bin"; node scripts/testes-postgres-local/preparar.mjs; node scripts/testes-postgres-local/cenarios.mjs
```
