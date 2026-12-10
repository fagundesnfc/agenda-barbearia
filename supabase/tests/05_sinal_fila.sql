-- =============================================================================
-- Testes do sinal via Pix para entrar na fila. Cada bloco desfaz o que fez.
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
create or replace function teste.fila(p_token uuid) returns public.fila
language sql stable security definer as $$ select * from public.fila where token_publico = p_token $$;
create or replace function teste.ag_id(p_id uuid) returns public.agendamentos
language sql stable security definer as $$ select * from public.agendamentos where id = p_id $$;
grant execute on all functions in schema teste to anon, authenticated;

select set_config('teste.colab', teste.uid('colaborador@demo.local')::text, false);

-- IDs do seed
--   barbearia 0b0b…0001 · Bruno a2 (colaborador) · Corte b1 (R$ 45)

begin;
-- Bruno livre agora e atendendo por fila; sinal de 50% na fila
delete from public.agendamentos
 where profissional_id = '0b0b0b0b-0000-4000-8000-0000000000a2'
   and periodo && tstzrange(now() - interval '3 hours', now() + interval '3 hours');
update public.profissionais set modo_atendimento = 'fila' where id = '0b0b0b0b-0000-4000-8000-0000000000a2';
update public.barbearias
   set sinal_fila_tipo = 'percentual', sinal_fila_valor = 50,
       pix_chave = 'pix@navalha.com', pix_nome = 'Navalha de Ouro', pix_cidade = 'Sao Paulo'
 where id = '0b0b0b0b-0000-4000-8000-000000000001';

set local role anon;
select teste.ok(public.fila_publica('navalha-de-ouro') -> 'sinal' ->> 'tipo' = 'percentual'
                and (public.fila_publica('navalha-de-ouro') -> 'sinal' ->> 'valor')::int = 50,
                'página da fila avisa do sinal');

do $$
begin
  perform public.entrar_fila('navalha-de-ouro', 'Sem Servico', '(11) 95555-0001');
  raise exception 'FALHOU: entrou com sinal percentual sem escolher serviço';
exception when others then
  perform teste.ok(sqlerrm like '%calcular o sinal%', 'sinal em % pede o serviço');
end $$;

do $$
declare
  v1 jsonb;
  v_mv jsonb;
begin
  v1 := public.entrar_fila('navalha-de-ouro', 'Com Sinal', '(11) 95555-0002',
                           array['0b0b0b0b-0000-4000-8000-0000000000b1'::uuid]);
  perform teste.ok((v1 ->> 'sinal_centavos')::int = 2250, 'sinal de 50% do corte de R$ 45 = R$ 22,50');
  perform teste.ok((teste.fila((v1 ->> 'token')::uuid)).status = 'aguardando_sinal', 'fica aguardando o sinal');
  v_mv := public.minha_vez_fila((v1 ->> 'token')::uuid);
  perform teste.ok(v_mv ->> 'posicao' is null and v_mv -> 'sinal' ->> 'pix_chave' = 'pix@navalha.com'
                   and not (v_mv -> 'sinal' ->> 'pago')::boolean, 'link mostra o Pix e ainda não tem posição');
  perform teste.ok((public.fila_publica('navalha-de-ouro') ->> 'aguardando')::int = 0, 'sem Pix não conta na fila');
  perform teste.ok(public.entrar_fila('navalha-de-ouro', 'Com Sinal', '11955550002') ->> 'token' = v1 ->> 'token',
                   'mesmo WhatsApp não cria outra vaga');
  perform set_config('teste.s1', v1 ->> 'token', true);
end $$;

-- valor fixo
reset role;
update public.barbearias set sinal_fila_tipo = 'fixo', sinal_fila_valor = 1000
 where id = '0b0b0b0b-0000-4000-8000-000000000001';
set local role anon;
do $$
declare
  v2 jsonb;
begin
  v2 := public.entrar_fila('navalha-de-ouro', 'Valor Fixo', '(11) 95555-0003');
  perform teste.ok((v2 ->> 'sinal_centavos')::int = 1000, 'sinal fixo de R$ 10 mesmo sem serviço');
  perform set_config('teste.s2', v2 ->> 'token', true);
end $$;

-- anon não marca o próprio sinal
do $$
begin
  perform public.marcar_sinal_fila((teste.fila(current_setting('teste.s1')::uuid)).id, true);
  raise exception 'FALHOU: anon marcou sinal';
exception when insufficient_privilege then
  raise notice 'ok - anon não marca sinal';
end $$;

select set_config('request.jwt.claims',
  jsonb_build_object('sub', current_setting('teste.colab'), 'email', 'colaborador@demo.local', 'role', 'authenticated')::text, true);
set local role authenticated;

-- não dá para atender quem não pagou
do $$
begin
  perform public.iniciar_atendimento_fila((teste.fila(current_setting('teste.s2')::uuid)).id,
    '0b0b0b0b-0000-4000-8000-0000000000a2', array['0b0b0b0b-0000-4000-8000-0000000000b1'::uuid]);
  raise exception 'FALHOU: atendeu sem sinal';
exception when others then
  perform teste.ok(sqlerrm like '%não pagou o sinal%', 'sem sinal não inicia atendimento');
end $$;

-- o segundo paga primeiro: entra antes
select public.marcar_sinal_fila((teste.fila(current_setting('teste.s2')::uuid)).id, true);
select public.marcar_sinal_fila((teste.fila(current_setting('teste.s1')::uuid)).id, true);
select teste.ok((teste.fila(current_setting('teste.s1')::uuid)).status = 'aguardando'
                and (teste.fila(current_setting('teste.s1')::uuid)).sinal_pago_em is not null,
                'Recebi o Pix coloca na fila');
select teste.ok((public.minha_vez_fila(current_setting('teste.s2')::uuid) ->> 'posicao')::int = 1
                and (public.minha_vez_fila(current_setting('teste.s1')::uuid) ->> 'posicao')::int = 2,
                'ordem conta da hora do Pix');

-- desfazer volta para aguardando sinal
select public.marcar_sinal_fila((teste.fila(current_setting('teste.s1')::uuid)).id, false);
select teste.ok((teste.fila(current_setting('teste.s1')::uuid)).status = 'aguardando_sinal', 'desfazer tira da fila');
-- liberar sem sinal
select public.atualizar_fila((teste.fila(current_setting('teste.s1')::uuid)).id, 'aguardando');
select teste.ok((teste.fila(current_setting('teste.s1')::uuid)).status = 'aguardando', 'liberar sem sinal coloca na fila');

-- o sinal pago vai para o atendimento
select set_config('teste.ag',
  public.iniciar_atendimento_fila((teste.fila(current_setting('teste.s2')::uuid)).id,
    '0b0b0b0b-0000-4000-8000-0000000000a2', array['0b0b0b0b-0000-4000-8000-0000000000b1'::uuid])::text, true);
select teste.ok((teste.ag_id(current_setting('teste.ag')::uuid)).sinal_centavos = 1000
                and (teste.ag_id(current_setting('teste.ag')::uuid)).sinal_pago_em is not null,
                'atendimento leva o sinal pago');

-- balcão não paga sinal
select set_config('teste.balcao', public.adicionar_fila_balcao('0b0b0b0b-0000-4000-8000-000000000001', 'Balcão')::text, true);
select teste.ok((select status from public.fila where id = current_setting('teste.balcao')::uuid) = 'aguardando',
                'balcão entra direto, sem sinal');

-- sem chave Pix não há sinal
reset role;
update public.barbearias set pix_chave = null where id = '0b0b0b0b-0000-4000-8000-000000000001';
set local role anon;
select teste.ok(public.fila_publica('navalha-de-ouro') -> 'sinal' is null
                or public.fila_publica('navalha-de-ouro') -> 'sinal' = 'null'::jsonb, 'sem chave Pix, sem sinal');
select teste.ok((public.entrar_fila('navalha-de-ouro', 'Sem Pix', '(11) 95555-0004') ->> 'sinal_centavos')::int = 0,
                'sem chave Pix entra direto');
rollback;

drop schema teste cascade;
\echo 'Todos os testes do sinal da fila passaram.'
