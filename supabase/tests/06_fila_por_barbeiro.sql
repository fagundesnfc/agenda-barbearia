-- =============================================================================
-- Testes: uma fila para cada barbeiro. Cada bloco desfaz o que fez.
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
grant execute on all functions in schema teste to anon, authenticated;

-- IDs do seed: barbearia 0b0b…0001 · Bruno a2 · Diego a3 · Corte b1 (30 min)

begin;
update public.profissionais set modo_atendimento = 'fila'
 where id in ('0b0b0b0b-0000-4000-8000-0000000000a2', '0b0b0b0b-0000-4000-8000-0000000000a3');

set local role anon;
do $$
begin
  perform public.entrar_fila('navalha-de-ouro', 'Sem Barbeiro', '(11) 94444-0001');
  raise exception 'FALHOU: entrou sem escolher o barbeiro';
exception when others then
  perform teste.ok(sqlerrm like '%Escolha o barbeiro%', 'com dois barbeiros, tem que escolher');
end $$;

do $$
declare
  b1 jsonb; b2 jsonb; d1 jsonb;
  v_pub jsonb;
begin
  b1 := public.entrar_fila('navalha-de-ouro', 'Bruno Um', '(11) 94444-0002', '{}', '0b0b0b0b-0000-4000-8000-0000000000a2');
  b2 := public.entrar_fila('navalha-de-ouro', 'Bruno Dois', '(11) 94444-0003', '{}', '0b0b0b0b-0000-4000-8000-0000000000a2');
  d1 := public.entrar_fila('navalha-de-ouro', 'Diego Um', '(11) 94444-0004', '{}', '0b0b0b0b-0000-4000-8000-0000000000a3');
  perform teste.ok((public.minha_vez_fila((b2 ->> 'token')::uuid) ->> 'posicao')::int = 2
                   and (public.minha_vez_fila((b2 ->> 'token')::uuid) ->> 'estimativa_min')::int = 30,
                   'segundo do Bruno: posição 2, ~30 min');
  perform teste.ok((public.minha_vez_fila((d1 ->> 'token')::uuid) ->> 'posicao')::int = 1,
                   'primeiro do Diego é o 1º da fila dele');
  v_pub := public.fila_publica('navalha-de-ouro');
  perform teste.ok(
    (select (x ->> 'aguardando')::int from jsonb_array_elements(v_pub -> 'barbeiros') x
      where x ->> 'id' = '0b0b0b0b-0000-4000-8000-0000000000a2') = 2
    and (select (x ->> 'aguardando')::int from jsonb_array_elements(v_pub -> 'barbeiros') x
      where x ->> 'id' = '0b0b0b0b-0000-4000-8000-0000000000a3') = 1,
    'página mostra a fila de cada barbeiro');
end $$;
rollback;

drop schema teste cascade;
\echo 'Todos os testes da fila por barbeiro passaram.'
