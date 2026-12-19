-- Verificação LOCAL das migrations 20261218150000 + 20261218160000 (Fases 1, 2 e 4).
-- SOMENTE em Postgres 17 descartável e vazio (cria papéis e tabelas-esboço). NUNCA no banco remoto.
-- Uso: createdb x; psql -d x -f (esboço abaixo); psql -f 20261218150000...; psql -f 20261218160000...; psql -f (testes abaixo)
-- Resultado de 18/12/2026: todos os ERROS marcados como esperados ocorreram; nenhuma falha inesperada.

-- ===== esboço =====
do $$ begin create role anon; exception when duplicate_object then null; end $$; do $$ begin create role authenticated; exception when duplicate_object then null; end $$; do $$ begin create role service_role; exception when duplicate_object then null; end $$;
create table public.empresas(id uuid primary key default gen_random_uuid());
create table public.empresas_fiscal(empresa_id uuid primary key references public.empresas(id));
create table public.grupos_fiscais(id uuid primary key default gen_random_uuid(), empresa_id uuid not null references public.empresas(id));
create table public.produtos(id uuid primary key default gen_random_uuid(), empresa_id uuid not null references public.empresas(id));
create table public.fiscal_naturezas_operacao(id uuid primary key default gen_random_uuid(), empresa_id uuid not null references public.empresas(id));
create function public.tem_acesso_empresa(uuid) returns boolean language sql as 'select true';
alter role service_role bypassrls; -- como no Supabase

-- ===== testes =====
\set ON_ERROR_STOP 0
\echo == reaplicar (idempotente)
\i supabase/migrations/20261218160000_fiscal_motor_fase2_fase4.sql
insert into empresas(id) values ('00000000-0000-0000-0000-00000000000a'),('00000000-0000-0000-0000-00000000000b');
insert into empresas_fiscal(empresa_id) values ('00000000-0000-0000-0000-00000000000a');
\echo == tp_regime 5: FALHA esperada
update empresas_fiscal set tp_regime_ibscbs='5';
update empresas_fiscal set tp_regime_ibscbs='1';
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
