-- =============================================================================
-- Novidades 8 · Uma fila para cada barbeiro
--
--   * Cada barbeiro que atende por ordem de chegada tem a sua própria fila.
--     O cliente escolhe o barbeiro ao entrar (com um barbeiro só, vai direto
--     para ele) e a posição e a espera contam só a fila daquele barbeiro.
--   * A página pública mostra a fila de cada barbeiro separada.
--   * Entradas antigas sem barbeiro escolhido continuam com a regra de antes.
-- =============================================================================

-- Barbeiro da fila quando o cliente não escolheu: só vale se houver um só
create or replace function app.barbeiro_unico_fila(p_barbearia uuid)
returns uuid
language sql stable security definer
set search_path = ''
as $$
  select case when count(*) = 1 then (array_agg(p.id))[1] end
  from public.profissionais p
  where p.barbearia_id = p_barbearia and p.ativo and p.modo_atendimento in ('fila', 'ambos');
$$;

-- Situação de uma entrada: posição e espera dentro da fila do barbeiro dela
create or replace function app.situacao_fila(p_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_f public.fila;
  v_barbeiros integer := 1;
  v_a_frente integer := 0;
  v_minutos integer := 0;
begin
  select * into v_f from public.fila where id = p_id;
  if not found then
    return null;
  end if;

  if v_f.status = 'aguardando' then
    if v_f.profissional_id is not null then
      select count(*), coalesce(sum(app.duracao_fila(f.barbearia_id, f.servico_ids)), 0)
        into v_a_frente, v_minutos
      from public.fila f
      where f.barbearia_id = v_f.barbearia_id
        and f.data = v_f.data
        and f.status = 'aguardando'
        and f.profissional_id = v_f.profissional_id
        and (f.created_at, f.id) < (v_f.created_at, v_f.id);
    else
      -- entrada antiga, sem barbeiro: fila geral
      select count(*) into v_barbeiros
      from public.profissionais p
      where p.barbearia_id = v_f.barbearia_id and p.ativo and p.modo_atendimento in ('fila', 'ambos');
      select count(*), coalesce(sum(app.duracao_fila(f.barbearia_id, f.servico_ids)), 0)
        into v_a_frente, v_minutos
      from public.fila f
      where f.barbearia_id = v_f.barbearia_id
        and f.data = v_f.data
        and f.status = 'aguardando'
        and (f.created_at, f.id) < (v_f.created_at, v_f.id);
    end if;
  end if;

  return jsonb_build_object(
    'status', v_f.status,
    'posicao', case when v_f.status = 'aguardando' then v_a_frente + 1 end,
    'a_frente', v_a_frente,
    'estimativa_min', case when v_f.status = 'aguardando'
                           then ceil(v_minutos::numeric / greatest(v_barbeiros, 1))::integer end
  );
end;
$$;

-- Fila pública: totais e a fila de cada barbeiro
create or replace function public.fila_publica(p_slug text)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_b public.barbearias;
  v_hoje date;
  v_barbeiros integer;
  v_qtd integer;
  v_minutos integer;
begin
  select * into v_b from public.barbearias where slug = lower(p_slug) and ativo;
  if not found then
    return null;
  end if;
  v_hoje := (now() at time zone v_b.timezone)::date;

  select count(*) into v_barbeiros from public.profissionais p
  where p.barbearia_id = v_b.id and p.ativo and p.modo_atendimento in ('fila', 'ambos');

  select count(*), coalesce(sum(app.duracao_fila(f.barbearia_id, f.servico_ids)), 0)
    into v_qtd, v_minutos
  from public.fila f
  where f.barbearia_id = v_b.id and f.data = v_hoje and f.status = 'aguardando';

  return jsonb_build_object(
    'aberta', v_barbeiros > 0,
    'aguardando', v_qtd,
    'estimativa_min', ceil(v_minutos::numeric / greatest(v_barbeiros, 1))::integer,
    'sinal', case when app.tem_sinal_fila(v_b.id)
                  then jsonb_build_object('tipo', v_b.sinal_fila_tipo, 'valor', v_b.sinal_fila_valor) end,
    'barbeiros', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', p.id, 'nome', p.nome, 'foto_url', p.foto_url,
               'aguardando', q.qtd, 'estimativa_min', q.minutos)
             order by p.ordem, p.nome)
      from public.profissionais p
      cross join lateral (
        select count(*)::integer as qtd,
               coalesce(sum(app.duracao_fila(f.barbearia_id, f.servico_ids)), 0)::integer as minutos
        from public.fila f
        where f.barbearia_id = v_b.id and f.data = v_hoje and f.status = 'aguardando'
          and f.profissional_id = p.id
      ) q
      where p.barbearia_id = v_b.id and p.ativo and p.modo_atendimento in ('fila', 'ambos')
    ), '[]'::jsonb)
  );
end;
$$;

-- Entra na fila de um barbeiro
create or replace function public.entrar_fila(
  p_slug text,
  p_nome text,
  p_whatsapp text,
  p_servicos uuid[] default '{}',
  p_profissional uuid default null
)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_b public.barbearias;
  v_hoje date;
  v_whats text;
  v_cliente uuid;
  v_token uuid;
  v_servicos uuid[];
  v_sinal integer;
  v_prof uuid := p_profissional;
begin
  select * into v_b from public.barbearias where slug = lower(p_slug) and ativo;
  if not found then
    raise exception 'Barbearia não encontrada.' using errcode = 'P0002';
  end if;
  if not app.fila_aberta(v_b.id) then
    raise exception 'A fila desta barbearia está fechada agora.' using errcode = 'P0001';
  end if;
  if v_prof is null then
    v_prof := app.barbeiro_unico_fila(v_b.id);
    if v_prof is null then
      raise exception 'Escolha o barbeiro da fila.' using errcode = 'P0001', hint = 'ESCOLHER_BARBEIRO';
    end if;
  end if;
  if not exists (
    select 1 from public.profissionais p
    where p.id = v_prof and p.barbearia_id = v_b.id and p.ativo
      and p.modo_atendimento in ('fila', 'ambos')
  ) then
    raise exception 'Este profissional não está atendendo por ordem de chegada.' using errcode = 'P0001';
  end if;

  v_hoje := (now() at time zone v_b.timezone)::date;
  v_whats := app.normalizar_whatsapp(p_whatsapp);

  -- Serializa entradas do mesmo número (evita duas vagas em cliques repetidos)
  perform pg_advisory_xact_lock(hashtext(v_b.id::text || v_whats));

  select f.token_publico into v_token
  from public.fila f
  where f.barbearia_id = v_b.id and f.data = v_hoje and f.whatsapp = v_whats
    and f.status in ('aguardando_sinal', 'aguardando', 'chamado', 'em_atendimento');
  if v_token is not null then
    return jsonb_build_object('token', v_token, 'ja_estava', true);
  end if;

  v_servicos := app.filtrar_servicos(v_b.id, p_servicos);
  if app.tem_sinal_fila(v_b.id) and v_b.sinal_fila_tipo = 'percentual' and cardinality(v_servicos) = 0 then
    raise exception 'Escolha o que vai fazer para calcular o sinal.' using errcode = 'P0001', hint = 'ESCOLHER_SERVICO';
  end if;
  v_sinal := app.calcular_sinal_fila(v_b.id, v_servicos);

  v_cliente := app.upsert_cliente(v_b.id, p_nome, v_whats);

  insert into public.fila (barbearia_id, data, cliente_id, nome, whatsapp, profissional_id, servico_ids, origem,
                           status, sinal_centavos)
  values (v_b.id, v_hoje, v_cliente, left(btrim(regexp_replace(p_nome, '\s+', ' ', 'g')), 120), v_whats,
          v_prof, v_servicos, 'online',
          case when v_sinal > 0 then 'aguardando_sinal' else 'aguardando' end, v_sinal)
  returning token_publico into v_token;

  return jsonb_build_object('token', v_token, 'ja_estava', false, 'sinal_centavos', v_sinal);
end;
$$;

-- Balcão: também entra na fila de um barbeiro
create or replace function public.adicionar_fila_balcao(
  p_barbearia uuid,
  p_nome text,
  p_whatsapp text default null,
  p_servicos uuid[] default '{}',
  p_profissional uuid default null
)
returns uuid
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_tz text;
  v_whats text;
  v_cliente uuid;
  v_id uuid;
  v_prof uuid := p_profissional;
begin
  if not app.is_membro(p_barbearia) then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  select timezone into v_tz from public.barbearias where id = p_barbearia;

  if char_length(btrim(coalesce(p_nome, ''))) < 2 then
    raise exception 'Informe o nome.' using errcode = '22023';
  end if;
  if v_prof is null then
    v_prof := coalesce(app.barbeiro_unico_fila(p_barbearia), app.meu_profissional_id(p_barbearia));
    if v_prof is null then
      raise exception 'Escolha o barbeiro da fila.' using errcode = 'P0001', hint = 'ESCOLHER_BARBEIRO';
    end if;
  end if;
  if not exists (select 1 from public.profissionais p where p.id = v_prof and p.barbearia_id = p_barbearia and p.ativo) then
    raise exception 'Profissional não encontrado.' using errcode = 'P0001';
  end if;

  if nullif(btrim(coalesce(p_whatsapp, '')), '') is not null then
    v_whats := app.normalizar_whatsapp(p_whatsapp);
    v_cliente := app.upsert_cliente(p_barbearia, p_nome, v_whats);
  end if;

  begin
    insert into public.fila (barbearia_id, data, cliente_id, nome, whatsapp, profissional_id, servico_ids, origem)
    values (p_barbearia, (now() at time zone v_tz)::date, v_cliente, left(btrim(p_nome), 120), v_whats,
            v_prof, app.filtrar_servicos(p_barbearia, p_servicos), 'balcao')
    returning id into v_id;
  exception when unique_violation then
    raise exception 'Este WhatsApp já está na fila de hoje.' using errcode = 'P0001';
  end;
  return v_id;
end;
$$;

revoke all on function app.barbeiro_unico_fila(uuid) from public, anon, authenticated;
