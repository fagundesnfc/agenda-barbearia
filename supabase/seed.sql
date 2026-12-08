-- =============================================================================
-- Dados de exemplo: "Barbearia Navalha de Ouro" (fictícia)
--
-- Link público: /b/navalha-de-ouro
-- Usuários de teste (senha: demo1234)
--   dono@demo.local         → dono (também atende como "Rafael")
--   colaborador@demo.local  → colaborador ligado ao profissional "Bruno"
--
-- Pode ser rodado mais de uma vez: apaga e recria a barbearia de exemplo.
-- As datas são relativas a "hoje", então sempre há histórico e agenda futura.
-- =============================================================================

do $seed$
declare
  c_tz constant text := 'America/Sao_Paulo';
  v_barbearia constant uuid := '0b0b0b0b-0000-4000-8000-000000000001';
  v_dono_user uuid;
  v_colab_user uuid;

  -- profissionais
  p_rafael constant uuid := '0b0b0b0b-0000-4000-8000-0000000000a1';
  p_bruno  constant uuid := '0b0b0b0b-0000-4000-8000-0000000000a2';
  p_diego  constant uuid := '0b0b0b0b-0000-4000-8000-0000000000a3';

  -- serviços
  s_corte     constant uuid := '0b0b0b0b-0000-4000-8000-0000000000b1';
  s_barba     constant uuid := '0b0b0b0b-0000-4000-8000-0000000000b2';
  s_combo     constant uuid := '0b0b0b0b-0000-4000-8000-0000000000b3';
  s_pezinho   constant uuid := '0b0b0b0b-0000-4000-8000-0000000000b4';
  s_sobrancel constant uuid := '0b0b0b0b-0000-4000-8000-0000000000b5';
  s_infantil  constant uuid := '0b0b0b0b-0000-4000-8000-0000000000b6';
  s_hidrata   constant uuid := '0b0b0b0b-0000-4000-8000-0000000000b7';
  s_platinado constant uuid := '0b0b0b0b-0000-4000-8000-0000000000b8';

  v_hoje date := (now() at time zone c_tz)::date;
  v_dia date;
  v_faixa record;
  v_slot timestamp;
  v_inicio timestamptz;
  v_prof uuid;
  v_servicos uuid[];
  v_serv uuid;
  v_dur integer;
  v_preco integer;
  v_cliente uuid;
  v_status text;
  v_ag uuid;
  v_r double precision;
  v_clientes uuid[];
  v_ativos uuid[];
  v_sumidos uuid[];
  i integer;
begin
  perform setseed(0.42);

  -- ---------------------------------------------------------------------------
  -- Usuários de teste. No Supabase local (CLI) isto funciona direto.
  -- No Supabase hospedado, se falhar, crie os 2 usuários em
  -- Authentication → Users → "Add user" e rode o seed de novo.
  -- ---------------------------------------------------------------------------
  select id into v_dono_user from auth.users where email = 'dono@demo.local';
  select id into v_colab_user from auth.users where email = 'colaborador@demo.local';

  begin
    if v_dono_user is null then
      v_dono_user := gen_random_uuid();
      insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                              raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                              confirmation_token, recovery_token, email_change_token_new, email_change)
      values ('00000000-0000-0000-0000-000000000000', v_dono_user, 'authenticated', 'authenticated',
              'dono@demo.local', extensions.crypt('demo1234', extensions.gen_salt('bf')), now(),
              '{"provider":"email","providers":["email"]}', '{"nome":"Rafael (dono)"}', now(), now(),
              '', '', '', '');
      insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
      values (v_dono_user::text, v_dono_user,
              jsonb_build_object('sub', v_dono_user::text, 'email', 'dono@demo.local', 'email_verified', true),
              'email', now(), now(), now());
    end if;

    if v_colab_user is null then
      v_colab_user := gen_random_uuid();
      insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                              raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                              confirmation_token, recovery_token, email_change_token_new, email_change)
      values ('00000000-0000-0000-0000-000000000000', v_colab_user, 'authenticated', 'authenticated',
              'colaborador@demo.local', extensions.crypt('demo1234', extensions.gen_salt('bf')), now(),
              '{"provider":"email","providers":["email"]}', '{"nome":"Bruno"}', now(), now(),
              '', '', '', '');
      insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
      values (v_colab_user::text, v_colab_user,
              jsonb_build_object('sub', v_colab_user::text, 'email', 'colaborador@demo.local', 'email_verified', true),
              'email', now(), now(), now());
    end if;
  exception when others then
    raise notice 'Não foi possível criar os usuários de teste automaticamente (%). '
                 'Crie dono@demo.local e colaborador@demo.local em Authentication → Users e rode o seed de novo.', sqlerrm;
    select id into v_dono_user from auth.users where email = 'dono@demo.local';
    select id into v_colab_user from auth.users where email = 'colaborador@demo.local';
  end;

  -- ---------------------------------------------------------------------------
  -- Recria a barbearia de exemplo
  -- ---------------------------------------------------------------------------
  delete from public.barbearias where id = v_barbearia or slug = 'navalha-de-ouro';

  insert into public.barbearias (id, slug, nome, descricao, telefone, endereco, cor_primaria,
                                 intervalo_slot_min, antecedencia_min_minutos, janela_max_dias)
  values (v_barbearia, 'navalha-de-ouro', 'Barbearia Navalha de Ouro',
          'Corte clássico, barba na toalha quente e cerveja gelada. Desde 2015.',
          '+5511987650000', 'Rua Augusta, 1500 – Consolação, São Paulo – SP', '#c8a04a',
          15, 30, 30);

  insert into public.profissionais (id, barbearia_id, nome, bio, ordem) values
    (p_rafael, v_barbearia, 'Rafael', 'Dono e barbeiro há 12 anos. Especialista em degradê.', 1),
    (p_bruno,  v_barbearia, 'Bruno',  'Barba desenhada e navalhado.', 2),
    (p_diego,  v_barbearia, 'Diego',  'Cortes modernos, platinado e luzes.', 3);

  insert into public.servicos (id, barbearia_id, nome, descricao, preco_centavos, duracao_min, ordem) values
    (s_corte,     v_barbearia, 'Corte masculino', 'Máquina e tesoura, com lavagem.',        4500,  30, 1),
    (s_barba,     v_barbearia, 'Barba',           'Toalha quente e navalha.',               3500,  30, 2),
    (s_combo,     v_barbearia, 'Corte + Barba',   'O combo completo com desconto.',         7000,  60, 3),
    (s_pezinho,   v_barbearia, 'Pezinho',         'Acabamento rápido entre cortes.',        1500,  15, 4),
    (s_sobrancel, v_barbearia, 'Sobrancelha',     'Na navalha ou pinça.',                   1500,  15, 5),
    (s_infantil,  v_barbearia, 'Corte infantil',  'Até 10 anos.',                           4000,  30, 6),
    (s_hidrata,   v_barbearia, 'Hidratação',      'Hidratação capilar ou de barba.',        3000,  20, 7),
    (s_platinado, v_barbearia, 'Platinado',       'Descoloração completa + matização.',    15000, 120, 8);

  -- Quem faz o quê (Diego cobra mais no corte e é o único que faz platinado)
  insert into public.profissional_servicos (barbearia_id, profissional_id, servico_id, preco_centavos)
  select v_barbearia, p, s, null
  from unnest(array[p_rafael, p_bruno, p_diego]) p,
       unnest(array[s_corte, s_barba, s_combo, s_pezinho, s_sobrancel, s_hidrata]) s
  where not (p = p_diego and s = s_corte);
  insert into public.profissional_servicos (barbearia_id, profissional_id, servico_id, preco_centavos) values
    (v_barbearia, p_diego,  s_corte,     5000),
    (v_barbearia, p_diego,  s_platinado, null),
    (v_barbearia, p_rafael, s_infantil,  null),
    (v_barbearia, p_diego,  s_infantil,  null);

  -- Horários (0 = domingo). O "buraco" entre as faixas é o almoço.
  insert into public.horarios_trabalho (barbearia_id, profissional_id, dia_semana, inicio, fim)
  select v_barbearia, p_rafael, d, f.ini, f.fim
  from generate_series(1, 6) d, (values (time '09:00', time '12:00'), (time '13:00', time '19:00')) f(ini, fim);

  insert into public.horarios_trabalho (barbearia_id, profissional_id, dia_semana, inicio, fim)
  select v_barbearia, p_bruno, d, f.ini, f.fim
  from generate_series(2, 6) d, (values (time '10:00', time '14:00'), (time '15:00', time '20:00')) f(ini, fim);

  insert into public.horarios_trabalho (barbearia_id, profissional_id, dia_semana, inicio, fim)
  select v_barbearia, p_diego, d, f.ini, f.fim
  from generate_series(1, 5) d, (values (time '09:00', time '13:00'), (time '14:00', time '18:00')) f(ini, fim);
  insert into public.horarios_trabalho (barbearia_id, profissional_id, dia_semana, inicio, fim)
  values (v_barbearia, p_diego, 6, '08:00', '14:00');

  -- Bloqueios: férias do Diego daqui a 10 dias e o Natal para todos
  insert into public.bloqueios (barbearia_id, profissional_id, periodo, motivo) values
    (v_barbearia, p_diego,
     tstzrange((v_hoje + 10)::timestamp at time zone c_tz, (v_hoje + 13)::timestamp at time zone c_tz, '[)'),
     'Férias'),
    (v_barbearia, null,
     tstzrange(make_date(extract(year from v_hoje)::int, 12, 25)::timestamp at time zone c_tz,
               make_date(extract(year from v_hoje)::int, 12, 26)::timestamp at time zone c_tz, '[)'),
     'Natal');

  -- Equipe (se os usuários existirem)
  if v_dono_user is not null then
    insert into public.membros (barbearia_id, user_id, papel, profissional_id, nome, email)
    values (v_barbearia, v_dono_user, 'dono', p_rafael, 'Rafael', 'dono@demo.local');
  end if;
  if v_colab_user is not null then
    insert into public.membros (barbearia_id, user_id, papel, profissional_id, nome, email)
    values (v_barbearia, v_colab_user, 'colaborador', p_bruno, 'Bruno', 'colaborador@demo.local');
  end if;

  -- ---------------------------------------------------------------------------
  -- 40 clientes. Os 8 últimos são "sumidos" (não vêm há mais de 60 dias).
  -- ---------------------------------------------------------------------------
  with nomes(n, nome) as (
    select row_number() over (), nome from unnest(array[
      'Lucas Oliveira','Gabriel Santos','Matheus Souza','Pedro Lima','Guilherme Costa',
      'Rafael Pereira','Felipe Almeida','Gustavo Ribeiro','Bruno Carvalho','Thiago Gomes',
      'João Martins','Vinícius Rocha','Leonardo Dias','Eduardo Barbosa','Rodrigo Araújo',
      'André Fernandes','Daniel Cardoso','Marcelo Teixeira','Caio Moreira','Henrique Nunes',
      'Igor Mendes','Otávio Freitas','Samuel Castro','Renato Pinto','Fábio Correia',
      'Diego Batista','Júlio Ramos','Murilo Vieira','Enzo Monteiro','Arthur Lopes',
      'Paulo Machado','Ricardo Farias','Sérgio Cunha','Alexandre Reis','Márcio Duarte',
      'Leandro Campos','Wagner Moura','César Azevedo','Fernando Prado','Roberto Viana'
    ]) nome
  )
  insert into public.clientes (barbearia_id, nome, whatsapp, created_at)
  select v_barbearia, nome, '+55119' || lpad((87000000 + n * 1371)::text, 8, '0'), now() - interval '120 days'
  from nomes;

  select array_agg(id order by whatsapp) into v_clientes from public.clientes where barbearia_id = v_barbearia;
  v_ativos  := v_clientes[1:32];
  v_sumidos := v_clientes[33:40];

  -- ---------------------------------------------------------------------------
  -- Histórico (90 dias) + agenda futura (14 dias), em slots de hora cheia
  -- ---------------------------------------------------------------------------
  for v_dia in select d::date from generate_series(v_hoje - 90, v_hoje + 14, interval '1 day') d loop
    continue when v_dia = v_hoje; -- hoje fica livre para testar a página pública

    for v_faixa in
      select h.profissional_id, h.inicio, h.fim
      from public.horarios_trabalho h
      where h.barbearia_id = v_barbearia and h.dia_semana = extract(dow from v_dia)
    loop
      -- respeita férias do Diego
      continue when exists (
        select 1 from public.bloqueios b
        where b.barbearia_id = v_barbearia
          and (b.profissional_id is null or b.profissional_id = v_faixa.profissional_id)
          and b.periodo && tstzrange(v_dia::timestamp at time zone c_tz, (v_dia + 1)::timestamp at time zone c_tz)
      );

      v_slot := v_dia + v_faixa.inicio;
      while v_slot + interval '60 minutes' <= v_dia + v_faixa.fim loop
        v_r := random();
        -- ocupação maior no passado e às sextas/sábados
        if (v_dia < v_hoje and v_r < case when extract(dow from v_dia) in (5, 6) then 0.75 else 0.5 end)
           or (v_dia > v_hoje and v_r < 0.3) then

          v_prof := v_faixa.profissional_id;
          v_serv := (array[s_corte, s_corte, s_corte, s_combo, s_combo, s_barba, s_pezinho, s_sobrancel, s_hidrata])
                    [1 + floor(random() * 9)::int];

          select coalesce(ps.duracao_min, s.duracao_min), coalesce(ps.preco_centavos, s.preco_centavos)
            into v_dur, v_preco
          from public.servicos s
          join public.profissional_servicos ps on ps.servico_id = s.id and ps.profissional_id = v_prof
          where s.id = v_serv;

          -- sumidos só aparecem antes de 60 dias atrás
          if v_dia < v_hoje - 60 and random() < 0.3 then
            v_cliente := v_sumidos[1 + floor(random() * array_length(v_sumidos, 1))::int];
          else
            -- distribuição desigual: alguns clientes são bem mais frequentes
            v_cliente := v_ativos[1 + floor(power(random(), 1.6) * array_length(v_ativos, 1))::int];
          end if;

          v_r := random();
          if v_dia < v_hoje then
            v_status := case when v_r < 0.85 then 'concluido' when v_r < 0.92 then 'faltou' else 'cancelado' end;
          else
            v_status := case when v_r < 0.6 then 'agendado' else 'confirmado' end;
          end if;

          v_inicio := v_slot at time zone c_tz;

          insert into public.agendamentos (barbearia_id, cliente_id, profissional_id, periodo, status, origem,
                                           valor_total_centavos, created_at,
                                           concluido_em, cancelado_em, cancelado_por, confirmado_em)
          values (v_barbearia, v_cliente, v_prof,
                  tstzrange(v_inicio, v_inicio + make_interval(mins => v_dur), '[)'),
                  v_status, case when random() < 0.7 then 'online' else 'balcao' end,
                  v_preco, v_inicio - make_interval(days => 1 + floor(random() * 6)::int),
                  case when v_status = 'concluido' then v_inicio + make_interval(mins => v_dur) end,
                  case when v_status = 'cancelado' then v_inicio - interval '5 hours' end,
                  case when v_status = 'cancelado' then 'cliente' end,
                  case when v_status = 'confirmado' then v_inicio - interval '1 day' end)
          returning id into v_ag;

          insert into public.agendamento_itens (barbearia_id, agendamento_id, servico_id, nome, preco_centavos, duracao_min)
          select v_barbearia, v_ag, s.id, s.nome, v_preco, v_dur from public.servicos s where s.id = v_serv;
        end if;

        v_slot := v_slot + interval '60 minutes';
      end loop;
    end loop;
  end loop;

  -- ---------------------------------------------------------------------------
  -- Fase 2: comissões, caixa e CRM
  -- ---------------------------------------------------------------------------
  -- barbearia de demonstração não paga assinatura
  update public.assinaturas set status = 'isenta', acesso_ate = 'infinity' where barbearia_id = v_barbearia;

  update public.profissionais set comissao_percentual = 0  where id = p_rafael; -- dono
  update public.profissionais set comissao_percentual = 50 where id = p_bruno;
  update public.profissionais set comissao_percentual = 45 where id = p_diego;
  -- platinado dá mais trabalho e usa mais produto: comissão menor
  update public.profissional_servicos set comissao_percentual = 35
  where profissional_id = p_diego and servico_id = s_platinado;

  -- forma de pagamento dos atendimentos passados (o trigger lança caixa e comissão)
  update public.agendamentos
     set forma_pagamento = (array['pix', 'pix', 'pix', 'credito', 'debito', 'dinheiro'])[1 + floor(random() * 6)::int]
   where barbearia_id = v_barbearia and status = 'concluido';

  -- aniversários de parte dos clientes
  update public.clientes
     set data_nascimento = date '1975-01-01' + floor(random() * 365 * 30)::int
   where barbearia_id = v_barbearia and random() < 0.7;

  declare
    v_mes date;
  begin
    for v_mes in
      select m::date from generate_series(date_trunc('month', v_hoje - 90), date_trunc('month', v_hoje), interval '1 month') m
    loop
      -- comissões já pagas até o mês retrasado (o mês passado e o atual ficam em aberto)
      if v_mes < date_trunc('month', v_hoje) - interval '1 month' then
        perform app.registrar_pagamento_comissoes(v_barbearia, p, v_mes, (v_mes + interval '1 month' - interval '1 day')::date, 'pix', v_dono_user)
        from unnest(array[p_bruno, p_diego]) p
        where exists (select 1 from public.comissoes c
                      where c.profissional_id = p and c.pagamento_id is null and c.valor_centavos > 0
                        and c.data between v_mes and (v_mes + interval '1 month' - interval '1 day')::date);
      end if;

      -- despesas fixas e algumas vendas de produto
      insert into public.lancamentos (barbearia_id, tipo, categoria, descricao, valor_centavos, forma_pagamento, data, criado_por)
      select v_barbearia, x.tipo, x.categoria, x.descricao, x.valor, x.forma, least(v_mes + x.dia, v_hoje), v_dono_user
      from (values
        ('saida',   'Aluguel',         'Aluguel do salão',             250000, 'pix',      4),
        ('saida',   'Contas',          'Energia e água',                38000, 'pix',      9),
        ('saida',   'Produtos',        'Pomadas, lâminas e toalhas',    62000, 'credito', 12),
        ('entrada', 'Venda de produto','Pomada modeladora (3 un.)',     13500, 'pix',     15),
        ('entrada', 'Venda de produto','Óleo para barba (2 un.)',        9000, 'dinheiro',21)
      ) as x(tipo, categoria, descricao, valor, forma, dia)
      where v_mes + x.dia <= v_hoje;
    end loop;
  end;

  -- ---------------------------------------------------------------------------
  -- Novidades: planos para os clientes e redes sociais
  -- ---------------------------------------------------------------------------
  update public.barbearias set instagram = 'navalhadeouro' where id = v_barbearia;

  insert into public.planos (barbearia_id, nome, descricao, tipo, preco_centavos, usos, validade_dias, servico_ids, ordem)
  values
    (v_barbearia, 'Clube do Corte', 'Corte sempre em dia: venha quantas vezes quiser no mês.',
     'assinatura', 11990, null, 30, array[s_corte, s_pezinho], 1),
    (v_barbearia, 'Pacote 4 cortes', 'Quatro cortes para usar em até 60 dias.',
     'pacote', 15990, 4, 60, array[s_corte], 2);

  raise notice 'Seed concluído: % agendamentos, % clientes.',
    (select count(*) from public.agendamentos where barbearia_id = v_barbearia),
    (select count(*) from public.clientes where barbearia_id = v_barbearia);
end
$seed$;
