-- Funções auxiliares dos cenários (schema teste, só no banco local).
-- teste.terminal* simulam os cabeçalhos que o servidor repassa depois de conferir a assinatura do Connector.

create schema if not exists teste;
create or replace function teste.forma(p_empresa uuid, p_codigo text) returns uuid language sql as $$ select id from public.formas_pagamento where empresa_id=p_empresa and codigo=p_codigo $$;
-- venda: itens [{produto_id, quantidade}], pagamentos [[codigo, valor]]
create or replace function teste.venda(p_usuario uuid, p_empresa uuid, p_itens jsonb, p_pags jsonb, p_cliente uuid default null, p_troco numeric default 0)
returns uuid language plpgsql as $$
declare v uuid; v_p jsonb := '[]';  e jsonb;
begin
  for e in select * from jsonb_array_elements(p_pags) loop
    v_p := v_p || jsonb_build_array(jsonb_build_object('forma_pagamento_id', teste.forma(p_empresa, e->>0), 'valor', (e->>1)::numeric, 'quantidade_parcelas', 1, 'indicador_pagamento', '0'));
  end loop;
  select venda_id into v from public.srv_finalizar_venda_com_caixa(p_usuario, p_empresa, gen_random_uuid(), p_cliente, 'balcao', null, 0, 0, 0, p_troco, null, p_itens, v_p);
  perform set_config('request.jwt.claim.sub', '', true);
  return v;
end $$;
create or replace function teste.item(p_venda uuid, p_produto uuid) returns uuid language sql as $$ select id from public.vendas_itens where venda_id=p_venda and produto_id=p_produto order by id limit 1 $$;
-- fotografia do estado comercial de uma empresa
create or replace function teste.foto(p_empresa uuid) returns jsonb language sql as $$
select jsonb_build_object(
 'estoque', (select jsonb_object_agg(p.codigo, ea.quantidade::numeric(14,3)) from public.estoque_atual ea join public.produtos p on p.id=ea.produto_id where ea.empresa_id=p_empresa),
 'mov_estoque', (select count(*) from public.estoque_movimentacoes where empresa_id=p_empresa),
 'caixa', (select coalesce(jsonb_object_agg(k, v), '{}') from (select c.numero||':'||m.tipo k, sum(m.entrada - m.saida)::numeric(14,2) v from public.caixa_movimentacoes m join public.caixas c on c.id=m.caixa_id where m.empresa_id=p_empresa group by 1) x),
 'fiado_aberto', (select coalesce(sum(valor_aberto),0)::numeric(14,2) from public.carteira_cliente_titulos where empresa_id=p_empresa),
 'saldo_clientes', (select coalesce(sum(saldo_devedor),0)::numeric(14,2) from public.clientes where empresa_id=p_empresa),
 'creditos', (select coalesce(sum(valor_disponivel),0)::numeric(14,2) from public.carteira_cliente_creditos where empresa_id=p_empresa),
 'devolucoes_merc', (select count(*) from public.vendas_devolucoes_mercadoria where empresa_id=p_empresa),
 'devolucoes_merc_valor', (select coalesce(sum(valor_total),0)::numeric(14,2) from public.vendas_devolucoes_mercadoria where empresa_id=p_empresa),
 'restituicoes', (select coalesce(jsonb_object_agg(status, v),'{}') from (select status, sum(valor)::numeric(14,2) v from public.vendas_devolucoes where empresa_id=p_empresa group by 1) x),
 'vendas', (select jsonb_object_agg(status, n) from (select status, count(*) n from public.vendas where empresa_id=p_empresa group by 1) x),
 'fiscal_operacoes', (select count(*) from public.fiscal_operacoes where empresa_id=p_empresa)
) $$;
-- devolução: p_itens [[produto_id, quantidade], ...]
create or replace function teste.dev(p_usuario uuid, p_empresa uuid, p_venda uuid, p_chave uuid, p_itens jsonb, p_destino text default 'DEVOLUCAO', p_devolver boolean default true, p_rest jsonb default '[]')
returns jsonb language plpgsql as $$
declare v jsonb := '[]'; e jsonb; r jsonb;
begin
  for e in select * from jsonb_array_elements(p_itens) loop
    v := v || jsonb_build_array(jsonb_build_object('venda_item_id', coalesce(teste.item(p_venda, (e->>0)::uuid), (e->>0)::uuid), 'quantidade', (e->>1)::numeric));
  end loop;
  r := public.srv_registrar_devolucao_mercadoria(p_usuario, p_empresa, p_venda, p_chave, v, 'devolução de teste', p_destino, p_rest, p_devolver);
  perform set_config('request.jwt.claim.sub', '', true);
  return r;
end $$;
create or replace function teste.nonce() returns text language sql as $$ select rtrim(translate(encode(extensions.gen_random_bytes(32),'base64'),'+/','-_'),'=') $$;
-- cabeçalhos que o servidor envia depois de conferir a assinatura do terminal
create or replace function teste.terminal(p_terminal uuid, p_sessao uuid, p_chave_op uuid) returns void language sql as $$
  select set_config('request.headers', jsonb_build_object('x-ultrapdv-operacao', p_chave_op::text||':'||teste.nonce(), 'x-ultrapdv-terminal', p_terminal::text||':'||p_sessao::text)::text, false) $$;
create or replace function teste.sem_terminal() returns void language sql as $$ select set_config('request.headers', '', false) $$;
create or replace function teste.criar_terminal(p_empresa uuid, p_id uuid, p_numero int, p_usuario uuid, p_sessao uuid, p_chave_op uuid) returns void language plpgsql as $$
declare k text := teste.nonce();
begin
  insert into public.terminais(id, empresa_id, numero, nome, status, dispositivo_id, criado_por, autorizado_por, autorizado_em, chave_id, chave_publica, chave_protecao, elo, pareado_por, pareado_em)
  values (p_id, p_empresa, p_numero, 'Terminal '||p_numero, 'ativo', gen_random_uuid(), p_usuario, p_usuario, now(), k, repeat('A', 120), 'tpm', teste.nonce(), p_usuario, now());
  insert into public.terminais_credenciais(terminal_id, sessao_id, empresa_id, usuario_id, chave_id, provado_em, expira_em, chave_operacao)
  values (p_id, p_sessao, p_empresa, p_usuario, k, now(), now() + interval '1 day', p_chave_op);
end $$;
-- desafio de abertura já aceito (o que o Connector e o servidor fazem antes de abrir o caixa)
create or replace function teste.terminal_abrir(p_terminal uuid, p_sessao uuid, p_chave_op uuid, p_usuario uuid) returns void language plpgsql as $$
declare d text := teste.nonce(); t record;
begin
  select * into t from public.terminais where id = p_terminal;
  insert into public.terminais_desafios(desafio, empresa_id, usuario_id, sessao_id, terminal_id, finalidade, alvo, origem, chave_id, expira_em, aceito_em, tef_estado)
  values (d, t.empresa_id, p_usuario, p_sessao, p_terminal, 'abrir', null, 'teste', t.chave_id, now() + interval '1 minute', now(), 'livre');
  perform set_config('request.headers', jsonb_build_object('x-ultrapdv-operacao', p_chave_op::text||':'||teste.nonce(), 'x-ultrapdv-terminal', p_terminal::text||':'||p_sessao::text||':'||d)::text, false);
end $$;
