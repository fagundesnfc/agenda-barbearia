-- =============================================================================
-- Testes das novidades: reagendar, avaliações, fila, lista de espera,
-- planos dos clientes e sinal via Pix. Cada bloco desfaz o que fez.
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

-- Primeiro dia útil à frente (amanhã ou depois)
create or replace function teste.proximo_dia_util() returns date
language sql stable as $$
  select d::date
  from generate_series((now() at time zone 'America/Sao_Paulo')::date + 1,
                       (now() at time zone 'America/Sao_Paulo')::date + 8, interval '1 day') d
  where extract(dow from d) between 1 and 5
    and to_char(d, 'MM-DD') <> '12-25'
  order by 1 limit 1;
$$;

-- Lê como superusuário (ignora RLS)
create or replace function teste.ag(p_token uuid) returns public.agendamentos
language sql stable security definer as $$ select * from public.agendamentos where token_publico = p_token $$;
create or replace function teste.ag_id(p_id uuid) returns public.agendamentos
language sql stable security definer as $$ select * from public.agendamentos where id = p_id $$;
create or replace function teste.fila(p_token uuid) returns public.fila
language sql stable security definer as $$ select * from public.fila where token_publico = p_token $$;

grant execute on all functions in schema teste to anon, authenticated;

select set_config('teste.dono',  teste.uid('dono@demo.local')::text, false);
select set_config('teste.colab', teste.uid('colaborador@demo.local')::text, false);

-- IDs do seed
--   barbearia 0b0b…0001 · Rafael a1 (dono) · Bruno a2 (colaborador, 50%) · Diego a3
--   Corte b1 (R$ 45, 30 min) · Barba b2 · Corte + Barba b3

-- -----------------------------------------------------------------------------
-- 1. Anônimo não lê as tabelas novas
-- -----------------------------------------------------------------------------
begin;
set local role anon;
do $$
declare
  t text;
begin
  foreach t in array array['fila', 'lista_espera', 'avaliacoes', 'planos', 'cliente_planos', 'portfolio_fotos'] loop
    begin
      execute format('select 1 from public.%I limit 1', t);
      raise exception 'FALHOU: anon leu %', t;
    exception when insufficient_privilege then
      raise notice 'ok - anon não lê %', t;
    end;
  end loop;
end $$;

select teste.ok(
  (public.barbearia_publica('navalha-de-ouro') ? 'avaliacoes')
  and (public.barbearia_publica('navalha-de-ouro') ? 'planos')
  and (public.barbearia_publica('navalha-de-ouro') ->> 'fila_aberta')::boolean = false,
  'vitrine traz avaliações, planos e fila (fechada por padrão)');
rollback;

-- -----------------------------------------------------------------------------
-- 2. Reagendar pelo link
-- -----------------------------------------------------------------------------
begin;
set local role anon;
do $$
declare
  c_bruno constant uuid := '0b0b0b0b-0000-4000-8000-0000000000a2';
  c_corte constant uuid[] := array['0b0b0b0b-0000-4000-8000-0000000000b1'::uuid];
  v_horarios timestamptz[];
  v_token uuid;
  v_novo uuid;
  v_ocupado timestamptz;
begin
  select array_agg(inicio order by inicio) into v_horarios
  from public.horarios_livres('navalha-de-ouro', c_corte, teste.proximo_dia_util(), c_bruno);
  perform teste.ok(cardinality(v_horarios) >= 4, 'há horários livres do Bruno');

  v_token := (public.criar_agendamento_publico('navalha-de-ouro', c_corte, v_horarios[1],
              'Cliente Reagenda', '(11) 97777-0001', c_bruno) ->> 'token')::uuid;
  perform public.confirmar_agendamento_publico(v_token);
  -- outro cliente ocupa o 3º horário
  perform public.criar_agendamento_publico('navalha-de-ouro', c_corte, v_horarios[3],
          'Outro Cliente', '(11) 97777-0002', c_bruno);

  perform teste.ok((public.agendamento_publico(v_token) ->> 'pode_reagendar')::boolean, 'pode reagendar');

  -- horário ocupado: erro e nada muda
  begin
    perform public.reagendar_agendamento_publico(v_token, v_horarios[3]);
    raise exception 'FALHOU: reagendou para horário ocupado';
  exception when others then
    perform teste.ok(sqlerrm like '%não está mais disponível%', 'não reagenda para horário ocupado');
  end;
  perform teste.ok((teste.ag(v_token)).status = 'confirmado', 'agendamento original intacto após erro');

  v_novo := (public.reagendar_agendamento_publico(v_token, v_horarios[cardinality(v_horarios)]) ->> 'token')::uuid;
  perform teste.ok((teste.ag(v_token)).status = 'cancelado', 'antigo fica cancelado');
  perform teste.ok(public.agendamento_publico(v_token) ->> 'reagendado_para' = v_novo::text,
                   'antigo aponta para o novo');
  perform teste.ok(lower((teste.ag(v_novo)).periodo) = v_horarios[cardinality(v_horarios)]
                   and (teste.ag(v_novo)).status = 'confirmado'
                   and (teste.ag(v_novo)).profissional_id = c_bruno,
                   'novo no horário escolhido, confirmado, com o mesmo profissional');
  perform teste.ok(public.agendamento_publico(v_novo) -> 'itens' -> 0 ->> 'nome' = 'Corte masculino',
                   'novo mantém os serviços');
end $$;
rollback;

-- -----------------------------------------------------------------------------
-- 3. Avaliações
-- -----------------------------------------------------------------------------
begin;
-- tokens escolhidos como superusuário, antes de virar anon
select set_config('teste.tk_concluido',
  (select token_publico::text from public.agendamentos
   where status = 'concluido' and coalesce(concluido_em, upper(periodo)) > now() - interval '20 days'
   order by lower(periodo) desc limit 1), true);
select set_config('teste.tk_aberto',
  (select token_publico::text from public.agendamentos
   where status in ('agendado', 'confirmado') and lower(periodo) > now() order by lower(periodo) limit 1), true);
set local role anon;

select teste.ok((public.agendamento_publico(current_setting('teste.tk_concluido')::uuid) ->> 'pode_avaliar')::boolean,
                'atendimento concluído pode ser avaliado');
select public.avaliar_agendamento_publico(current_setting('teste.tk_concluido')::uuid, 5, '  Ótimo corte!  ');
select public.avaliar_agendamento_publico(current_setting('teste.tk_concluido')::uuid, 4, 'Muito bom');
select teste.ok(
  public.agendamento_publico(current_setting('teste.tk_concluido')::uuid) -> 'avaliacao' ->> 'nota' = '4',
  'reavaliar substitui a nota');
select teste.ok(
  (public.barbearia_publica('navalha-de-ouro') -> 'avaliacoes' ->> 'total')::int = 1
  and public.barbearia_publica('navalha-de-ouro') -> 'avaliacoes' -> 'ultimas' -> 0 ->> 'comentario' = 'Muito bom',
  'avaliação aparece na vitrine');

do $$
begin
  perform public.avaliar_agendamento_publico(current_setting('teste.tk_aberto')::uuid, 5);
  raise exception 'FALHOU: avaliou atendimento que não aconteceu';
exception when others then
  perform teste.ok(sqlerrm like '%depois do atendimento%', 'não avalia antes do atendimento');
end $$;
do $$
begin
  perform public.avaliar_agendamento_publico(current_setting('teste.tk_concluido')::uuid, 6);
  raise exception 'FALHOU: aceitou nota 6';
exception when others then
  perform teste.ok(sqlerrm like '%nota de 1 a 5%', 'nota fora de 1–5 é recusada');
end $$;

-- dono esconde; a vitrine deixa de mostrar o comentário
select set_config('request.jwt.claims',
  jsonb_build_object('sub', current_setting('teste.dono'), 'email', 'dono@demo.local', 'role', 'authenticated')::text, true);
set local role authenticated;
select public.responder_avaliacao((select id from public.avaliacoes limit 1), 'Valeu, volte sempre!', false);
select teste.ok((select resposta from public.avaliacoes limit 1) = 'Valeu, volte sempre!', 'dono responde');
select teste.ok(
  jsonb_array_length(public.barbearia_publica('navalha-de-ouro') -> 'avaliacoes' -> 'ultimas') = 0,
  'avaliação escondida some da vitrine');

-- colaborador não responde
select set_config('request.jwt.claims',
  jsonb_build_object('sub', current_setting('teste.colab'), 'email', 'colaborador@demo.local', 'role', 'authenticated')::text, true);
do $$
begin
  perform public.responder_avaliacao((select id from public.avaliacoes limit 1), 'oi');
  raise exception 'FALHOU: colaborador respondeu';
exception when insufficient_privilege then
  raise notice 'ok - colaborador não responde avaliação';
end $$;
rollback;

-- -----------------------------------------------------------------------------
-- 4. Fila por ordem de chegada
-- -----------------------------------------------------------------------------
begin;
-- deixa o Bruno livre agora (apaga o que houver em volta deste momento)
delete from public.agendamentos
 where profissional_id = '0b0b0b0b-0000-4000-8000-0000000000a2'
   and periodo && tstzrange(now() - interval '3 hours', now() + interval '3 hours');

select set_config('request.jwt.claims',
  jsonb_build_object('sub', current_setting('teste.colab'), 'email', 'colaborador@demo.local', 'role', 'authenticated')::text, true);
set local role authenticated;

-- colaborador muda o próprio modo, mas não o dos outros
select public.definir_modo_atendimento('0b0b0b0b-0000-4000-8000-0000000000a2', 'fila');
do $$
begin
  perform public.definir_modo_atendimento('0b0b0b0b-0000-4000-8000-0000000000a3', 'fila');
  raise exception 'FALHOU: colaborador mudou modo de outro';
exception when insufficient_privilege then
  raise notice 'ok - colaborador não muda o modo de outro profissional';
end $$;

set local role anon;
select teste.ok(
  not exists (select 1 from public.horarios_livres('navalha-de-ouro',
    array['0b0b0b0b-0000-4000-8000-0000000000b1'::uuid], teste.proximo_dia_util(),
    '0b0b0b0b-0000-4000-8000-0000000000a2')),
  'quem atende só por fila some do agendamento online');
select teste.ok((public.fila_publica('navalha-de-ouro') ->> 'aberta')::boolean, 'fila abre com um barbeiro em modo fila');

do $$
declare
  v1 jsonb;
  v1b jsonb;
  v2 jsonb;
begin
  v1 := public.entrar_fila('navalha-de-ouro', 'Primeiro da Fila', '(11) 96666-0001',
                           array['0b0b0b0b-0000-4000-8000-0000000000b1'::uuid]);
  v1b := public.entrar_fila('navalha-de-ouro', 'Primeiro da Fila', '11966660001');
  perform teste.ok(v1 ->> 'token' = v1b ->> 'token' and (v1b ->> 'ja_estava')::boolean,
                   'mesmo WhatsApp não entra duas vezes');
  v2 := public.entrar_fila('navalha-de-ouro', 'Segundo da Fila', '(11) 96666-0002');
  perform teste.ok((public.minha_vez_fila((v1 ->> 'token')::uuid) ->> 'posicao')::int = 1, 'primeiro está na posição 1');
  perform teste.ok((public.minha_vez_fila((v2 ->> 'token')::uuid) ->> 'posicao')::int = 2
                   and (public.minha_vez_fila((v2 ->> 'token')::uuid) ->> 'estimativa_min')::int = 30,
                   'segundo está na posição 2, espera ~30 min');
  perform teste.ok((public.fila_publica('navalha-de-ouro') ->> 'aguardando')::int = 2, 'vitrine mostra 2 na fila');
  perform set_config('teste.f1', v1 ->> 'token', true);
  perform set_config('teste.f2', v2 ->> 'token', true);
end $$;

-- anon não chama ninguém
do $$
begin
  perform public.chamar_fila((teste.fila(current_setting('teste.f1')::uuid)).id);
  raise exception 'FALHOU: anon chamou da fila';
exception when insufficient_privilege then
  raise notice 'ok - anon não opera a fila';
end $$;

-- Bruno chama e atende o primeiro
select set_config('request.jwt.claims',
  jsonb_build_object('sub', current_setting('teste.colab'), 'email', 'colaborador@demo.local', 'role', 'authenticated')::text, true);
set local role authenticated;
select public.chamar_fila((teste.fila(current_setting('teste.f1')::uuid)).id);
select teste.ok((teste.fila(current_setting('teste.f1')::uuid)).status = 'chamado'
                and (teste.fila(current_setting('teste.f1')::uuid)).atendido_por = '0b0b0b0b-0000-4000-8000-0000000000a2',
                'chamado pelo Bruno');
select set_config('teste.ag_fila',
  public.iniciar_atendimento_fila((teste.fila(current_setting('teste.f1')::uuid)).id,
    '0b0b0b0b-0000-4000-8000-0000000000a2', array['0b0b0b0b-0000-4000-8000-0000000000b1'::uuid])::text, true);
select teste.ok((teste.ag_id(current_setting('teste.ag_fila')::uuid)).origem = 'fila'
                and (teste.ag_id(current_setting('teste.ag_fila')::uuid)).status = 'confirmado',
                'atendimento da fila vira agendamento confirmado (origem fila)');
select teste.ok((teste.fila(current_setting('teste.f1')::uuid)).status = 'em_atendimento', 'fila mostra em atendimento');
select teste.ok((public.minha_vez_fila(current_setting('teste.f2')::uuid) ->> 'posicao')::int = 1,
                'o segundo sobe para a posição 1');

update public.agendamentos set status = 'concluido', valor_cobrado_centavos = 4500, forma_pagamento = 'pix'
 where id = current_setting('teste.ag_fila')::uuid;
select teste.ok((teste.fila(current_setting('teste.f1')::uuid)).status = 'atendido', 'fechar o atendimento marca atendido na fila');

-- o segundo desiste
set local role anon;
select public.sair_fila(current_setting('teste.f2')::uuid);
select teste.ok((teste.fila(current_setting('teste.f2')::uuid)).status = 'saiu', 'cliente sai da fila pelo link');

-- balcão sem WhatsApp: iniciar pede o número
select set_config('request.jwt.claims',
  jsonb_build_object('sub', current_setting('teste.dono'), 'email', 'dono@demo.local', 'role', 'authenticated')::text, true);
set local role authenticated;
do $$
declare
  v_id uuid;
begin
  v_id := public.adicionar_fila_balcao('0b0b0b0b-0000-4000-8000-000000000001', 'Seu Zé do Balcão');
  begin
    perform public.iniciar_atendimento_fila(v_id, '0b0b0b0b-0000-4000-8000-0000000000a2',
                                            array['0b0b0b0b-0000-4000-8000-0000000000b2'::uuid]);
    raise exception 'FALHOU: iniciou sem cliente';
  exception when others then
    perform teste.ok(sqlerrm like '%WhatsApp%', 'sem WhatsApp, pede o número para registrar');
  end;
end $$;

-- fechar o modo fila fecha a fila
select public.definir_modo_atendimento('0b0b0b0b-0000-4000-8000-0000000000a2', 'agenda');
set local role anon;
do $$
begin
  perform public.entrar_fila('navalha-de-ouro', 'Atrasado', '(11) 96666-0009');
  raise exception 'FALHOU: entrou na fila fechada';
exception when others then
  perform teste.ok(sqlerrm like '%fechada%', 'fila fechada não aceita entrada');
end $$;
rollback;

-- -----------------------------------------------------------------------------
-- 5. Lista de espera
-- -----------------------------------------------------------------------------
begin;
set local role anon;
do $$
declare
  v_dia date := teste.proximo_dia_util();
  v1 jsonb;
  v2 jsonb;
  v_inicio timestamptz;
begin
  v1 := public.entrar_lista_espera('navalha-de-ouro', v_dia, array['0b0b0b0b-0000-4000-8000-0000000000b1'::uuid],
                                   'Espera Silva', '(11) 95555-0001', null, 'tarde');
  v2 := public.entrar_lista_espera('navalha-de-ouro', v_dia, array['0b0b0b0b-0000-4000-8000-0000000000b1'::uuid],
                                   'Espera Silva', '(11) 95555-0001', null, 'manha');
  perform teste.ok(v1 ->> 'token' = v2 ->> 'token', 'mesma pessoa no mesmo dia não duplica');

  begin
    perform public.entrar_lista_espera('navalha-de-ouro', v_dia + 400, '{}', 'Longe', '(11) 95555-0002');
    raise exception 'FALHOU: aceitou dia fora da agenda';
  exception when others then
    perform teste.ok(sqlerrm like '%agenda aberta%', 'dia fora da janela é recusado');
  end;

  -- conseguiu horário nesse dia: sai da lista sozinho
  select inicio into v_inicio from public.horarios_livres('navalha-de-ouro',
    array['0b0b0b0b-0000-4000-8000-0000000000b1'::uuid], v_dia) limit 1;
  perform public.criar_agendamento_publico('navalha-de-ouro', array['0b0b0b0b-0000-4000-8000-0000000000b1'::uuid],
                                           v_inicio, 'Espera Silva', '(11) 95555-0001');
  perform set_config('teste.dia', v_dia::text, true);
end $$;

select set_config('request.jwt.claims',
  jsonb_build_object('sub', current_setting('teste.dono'), 'email', 'dono@demo.local', 'role', 'authenticated')::text, true);
set local role authenticated;
select teste.ok(
  not exists (select 1 from public.lista_espera_dia('0b0b0b0b-0000-4000-8000-000000000001', current_setting('teste.dia')::date)),
  'quem agendou sai da lista de espera');
rollback;

-- -----------------------------------------------------------------------------
-- 6. Planos dos clientes
-- -----------------------------------------------------------------------------
begin;
select set_config('request.jwt.claims',
  jsonb_build_object('sub', current_setting('teste.dono'), 'email', 'dono@demo.local', 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_barb constant uuid := '0b0b0b0b-0000-4000-8000-000000000001';
  c_bruno constant uuid := '0b0b0b0b-0000-4000-8000-0000000000a2';
  c_corte constant uuid := '0b0b0b0b-0000-4000-8000-0000000000b1';
  v_plano uuid;
  v_cp uuid;
  v_cliente uuid;
  v_horarios timestamptz[];
  v_ag uuid[] := '{}';
  i integer;
begin
  insert into public.planos (barbearia_id, nome, tipo, preco_centavos, usos, validade_dias, servico_ids)
  values (c_barb, 'Pacote 2 cortes', 'pacote', 8000, 2, 60, array[c_corte])
  returning id into v_plano;

  -- três horários do Bruno no próximo dia útil para o mesmo cliente
  select array_agg(inicio order by inicio) into v_horarios
  from public.horarios_livres('navalha-de-ouro', array[c_corte], teste.proximo_dia_util(), c_bruno);
  -- pega 3 horários que não se sobrepõem (serviço de 30 min)
  for i in 1..cardinality(v_horarios) loop
    exit when cardinality(v_ag) = 3;
    if cardinality(v_ag) = 0
       or v_horarios[i] >= lower((teste.ag_id(v_ag[cardinality(v_ag)])).periodo) + interval '30 minutes' then
      v_ag := v_ag || public.agendar_balcao(c_barb, c_bruno, array[c_corte], v_horarios[i],
                                            'Cliente do Plano', '(11) 94444-0001');
    end if;
  end loop;
  perform teste.ok(cardinality(v_ag) = 3, 'três horários marcados para o cliente do plano');
  select cliente_id into v_cliente from public.agendamentos where id = v_ag[1];

  v_cp := public.vender_plano(c_barb, v_cliente, v_plano, 'pix', null, teste.proximo_dia_util() - 1);
  perform teste.ok(exists (select 1 from public.lancamentos l
                           join public.cliente_planos cp on cp.lancamento_id = l.id
                           where cp.id = v_cp and l.origem = 'plano' and l.valor_centavos = 8000),
                   'venda do plano entra no caixa');

  -- 1º uso
  update public.agendamentos
     set status = 'concluido', forma_pagamento = 'plano', cliente_plano_id = v_cp, valor_cobrado_centavos = 4500
   where id = v_ag[1];
  perform teste.ok((teste.ag_id(v_ag[1])).valor_cobrado_centavos = 0, 'atendimento pelo plano não cobra');
  perform teste.ok(not exists (select 1 from public.lancamentos where agendamento_id = v_ag[1]),
                   'uso do plano não entra no caixa de novo');
  perform teste.ok((select valor_centavos from public.comissoes where agendamento_id = v_ag[1]) = 2250,
                   'comissão do Bruno sobre o preço de tabela (50% de 45)');
  perform teste.ok((select usos_feitos from public.planos_do_cliente(c_barb, v_cliente) where id = v_cp) = 1,
                   'plano mostra 1 uso');

  -- 2º uso e 3º recusado
  update public.agendamentos set status = 'concluido', forma_pagamento = 'plano', cliente_plano_id = v_cp
   where id = v_ag[2];
  begin
    update public.agendamentos set status = 'concluido', forma_pagamento = 'plano', cliente_plano_id = v_cp
     where id = v_ag[3];
    raise exception 'FALHOU: usou o plano 3 vezes';
  exception when others then
    perform teste.ok(sqlerrm like '%já usou todos%', 'plano esgotado é recusado');
  end;

  -- desfazer devolve o uso
  update public.agendamentos set status = 'agendado' where id = v_ag[2];
  perform teste.ok((teste.ag_id(v_ag[2])).cliente_plano_id is null, 'desfazer solta o plano');
  perform teste.ok((select usos_feitos from public.planos_do_cliente(c_barb, v_cliente) where id = v_cp) = 1,
                   'desfazer devolve o uso');
end $$;

-- colaborador não cancela plano vendido
select set_config('request.jwt.claims',
  jsonb_build_object('sub', current_setting('teste.colab'), 'email', 'colaborador@demo.local', 'role', 'authenticated')::text, true);
do $$
begin
  perform public.cancelar_plano_cliente((select id from public.cliente_planos limit 1));
  raise exception 'FALHOU: colaborador cancelou plano';
exception when insufficient_privilege then
  raise notice 'ok - só o dono cancela plano vendido';
end $$;
rollback;

-- -----------------------------------------------------------------------------
-- 7. Sinal via Pix
-- -----------------------------------------------------------------------------
begin;
update public.barbearias
   set sinal_tipo = 'percentual', sinal_valor = 50,
       pix_chave = 'pix@navalha.com', pix_nome = 'Navalha de Ouro', pix_cidade = 'Sao Paulo'
 where id = '0b0b0b0b-0000-4000-8000-000000000001';

set local role anon;
do $$
declare
  v_inicio timestamptz;
  v_res jsonb;
  v_pub jsonb;
begin
  select inicio into v_inicio from public.horarios_livres('navalha-de-ouro',
    array['0b0b0b0b-0000-4000-8000-0000000000b1'::uuid], teste.proximo_dia_util(),
    '0b0b0b0b-0000-4000-8000-0000000000a2') limit 1;
  v_res := public.criar_agendamento_publico('navalha-de-ouro', array['0b0b0b0b-0000-4000-8000-0000000000b1'::uuid],
           v_inicio, 'Cliente Sinal', '(11) 93333-0001', '0b0b0b0b-0000-4000-8000-0000000000a2');
  perform teste.ok((v_res ->> 'sinal_centavos')::int = 2250, 'sinal de 50% de R$ 45 = R$ 22,50');
  v_pub := public.agendamento_publico((v_res ->> 'token')::uuid);
  perform teste.ok(v_pub -> 'sinal' ->> 'pix_chave' = 'pix@navalha.com'
                   and not (v_pub -> 'sinal' ->> 'pago')::boolean, 'link mostra o Pix e o sinal pendente');
  perform set_config('teste.tk_sinal', v_res ->> 'token', true);
end $$;
select teste.ok(public.barbearia_publica('navalha-de-ouro') -> 'sinal' ->> 'tipo' = 'percentual', 'vitrine avisa do sinal');

select set_config('request.jwt.claims',
  jsonb_build_object('sub', current_setting('teste.colab'), 'email', 'colaborador@demo.local', 'role', 'authenticated')::text, true);
set local role authenticated;
select public.marcar_sinal((teste.ag(current_setting('teste.tk_sinal')::uuid)).id, true);
select teste.ok((teste.ag(current_setting('teste.tk_sinal')::uuid)).sinal_pago_em is not null, 'Bruno marca o sinal recebido');
select teste.ok(
  exists (select 1 from public.agenda_periodo('0b0b0b0b-0000-4000-8000-000000000001',
                                              teste.proximo_dia_util(), teste.proximo_dia_util())
          where sinal_centavos = 2250 and sinal_pago_em is not null),
  'agenda mostra o sinal pago');

-- o sinal vai junto quando o cliente troca de horário
set local role anon;
do $$
declare
  v_inicio timestamptz;
  v_novo uuid;
begin
  select inicio into v_inicio from public.horarios_livres('navalha-de-ouro',
    array['0b0b0b0b-0000-4000-8000-0000000000b1'::uuid], teste.proximo_dia_util(),
    '0b0b0b0b-0000-4000-8000-0000000000a2') order by inicio desc limit 1;
  v_novo := (public.reagendar_agendamento_publico(current_setting('teste.tk_sinal')::uuid, v_inicio) ->> 'token')::uuid;
  perform teste.ok((teste.ag(v_novo)).sinal_centavos = 2250 and (teste.ag(v_novo)).sinal_pago_em is not null,
                   'reagendar mantém o sinal pago');
end $$;

-- sem chave Pix não há sinal
reset role;
update public.barbearias set pix_chave = null where id = '0b0b0b0b-0000-4000-8000-000000000001';
set local role anon;
select teste.ok(public.barbearia_publica('navalha-de-ouro') -> 'sinal' = 'null'::jsonb
                or public.barbearia_publica('navalha-de-ouro') -> 'sinal' is null,
                'sem chave Pix, sem sinal');
rollback;

-- -----------------------------------------------------------------------------
-- 8. Pix do profissional
-- -----------------------------------------------------------------------------
begin;
select set_config('request.jwt.claims',
  jsonb_build_object('sub', current_setting('teste.colab'), 'email', 'colaborador@demo.local', 'role', 'authenticated')::text, true);
set local role authenticated;
select public.definir_pix_profissional('0b0b0b0b-0000-4000-8000-0000000000a2', '  bruno@pix.com ');
select teste.ok((select pix_chave from public.profissionais where id = '0b0b0b0b-0000-4000-8000-0000000000a2') = 'bruno@pix.com',
                'profissional cadastra o próprio Pix');
do $$
begin
  perform public.definir_pix_profissional('0b0b0b0b-0000-4000-8000-0000000000a3', 'outro@pix.com');
  raise exception 'FALHOU: colaborador mudou o Pix de outro';
exception when insufficient_privilege then
  raise notice 'ok - colaborador não muda o Pix de outro profissional';
end $$;
rollback;

-- -----------------------------------------------------------------------------
-- 9. Convite com 1º mês grátis
-- -----------------------------------------------------------------------------
begin;
-- uma barbearia "nova", ainda sem assinatura paga
update public.assinaturas
   set status = 'pendente', asaas_subscription_id = null, primeiro_pagamento_em = null,
       primeira_cobranca_id = null, convite = null, asaas_customer_id = 'cus_teste'
 where barbearia_id = '0b0b0b0b-0000-4000-8000-000000000001';
insert into public.convites_assinatura (codigo, limite) values ('TESTE123', 1), ('OUTRO999', 5);

set local role anon;
select teste.ok((public.convite_valido(' teste123 ') ->> 'dias_gratis')::int = 30, 'convite válido aparece para quem chega pelo link');
select teste.ok(public.convite_valido('NAOEXISTE') is null, 'convite inexistente não vale');
do $$
begin
  perform public.aplicar_convite('0b0b0b0b-0000-4000-8000-000000000001', 'TESTE123');
  raise exception 'FALHOU: anon aplicou convite';
exception when insufficient_privilege then
  raise notice 'ok - só a função do servidor aplica o convite';
end $$;

reset role;
select teste.ok(public.aplicar_convite('0b0b0b0b-0000-4000-8000-000000000001', 'teste123') = 30, 'convite aplicado: 30 dias grátis');
select teste.ok(public.aplicar_convite('0b0b0b0b-0000-4000-8000-000000000001', 'OUTRO999') = 30
                and (select convite from public.assinaturas where barbearia_id = '0b0b0b0b-0000-4000-8000-000000000001') = 'TESTE123'
                and (select usos from public.convites_assinatura where codigo = 'OUTRO999') = 0,
                'aplicar de novo mantém o primeiro convite e não gasta outro');
select teste.ok(public.convite_valido('TESTE123') is null, 'convite esgotado deixa de valer');

-- o Asaas avisa que a assinatura do checkout foi criada
select public.asaas_processar_evento(jsonb_build_object(
  'id', 'evt_conv_1', 'event', 'SUBSCRIPTION_CREATED',
  'subscription', jsonb_build_object('id', 'sub_conv_1', 'customer', 'cus_teste',
                                     'nextDueDate', to_char(current_date + 30, 'YYYY-MM-DD'))));
select teste.ok(
  (select asaas_subscription_id = 'sub_conv_1' and status = 'ativa' and acesso_ate::date >= current_date + 33
     from public.assinaturas where barbearia_id = '0b0b0b0b-0000-4000-8000-000000000001'),
  'cartão cadastrado: assinatura ligada e acesso até a 1ª cobrança');

-- a 1ª mensalidade é paga 30 dias depois
select public.asaas_processar_evento(jsonb_build_object(
  'id', 'evt_conv_2', 'event', 'PAYMENT_CONFIRMED',
  'payment', jsonb_build_object('id', 'pay_conv_1', 'subscription', 'sub_conv_1', 'value', 49.90,
                                'dueDate', to_char(current_date + 30, 'YYYY-MM-DD'), 'status', 'CONFIRMED')));
select teste.ok(
  (select primeiro_pagamento_em is not null from public.assinaturas where barbearia_id = '0b0b0b0b-0000-4000-8000-000000000001'),
  'pagamento da mensalidade registrado');
rollback;

drop schema teste cascade;
\echo 'Todos os testes das novidades passaram.'
