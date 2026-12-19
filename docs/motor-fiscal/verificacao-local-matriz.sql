-- Verificação LOCAL da migration 20261218150000 (Fase 1 do motor fiscal).
-- SOMENTE em Postgres 17 descartável e vazio (cria papéis e tabelas-esboço).
-- NUNCA executar no banco remoto do Supabase.
-- Uso: psql -f stub (abaixo) ; psql -f supabase/migrations/20261218150000_fiscal_matriz_tributaria.sql ; psql -f este trecho de testes

-- ===== esboço das tabelas centrais =====
create role anon; create role authenticated; create role service_role;
create table public.empresas(id uuid primary key default gen_random_uuid());
create table public.empresas_fiscal(empresa_id uuid primary key references public.empresas(id));
create table public.grupos_fiscais(id uuid primary key default gen_random_uuid(), empresa_id uuid not null references public.empresas(id));
create table public.produtos(id uuid primary key default gen_random_uuid(), empresa_id uuid not null references public.empresas(id));
create table public.fiscal_naturezas_operacao(id uuid primary key default gen_random_uuid(), empresa_id uuid not null references public.empresas(id));
create function public.tem_acesso_empresa(uuid) returns boolean language sql as 'select true';

-- ===== testes (cada ERRO abaixo é esperado) =====
\set ON_ERROR_STOP 0
insert into empresas(id) values ('00000000-0000-0000-0000-00000000000a'),('00000000-0000-0000-0000-00000000000b');
insert into grupos_fiscais(id, empresa_id) values ('10000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000b');
-- cruzada: deve falhar
insert into fiscal_matriz_regras(empresa_id,nome,grupo_fiscal_id,vigencia_inicio,cfop) values ('00000000-0000-0000-0000-00000000000a','x','10000000-0000-0000-0000-00000000000b','2027-01-01','5102');
-- sem resultado: deve falhar
insert into fiscal_matriz_regras(empresa_id,nome,vigencia_inicio) values ('00000000-0000-0000-0000-00000000000a','x','2027-01-01');
-- valida
insert into fiscal_matriz_regras(id,empresa_id,nome,vigencia_inicio,cfop,uf_destino) values ('20000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a','Venda SP','2027-01-01','6102','SP');
update fiscal_matriz_regras set cfop='6108' where id='20000000-0000-0000-0000-000000000001';
update fiscal_matriz_regras set empresa_id='00000000-0000-0000-0000-00000000000b' where id='20000000-0000-0000-0000-000000000001';
select versao, cfop from fiscal_matriz_regras;
select regra_id is not null, versao, dados->>'cfop' from fiscal_matriz_regras_historico;
set role anon; select count(*) from fiscal_matriz_regras; reset role;
set role authenticated; insert into fiscal_matriz_regras(empresa_id,nome,vigencia_inicio,cfop) values ('00000000-0000-0000-0000-00000000000a','y','2027-01-01','5102'); reset role;
set role service_role; delete from fiscal_matriz_regras; update fiscal_regras_uf set valor='{}' ; reset role;
