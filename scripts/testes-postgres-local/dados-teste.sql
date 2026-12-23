-- Dados fictícios de regressão: duas empresas, quatro usuários, produtos, estoque e um cliente de fiado.
-- CNPJs, nomes e e-mails inventados; nenhum dado real.


begin;
-- usuários: A1 admin, A2 e A3 operadores de caixa, B1 admin da outra empresa
insert into auth.users(id, email) values
 ('a0000000-0000-4000-8000-000000000001','a1@teste.local'),('a0000000-0000-4000-8000-000000000002','a2@teste.local'),
 ('a0000000-0000-4000-8000-000000000003','a3@teste.local'),('b0000000-0000-4000-8000-000000000001','b1@teste.local');
insert into public.usuarios(id, nome, email, ativo) select id, split_part(email,'@',1), email, true from auth.users;
insert into public.empresas(id, razao_social, nome_fantasia, cnpj, ativo) values
 ('e000000a-0000-4000-8000-00000000000a','Empresa Teste A','Teste A','11111111000191',true),
 ('e000000b-0000-4000-8000-00000000000b','Empresa Teste B','Teste B','22222222000191',true);
insert into public.usuarios_empresas(usuario_id, empresa_id, perfil, principal, ativo) values
 ('a0000000-0000-4000-8000-000000000001','e000000a-0000-4000-8000-00000000000a','administrador',true,true),
 ('a0000000-0000-4000-8000-000000000002','e000000a-0000-4000-8000-00000000000a','caixa',true,true),
 ('a0000000-0000-4000-8000-000000000003','e000000a-0000-4000-8000-00000000000a','caixa',true,true),
 ('b0000000-0000-4000-8000-000000000001','e000000b-0000-4000-8000-00000000000b','administrador',true,true);
insert into public.clientes(id, empresa_id, nome, tipo_pessoa, limite_credito, ativo) values
 ('c000000a-0000-4000-8000-000000000001','e000000a-0000-4000-8000-00000000000a','Cliente Fiado A','F',10000,true),
 ('c000000b-0000-4000-8000-000000000001','e000000b-0000-4000-8000-00000000000b','Cliente B','F',10000,true);
insert into public.produtos(id, empresa_id, codigo, nome, unidade_medida, preco_venda, ativo) values
 ('d000000a-0000-4000-8000-000000000001','e000000a-0000-4000-8000-00000000000a','P1','Produto Um','UN',10,true),
 ('d000000a-0000-4000-8000-000000000002','e000000a-0000-4000-8000-00000000000a','P2','Produto Dois','UN',25,true),
 ('d000000b-0000-4000-8000-000000000001','e000000b-0000-4000-8000-00000000000b','P1','Produto B','UN',10,true);
update public.estoque_atual set quantidade = 100;
commit;
