# Regressão em PostgreSQL local

Testes de banco para a devolução de mercadoria, a NF-e complementar e a reversão
das migrations `20261230100000` e `20261230110000`. Rodam contra um PostgreSQL 17
**local e isolado**, nunca contra o Supabase publicado.

- Só conectam em `127.0.0.1`. Não leem `.env*` nem usam credenciais.
- Os dados são fictícios (`dados-teste.sql`).
- Cada cenário roda numa cópia limpa do banco modelo e apaga a cópia no fim.

## Arquivos

| Arquivo | O que é |
|---|---|
| `estrutura-producao.json` | Retrato do schema `public` publicado, só estrutura (tabelas, funções, triggers, RLS, permissões), sem nenhum dado. Tirado em 23/12/2026, com a última migration aplicada `20261229100000` |
| `extrair-estrutura.sql` | Consulta somente leitura que gera o retrato |
| `preparar.mjs` | Monta `ultrapdv_regressao_base` (retrato) e `ultrapdv_regressao_seed` (retrato, migrations posteriores, dados e auxiliares) |
| `dados-teste.sql` | Duas empresas, quatro usuários, produtos, estoque e um cliente de fiado |
| `auxiliares.sql` | Funções do schema `teste`: venda, devolução, foto do estado e terminal |
| `cenarios.mjs` | Os cenários (S1 a S16) e as conferências |
| `resultados/` | Resumo e resultado da última execução |

## Como rodar

1. Use um PostgreSQL 17 local. Os binários portáteis da EnterpriseDB servem, sem
   instalar serviço:

   ```powershell
   & "$env:PG_BIN\initdb.exe" -D C:\pg-regressao -U postgres -A trust -E UTF8 --locale=C
   & "$env:PG_BIN\pg_ctl.exe" -D C:\pg-regressao -o "-p 55432 -c listen_addresses=127.0.0.1" start
   ```

2. Monte o banco e rode os cenários:

   ```powershell
   $env:PG_BIN = "C:\caminho\pgsql\bin"
   node scripts/testes-postgres-local/preparar.mjs
   node scripts/testes-postgres-local/cenarios.mjs
   ```

   Para rodar só alguns cenários, passe os códigos: `node scripts/testes-postgres-local/cenarios.mjs S2 S11`.

`preparar.mjs` aplica, em ordem, toda migration de `supabase/migrations` posterior
à registrada no retrato. Depois que uma migration for aplicada no banco publicado,
atualize o retrato. A leitura precisa de autorização de acesso ao banco publicado.

```powershell
npx supabase db query --linked -f scripts/testes-postgres-local/extrair-estrutura.sql > $env:TEMP\retrato.json
node scripts/testes-postgres-local/preparar.mjs --atualizar-retrato $env:TEMP\retrato.json 20261230110000
```

## O que o banco local simula

- **Autenticação:** `auth.uid()`, `auth.role()` e `auth.jwt()` leem as mesmas
  variáveis de sessão que o Supabase. As funções `srv_*` as definem com
  `servidor_assumir_usuario`.
- **Papéis:** `anon`, `authenticated` e `service_role` têm as permissões do retrato.
- **Vault:** é uma tabela simples, só para as funções compilarem. Não guarde segredo real nele.
- **Terminal pareado:** `teste.terminal(...)` monta os cabeçalhos que o servidor
  repassa ao banco depois de conferir a assinatura do Connector. A assinatura
  criptográfica é conferida no Next, não no banco, e não é testada aqui.

## Limites

- Não testa as telas, a API do Next, o plano da empresa nem as permissões de tela:
  essas camadas ficam no servidor e têm testes em `lib/`, `app/` e `components/`.
- Não transmite documento fiscal: as emissões são linhas inseridas direto na tabela.
- A estrutura vem do retrato. Mudanças feitas no banco publicado fora das
  migrations só aparecem depois de atualizar o retrato.
