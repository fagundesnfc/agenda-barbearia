-- =============================================================================
-- Testes da Fase 2: fechamento do atendimento, caixa, comissões e CRM.
-- Rodam após o seed e os testes da Fase 1. Cada bloco desfaz o que fez.
-- =============================================================================

\set ON_ERROR_STOP 1

create schema if not exists teste;
grant usage on schema teste to anon, authenticated;

create or replace function teste.ok(p_cond boolean, p_msg text) returns void
language plpgsql as $$
begin
  if not coalesce(p_cond, false) then
    raise exception 'FALHOU: %', p_msg;
  end if;
  raise notice 'ok - %', p_msg;
end $$;

create or replace function teste.uid(p_email text) returns uuid
language sql stable security definer as $$ select id from auth.users where email = p_email $$;

-- Um agendamento futuro (ainda aberto) de um profissional, com 1 serviço
create or replace function teste.aberto(p_prof uuid) returns uuid
language sql stable security definer as $$
  select a.id from public.agendamentos a
  where a.profissional_id = p_prof and a.status in ('agendado', 'confirmado')
    and (select count(*) from public.agendamento_itens i where i.agendamento_id = a.id) = 1
  order by lower(a.periodo) limit 1;
$$;

-- Lê como superusuário (ignora RLS) para conferir o que o trigger gravou
create or replace function teste.comissao(p_ag uuid) returns public.comissoes
language sql stable security definer as $$ select * from public.comissoes where agendamento_id = p_ag $$;
create or replace function teste.lancamento(p_ag uuid) returns public.lancamentos
language sql stable security definer as $$ select * from public.lancamentos where agendamento_id = p_ag $$;

grant execute on all functions in schema teste to anon, authenticated;

select set_config('teste.dono',  teste.uid('dono@demo.local')::text, false);
select set_config('teste.colab', teste.uid('colaborador@demo.local')::text, false);

-- IDs do seed
--   barbearia 0b0b…0001 · Rafael a1 (dono, 0%) · Bruno a2 (50%) · Diego a3 (45%, platinado 35%)

-- -----------------------------------------------------------------------------
-- 1. Seed: atendimentos passados já estão no caixa, com comissão
-- -----------------------------------------------------------------------------
select teste.ok(
  (select count(*) from public.agendamentos where status = 'concluido')
  = (select count(*) from public.comissoes),
  'todo atendimento concluído tem comissão');
select teste.ok(
  not exists (select 1 from public.agendamentos a
              where a.status = 'concluido'
                and not exists (select 1 from public.lancamentos l where l.agendamento_id = a.id)),
  'todo atendimento concluído entrou no caixa');
select teste.ok(
  not exists (select 1 from public.comissoes c join public.agendamentos a on a.id = c.agendamento_id
              where a.profissional_id = '0b0b0b0b-0000-4000-8000-0000000000a2'
                and c.valor_centavos <> round(c.base_centavos * 0.5)),
  'comissão do Bruno = 50% do valor');
select teste.ok(
  exists (select 1 from public.comissoes where pagamento_id is not null)
  and exists (select 1 from public.comissoes where pagamento_id is null and valor_centavos > 0),
  'seed tem comissões pagas e em aberto');

-- -----------------------------------------------------------------------------
-- 2. Dono fecha um atendimento: caixa + comissão; desconto; desfazer
-- -----------------------------------------------------------------------------
begin;
select set_config('request.jwt.claims',
  jsonb_build_object('sub', current_setting('teste.dono'), 'email', 'dono@demo.local', 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare
  v_ag uuid := teste.aberto('0b0b0b0b-0000-4000-8000-0000000000a2');
  v_total integer;
begin
  select valor_total_centavos into v_total from public.agendamentos where id = v_ag;

  update public.agendamentos set status = 'concluido', forma_pagamento = 'pix' where id = v_ag;
  perform teste.ok((teste.lancamento(v_ag)).valor_centavos = v_total
                   and (teste.lancamento(v_ag)).forma_pagamento = 'pix'
                   and (teste.lancamento(v_ag)).origem = 'atendimento',
                   'atendido sem valor informado entra no caixa pelo valor do agendamento');
  perform teste.ok((teste.comissao(v_ag)).valor_centavos = round(v_total * 0.5),
                   'comissão de 50% calculada');

  -- desconto: cobrou 20,00 a menos
  update public.agendamentos set valor_cobrado_centavos = v_total - 2000 where id = v_ag;
  perform teste.ok((teste.lancamento(v_ag)).valor_centavos = v_total - 2000, 'desconto atualiza o caixa');
  perform teste.ok((teste.comissao(v_ag)).valor_centavos = round((v_total - 2000) * 0.5),
                   'comissão é proporcional ao valor cobrado');

  -- cortesia: R$ 0 não entra no caixa, comissão zero
  update public.agendamentos set valor_cobrado_centavos = 0 where id = v_ag;
  perform teste.ok((teste.lancamento(v_ag)).id is null and (teste.comissao(v_ag)).valor_centavos = 0,
                   'cortesia não entra no caixa');

  -- desfazer
  update public.agendamentos set status = 'agendado' where id = v_ag;
  perform teste.ok((teste.lancamento(v_ag)).id is null and (teste.comissao(v_ag)).id is null,
                   'desfazer remove caixa e comissão');
  perform teste.ok((select valor_cobrado_centavos is null and forma_pagamento is null
                    from public.agendamentos where id = v_ag),
                   'desfazer limpa valor cobrado e forma');
end $$;
rollback;

-- -----------------------------------------------------------------------------
-- 3. Comissão por serviço sobrepõe a do profissional
-- -----------------------------------------------------------------------------
begin;
do $$
declare
  v_ag uuid := teste.aberto('0b0b0b0b-0000-4000-8000-0000000000a3');
  v_serv uuid;
  v_total integer;
begin
  select i.servico_id, a.valor_total_centavos into v_serv, v_total
  from public.agendamentos a join public.agendamento_itens i on i.agendamento_id = a.id where a.id = v_ag;

  update public.profissional_servicos set comissao_percentual = 20
  where profissional_id = '0b0b0b0b-0000-4000-8000-0000000000a3' and servico_id = v_serv;
  update public.agendamentos set status = 'concluido' where id = v_ag;
  perform teste.ok((teste.comissao(v_ag)).valor_centavos = round(v_total * 0.2),
                   '% do serviço (20%) vale no lugar do % do profissional (45%)');
end $$;
rollback;

-- -----------------------------------------------------------------------------
-- 4. Pagar comissões; pago bloqueia desfazer; estorno libera
-- -----------------------------------------------------------------------------
begin;
select set_config('request.jwt.claims',
  jsonb_build_object('sub', current_setting('teste.dono'), 'email', 'dono@demo.local', 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare
  v_ag uuid := teste.aberto('0b0b0b0b-0000-4000-8000-0000000000a2');
  v_data date;
  v_aberto integer;
  v_pag uuid;
begin
  update public.agendamentos set status = 'concluido', forma_pagamento = 'dinheiro' where id = v_ag;
  v_data := (teste.comissao(v_ag)).data;

  select sum(valor_centavos) into v_aberto from public.comissoes
  where profissional_id = '0b0b0b0b-0000-4000-8000-0000000000a2' and pagamento_id is null
    and data between v_data - 60 and v_data;

  v_pag := public.pagar_comissoes('0b0b0b0b-0000-4000-8000-000000000001',
                                  '0b0b0b0b-0000-4000-8000-0000000000a2', v_data - 60, v_data, 'pix');
  perform teste.ok(
    (select valor_centavos = v_aberto and tipo = 'saida' and origem = 'comissao'
     from public.lancamentos where id = v_pag),
    'pagamento lança saída com o total em aberto');
  perform teste.ok((teste.comissao(v_ag)).pagamento_id = v_pag, 'comissões marcadas como pagas');

  begin
    perform public.pagar_comissoes('0b0b0b0b-0000-4000-8000-000000000001',
                                   '0b0b0b0b-0000-4000-8000-0000000000a2', v_data - 60, v_data, 'pix');
    raise exception 'FALHOU: pagou duas vezes';
  exception when sqlstate 'P0001' then
    raise notice 'ok - não paga a mesma comissão duas vezes';
  end;

  begin
    update public.agendamentos set status = 'agendado' where id = v_ag;
    raise exception 'FALHOU: desfez atendimento com comissão paga';
  exception when sqlstate 'P0001' then
    raise notice 'ok - comissão paga impede desfazer o atendimento';
  end;

  -- mudar só a forma de pagamento continua permitido
  update public.agendamentos set forma_pagamento = 'credito' where id = v_ag;
  perform teste.ok((teste.lancamento(v_ag)).forma_pagamento = 'credito', 'forma de pagamento pode ser corrigida');

  -- estorno: apagar a saída "despaga" as comissões
  delete from public.lancamentos where id = v_pag;
  perform teste.ok((teste.comissao(v_ag)).pagamento_id is null, 'apagar o pagamento volta a comissão para em aberto');
  update public.agendamentos set status = 'agendado' where id = v_ag;
  perform teste.ok((teste.comissao(v_ag)).id is null, 'depois do estorno dá para desfazer');
end $$;
rollback;

-- -----------------------------------------------------------------------------
-- 5. Caixa: regras do dono
-- -----------------------------------------------------------------------------
begin;
select set_config('request.jwt.claims',
  jsonb_build_object('sub', current_setting('teste.dono'), 'email', 'dono@demo.local', 'role', 'authenticated')::text, true);
set local role authenticated;

insert into public.lancamentos (barbearia_id, tipo, categoria, descricao, valor_centavos, forma_pagamento, data)
values ('0b0b0b0b-0000-4000-8000-000000000001', 'saida', 'Produtos', 'Teste', 1000, 'pix', current_date);
select teste.ok(
  (select criado_por = current_setting('teste.dono')::uuid from public.lancamentos where descricao = 'Teste'),
  'dono lança despesa (criado_por automático)');

update public.lancamentos set valor_centavos = 1 where origem = 'atendimento';
select teste.ok(not exists (select 1 from public.lancamentos where origem = 'atendimento' and valor_centavos = 1),
  'dono não edita entrada de atendimento à mão');
delete from public.lancamentos where origem = 'atendimento';
select teste.ok(exists (select 1 from public.lancamentos where origem = 'atendimento'),
  'dono não apaga entrada de atendimento à mão');

do $$
begin
  insert into public.lancamentos (barbearia_id, tipo, origem, categoria, valor_centavos, data)
  values ('0b0b0b0b-0000-4000-8000-000000000001', 'saida', 'comissao', 'Comissões', 1000, current_date);
  raise exception 'FALHOU: dono forjou pagamento de comissão';
exception when insufficient_privilege then
  raise notice 'ok - pagamento de comissão só pela função';
end $$;

do $$
begin
  update public.comissoes set valor_centavos = 999999;
  raise exception 'FALHOU: dono alterou comissão direto';
exception when insufficient_privilege then
  raise notice 'ok - comissão não é alterada direto';
end $$;
rollback;

-- -----------------------------------------------------------------------------
-- 6. Colaborador (Bruno): sem caixa, só as próprias comissões
-- -----------------------------------------------------------------------------
begin;
select set_config('request.jwt.claims',
  jsonb_build_object('sub', current_setting('teste.colab'), 'email', 'colaborador@demo.local', 'role', 'authenticated')::text, true);
set local role authenticated;

select teste.ok((select count(*) from public.lancamentos) = 0, 'colaborador não vê o caixa');
select teste.ok(
  (select count(*) from public.comissoes) > 0
  and not exists (select 1 from public.comissoes where profissional_id <> '0b0b0b0b-0000-4000-8000-0000000000a2'),
  'colaborador vê só as próprias comissões');

do $$
begin
  insert into public.lancamentos (barbearia_id, tipo, categoria, valor_centavos, data)
  values ('0b0b0b0b-0000-4000-8000-000000000001', 'entrada', 'Teste', 1000, current_date);
  raise exception 'FALHOU: colaborador lançou no caixa';
exception when insufficient_privilege then
  raise notice 'ok - colaborador não lança no caixa';
end $$;

do $$
begin
  perform public.pagar_comissoes('0b0b0b0b-0000-4000-8000-000000000001',
                                 '0b0b0b0b-0000-4000-8000-0000000000a2', current_date - 90, current_date);
  raise exception 'FALHOU: colaborador pagou comissão';
exception when insufficient_privilege then
  raise notice 'ok - colaborador não paga comissão';
end $$;

-- fecha o próprio atendimento: o caixa recebe mesmo sem ele ver
do $$
declare
  v_ag uuid := teste.aberto('0b0b0b0b-0000-4000-8000-0000000000a2');
begin
  update public.agendamentos set status = 'concluido', forma_pagamento = 'debito' where id = v_ag;
  perform teste.ok((teste.lancamento(v_ag)).id is not null, 'colaborador fecha atendimento e o caixa registra');
end $$;

select teste.ok(
  not exists (
    select 1 from public.clientes_resumo('0b0b0b0b-0000-4000-8000-000000000001') r
    where not exists (select 1 from public.agendamentos a where a.cliente_id = r.id)),
  'CRM do colaborador só traz clientes dele');
rollback;

-- -----------------------------------------------------------------------------
-- 7. Outra barbearia e anônimo não enxergam nada
-- -----------------------------------------------------------------------------
begin;
insert into auth.users (id, email) values ('99999999-0000-4000-8000-000000000097', 'outro2@demo.local');
select set_config('request.jwt.claims',
  '{"sub":"99999999-0000-4000-8000-000000000097","email":"outro2@demo.local","role":"authenticated"}', true);
set local role authenticated;
select public.criar_barbearia('Barbearia Dois', 'barbearia-dois', true, 'Dois');
select teste.ok((select count(*) from public.lancamentos) = 0, 'outro dono não vê o caixa da Navalha');
select teste.ok((select count(*) from public.comissoes) = 0, 'outro dono não vê comissões da Navalha');
select teste.ok((select count(*) from public.clientes_resumo('0b0b0b0b-0000-4000-8000-000000000001')) = 0,
  'outro dono não vê o CRM da Navalha');
do $$
begin
  perform public.pagar_comissoes('0b0b0b0b-0000-4000-8000-000000000001',
                                 '0b0b0b0b-0000-4000-8000-0000000000a2', current_date - 90, current_date);
  raise exception 'FALHOU: outro dono pagou comissão alheia';
exception when insufficient_privilege then
  raise notice 'ok - outro dono não paga comissão alheia';
end $$;
rollback;

begin;
set local role anon;
do $$
begin
  perform 1 from public.lancamentos limit 1;
  raise exception 'FALHOU: anônimo leu o caixa';
exception when insufficient_privilege then
  raise notice 'ok - anônimo não lê o caixa';
end $$;
do $$
begin
  perform 1 from public.comissoes limit 1;
  raise exception 'FALHOU: anônimo leu comissões';
exception when insufficient_privilege then
  raise notice 'ok - anônimo não lê comissões';
end $$;
do $$
begin
  perform public.clientes_resumo('0b0b0b0b-0000-4000-8000-000000000001');
  raise exception 'FALHOU: anônimo chamou o CRM';
exception when insufficient_privilege then
  raise notice 'ok - anônimo não chama o CRM';
end $$;
rollback;

-- -----------------------------------------------------------------------------
-- 8. CRM do dono
-- -----------------------------------------------------------------------------
begin;
select set_config('request.jwt.claims',
  jsonb_build_object('sub', current_setting('teste.dono'), 'email', 'dono@demo.local', 'role', 'authenticated')::text, true);
set local role authenticated;
select teste.ok((select count(*) from public.clientes_resumo('0b0b0b0b-0000-4000-8000-000000000001')) = 40,
  'dono vê os 40 clientes no CRM');
select teste.ok(
  (select sum(total_gasto_centavos) from public.clientes_resumo('0b0b0b0b-0000-4000-8000-000000000001'))
  = (select sum(valor_centavos) from public.lancamentos where origem = 'atendimento'),
  'total gasto dos clientes bate com o caixa de atendimentos');
select teste.ok(
  (select count(*) from public.historico_cliente(
     (select id from public.clientes_resumo('0b0b0b0b-0000-4000-8000-000000000001') where visitas > 0 limit 1))) > 0,
  'histórico do cliente');
update public.clientes set data_nascimento = '1990-05-20'
where id = (select id from public.clientes order by nome limit 1);
select teste.ok(exists (select 1 from public.clientes where data_nascimento = '1990-05-20'),
  'dono salva a data de nascimento');
rollback;

drop schema teste cascade;
\echo 'Todos os testes da Fase 2 passaram.'
