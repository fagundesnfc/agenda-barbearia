-- =============================================================================
-- Testes da assinatura (Asaas) e da indicação. Cada bloco desfaz o que fez.
-- Os eventos simulam o JSON que o Asaas manda no webhook.
-- =============================================================================

\set ON_ERROR_STOP 1

create schema if not exists teste;
grant usage on schema teste to anon, authenticated, service_role;

create or replace function teste.ok(p_cond boolean, p_msg text) returns void
language plpgsql as $$
begin
  if not coalesce(p_cond, false) then
    raise exception 'FALHOU: %', p_msg;
  end if;
  raise notice 'ok - %', p_msg;
end $$;

create or replace function teste.evento(p_id text, p_evento text, p_pay text, p_sub text, p_valor numeric, p_venc date)
returns jsonb language sql as $$
  select jsonb_build_object(
    'id', p_id, 'event', p_evento,
    'payment', jsonb_build_object('id', p_pay, 'subscription', p_sub, 'value', p_valor,
                                  'dueDate', p_venc, 'status', 'RECEIVED',
                                  'invoiceUrl', 'https://www.asaas.com/i/' || p_pay));
$$;

grant execute on all functions in schema teste to anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 1. Barbearia nova nasce pendente com prazo; a do seed é isenta
-- -----------------------------------------------------------------------------
select teste.ok(
  (select status = 'isenta' from public.assinaturas where barbearia_id = '0b0b0b0b-0000-4000-8000-000000000001'),
  'barbearia de demonstração é isenta');

begin;
insert into auth.users (id, email) values
  ('99999999-0000-4000-8000-0000000000a1', 'indicador@demo.local'),
  ('99999999-0000-4000-8000-0000000000a2', 'indicada@demo.local');

select set_config('request.jwt.claims',
  '{"sub":"99999999-0000-4000-8000-0000000000a1","email":"indicador@demo.local","role":"authenticated"}', true);
set local role authenticated;
select set_config('teste.b1', public.criar_barbearia('Barbearia Um', 'barbearia-um', true, 'Um')::text, true);
select teste.ok(
  (select status = 'pendente' and acesso_ate between now() + interval '6 days' and now() + interval '8 days'
   from public.assinaturas where barbearia_id = current_setting('teste.b1')::uuid),
  'barbearia nova: pendente, 7 dias para pagar');
select teste.ok((select count(*) from public.assinaturas) = 1, 'dono vê só a própria assinatura');

do $$
begin
  update public.assinaturas set status = 'isenta';
  raise exception 'FALHOU: dono se isentou sozinho';
exception when insufficient_privilege then
  raise notice 'ok - dono não altera a própria assinatura';
end $$;

do $$
begin
  perform public.asaas_processar_evento('{}'::jsonb);
  raise exception 'FALHOU: usuário chamou o processamento do webhook';
exception when insufficient_privilege then
  raise notice 'ok - só o servidor processa eventos do Asaas';
end $$;

select set_config('request.jwt.claims',
  '{"sub":"99999999-0000-4000-8000-0000000000a2","email":"indicada@demo.local","role":"authenticated"}', true);
select set_config('teste.b2', public.criar_barbearia('Barbearia Dois', 'barbearia-dois-x', true, 'Dois')::text, true);
reset role;

-- -----------------------------------------------------------------------------
-- 2. Fluxo completo como o servidor (service_role)
-- -----------------------------------------------------------------------------
set local role service_role;

-- indicador: paga o 1º mês (cobrança avulsa) → pede a criação da mensalidade
select public.asaas_vincular(current_setting('teste.b1')::uuid, 'cus_1', null, 'pay_1');
select set_config('teste.r', public.asaas_processar_evento(
  teste.evento('evt_1', 'PAYMENT_RECEIVED', 'pay_1', null, 9.90, current_date))::text, true);
select teste.ok(
  (current_setting('teste.r')::jsonb -> 'criar_assinatura' ->> 'customer') = 'cus_1'
  and (current_setting('teste.r')::jsonb -> 'criar_assinatura' ->> 'proximo_vencimento')::date
      = (current_date + interval '1 month')::date,
  '1º mês pago: pede a mensalidade vencendo 1 mês depois');
select public.asaas_vincular(current_setting('teste.b1')::uuid, null, 'sub_1');

-- indicada usa o código do indicador (minúsculo)
select public.asaas_vincular(current_setting('teste.b2')::uuid, 'cus_2', null, 'pay_2',
  lower((select codigo_indicacao from public.assinaturas where barbearia_id = current_setting('teste.b1')::uuid)));
select teste.ok(
  (select indicada_por = current_setting('teste.b1')::uuid from public.assinaturas
   where barbearia_id = current_setting('teste.b2')::uuid),
  'código de indicação (sem diferenciar maiúsculas) liga as barbearias');

-- vencida e atrasada
update public.assinaturas set acesso_ate = now() - interval '1 day' where barbearia_id = current_setting('teste.b2')::uuid;
select public.asaas_processar_evento(teste.evento('evt_2', 'PAYMENT_OVERDUE', 'pay_2', null, 9.90, current_date - 2));
select teste.ok(
  (select status = 'atrasada' and acesso_ate < now() from public.assinaturas where barbearia_id = current_setting('teste.b2')::uuid),
  'cobrança vencida: atrasada e bloqueada');

-- indicada paga o 1º mês (entrada): libera e pede mensalidade, mas ainda NÃO premia
select set_config('teste.antes', (select acesso_ate::text from public.assinaturas where barbearia_id = current_setting('teste.b1')::uuid), true);
select set_config('teste.r', public.asaas_processar_evento(
  teste.evento('evt_3', 'PAYMENT_RECEIVED', 'pay_2', null, 9.90, current_date - 2))::text, true);
select teste.ok(
  (select status = 'ativa' and acesso_ate > now() + interval '25 days'
   from public.assinaturas where barbearia_id = current_setting('teste.b2')::uuid),
  'pagamento libera o painel por 1 mês');
select teste.ok(current_setting('teste.r')::jsonb -> 'criar_assinatura' ->> 'customer' = 'cus_2',
  'indicada também ganha a mensalidade');
select teste.ok(current_setting('teste.r')::jsonb ->> 'ganhou_mes_gratis' is null
  and (select meses_gratis_ganhos = 0 and acesso_ate = current_setting('teste.antes')::timestamptz
       from public.assinaturas where barbearia_id = current_setting('teste.b1')::uuid),
  'pagar só a entrada de R$ 9,90 não dá mês grátis ao indicador');
select public.asaas_vincular(current_setting('teste.b2')::uuid, null, 'sub_2');

-- reenvio do mesmo evento e cartão (CONFIRMED depois RECEIVED) não duplicam
select teste.ok(public.asaas_processar_evento(
  teste.evento('evt_3', 'PAYMENT_RECEIVED', 'pay_2', null, 9.90, current_date - 2)) ->> 'resultado' = 'duplicado',
  'evento repetido é ignorado');
select set_config('teste.r', public.asaas_processar_evento(
  teste.evento('evt_4', 'PAYMENT_CONFIRMED', 'pay_2', null, 9.90, current_date - 2))::text, true);
select teste.ok(current_setting('teste.r')::jsonb ->> 'resultado' = 'pagamento já registrado',
  'pagamento por cartão (CONFIRMED + RECEIVED) conta uma vez só');

-- 1ª mensalidade (preço cheio): agora sim premia o indicador
select set_config('teste.r', public.asaas_processar_evento(
  teste.evento('evt_5', 'PAYMENT_RECEIVED', 'pay_3', 'sub_2', 49.90, current_date + 28))::text, true);
select teste.ok(current_setting('teste.r')::jsonb ? 'criar_assinatura' = false
  and (select acesso_ate > now() + interval '55 days' from public.assinaturas where barbearia_id = current_setting('teste.b2')::uuid),
  'mensalidade paga estende o acesso sem criar outra assinatura');
select teste.ok(current_setting('teste.r')::jsonb ->> 'ganhou_mes_gratis' = 'sub_1',
  '1ª mensalidade da indicada: indicador pula 1 cobrança no Asaas');
select teste.ok(
  (select acesso_ate > current_setting('teste.antes')::timestamptz + interval '27 days' and meses_gratis_ganhos = 1
   from public.assinaturas where barbearia_id = current_setting('teste.b1')::uuid),
  'indicador ganha +1 mês de acesso');

-- 2ª mensalidade não premia de novo
select set_config('teste.r', public.asaas_processar_evento(
  teste.evento('evt_5b', 'PAYMENT_RECEIVED', 'pay_3b', 'sub_2', 49.90, current_date + 58))::text, true);
select teste.ok(current_setting('teste.r')::jsonb ? 'ganhou_mes_gratis' = false
  and (select meses_gratis_ganhos = 1 from public.assinaturas where barbearia_id = current_setting('teste.b1')::uuid),
  'a mesma indicada não premia duas vezes');
select teste.ok((select count(*) = 3 from public.pagamentos_assinatura where barbearia_id = current_setting('teste.b2')::uuid),
  'histórico de cobranças guardado');

-- cancelamento
select public.asaas_processar_evento('{"id":"evt_6","event":"SUBSCRIPTION_DELETED","subscription":{"id":"sub_2"}}');
select teste.ok((select status = 'cancelada' from public.assinaturas where barbearia_id = current_setting('teste.b2')::uuid),
  'assinatura apagada no Asaas fica cancelada');

-- cobrança que não é nossa
select teste.ok(public.asaas_processar_evento(
  teste.evento('evt_7', 'PAYMENT_RECEIVED', 'pay_x', 'sub_nao_existe', 9.90, current_date)) ->> 'resultado' = 'cobrança desconhecida',
  'cobrança de outra assinatura é ignorada');
reset role;

-- mês grátis ganho antes de ter mensalidade é descontado na criação dela
savepoint s3;
insert into auth.users (id, email) values ('99999999-0000-4000-8000-0000000000a3', 'tres@demo.local'),
                                          ('99999999-0000-4000-8000-0000000000a4', 'quatro@demo.local');
select set_config('request.jwt.claims', '{"sub":"99999999-0000-4000-8000-0000000000a3","role":"authenticated"}', true);
set local role authenticated;
select set_config('teste.b3', public.criar_barbearia('Barbearia Três', 'barbearia-tres', true, 'Tres')::text, true);
select set_config('request.jwt.claims', '{"sub":"99999999-0000-4000-8000-0000000000a4","role":"authenticated"}', true);
select set_config('teste.b4', public.criar_barbearia('Barbearia Quatro', 'barbearia-quatro', true, 'Quatro')::text, true);
reset role;
set local role service_role;
select public.asaas_vincular(current_setting('teste.b4')::uuid, 'cus_4', null, 'pay_4',
  (select codigo_indicacao from public.assinaturas where barbearia_id = current_setting('teste.b3')::uuid));
select public.asaas_processar_evento(teste.evento('evt_8', 'PAYMENT_RECEIVED', 'pay_4', null, 9.90, current_date));
select public.asaas_vincular(current_setting('teste.b4')::uuid, null, 'sub_4');
select set_config('teste.r', public.asaas_processar_evento(
  teste.evento('evt_8b', 'PAYMENT_RECEIVED', 'pay_7', 'sub_4', 49.90, current_date + 30))::text, true);
select teste.ok(current_setting('teste.r')::jsonb ->> 'ganhou_mes_gratis' is null
  and (select meses_gratis_pendentes = 1 from public.assinaturas where barbearia_id = current_setting('teste.b3')::uuid),
  'indicador sem mensalidade guarda o mês grátis');
select public.asaas_vincular(current_setting('teste.b3')::uuid, 'cus_3', null, 'pay_5');
select set_config('teste.r', public.asaas_processar_evento(
  teste.evento('evt_9', 'PAYMENT_RECEIVED', 'pay_5', null, 9.90, current_date))::text, true);
select teste.ok(
  (current_setting('teste.r')::jsonb -> 'criar_assinatura' ->> 'proximo_vencimento')::date = (current_date + interval '2 months')::date
  and (select meses_gratis_pendentes = 0 from public.assinaturas where barbearia_id = current_setting('teste.b3')::uuid),
  'mensalidade do indicador começa 1 mês depois (mês grátis usado)');

-- teto: com 3 meses grátis já ganhos, nova indicação não dá mais
update public.assinaturas set meses_gratis_ganhos = 3 where barbearia_id = current_setting('teste.b3')::uuid;
update public.assinaturas set indicada_por = current_setting('teste.b3')::uuid, indicacao_recompensada = false
 where barbearia_id = current_setting('teste.b1')::uuid;
select set_config('teste.antes', (select acesso_ate::text from public.assinaturas where barbearia_id = current_setting('teste.b3')::uuid), true);
select set_config('teste.r', public.asaas_processar_evento(
  teste.evento('evt_10', 'PAYMENT_RECEIVED', 'pay_6', 'sub_1', 49.90, current_date + 30))::text, true);
select teste.ok(current_setting('teste.r')::jsonb ->> 'ganhou_mes_gratis' is null
  and (select meses_gratis_ganhos = 3 and acesso_ate = current_setting('teste.antes')::timestamptz
       from public.assinaturas where barbearia_id = current_setting('teste.b3')::uuid),
  'teto de 3 meses grátis por indicação');
reset role;
rollback to savepoint s3;

-- auto-indicação não vale
set local role service_role;
select public.asaas_vincular(current_setting('teste.b1')::uuid, null, null,
  (select codigo_indicacao from public.assinaturas where barbearia_id = current_setting('teste.b1')::uuid));
select teste.ok((select indicada_por is null from public.assinaturas where barbearia_id = current_setting('teste.b1')::uuid),
  'barbearia não indica a si mesma');
reset role;

-- dono do indicador vê as indicações
select set_config('request.jwt.claims',
  '{"sub":"99999999-0000-4000-8000-0000000000a1","email":"indicador@demo.local","role":"authenticated"}', true);
set local role authenticated;
select teste.ok(
  (select cadastradas = 1 and pagaram = 1 from public.minhas_indicacoes(current_setting('teste.b1')::uuid)),
  'dono vê quantas indicações pagaram');
select teste.ok(
  (select cadastradas = 0 from public.minhas_indicacoes(current_setting('teste.b2')::uuid)),
  'não vê indicações de outra barbearia');
rollback;

-- anônimo não vê assinaturas
begin;
set local role anon;
do $$
begin
  perform 1 from public.assinaturas limit 1;
  raise exception 'FALHOU: anônimo leu assinaturas';
exception when insufficient_privilege then
  raise notice 'ok - anônimo não lê assinaturas';
end $$;
rollback;

drop schema teste cascade;
\echo 'Todos os testes da assinatura passaram.'
