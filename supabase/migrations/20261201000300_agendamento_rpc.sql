-- =============================================================================
-- Fase 1 · Funções de agendamento (RPC)
--
-- Públicas (anon):   barbearia_publica, horarios_livres, dias_com_horario,
--                    criar_agendamento_publico, agendamento_publico,
--                    confirmar_agendamento_publico, cancelar_agendamento_publico,
--                    slug_disponivel, convite_info
-- Painel (logado):   criar_barbearia, agendar_balcao, agenda_periodo,
--                    aceitar_convite, salvar_horarios_profissional
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Normaliza WhatsApp para E.164. Aceita "(11) 98765-4321", "11987654321",
-- "+55 11 98765-4321" etc. Números com 10/11 dígitos recebem o DDI 55.
-- -----------------------------------------------------------------------------
create or replace function app.normalizar_whatsapp(p_numero text)
returns text
language plpgsql immutable
set search_path = ''
as $$
declare
  v_digitos text := regexp_replace(coalesce(p_numero, ''), '\D', '', 'g');
begin
  if length(v_digitos) in (10, 11) then
    v_digitos := '55' || v_digitos;
  end if;
  if v_digitos !~ '^[1-9][0-9]{9,14}$' then
    raise exception 'WhatsApp inválido. Informe DDD + número.' using errcode = '22023';
  end if;
  return '+' || v_digitos;
end;
$$;

-- -----------------------------------------------------------------------------
-- Duração e preço de um conjunto de serviços para um profissional.
-- completo = o profissional faz todos os serviços pedidos.
-- -----------------------------------------------------------------------------
create or replace function app.resumo_servicos(p_barbearia uuid, p_profissional uuid, p_servicos uuid[])
returns table (duracao_min integer, preco_centavos integer, completo boolean)
language sql stable security definer
set search_path = ''
as $$
  select
    coalesce(sum(coalesce(ps.duracao_min, s.duracao_min)), 0)::integer,
    coalesce(sum(coalesce(ps.preco_centavos, s.preco_centavos)), 0)::integer,
    count(*) > 0
      and count(*) = (select count(distinct x) from unnest(p_servicos) x)
  from public.servicos s
  join public.profissional_servicos ps
    on ps.servico_id = s.id and ps.profissional_id = p_profissional
  where s.barbearia_id = p_barbearia
    and s.ativo
    and s.id = any (p_servicos);
$$;

-- -----------------------------------------------------------------------------
-- Horários livres de UM profissional em UMA data (data no fuso da barbearia).
-- Respeita: faixas de trabalho, passo da grade, antecedência mínima,
-- janela máxima, agendamentos ativos e bloqueios.
-- -----------------------------------------------------------------------------
create or replace function app.slots_livres(p_barbearia uuid, p_profissional uuid, p_data date, p_duracao integer)
returns setof timestamptz
language sql stable security definer
set search_path = ''
as $$
  with b as (
    select timezone, intervalo_slot_min, antecedencia_min_minutos, janela_max_dias,
           (now() at time zone timezone)::date as hoje
    from public.barbearias
    where id = p_barbearia and ativo
  ),
  faixas as (
    select (p_data + h.inicio) at time zone b.timezone as ini,
           (p_data + h.fim)    at time zone b.timezone as fim,
           b.intervalo_slot_min as passo
    from public.horarios_trabalho h, b
    where h.profissional_id = p_profissional
      and h.barbearia_id = p_barbearia
      and h.dia_semana = extract(dow from p_data)
      and p_duracao > 0
      and p_data between b.hoje and b.hoje + b.janela_max_dias
  ),
  candidatos as (
    select distinct gs as inicio
    from faixas f,
         generate_series(f.ini, f.fim - make_interval(mins => p_duracao), make_interval(mins => f.passo)) gs
  )
  select c.inicio
  from candidatos c, b
  where c.inicio >= now() + make_interval(mins => b.antecedencia_min_minutos)
    and not exists (
      select 1 from public.agendamentos a
      where a.profissional_id = p_profissional
        and a.status in ('agendado', 'confirmado', 'concluido')
        and a.periodo && tstzrange(c.inicio, c.inicio + make_interval(mins => p_duracao), '[)')
    )
    and not exists (
      select 1 from public.bloqueios bl
      where bl.barbearia_id = p_barbearia
        and (bl.profissional_id is null or bl.profissional_id = p_profissional)
        and bl.periodo && tstzrange(c.inicio, c.inicio + make_interval(mins => p_duracao), '[)')
    )
  order by c.inicio;
$$;

-- -----------------------------------------------------------------------------
-- Cria/atualiza cliente pelo WhatsApp e devolve o id
-- -----------------------------------------------------------------------------
create or replace function app.upsert_cliente(p_barbearia uuid, p_nome text, p_whatsapp text)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_nome text := btrim(regexp_replace(coalesce(p_nome, ''), '\s+', ' ', 'g'));
begin
  if char_length(v_nome) < 2 then
    raise exception 'Informe seu nome.' using errcode = '22023';
  end if;

  insert into public.clientes (barbearia_id, nome, whatsapp)
  values (p_barbearia, left(v_nome, 120), app.normalizar_whatsapp(p_whatsapp))
  on conflict (barbearia_id, whatsapp) do update set updated_at = now()
  returning id into v_id;

  return v_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Insere o agendamento + itens. Traduz conflito de horário em erro amigável.
-- -----------------------------------------------------------------------------
create or replace function app.inserir_agendamento(
  p_barbearia uuid,
  p_profissional uuid,
  p_cliente uuid,
  p_servicos uuid[],
  p_inicio timestamptz,
  p_origem text,
  p_criado_por uuid,
  p_observacoes text default null,
  p_adicionais uuid[] default '{}'
)
returns public.agendamentos
language plpgsql security definer
set search_path = ''
as $$
declare
  v_resumo record;
  v_ag public.agendamentos;
begin
  select * into v_resumo from app.resumo_servicos(p_barbearia, p_profissional, p_servicos);
  if not coalesce(v_resumo.completo, false) then
    raise exception 'Este profissional não realiza todos os serviços escolhidos.' using errcode = 'P0001';
  end if;

  begin
    insert into public.agendamentos (
      barbearia_id, cliente_id, profissional_id, periodo, origem,
      valor_total_centavos, observacoes, criado_por
    ) values (
      p_barbearia, p_cliente, p_profissional,
      tstzrange(p_inicio, p_inicio + make_interval(mins => v_resumo.duracao_min), '[)'),
      p_origem, v_resumo.preco_centavos, nullif(btrim(p_observacoes), ''), p_criado_por
    )
    returning * into v_ag;
  exception when exclusion_violation then
    raise exception 'Esse horário acabou de ser ocupado. Escolha outro, por favor.'
      using errcode = 'P0001', hint = 'HORARIO_OCUPADO';
  end;

  insert into public.agendamento_itens (barbearia_id, agendamento_id, servico_id, nome, preco_centavos, duracao_min, adicional, ordem)
  select p_barbearia, v_ag.id, s.id, s.nome,
         coalesce(ps.preco_centavos, s.preco_centavos),
         coalesce(ps.duracao_min, s.duracao_min),
         s.id = any (coalesce(p_adicionais, '{}')),
         (array_position(p_servicos, s.id))::smallint
  from public.servicos s
  join public.profissional_servicos ps on ps.servico_id = s.id and ps.profissional_id = p_profissional
  where s.barbearia_id = p_barbearia and s.id = any (p_servicos);

  return v_ag;
end;
$$;

revoke all on all functions in schema app from public;
grant execute on function app.is_membro(uuid), app.is_dono(uuid), app.meu_profissional_id(uuid)
  to authenticated, service_role;

-- =============================================================================
-- RPCs PÚBLICAS
-- =============================================================================

-- Dados da vitrine pública: barbearia, serviços e profissionais ativos
create or replace function public.barbearia_publica(p_slug text)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', b.id,
    'slug', b.slug,
    'nome', b.nome,
    'descricao', b.descricao,
    'telefone', b.telefone,
    'endereco', b.endereco,
    'logo_url', b.logo_url,
    'cor_primaria', b.cor_primaria,
    'timezone', b.timezone,
    'janela_max_dias', b.janela_max_dias,
    'servicos', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'nome', s.nome, 'descricao', s.descricao,
        'preco_centavos', s.preco_centavos, 'duracao_min', s.duracao_min
      ) order by s.ordem, s.nome)
      from public.servicos s
      where s.barbearia_id = b.id and s.ativo
        and exists (
          select 1 from public.profissional_servicos ps
          join public.profissionais p on p.id = ps.profissional_id and p.ativo
          where ps.servico_id = s.id
        )
    ), '[]'::jsonb),
    'profissionais', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'nome', p.nome, 'foto_url', p.foto_url, 'bio', p.bio,
        'servicos', coalesce((
          select jsonb_agg(jsonb_build_object(
            'servico_id', ps.servico_id,
            'preco_centavos', coalesce(ps.preco_centavos, s.preco_centavos),
            'duracao_min', coalesce(ps.duracao_min, s.duracao_min)
          ))
          from public.profissional_servicos ps
          join public.servicos s on s.id = ps.servico_id and s.ativo
          where ps.profissional_id = p.id
        ), '[]'::jsonb)
      ) order by p.ordem, p.nome)
      from public.profissionais p
      where p.barbearia_id = b.id and p.ativo
    ), '[]'::jsonb)
  )
  from public.barbearias b
  where b.slug = lower(p_slug) and b.ativo;
$$;

-- Horários livres de uma data para um conjunto de serviços.
-- p_profissional null = qualquer profissional que faça todos os serviços.
create or replace function public.horarios_livres(
  p_slug text,
  p_servicos uuid[],
  p_data date,
  p_profissional uuid default null
)
returns table (profissional_id uuid, inicio timestamptz, duracao_min integer, preco_centavos integer)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if coalesce(cardinality(p_servicos), 0) = 0 or cardinality(p_servicos) > 10 then
    raise exception 'Escolha de 1 a 10 serviços.' using errcode = '22023';
  end if;

  return query
  select p.id, s.inicio, r.duracao_min, r.preco_centavos
  from public.barbearias b
  join public.profissionais p on p.barbearia_id = b.id and p.ativo
  cross join lateral app.resumo_servicos(b.id, p.id, p_servicos) r
  cross join lateral app.slots_livres(b.id, p.id, p_data, r.duracao_min) s(inicio)
  where b.slug = lower(p_slug) and b.ativo
    and r.completo
    and (p_profissional is null or p.id = p_profissional)
  order by s.inicio, p.ordem, p.nome;
end;
$$;

-- Quais dias (dentro da janela) têm pelo menos um horário livre
create or replace function public.dias_com_horario(
  p_slug text,
  p_servicos uuid[],
  p_profissional uuid default null
)
returns setof date
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_b public.barbearias;
  v_hoje date;
begin
  select * into v_b from public.barbearias where slug = lower(p_slug) and ativo;
  if not found or coalesce(cardinality(p_servicos), 0) = 0 or cardinality(p_servicos) > 10 then
    return;
  end if;
  v_hoje := (now() at time zone v_b.timezone)::date;

  return query
  select d::date
  from generate_series(v_hoje, v_hoje + v_b.janela_max_dias, interval '1 day') d
  where exists (
    select 1
    from public.profissionais p
    cross join lateral app.resumo_servicos(v_b.id, p.id, p_servicos) r
    cross join lateral app.slots_livres(v_b.id, p.id, d::date, r.duracao_min) s
    where p.barbearia_id = v_b.id and p.ativo and r.completo
      and (p_profissional is null or p.id = p_profissional)
  )
  order by 1;
end;
$$;

-- Cria agendamento a partir da página pública
create or replace function public.criar_agendamento_publico(
  p_slug text,
  p_servicos uuid[],
  p_inicio timestamptz,
  p_nome text,
  p_whatsapp text,
  p_profissional uuid default null,
  p_adicionais uuid[] default '{}'
)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_b public.barbearias;
  v_data date;
  v_prof uuid;
  v_cliente uuid;
  v_futuros integer;
  v_ag public.agendamentos;
begin
  select * into v_b from public.barbearias where slug = lower(p_slug) and ativo;
  if not found then
    raise exception 'Barbearia não encontrada.' using errcode = 'P0002';
  end if;

  v_data := (p_inicio at time zone v_b.timezone)::date;

  -- Escolhe o profissional: o informado (se o horário for válido para ele)
  -- ou, em "sem preferência", o que tiver menos atendimentos no dia.
  select h.profissional_id into v_prof
  from public.horarios_livres(p_slug, p_servicos, v_data, p_profissional) h
  where h.inicio = p_inicio
  order by (
    select count(*) from public.agendamentos a
    where a.profissional_id = h.profissional_id
      and a.status in ('agendado', 'confirmado', 'concluido')
      and (lower(a.periodo) at time zone v_b.timezone)::date = v_data
  ), random()
  limit 1;

  if v_prof is null then
    raise exception 'Esse horário não está mais disponível. Escolha outro, por favor.'
      using errcode = 'P0001', hint = 'HORARIO_OCUPADO';
  end if;

  v_cliente := app.upsert_cliente(v_b.id, p_nome, p_whatsapp);

  select count(*) into v_futuros
  from public.agendamentos a
  where a.cliente_id = v_cliente
    and a.status in ('agendado', 'confirmado')
    and lower(a.periodo) > now();
  if v_futuros >= v_b.max_agendamentos_futuros then
    raise exception 'Você já tem % agendamento(s) futuro(s) aqui. Cancele um para marcar outro.', v_futuros
      using errcode = 'P0001', hint = 'LIMITE_AGENDAMENTOS';
  end if;

  v_ag := app.inserir_agendamento(
    v_b.id, v_prof, v_cliente, p_servicos, p_inicio, 'online', null, null, p_adicionais
  );

  return jsonb_build_object(
    'token', v_ag.token_publico,
    'inicio', lower(v_ag.periodo),
    'fim', upper(v_ag.periodo),
    'profissional_id', v_ag.profissional_id,
    'valor_total_centavos', v_ag.valor_total_centavos
  );
end;
$$;

-- Consulta do agendamento pelo token do link (sem login)
create or replace function public.agendamento_publico(p_token uuid)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', a.id,
    'status', a.status,
    'inicio', lower(a.periodo),
    'fim', upper(a.periodo),
    'valor_total_centavos', a.valor_total_centavos,
    'cliente_nome', c.nome,
    'profissional_nome', p.nome,
    'barbearia', jsonb_build_object(
      'nome', b.nome, 'slug', b.slug, 'endereco', b.endereco,
      'telefone', b.telefone, 'timezone', b.timezone, 'cor_primaria', b.cor_primaria
    ),
    'itens', coalesce((
      select jsonb_agg(jsonb_build_object('nome', i.nome, 'preco_centavos', i.preco_centavos,
                                          'duracao_min', i.duracao_min, 'adicional', i.adicional)
                       order by i.ordem)
      from public.agendamento_itens i where i.agendamento_id = a.id
    ), '[]'::jsonb),
    'pode_cancelar', a.status in ('agendado', 'confirmado')
      and lower(a.periodo) > now() + make_interval(mins => b.antecedencia_cancelamento_min),
    'pode_confirmar', a.status = 'agendado' and lower(a.periodo) > now(),
    'antecedencia_cancelamento_min', b.antecedencia_cancelamento_min
  )
  from public.agendamentos a
  join public.clientes c on c.id = a.cliente_id
  join public.profissionais p on p.id = a.profissional_id
  join public.barbearias b on b.id = a.barbearia_id
  where a.token_publico = p_token;
$$;

create or replace function public.confirmar_agendamento_publico(p_token uuid)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  update public.agendamentos
     set status = 'confirmado'
   where token_publico = p_token
     and status = 'agendado'
     and lower(periodo) > now()
  returning id into v_id;

  if v_id is null and not exists (
    select 1 from public.agendamentos where token_publico = p_token and status = 'confirmado'
  ) then
    raise exception 'Não é possível confirmar este agendamento.' using errcode = 'P0001';
  end if;

  return public.agendamento_publico(p_token);
end;
$$;

create or replace function public.cancelar_agendamento_publico(p_token uuid)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_ag public.agendamentos;
  v_b public.barbearias;
begin
  select * into v_ag from public.agendamentos where token_publico = p_token for update;
  if not found then
    raise exception 'Agendamento não encontrado.' using errcode = 'P0002';
  end if;
  select * into v_b from public.barbearias where id = v_ag.barbearia_id;

  if v_ag.status not in ('agendado', 'confirmado') then
    raise exception 'Este agendamento não pode mais ser cancelado.' using errcode = 'P0001';
  end if;
  if lower(v_ag.periodo) <= now() + make_interval(mins => v_b.antecedencia_cancelamento_min) then
    raise exception 'Cancelamento pelo link só até % min antes. Fale com a barbearia.',
      v_b.antecedencia_cancelamento_min using errcode = 'P0001';
  end if;

  update public.agendamentos
     set status = 'cancelado', cancelado_por = 'cliente', cancelado_em = now()
   where id = v_ag.id;

  return public.agendamento_publico(p_token);
end;
$$;

create or replace function public.slug_disponivel(p_slug text)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select lower(p_slug) ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
     and char_length(p_slug) between 3 and 60
     and not exists (select 1 from public.barbearias where slug = lower(p_slug));
$$;

create or replace function public.convite_info(p_token uuid)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'barbearia_nome', b.nome,
    'email', c.email,
    'papel', c.papel,
    'valido', c.aceito_em is null and c.expira_em > now()
  )
  from public.convites c
  join public.barbearias b on b.id = c.barbearia_id
  where c.token = p_token;
$$;

-- =============================================================================
-- RPCs DO PAINEL (usuário logado)
-- =============================================================================

-- Cria a barbearia e torna o usuário dono. Opcionalmente já cadastra o dono
-- como profissional, com horário padrão seg–sáb 09–12 e 13–19.
create or replace function public.criar_barbearia(
  p_nome text,
  p_slug text,
  p_dono_atende boolean default true,
  p_nome_profissional text default null
)
returns uuid
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_prof uuid;
  v_email text := auth.jwt() ->> 'email';
begin
  if v_uid is null then
    raise exception 'Faça login para criar uma barbearia.' using errcode = '42501';
  end if;
  if not public.slug_disponivel(p_slug) then
    raise exception 'Esse endereço (slug) já está em uso ou é inválido.' using errcode = '23505';
  end if;

  insert into public.barbearias (nome, slug) values (btrim(p_nome), lower(p_slug))
  returning id into v_id;

  if p_dono_atende then
    insert into public.profissionais (barbearia_id, nome)
    values (v_id, coalesce(nullif(btrim(p_nome_profissional), ''), split_part(coalesce(v_email, 'Dono'), '@', 1)))
    returning id into v_prof;

    insert into public.horarios_trabalho (barbearia_id, profissional_id, dia_semana, inicio, fim)
    select v_id, v_prof, d, f.ini, f.fim
    from generate_series(1, 6) d,
         (values (time '09:00', time '12:00'), (time '13:00', time '19:00')) f(ini, fim);
  end if;

  insert into public.membros (barbearia_id, user_id, papel, profissional_id, nome, email)
  values (v_id, v_uid, 'dono', v_prof, nullif(btrim(p_nome_profissional), ''), v_email);

  return v_id;
end;
$$;

-- Agendamento feito pela equipe (balcão / telefone / encaixe).
-- Não exige a grade de horários, mas continua impedindo sobreposição.
create or replace function public.agendar_balcao(
  p_barbearia uuid,
  p_profissional uuid,
  p_servicos uuid[],
  p_inicio timestamptz,
  p_nome text,
  p_whatsapp text,
  p_observacoes text default null
)
returns uuid
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_cliente uuid;
  v_ag public.agendamentos;
begin
  -- coalesce: sem vínculo, meu_profissional_id é null e a comparação daria null
  if not (app.is_dono(p_barbearia)
          or coalesce(app.meu_profissional_id(p_barbearia) = p_profissional, false)) then
    raise exception 'Sem permissão para agendar para este profissional.' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_servicos), 0) = 0 then
    raise exception 'Escolha pelo menos um serviço.' using errcode = '22023';
  end if;

  v_cliente := app.upsert_cliente(p_barbearia, p_nome, p_whatsapp);
  v_ag := app.inserir_agendamento(
    p_barbearia, p_profissional, v_cliente, p_servicos, p_inicio, 'balcao', auth.uid(), p_observacoes
  );
  return v_ag.id;
end;
$$;

-- Agenda de um período (datas no fuso da barbearia). Roda com as permissões
-- de quem chama (security invoker), então o RLS filtra o colaborador.
create or replace function public.agenda_periodo(
  p_barbearia uuid,
  p_de date,
  p_ate date,
  p_profissional uuid default null
)
returns table (
  id uuid,
  profissional_id uuid,
  cliente_id uuid,
  cliente_nome text,
  cliente_whatsapp text,
  inicio timestamptz,
  fim timestamptz,
  status text,
  origem text,
  valor_total_centavos integer,
  observacoes text,
  servicos text,
  token_publico uuid
)
language sql stable security invoker
set search_path = ''
as $$
  with tz as (select timezone from public.barbearias where id = p_barbearia)
  select a.id, a.profissional_id, a.cliente_id, c.nome, c.whatsapp,
         lower(a.periodo), upper(a.periodo), a.status, a.origem,
         a.valor_total_centavos, a.observacoes,
         (select string_agg(i.nome, ' + ' order by i.ordem)
            from public.agendamento_itens i where i.agendamento_id = a.id),
         a.token_publico
  from public.agendamentos a
  cross join tz
  left join public.clientes c on c.id = a.cliente_id
  where a.barbearia_id = p_barbearia
    and a.periodo && tstzrange(p_de::timestamp at time zone tz.timezone,
                               (p_ate + 1)::timestamp at time zone tz.timezone, '[)')
    and (p_profissional is null or a.profissional_id = p_profissional)
  order by lower(a.periodo);
$$;

-- Aceita um convite: o e-mail logado precisa ser o do convite
create or replace function public.aceitar_convite(p_token uuid)
returns uuid
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_c public.convites;
  v_email text := lower(auth.jwt() ->> 'email');
begin
  if auth.uid() is null then
    raise exception 'Faça login para aceitar o convite.' using errcode = '42501';
  end if;

  select * into v_c from public.convites where token = p_token for update;
  if not found or v_c.aceito_em is not null or v_c.expira_em <= now() then
    raise exception 'Convite inválido ou expirado.' using errcode = 'P0001';
  end if;
  if lower(v_c.email) <> coalesce(v_email, '') then
    raise exception 'Este convite foi enviado para %. Entre com esse e-mail.', v_c.email using errcode = '42501';
  end if;

  insert into public.membros (barbearia_id, user_id, papel, profissional_id, email)
  values (v_c.barbearia_id, auth.uid(), v_c.papel, v_c.profissional_id, v_email)
  on conflict (barbearia_id, user_id) do update
    set papel = excluded.papel,
        profissional_id = coalesce(excluded.profissional_id, public.membros.profissional_id);

  update public.convites set aceito_em = now() where id = v_c.id;
  return v_c.barbearia_id;
end;
$$;

-- Substitui todas as faixas de horário de um profissional (atômico)
-- p_faixas: [{"dia_semana":1,"inicio":"09:00","fim":"12:00"}, ...]
create or replace function public.salvar_horarios_profissional(p_profissional uuid, p_faixas jsonb)
returns void
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_barbearia uuid;
begin
  select barbearia_id into v_barbearia from public.profissionais where id = p_profissional;
  if v_barbearia is null or not app.is_dono(v_barbearia) then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;

  delete from public.horarios_trabalho where profissional_id = p_profissional;

  insert into public.horarios_trabalho (barbearia_id, profissional_id, dia_semana, inicio, fim)
  select v_barbearia, p_profissional, (f ->> 'dia_semana')::smallint, (f ->> 'inicio')::time, (f ->> 'fim')::time
  from jsonb_array_elements(coalesce(p_faixas, '[]'::jsonb)) f;
end;
$$;

-- -----------------------------------------------------------------------------
-- Permissões de execução
-- -----------------------------------------------------------------------------
revoke all on function
  public.barbearia_publica(text),
  public.horarios_livres(text, uuid[], date, uuid),
  public.dias_com_horario(text, uuid[], uuid),
  public.criar_agendamento_publico(text, uuid[], timestamptz, text, text, uuid, uuid[]),
  public.agendamento_publico(uuid),
  public.confirmar_agendamento_publico(uuid),
  public.cancelar_agendamento_publico(uuid),
  public.slug_disponivel(text),
  public.convite_info(uuid),
  public.criar_barbearia(text, text, boolean, text),
  public.agendar_balcao(uuid, uuid, uuid[], timestamptz, text, text, text),
  public.agenda_periodo(uuid, date, date, uuid),
  public.aceitar_convite(uuid),
  public.salvar_horarios_profissional(uuid, jsonb)
from public, anon, authenticated;

grant execute on function
  public.barbearia_publica(text),
  public.horarios_livres(text, uuid[], date, uuid),
  public.dias_com_horario(text, uuid[], uuid),
  public.criar_agendamento_publico(text, uuid[], timestamptz, text, text, uuid, uuid[]),
  public.agendamento_publico(uuid),
  public.confirmar_agendamento_publico(uuid),
  public.cancelar_agendamento_publico(uuid),
  public.slug_disponivel(text),
  public.convite_info(uuid)
to anon, authenticated;

grant execute on function
  public.criar_barbearia(text, text, boolean, text),
  public.agendar_balcao(uuid, uuid, uuid[], timestamptz, text, text, text),
  public.agenda_periodo(uuid, date, date, uuid),
  public.aceitar_convite(uuid),
  public.salvar_horarios_profissional(uuid, jsonb)
to authenticated;

-- -----------------------------------------------------------------------------
-- Realtime: página pública escuta ocupacao_publica; painel escuta agendamentos
-- -----------------------------------------------------------------------------
alter publication supabase_realtime add table public.ocupacao_publica, public.agendamentos;
