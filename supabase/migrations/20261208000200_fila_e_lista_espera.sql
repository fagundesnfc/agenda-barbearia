-- =============================================================================
-- Novidades 2 · Fila por ordem de chegada e lista de espera
--
--   * Cada profissional escolhe como atende (modo_atendimento):
--       'agenda' → só horário marcado (padrão, como antes)
--       'fila'   → só ordem de chegada (some do agendamento online)
--       'ambos'  → aparece nos dois
--     A fila da barbearia fica aberta enquanto houver alguém em 'fila'/'ambos'.
--   * Fila: o cliente entra pelo link (ou é colocado no balcão) e acompanha a
--     posição pelo celular. A equipe chama o próximo e, ao iniciar o
--     atendimento, o sistema cria um agendamento "agora" (origem 'fila'),
--     que é fechado na agenda como qualquer outro (caixa e comissão).
--   * Lista de espera: sem horário no dia que queria, o cliente deixa o
--     nome. Se alguém cancelar, a barbearia avisa pelo WhatsApp.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Modo de atendimento por profissional
-- -----------------------------------------------------------------------------
alter table public.profissionais
  add column modo_atendimento text not null default 'agenda'
    check (modo_atendimento in ('agenda', 'fila', 'ambos'));

-- Atendimentos da fila viram agendamentos com origem 'fila'
alter table public.agendamentos drop constraint agendamentos_origem_check;
alter table public.agendamentos
  add constraint agendamentos_origem_check check (origem in ('online', 'balcao', 'fila'));

-- -----------------------------------------------------------------------------
-- Fila do dia
-- -----------------------------------------------------------------------------
create table public.fila (
  id uuid primary key default gen_random_uuid(),
  barbearia_id uuid not null references public.barbearias(id) on delete cascade,
  -- dia (no fuso da barbearia) em que a pessoa entrou na fila
  data date not null,
  cliente_id uuid,
  nome text not null check (char_length(btrim(nome)) between 2 and 120),
  whatsapp text check (whatsapp ~ '^\+[1-9][0-9]{9,14}$'),
  -- preferência do cliente (null = o primeiro livre)
  profissional_id uuid,
  -- quem chamou / está atendendo
  atendido_por uuid,
  servico_ids uuid[] not null default '{}',
  status text not null default 'aguardando'
    check (status in ('aguardando', 'chamado', 'em_atendimento', 'atendido', 'saiu')),
  origem text not null default 'online' check (origem in ('online', 'balcao')),
  token_publico uuid not null unique default gen_random_uuid(),
  agendamento_id uuid,
  chamado_em timestamptz,
  -- clock_timestamp: a ordem de chegada é a hora real do clique
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default now(),
  foreign key (cliente_id, barbearia_id)
    references public.clientes(id, barbearia_id) on delete set null (cliente_id),
  foreign key (profissional_id, barbearia_id)
    references public.profissionais(id, barbearia_id) on delete set null (profissional_id),
  foreign key (atendido_por, barbearia_id)
    references public.profissionais(id, barbearia_id) on delete set null (atendido_por),
  foreign key (agendamento_id, barbearia_id)
    references public.agendamentos(id, barbearia_id) on delete set null (agendamento_id)
);

create index fila_dia_idx on public.fila (barbearia_id, data, created_at);
-- a mesma pessoa não entra duas vezes na fila do dia
create unique index fila_whatsapp_ativo on public.fila (barbearia_id, data, whatsapp)
  where whatsapp is not null and status in ('aguardando', 'chamado', 'em_atendimento');

create trigger fila_updated_at before update on public.fila
  for each row execute function app.set_updated_at();

-- -----------------------------------------------------------------------------
-- Lista de espera
-- -----------------------------------------------------------------------------
create table public.lista_espera (
  id uuid primary key default gen_random_uuid(),
  barbearia_id uuid not null references public.barbearias(id) on delete cascade,
  cliente_id uuid not null,
  data date not null,
  profissional_id uuid,
  servico_ids uuid[] not null default '{}',
  turno text not null default 'qualquer' check (turno in ('qualquer', 'manha', 'tarde', 'noite')),
  status text not null default 'aguardando'
    check (status in ('aguardando', 'avisado', 'agendou', 'cancelado')),
  token_publico uuid not null unique default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (cliente_id, barbearia_id)
    references public.clientes(id, barbearia_id) on delete cascade,
  foreign key (profissional_id, barbearia_id)
    references public.profissionais(id, barbearia_id) on delete set null (profissional_id)
);

create index lista_espera_dia_idx on public.lista_espera (barbearia_id, data);
create unique index lista_espera_ativa on public.lista_espera (barbearia_id, cliente_id, data)
  where status in ('aguardando', 'avisado');

create trigger lista_espera_updated_at before update on public.lista_espera
  for each row execute function app.set_updated_at();

-- -----------------------------------------------------------------------------
-- Auxiliares
-- -----------------------------------------------------------------------------

-- A fila está aberta se algum profissional ativo atende por ordem de chegada
create or replace function app.fila_aberta(p_barbearia uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profissionais p
    where p.barbearia_id = p_barbearia and p.ativo and p.modo_atendimento in ('fila', 'ambos')
  );
$$;

-- Minutos previstos de uma entrada da fila (soma dos serviços; 30 se não escolheu)
create or replace function app.duracao_fila(p_barbearia uuid, p_servicos uuid[])
returns integer
language sql stable security definer
set search_path = ''
as $$
  select coalesce(nullif((
    select sum(s.duracao_min) from public.servicos s
    where s.barbearia_id = p_barbearia and s.id = any (coalesce(p_servicos, '{}'))
  ), 0), 30)::integer;
$$;

-- Serviços válidos (ativos, da barbearia), sem repetição
create or replace function app.filtrar_servicos(p_barbearia uuid, p_servicos uuid[])
returns uuid[]
language sql stable security definer
set search_path = ''
as $$
  select coalesce(array_agg(s.id order by s.ordem, s.nome), '{}')
  from public.servicos s
  where s.barbearia_id = p_barbearia and s.ativo and s.id = any (coalesce(p_servicos, '{}'));
$$;

-- Situação de uma entrada da fila: posição, quantos à frente e tempo estimado
create or replace function app.situacao_fila(p_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_f public.fila;
  v_barbeiros integer;
  v_a_frente integer := 0;
  v_minutos integer := 0;
begin
  select * into v_f from public.fila where id = p_id;
  if not found then
    return null;
  end if;

  select count(*) into v_barbeiros
  from public.profissionais p
  where p.barbearia_id = v_f.barbearia_id and p.ativo and p.modo_atendimento in ('fila', 'ambos');

  if v_f.status = 'aguardando' then
    select count(*), coalesce(sum(app.duracao_fila(f.barbearia_id, f.servico_ids)), 0)
      into v_a_frente, v_minutos
    from public.fila f
    where f.barbearia_id = v_f.barbearia_id
      and f.data = v_f.data
      and f.status = 'aguardando'
      and (f.created_at, f.id) < (v_f.created_at, v_f.id);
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

-- -----------------------------------------------------------------------------
-- Horários livres: ignora quem atende só por fila e barbearias sem agendamento
-- online. (Mesmas assinaturas de antes: as permissões continuam valendo.)
-- -----------------------------------------------------------------------------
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
  join public.profissionais p on p.barbearia_id = b.id and p.ativo and p.modo_atendimento <> 'fila'
  cross join lateral app.resumo_servicos(b.id, p.id, p_servicos) r
  cross join lateral app.slots_livres(b.id, p.id, p_data, r.duracao_min) s(inicio)
  where b.slug = lower(p_slug) and b.ativo and b.agendamento_online
    and r.completo
    and (p_profissional is null or p.id = p_profissional)
  order by s.inicio, p.ordem, p.nome;
end;
$$;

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
  if not found or not v_b.agendamento_online
     or coalesce(cardinality(p_servicos), 0) = 0 or cardinality(p_servicos) > 10 then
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
    where p.barbearia_id = v_b.id and p.ativo and p.modo_atendimento <> 'fila' and r.completo
      and (p_profissional is null or p.id = p_profissional)
  )
  order by 1;
end;
$$;

-- -----------------------------------------------------------------------------
-- Fila · RPCs públicas
-- -----------------------------------------------------------------------------

-- Resumo da fila para a página pública (sem dados pessoais)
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
    'barbeiros', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'nome', p.nome, 'foto_url', p.foto_url)
                       order by p.ordem, p.nome)
      from public.profissionais p
      where p.barbearia_id = v_b.id and p.ativo and p.modo_atendimento in ('fila', 'ambos')
    ), '[]'::jsonb)
  );
end;
$$;

-- Entra na fila de hoje. Se a pessoa já estiver na fila, devolve a mesma vaga.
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
begin
  select * into v_b from public.barbearias where slug = lower(p_slug) and ativo;
  if not found then
    raise exception 'Barbearia não encontrada.' using errcode = 'P0002';
  end if;
  if not app.fila_aberta(v_b.id) then
    raise exception 'A fila desta barbearia está fechada agora.' using errcode = 'P0001';
  end if;
  if p_profissional is not null and not exists (
    select 1 from public.profissionais p
    where p.id = p_profissional and p.barbearia_id = v_b.id and p.ativo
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
    and f.status in ('aguardando', 'chamado', 'em_atendimento');
  if v_token is not null then
    return jsonb_build_object('token', v_token, 'ja_estava', true);
  end if;

  v_cliente := app.upsert_cliente(v_b.id, p_nome, v_whats);

  insert into public.fila (barbearia_id, data, cliente_id, nome, whatsapp, profissional_id, servico_ids, origem)
  values (v_b.id, v_hoje, v_cliente, left(btrim(regexp_replace(p_nome, '\s+', ' ', 'g')), 120), v_whats,
          p_profissional, app.filtrar_servicos(v_b.id, p_servicos), 'online')
  returning token_publico into v_token;

  return jsonb_build_object('token', v_token, 'ja_estava', false);
end;
$$;

-- Acompanhamento da vaga pelo link
create or replace function public.minha_vez_fila(p_token uuid)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select app.situacao_fila(f.id) || jsonb_build_object(
    'nome', f.nome,
    'data', f.data,
    'created_at', f.created_at,
    'chamado_em', f.chamado_em,
    'profissional_nome', (select p.nome from public.profissionais p where p.id = coalesce(f.atendido_por, f.profissional_id)),
    'servicos', coalesce((
      select jsonb_agg(s.nome order by s.ordem, s.nome) from public.servicos s where s.id = any (f.servico_ids)
    ), '[]'::jsonb),
    'barbearia', jsonb_build_object(
      'nome', b.nome, 'slug', b.slug, 'endereco', b.endereco, 'telefone', b.telefone,
      'timezone', b.timezone, 'cor_primaria', b.cor_primaria, 'logo_url', b.logo_url
    )
  )
  from public.fila f
  join public.barbearias b on b.id = f.barbearia_id
  where f.token_publico = p_token;
$$;

create or replace function public.sair_fila(p_token uuid)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
begin
  update public.fila set status = 'saiu'
   where token_publico = p_token and status in ('aguardando', 'chamado');
  return public.minha_vez_fila(p_token);
end;
$$;

-- -----------------------------------------------------------------------------
-- Fila · RPCs do painel (qualquer pessoa da equipe)
-- -----------------------------------------------------------------------------

-- O dono muda o modo de qualquer profissional; o colaborador, o próprio
create or replace function public.definir_modo_atendimento(p_profissional uuid, p_modo text)
returns void
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_barbearia uuid;
begin
  select barbearia_id into v_barbearia from public.profissionais where id = p_profissional;
  if v_barbearia is null
     or not (app.is_dono(v_barbearia)
             or coalesce(app.meu_profissional_id(v_barbearia) = p_profissional, false)) then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  if p_modo not in ('agenda', 'fila', 'ambos') then
    raise exception 'Modo inválido.' using errcode = '22023';
  end if;
  update public.profissionais set modo_atendimento = p_modo where id = p_profissional;
end;
$$;

-- Coloca na fila quem chegou no balcão (WhatsApp opcional)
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
begin
  if not app.is_membro(p_barbearia) then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  select timezone into v_tz from public.barbearias where id = p_barbearia;

  if nullif(btrim(coalesce(p_whatsapp, '')), '') is not null then
    v_whats := app.normalizar_whatsapp(p_whatsapp);
    v_cliente := app.upsert_cliente(p_barbearia, p_nome, v_whats);
  end if;
  if char_length(btrim(coalesce(p_nome, ''))) < 2 then
    raise exception 'Informe o nome.' using errcode = '22023';
  end if;

  begin
    insert into public.fila (barbearia_id, data, cliente_id, nome, whatsapp, profissional_id, servico_ids, origem)
    values (p_barbearia, (now() at time zone v_tz)::date, v_cliente, left(btrim(p_nome), 120), v_whats,
            p_profissional, app.filtrar_servicos(p_barbearia, p_servicos), 'balcao')
    returning id into v_id;
  exception when unique_violation then
    raise exception 'Este WhatsApp já está na fila de hoje.' using errcode = 'P0001';
  end;
  return v_id;
end;
$$;

-- Chama a próxima pessoa (ou uma específica)
create or replace function public.chamar_fila(p_id uuid, p_profissional uuid default null)
returns void
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_f public.fila;
begin
  select * into v_f from public.fila where id = p_id for update;
  if not found or not app.is_membro(v_f.barbearia_id) then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  if v_f.status not in ('aguardando', 'chamado') then
    raise exception 'Esta pessoa não está mais aguardando.' using errcode = 'P0001';
  end if;
  update public.fila
     set status = 'chamado',
         chamado_em = now(),
         atendido_por = coalesce(p_profissional, app.meu_profissional_id(v_f.barbearia_id), v_f.profissional_id)
   where id = p_id;
end;
$$;

-- Muda a situação sem atendimento: volta para a fila ou marca que saiu/não veio
create or replace function public.atualizar_fila(p_id uuid, p_status text)
returns void
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_f public.fila;
begin
  select * into v_f from public.fila where id = p_id for update;
  if not found or not app.is_membro(v_f.barbearia_id) then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  if p_status not in ('aguardando', 'saiu') then
    raise exception 'Situação inválida.' using errcode = '22023';
  end if;
  if v_f.status in ('em_atendimento', 'atendido') then
    raise exception 'O atendimento já começou. Mexa nele pela agenda.' using errcode = 'P0001';
  end if;
  update public.fila
     set status = p_status,
         chamado_em = case when p_status = 'aguardando' then null else chamado_em end
   where id = p_id;
end;
$$;

-- Começa o atendimento: cria o agendamento de agora, já confirmado.
-- Depois ele é fechado na agenda (valor e forma de pagamento) como os outros.
create or replace function public.iniciar_atendimento_fila(
  p_id uuid,
  p_profissional uuid,
  p_servicos uuid[],
  p_whatsapp text default null
)
returns uuid
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_f public.fila;
  v_cliente uuid;
  v_inicio timestamptz := date_trunc('minute', now());
  v_ag public.agendamentos;
begin
  select * into v_f from public.fila where id = p_id for update;
  if not found or not app.is_membro(v_f.barbearia_id) then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  if not (app.is_dono(v_f.barbearia_id)
          or coalesce(app.meu_profissional_id(v_f.barbearia_id) = p_profissional, false)) then
    raise exception 'Você só pode iniciar atendimentos seus.' using errcode = '42501';
  end if;
  if v_f.status not in ('aguardando', 'chamado') then
    raise exception 'Esta pessoa não está mais aguardando.' using errcode = 'P0001';
  end if;
  if coalesce(cardinality(p_servicos), 0) = 0 then
    raise exception 'Escolha pelo menos um serviço.' using errcode = '22023';
  end if;

  v_cliente := v_f.cliente_id;
  if v_cliente is null then
    if nullif(btrim(coalesce(p_whatsapp, '')), '') is null then
      raise exception 'Informe o WhatsApp do cliente para registrar o atendimento.'
        using errcode = 'P0001', hint = 'PEDIR_WHATSAPP';
    end if;
    v_cliente := app.upsert_cliente(v_f.barbearia_id, v_f.nome, p_whatsapp);
  end if;

  v_ag := app.inserir_agendamento(
    v_f.barbearia_id, p_profissional, v_cliente, p_servicos, v_inicio, 'fila', auth.uid(), null
  );
  update public.agendamentos set status = 'confirmado' where id = v_ag.id;

  update public.fila
     set status = 'em_atendimento',
         cliente_id = v_cliente,
         atendido_por = p_profissional,
         servico_ids = p_servicos,
         agendamento_id = v_ag.id,
         chamado_em = coalesce(chamado_em, now())
   where id = p_id;

  return v_ag.id;
end;
$$;

-- Quando o atendimento que veio da fila é fechado/cancelado, a fila acompanha
create or replace function app.agendamento_atualiza_fila()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.origem = 'fila' and new.status is distinct from old.status then
    update public.fila
       set status = case
             when new.status = 'concluido' then 'atendido'
             when new.status in ('cancelado', 'faltou') then 'saiu'
             else 'em_atendimento'
           end
     where agendamento_id = new.id;
  end if;
  return null;
end;
$$;

create trigger agendamentos_atualiza_fila
  after update of status on public.agendamentos
  for each row execute function app.agendamento_atualiza_fila();

-- -----------------------------------------------------------------------------
-- Lista de espera · RPCs públicas
-- -----------------------------------------------------------------------------
create or replace function public.entrar_lista_espera(
  p_slug text,
  p_data date,
  p_servicos uuid[],
  p_nome text,
  p_whatsapp text,
  p_profissional uuid default null,
  p_turno text default 'qualquer'
)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_b public.barbearias;
  v_hoje date;
  v_cliente uuid;
  v_token uuid;
begin
  select * into v_b from public.barbearias where slug = lower(p_slug) and ativo;
  if not found then
    raise exception 'Barbearia não encontrada.' using errcode = 'P0002';
  end if;
  v_hoje := (now() at time zone v_b.timezone)::date;
  if p_data is null or p_data < v_hoje or p_data > v_hoje + v_b.janela_max_dias then
    raise exception 'Escolha um dia dentro da agenda aberta.' using errcode = '22023';
  end if;
  if coalesce(p_turno, 'qualquer') not in ('qualquer', 'manha', 'tarde', 'noite') then
    raise exception 'Turno inválido.' using errcode = '22023';
  end if;
  if p_profissional is not null and not exists (
    select 1 from public.profissionais where id = p_profissional and barbearia_id = v_b.id and ativo
  ) then
    raise exception 'Profissional não encontrado.' using errcode = 'P0001';
  end if;

  v_cliente := app.upsert_cliente(v_b.id, p_nome, p_whatsapp);

  select token_publico into v_token from public.lista_espera
  where barbearia_id = v_b.id and cliente_id = v_cliente and data = p_data
    and status in ('aguardando', 'avisado');
  if v_token is not null then
    update public.lista_espera
       set servico_ids = app.filtrar_servicos(v_b.id, p_servicos),
           profissional_id = p_profissional,
           turno = coalesce(p_turno, 'qualquer')
     where token_publico = v_token;
    return jsonb_build_object('token', v_token, 'ja_estava', true);
  end if;

  insert into public.lista_espera (barbearia_id, cliente_id, data, profissional_id, servico_ids, turno)
  values (v_b.id, v_cliente, p_data, p_profissional, app.filtrar_servicos(v_b.id, p_servicos),
          coalesce(p_turno, 'qualquer'))
  returning token_publico into v_token;

  return jsonb_build_object('token', v_token, 'ja_estava', false);
end;
$$;

create or replace function public.sair_lista_espera(p_token uuid)
returns void
language sql volatile security definer
set search_path = ''
as $$
  update public.lista_espera set status = 'cancelado'
  where token_publico = p_token and status in ('aguardando', 'avisado');
$$;

-- Lista de espera de um dia, com nome e WhatsApp (equipe)
create or replace function public.lista_espera_dia(p_barbearia uuid, p_data date)
returns table (
  id uuid,
  cliente_nome text,
  cliente_whatsapp text,
  profissional_id uuid,
  servicos text,
  turno text,
  status text,
  created_at timestamptz
)
language sql stable security definer
set search_path = ''
as $$
  select l.id, c.nome, c.whatsapp, l.profissional_id,
         (select string_agg(s.nome, ' + ' order by s.ordem) from public.servicos s where s.id = any (l.servico_ids)),
         l.turno, l.status, l.created_at
  from public.lista_espera l
  join public.clientes c on c.id = l.cliente_id
  where l.barbearia_id = p_barbearia
    and l.data = p_data
    and l.status in ('aguardando', 'avisado')
    and app.is_membro(p_barbearia)
  order by l.created_at;
$$;

create or replace function public.marcar_lista_espera(p_id uuid, p_status text)
returns void
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_barbearia uuid;
begin
  select barbearia_id into v_barbearia from public.lista_espera where id = p_id;
  if v_barbearia is null or not app.is_membro(v_barbearia) then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  if p_status not in ('aguardando', 'avisado', 'agendou', 'cancelado') then
    raise exception 'Situação inválida.' using errcode = '22023';
  end if;
  update public.lista_espera set status = p_status where id = p_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Segurança
-- -----------------------------------------------------------------------------
alter table public.fila         enable row level security;
alter table public.lista_espera enable row level security;

-- A fila é compartilhada pela equipe do dia; escrita só pelas RPCs
create policy fila_select on public.fila
  for select to authenticated using (app.is_membro(barbearia_id));
create policy lista_espera_select on public.lista_espera
  for select to authenticated using (app.is_membro(barbearia_id));

revoke all on table public.fila, public.lista_espera from anon;
revoke insert, update, delete on table public.fila, public.lista_espera from authenticated;
grant select on table public.fila, public.lista_espera to authenticated;
grant all on table public.fila, public.lista_espera to service_role;

revoke all on function
  app.fila_aberta(uuid), app.duracao_fila(uuid, uuid[]), app.filtrar_servicos(uuid, uuid[]),
  app.situacao_fila(uuid)
from public, anon, authenticated;

revoke all on function
  public.fila_publica(text),
  public.entrar_fila(text, text, text, uuid[], uuid),
  public.minha_vez_fila(uuid),
  public.sair_fila(uuid),
  public.definir_modo_atendimento(uuid, text),
  public.adicionar_fila_balcao(uuid, text, text, uuid[], uuid),
  public.chamar_fila(uuid, uuid),
  public.atualizar_fila(uuid, text),
  public.iniciar_atendimento_fila(uuid, uuid, uuid[], text),
  public.entrar_lista_espera(text, date, uuid[], text, text, uuid, text),
  public.sair_lista_espera(uuid),
  public.lista_espera_dia(uuid, date),
  public.marcar_lista_espera(uuid, text)
from public, anon, authenticated;

grant execute on function
  public.fila_publica(text),
  public.entrar_fila(text, text, text, uuid[], uuid),
  public.minha_vez_fila(uuid),
  public.sair_fila(uuid),
  public.entrar_lista_espera(text, date, uuid[], text, text, uuid, text),
  public.sair_lista_espera(uuid)
to anon, authenticated;

grant execute on function
  public.definir_modo_atendimento(uuid, text),
  public.adicionar_fila_balcao(uuid, text, text, uuid[], uuid),
  public.chamar_fila(uuid, uuid),
  public.atualizar_fila(uuid, text),
  public.iniciar_atendimento_fila(uuid, uuid, uuid[], text),
  public.lista_espera_dia(uuid, date),
  public.marcar_lista_espera(uuid, text)
to authenticated;

-- O painel acompanha a fila em tempo real
alter publication supabase_realtime add table public.fila;
