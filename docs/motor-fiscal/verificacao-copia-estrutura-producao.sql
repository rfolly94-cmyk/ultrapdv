-- Verificação LOCAL das migrations 20261218150000 + 20261218160000 sobre a ESTRUTURA REAL de produção (sem dados).
-- 19/12/2026. Postgres 17 descartável. Passos:
--  1) pg_dump --role=postgres --schema-only --no-comments -n public  (leitura; sem dados)
--  2) createdb copia; psql -f (esboço Supabase abaixo); psql -f schema.sql (1 erro esperado: schema public já existe)
--  3) psql -f as duas migrations (e reaplicar a 160000: idempotente)
--  4) psql -f (testes abaixo): 23 ERROS esperados, todos marcados com FALHA esperada ou permissão negada.
-- ===== esboço Supabase =====
-- Esboço mínimo do ambiente Supabase para restaurar a estrutura pública (LOCAL, descartável).
do $$ begin
  if not exists (select 1 from pg_roles where rolname='supabase_admin') then create role supabase_admin nologin; end if;
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin noinherit bypassrls; end if;
end $$;
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key, email text, raw_user_meta_data jsonb, created_at timestamptz default now());
create or replace function auth.uid() returns uuid language sql stable as $f$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;
create or replace function auth.role() returns text language sql stable as $f$ select nullif(current_setting('request.jwt.claim.role', true), '') $f$;
grant usage on schema auth to anon, authenticated, service_role;
create schema if not exists vault;
create table if not exists vault.secrets (id uuid primary key default gen_random_uuid(), name text unique, description text, secret text, created_at timestamptz default now(), updated_at timestamptz default now());
create or replace view vault.decrypted_secrets as select id, name, description, secret, secret as decrypted_secret, created_at, updated_at from vault.secrets;
create or replace function vault.create_secret(new_secret text, new_name text default null, new_description text default '', new_key_id uuid default null) returns uuid language sql as $f$ insert into vault.secrets(secret,name,description) values (new_secret,new_name,new_description) returning id $f$;
create or replace function vault.update_secret(secret_id uuid, new_secret text default null, new_name text default null, new_description text default null, new_key_id uuid default null) returns void language sql as $f$ update vault.secrets set secret=coalesce(new_secret,secret), name=coalesce(new_name,name), description=coalesce(new_description,description), updated_at=now() where id=secret_id $f$;

-- ===== testes =====
-- ===== testes =====
\set ON_ERROR_STOP 0
\echo == reaplicar (idempotente)
set session_replication_role = replica; -- só a preparação: sem sementes de natureza
insert into empresas(id,cnpj,razao_social,nome_fantasia) values ('00000000-0000-0000-0000-00000000000a','00000000000191','Teste A','A'),('00000000-0000-0000-0000-00000000000b','00000000000272','Teste B','B');
insert into empresas_fiscal(empresa_id,codigo_regime_tributario) values ('00000000-0000-0000-0000-00000000000a',1),('00000000-0000-0000-0000-00000000000b',3);
set session_replication_role = origin;
\echo == CRT 4 (MEI): aceito
update empresas_fiscal set codigo_regime_tributario=4 where empresa_id='00000000-0000-0000-0000-00000000000a';
\echo == tpRegime 1 com CRT 4: FALHA esperada
update empresas_fiscal set tp_regime_ibscbs='1' where empresa_id='00000000-0000-0000-0000-00000000000a';
update empresas_fiscal set codigo_regime_tributario=1 where empresa_id='00000000-0000-0000-0000-00000000000a';
\echo == tpRegime 1 com CRT 3: FALHA esperada; 4 com CRT 3 aceito
update empresas_fiscal set tp_regime_ibscbs='1' where empresa_id='00000000-0000-0000-0000-00000000000b';
update empresas_fiscal set tp_regime_ibscbs='4' where empresa_id='00000000-0000-0000-0000-00000000000b';
\echo == CRT 5: FALHA esperada
update empresas_fiscal set codigo_regime_tributario=5 where empresa_id='00000000-0000-0000-0000-00000000000a';
\echo == tp_regime 5: FALHA esperada
update empresas_fiscal set tp_regime_ibscbs='5' where empresa_id='00000000-0000-0000-0000-00000000000a';
update empresas_fiscal set tp_regime_ibscbs='1' where empresa_id='00000000-0000-0000-0000-00000000000a';
\echo == matriz: regra só com parâmetro novo é válida; metodo inválido FALHA; cAtivSN inválido FALHA
insert into fiscal_matriz_regras(empresa_id,nome,vigencia_inicio,credito_sn_aliquota) values ('00000000-0000-0000-0000-00000000000a','cred','2027-01-01',3.16);
insert into fiscal_matriz_regras(empresa_id,nome,vigencia_inicio,icms_desoneracao_metodo) values ('00000000-0000-0000-0000-00000000000a','x','2027-01-01','meio');
insert into fiscal_matriz_regras(empresa_id,nome,vigencia_inicio,c_ativ_sn) values ('00000000-0000-0000-0000-00000000000a','x','2027-01-01','05');
insert into fiscal_matriz_regras(empresa_id,nome,vigencia_inicio,aliquota_cbs) values ('00000000-0000-0000-0000-00000000000a','x','2027-01-01',101);
\echo == decisões
insert into fiscal_decisoes_tributarias(id,empresa_id,chave_documento,modelo,versao_motor,hash,decisao,status) values ('30000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a','venda-1','65',2,repeat('a',64),'{}','vigente');
\echo == segunda inicial do mesmo doc: FALHA (23505)
insert into fiscal_decisoes_tributarias(empresa_id,chave_documento,modelo,versao_motor,hash,decisao,status) values ('00000000-0000-0000-0000-00000000000a','venda-1','65',2,repeat('b',64),'{}','vigente');
insert into fiscal_decisoes_tributarias(empresa_id,chave_documento,modelo,versao_motor,hash,decisao,status,diferencas) values ('00000000-0000-0000-0000-00000000000a','venda-1','65',2,repeat('b',64),'{}','pendente_revalidacao','["icms"]');
\echo == pendente repetida: FALHA (23505)
insert into fiscal_decisoes_tributarias(empresa_id,chave_documento,modelo,versao_motor,hash,decisao,status) values ('00000000-0000-0000-0000-00000000000a','venda-1','65',2,repeat('b',64),'{}','pendente_revalidacao');
\echo == revalidação confirmada: nova vigente válida
insert into fiscal_decisoes_tributarias(empresa_id,chave_documento,modelo,versao_motor,hash,decisao,status,substitui_id) values ('00000000-0000-0000-0000-00000000000a','venda-1','65',2,repeat('b',64),'{}','vigente','30000000-0000-0000-0000-000000000001');
\echo == substituir decisão de outra empresa: FALHA
insert into fiscal_decisoes_tributarias(empresa_id,chave_documento,modelo,versao_motor,hash,decisao,status,substitui_id) values ('00000000-0000-0000-0000-00000000000b','venda-1','65',2,repeat('c',64),'{}','vigente','30000000-0000-0000-0000-000000000001');
\echo == update/delete: FALHA (imutável)
update fiscal_decisoes_tributarias set status='vigente';
delete from fiscal_decisoes_tributarias;
\echo == hash inválido: FALHA
insert into fiscal_decisoes_tributarias(empresa_id,chave_documento,modelo,versao_motor,hash,decisao,status) values ('00000000-0000-0000-0000-00000000000a','venda-2','65',2,'xyz','{}','vigente');
select status, substitui_id is not null, diferencas from fiscal_decisoes_tributarias order by criado_em;
\echo == tabelas oficiais: produção sem hash FALHA; teste sem hash ok; item de outra tabela FALHA
insert into fiscal_tabelas_versoes(tabela,versao,fonte,vigencia_inicio) values ('ncm','v1','Siscomex','2027-01-01');
insert into fiscal_tabelas_versoes(id,tabela,versao,fonte,vigencia_inicio,ambiente_carga) values ('40000000-0000-0000-0000-000000000001','ncm','t1','teste local','2027-01-01','teste');
insert into fiscal_tabelas_oficiais_itens(versao_id,tabela,codigo,descricao,vigencia_inicio) values ('40000000-0000-0000-0000-000000000001','ncm','85171231','Telefones','2027-01-01');
insert into fiscal_tabelas_oficiais_itens(versao_id,tabela,codigo,vigencia_inicio) values ('40000000-0000-0000-0000-000000000001','cfop','5102','2027-01-01');
\echo == grants: authenticated não insere decisão; service_role não altera decisão nem apaga item
set role authenticated; insert into fiscal_decisoes_tributarias(empresa_id,chave_documento,modelo,versao_motor,hash,decisao,status) values ('00000000-0000-0000-0000-00000000000a','v9','65',2,repeat('d',64),'{}','vigente'); reset role;
set role service_role; update fiscal_decisoes_tributarias set hash=repeat('e',64); delete from fiscal_tabelas_oficiais_itens; update fiscal_tabelas_oficiais_itens set descricao='x'; reset role;
set role service_role; insert into fiscal_decisoes_tributarias(empresa_id,chave_documento,modelo,versao_motor,hash,decisao,status) values ('00000000-0000-0000-0000-00000000000a','v10','55',2,repeat('d',64),'{}','vigente'); reset role;
\echo == anon não lê
set role anon; select count(*) from fiscal_decisoes_tributarias; reset role;
select count(*) as decisoes from fiscal_decisoes_tributarias;

-- ===== RPC de importação (atômica, só service_role) =====
\set ON_ERROR_STOP 0
set role service_role;
select rpc_importar_tabela_oficial('{"tabela":"cfop","versao":"2027.1","fonte":"Ajuste SINIEF","vigencia_inicio":"2027-01-01","arquivo_nome":"cfop.csv","hash_sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}','[{"codigo":"5102","descricao":"Venda"},{"codigo":"6102"}]') is not null as importou;
\echo == item inválido: FALHA e nada entra (atômico)
select rpc_importar_tabela_oficial('{"tabela":"cfop","versao":"2027.2","fonte":"x","vigencia_inicio":"2027-01-01","arquivo_nome":"c.csv","hash_sha256":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"}','[{"codigo":"5102"},{"codigo":"9999!"}]');
\echo == mesma versão de novo: FALHA (23505)
select rpc_importar_tabela_oficial('{"tabela":"cfop","versao":"2027.1","fonte":"Ajuste SINIEF","vigencia_inicio":"2027-01-01","arquivo_nome":"cfop.csv","hash_sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}','[{"codigo":"5102"}]');
reset role;
select tabela, versao, total_registros, (select count(*) from fiscal_tabelas_oficiais_itens i where i.versao_id=v.id) itens from fiscal_tabelas_versoes v order by carregado_em;
\echo == authenticated não executa: FALHA
set role authenticated; select rpc_importar_tabela_oficial('{}','[]'); reset role;

\echo == RLS: usuário da empresa A lê só a A
set session_replication_role = replica;
insert into auth.users(id) values ('90000000-0000-0000-0000-00000000000a');
insert into usuarios(id) values ('90000000-0000-0000-0000-00000000000a') on conflict do nothing;
insert into usuarios_empresas(usuario_id,empresa_id,ativo,principal) values ('90000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000a',true,true);
set session_replication_role = origin;
set role service_role; insert into fiscal_decisoes_tributarias(empresa_id,chave_documento,modelo,versao_motor,hash,decisao,status) values ('00000000-0000-0000-0000-00000000000b','vb','65',2,repeat('f',64),'{}','vigente'); reset role;
set role authenticated; set request.jwt.claim.sub = '90000000-0000-0000-0000-00000000000a';
select 'visiveis_A', count(*) filter (where empresa_id='00000000-0000-0000-0000-00000000000a'), count(*) filter (where empresa_id<>'00000000-0000-0000-0000-00000000000a') from fiscal_decisoes_tributarias;
select 'matriz_outras', count(*) from fiscal_matriz_regras where empresa_id<>'00000000-0000-0000-0000-00000000000a';
reset role;
select 'crt_final', empresa_id, codigo_regime_tributario, tp_regime_ibscbs from empresas_fiscal order by 2;
