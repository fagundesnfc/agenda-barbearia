-- =============================================================================
-- Testes da Fase 1: isolamento (RLS), agendamento público e anti-duplicidade.
-- Rodam após o seed. Cada bloco desfaz o que fez (rollback).
-- Uma falha interrompe o script com a mensagem do assert.
-- =============================================================================

\set ON_ERROR_STOP 1

-- Utilitários de teste (criados como superusuário, usados por todos os papéis)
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

-- Primeiro dia útil à frente (amanhã ou depois) em que Rafael trabalha
create or replace function teste.proximo_dia_util() returns date
language sql stable as $$
  select d::date
  from generate_series((now() at time zone 'America/Sao_Paulo')::date + 1,
                       (now() at time zone 'America/Sao_Paulo')::date + 8, interval '1 day') d
  where extract(dow from d) between 1 and 5
    and to_char(d, 'MM-DD') <> '12-25'
  order by 1 limit 1;
$$;

grant execute on all functions in schema teste to anon, authenticated;

-- IDs úteis
create or replace function teste.uid(p_email text) returns uuid
language sql stable security definer as $$ select id from auth.users where email = p_email $$;

-- -----------------------------------------------------------------------------
-- 1. Normalização de WhatsApp
-- -----------------------------------------------------------------------------
select teste.ok(app.normalizar_whatsapp('(11) 98765-4321') = '+5511987654321', 'whatsapp com máscara vira E.164');
select teste.ok(app.normalizar_whatsapp('+55 21 3333-4444') = '+552133334444', 'fixo com DDI');
do $$
begin
  perform app.normalizar_whatsapp('123');
  raise exception 'FALHOU: aceitou número curto';
exception when sqlstate '22023' then
  raise notice 'ok - rejeita número inválido';
end $$;

-- -----------------------------------------------------------------------------
-- 2. Anônimo: só RPCs e ocupacao_publica
-- -----------------------------------------------------------------------------
begin;
set local role anon;

do $$
begin
  perform 1 from public.clientes limit 1;
  raise exception 'FALHOU: anon leu clientes';
exception when insufficient_privilege then
  raise notice 'ok - anon não lê clientes';
end $$;

do $$
begin
  perform 1 from public.agendamentos limit 1;
  raise exception 'FALHOU: anon leu agendamentos';
exception when insufficient_privilege then
  raise notice 'ok - anon não lê agendamentos';
end $$;

select teste.ok(
  jsonb_array_length(public.barbearia_publica('navalha-de-ouro') -> 'servicos') = 8,
  'vitrine pública lista os 8 serviços');
select teste.ok(
  jsonb_array_length(public.barbearia_publica('navalha-de-ouro') -> 'profissionais') = 3,
  'vitrine pública lista os 3 profissionais');
select teste.ok(public.barbearia_publica('nao-existe') is null, 'slug inexistente retorna null');
select teste.ok(
  (select count(*) from public.ocupacao_publica) > 0,
  'anon lê ocupacao_publica (sem dados pessoais)');
select teste.ok(
  (select count(*) from public.dias_com_horario('navalha-de-ouro', array['0b0b0b0b-0000-4000-8000-0000000000b1'::uuid])) > 5,
  'há vários dias com horário livre');

-- Platinado (120 min) só o Diego faz
select teste.ok(
  not exists (
    select 1 from public.horarios_livres('navalha-de-ouro',
      array['0b0b0b0b-0000-4000-8000-0000000000b8'::uuid], teste.proximo_dia_util())
    where profissional_id <> '0b0b0b0b-0000-4000-8000-0000000000a3'),
  'platinado só aparece para o Diego');

-- Horários respeitam o almoço do Rafael (12h–13h) e o fim do expediente
select teste.ok(
  not exists (
    select 1 from public.horarios_livres('navalha-de-ouro',
      array['0b0b0b0b-0000-4000-8000-0000000000b1'::uuid], teste.proximo_dia_util(),
      '0b0b0b0b-0000-4000-8000-0000000000a1')
    where (inicio at time zone 'America/Sao_Paulo')::time > time '11:30'
      and (inicio at time zone 'America/Sao_Paulo')::time < time '13:00'),
  'nenhum horário de 30 min invade o almoço (12h–13h)');
select teste.ok(
  not exists (
    select 1 from public.horarios_livres('navalha-de-ouro',
      array['0b0b0b0b-0000-4000-8000-0000000000b1'::uuid], teste.proximo_dia_util(),
      '0b0b0b0b-0000-4000-8000-0000000000a1')
    where (inicio at time zone 'America/Sao_Paulo')::time > time '18:30'),
  'último horário de 30 min começa até 18h30');

-- Fluxo completo de agendamento público
do $$
declare
  v_inicio timestamptz;
  v_res jsonb;
  v_token uuid;
begin
  select inicio into v_inicio
  from public.horarios_livres('navalha-de-ouro', array['0b0b0b0b-0000-4000-8000-0000000000b3'::uuid],
                              teste.proximo_dia_util(), '0b0b0b0b-0000-4000-8000-0000000000a1')
  limit 1;
  perform teste.ok(v_inicio is not null, 'existe horário livre para Corte + Barba com Rafael');

  v_res := public.criar_agendamento_publico('navalha-de-ouro',
    array['0b0b0b0b-0000-4000-8000-0000000000b3'::uuid], v_inicio,
    'Cliente Teste', '(11) 91234-5678', '0b0b0b0b-0000-4000-8000-0000000000a1');
  v_token := (v_res ->> 'token')::uuid;
  perform teste.ok(v_token is not null, 'agendamento público criado');
  perform teste.ok((v_res ->> 'valor_total_centavos')::int = 7000, 'preço congelado = R$ 70,00');
  perform teste.ok(
    (public.agendamento_publico(v_token) ->> 'status') = 'agendado', 'consulta pelo token funciona');

  -- O horário some da lista
  perform teste.ok(not exists (
    select 1 from public.horarios_livres('navalha-de-ouro', array['0b0b0b0b-0000-4000-8000-0000000000b1'::uuid],
                                         teste.proximo_dia_util(), '0b0b0b0b-0000-4000-8000-0000000000a1')
    where inicio = v_inicio), 'horário ocupado deixa de aparecer');

  -- Segundo cliente no mesmo horário/profissional é recusado
  begin
    perform public.criar_agendamento_publico('navalha-de-ouro',
      array['0b0b0b0b-0000-4000-8000-0000000000b1'::uuid], v_inicio,
      'Outro Cliente', '11 95555-0000', '0b0b0b0b-0000-4000-8000-0000000000a1');
    raise exception 'FALHOU: permitiu agendamento duplo';
  exception when sqlstate 'P0001' then
    raise notice 'ok - agendamento duplo recusado (%)', sqlerrm;
  end;

  -- "Sem preferência" no mesmo horário vai para outro profissional livre (ou é recusado)
  begin
    v_res := public.criar_agendamento_publico('navalha-de-ouro',
      array['0b0b0b0b-0000-4000-8000-0000000000b1'::uuid], v_inicio, 'Outro Cliente', '11 95555-0000');
    perform teste.ok((v_res ->> 'profissional_id')::uuid <> '0b0b0b0b-0000-4000-8000-0000000000a1',
      '"sem preferência" escolhe um profissional livre');
  exception when sqlstate 'P0001' then
    raise notice 'ok - sem profissional livre nesse horário';
  end;

  perform teste.ok(
    (public.confirmar_agendamento_publico(v_token) ->> 'status') = 'confirmado', 'cliente confirma pelo link');
  perform teste.ok(
    (public.cancelar_agendamento_publico(v_token) ->> 'status') = 'cancelado', 'cliente cancela pelo link');
  perform teste.ok(exists (
    select 1 from public.horarios_livres('navalha-de-ouro', array['0b0b0b0b-0000-4000-8000-0000000000b3'::uuid],
                                         teste.proximo_dia_util(), '0b0b0b0b-0000-4000-8000-0000000000a1')
    where inicio = v_inicio), 'horário cancelado volta a ficar livre');
end $$;

-- Horário fora da grade (ex.: 03:00) é recusado
do $$
begin
  perform public.criar_agendamento_publico('navalha-de-ouro',
    array['0b0b0b0b-0000-4000-8000-0000000000b1'::uuid],
    (teste.proximo_dia_util() + time '03:00') at time zone 'America/Sao_Paulo',
    'Madrugador', '11 94444-0000');
  raise exception 'FALHOU: aceitou horário fora do expediente';
exception when sqlstate 'P0001' then
  raise notice 'ok - horário fora do expediente recusado';
end $$;

-- Limite de agendamentos futuros por cliente
do $$
declare
  v_slots timestamptz[];
  i int;
begin
  select array_agg(inicio order by inicio) into v_slots
  from public.horarios_livres('navalha-de-ouro', array['0b0b0b0b-0000-4000-8000-0000000000b4'::uuid],
                              teste.proximo_dia_util() + 1);
  for i in 1..3 loop
    perform public.criar_agendamento_publico('navalha-de-ouro',
      array['0b0b0b0b-0000-4000-8000-0000000000b4'::uuid], v_slots[i * 8], 'Ansioso', '11 93333-0000');
  end loop;
  begin
    perform public.criar_agendamento_publico('navalha-de-ouro',
      array['0b0b0b0b-0000-4000-8000-0000000000b4'::uuid], v_slots[40], 'Ansioso', '11 93333-0000');
    raise exception 'FALHOU: passou do limite de agendamentos futuros';
  exception when sqlstate 'P0001' then
    raise notice 'ok - limite de 3 agendamentos futuros por cliente';
  end;
end $$;
rollback;

-- -----------------------------------------------------------------------------
-- 3. Garantia no banco: sobreposição direta também é bloqueada
-- -----------------------------------------------------------------------------
begin;
do $$
declare
  v_ag public.agendamentos;
begin
  select * into v_ag from public.agendamentos where status = 'concluido' limit 1;
  insert into public.agendamentos (barbearia_id, cliente_id, profissional_id, periodo)
  values (v_ag.barbearia_id, v_ag.cliente_id, v_ag.profissional_id,
          tstzrange(lower(v_ag.periodo) + interval '10 minutes', upper(v_ag.periodo) + interval '10 minutes'));
  raise exception 'FALHOU: exclusion constraint não barrou';
exception when exclusion_violation then
  raise notice 'ok - exclusion constraint impede sobreposição';
end $$;
rollback;

-- -----------------------------------------------------------------------------
-- 4. Colaborador (Bruno): só a própria agenda
-- -----------------------------------------------------------------------------
select set_config('teste.colab', teste.uid('colaborador@demo.local')::text, false);
select set_config('teste.dono', teste.uid('dono@demo.local')::text, false);
select teste.ok(current_setting('teste.colab') <> '' and current_setting('teste.dono') <> '', 'usuários demo existem');

begin;
select set_config('request.jwt.claims',
  jsonb_build_object('sub', current_setting('teste.colab'), 'email', 'colaborador@demo.local', 'role', 'authenticated')::text, true);
set local role authenticated;

select teste.ok(
  (select count(*) from public.agendamentos) > 0
  and not exists (select 1 from public.agendamentos where profissional_id <> '0b0b0b0b-0000-4000-8000-0000000000a2'),
  'colaborador vê só agendamentos do Bruno');
select teste.ok(
  not exists (select 1 from public.agenda_periodo('0b0b0b0b-0000-4000-8000-000000000001', current_date - 30, current_date + 30)
              where profissional_id <> '0b0b0b0b-0000-4000-8000-0000000000a2'),
  'agenda_periodo do colaborador só traz o Bruno');
select teste.ok(
  not exists (
    select 1 from public.clientes c
    where not exists (select 1 from public.agendamentos a where a.cliente_id = c.id)),
  'colaborador só vê clientes que atendeu/atenderá');
select teste.ok((select count(*) from public.profissionais) = 3, 'colaborador vê a lista de profissionais');

-- não altera cadastros
update public.servicos set preco_centavos = 1 where barbearia_id = '0b0b0b0b-0000-4000-8000-000000000001';
select teste.ok(
  (select min(preco_centavos) from public.servicos) > 1, 'colaborador não altera preços');

-- não insere agendamento direto
do $$
begin
  insert into public.agendamentos (barbearia_id, cliente_id, profissional_id, periodo)
  values ('0b0b0b0b-0000-4000-8000-000000000001', gen_random_uuid(), '0b0b0b0b-0000-4000-8000-0000000000a2',
          tstzrange(now(), now() + interval '1 hour'));
  raise exception 'FALHOU: colaborador inseriu agendamento direto';
exception when insufficient_privilege then
  raise notice 'ok - insert direto em agendamentos bloqueado';
end $$;

-- balcão: pode para si, não para o Rafael
do $$
declare v_id uuid;
begin
  v_id := public.agendar_balcao('0b0b0b0b-0000-4000-8000-000000000001', '0b0b0b0b-0000-4000-8000-0000000000a2',
    array['0b0b0b0b-0000-4000-8000-0000000000b2'::uuid],
    (current_date + 200 + time '10:00') at time zone 'America/Sao_Paulo', 'Encaixe', '11 92222-1111');
  perform teste.ok(v_id is not null, 'colaborador agenda encaixe para si');
  begin
    perform public.agendar_balcao('0b0b0b0b-0000-4000-8000-000000000001', '0b0b0b0b-0000-4000-8000-0000000000a1',
      array['0b0b0b0b-0000-4000-8000-0000000000b2'::uuid],
      (current_date + 200 + time '10:00') at time zone 'America/Sao_Paulo', 'Encaixe', '11 92222-1111');
    raise exception 'FALHOU: colaborador agendou para outro profissional';
  exception when insufficient_privilege then
    raise notice 'ok - colaborador não agenda para outro profissional';
  end;
end $$;

-- muda status da própria agenda, mas não "transfere" para outro profissional
do $$
declare v_id uuid; v_n int;
begin
  select id into v_id from public.agendamentos where status = 'agendado' limit 1;
  update public.agendamentos set status = 'confirmado' where id = v_id;
  perform teste.ok((select status from public.agendamentos where id = v_id) = 'confirmado', 'colaborador confirma atendimento próprio');
  begin
    update public.agendamentos set profissional_id = '0b0b0b0b-0000-4000-8000-0000000000a1' where id = v_id;
    raise exception 'FALHOU: colaborador transferiu agendamento';
  exception when insufficient_privilege then
    raise notice 'ok - colaborador não transfere agendamento para outro';
  end;
end $$;

do $$
begin
  perform 1 from public.convites;
  perform teste.ok((select count(*) from public.convites) = 0, 'colaborador não vê convites');
end $$;
rollback;

-- -----------------------------------------------------------------------------
-- 5. Dono: vê e gerencia tudo da barbearia
-- -----------------------------------------------------------------------------
begin;
select set_config('request.jwt.claims',
  jsonb_build_object('sub', current_setting('teste.dono'), 'email', 'dono@demo.local', 'role', 'authenticated')::text, true);
set local role authenticated;

select teste.ok(
  (select count(distinct profissional_id) from public.agendamentos) = 3, 'dono vê agendamentos de todos');
select teste.ok((select count(*) from public.clientes) = 40, 'dono vê todos os 40 clientes');
update public.servicos set preco_centavos = 5000 where id = '0b0b0b0b-0000-4000-8000-0000000000b1';
select teste.ok(
  (select preco_centavos from public.servicos where id = '0b0b0b0b-0000-4000-8000-0000000000b1') = 5000,
  'dono altera preço');
select public.salvar_horarios_profissional('0b0b0b0b-0000-4000-8000-0000000000a2',
  '[{"dia_semana":2,"inicio":"10:00","fim":"18:00"}]');
select teste.ok(
  (select count(*) from public.horarios_trabalho where profissional_id = '0b0b0b0b-0000-4000-8000-0000000000a2') = 1,
  'dono redefine horários do profissional');

do $$
begin
  delete from public.membros where papel = 'dono';
  perform teste.ok(
    (select count(*) from public.membros where papel = 'dono') = 1, 'dono não remove a si mesmo');
end $$;
rollback;

-- -----------------------------------------------------------------------------
-- 6. Outra barbearia: isolamento total entre tenants
-- -----------------------------------------------------------------------------
begin;
insert into auth.users (id, email) values ('99999999-0000-4000-8000-000000000099', 'outro@demo.local');
select set_config('request.jwt.claims',
  '{"sub":"99999999-0000-4000-8000-000000000099","email":"outro@demo.local","role":"authenticated"}', true);
set local role authenticated;

select teste.ok(public.slug_disponivel('barbearia-do-ze'), 'slug livre');
select teste.ok(not public.slug_disponivel('navalha-de-ouro'), 'slug em uso');
select teste.ok(not public.slug_disponivel('Com Espaço'), 'slug inválido');

select public.criar_barbearia('Barbearia do Zé', 'barbearia-do-ze', true, 'Zé');
select teste.ok((select count(*) from public.barbearias) = 1, 'novo dono só vê a própria barbearia');
select teste.ok((select count(*) from public.agendamentos) = 0, 'novo dono não vê agendamentos de outra barbearia');
select teste.ok((select count(*) from public.clientes) = 0, 'novo dono não vê clientes de outra barbearia');
select teste.ok((select count(*) from public.horarios_trabalho) = 12, 'horário padrão criado (6 dias × 2 faixas)');
select teste.ok(
  (select count(*) from public.agenda_periodo('0b0b0b0b-0000-4000-8000-000000000001', current_date - 90, current_date + 30)) = 0,
  'agenda_periodo de outra barbearia volta vazia');

update public.barbearias set nome = 'Hackeada' where slug = 'navalha-de-ouro';
do $$
begin
  perform public.agendar_balcao('0b0b0b0b-0000-4000-8000-000000000001', '0b0b0b0b-0000-4000-8000-0000000000a1',
    array['0b0b0b0b-0000-4000-8000-0000000000b1'::uuid], now() + interval '300 days', 'X', '11 90000-0000');
  raise exception 'FALHOU: agendou em barbearia alheia';
exception when insufficient_privilege then
  raise notice 'ok - não agenda em barbearia alheia';
end $$;
reset role;
select teste.ok(
  (select nome from public.barbearias where slug = 'navalha-de-ouro') = 'Barbearia Navalha de Ouro',
  'não altera barbearia alheia');
rollback;

-- -----------------------------------------------------------------------------
-- 7. Convites
-- -----------------------------------------------------------------------------
begin;
insert into auth.users (id, email) values ('99999999-0000-4000-8000-000000000098', 'novo@demo.local');
insert into public.convites (barbearia_id, email, papel, profissional_id, token)
values ('0b0b0b0b-0000-4000-8000-000000000001', 'Novo@Demo.local', 'colaborador',
        '0b0b0b0b-0000-4000-8000-0000000000a3', '77777777-0000-4000-8000-000000000077');

select set_config('request.jwt.claims',
  '{"sub":"99999999-0000-4000-8000-000000000098","email":"novo@demo.local","role":"authenticated"}', true);
set local role authenticated;
select teste.ok((public.convite_info('77777777-0000-4000-8000-000000000077') ->> 'valido')::boolean, 'convite válido');
select public.aceitar_convite('77777777-0000-4000-8000-000000000077');
select teste.ok(
  (select count(*) from public.agendamentos) > 0
  and not exists (select 1 from public.agendamentos where profissional_id <> '0b0b0b0b-0000-4000-8000-0000000000a3'),
  'convidado vira colaborador do Diego e vê só a agenda dele');
rollback;

drop schema teste cascade;
\echo 'Todos os testes da Fase 1 passaram.'
