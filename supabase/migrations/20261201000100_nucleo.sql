-- =============================================================================
-- Fase 1 · Núcleo: barbearias, equipe, profissionais, serviços, horários,
-- bloqueios, clientes e agendamentos.
--
-- Convenções:
--   * Dinheiro sempre em centavos (integer).
--   * Datas/horas absolutas em timestamptz; horário de trabalho em "hora local"
--     interpretado no fuso da barbearia (coluna barbearias.timezone).
--   * Toda tabela de negócio tem barbearia_id. Chaves estrangeiras compostas
--     (id, barbearia_id) garantem que nada aponte para outra barbearia.
-- =============================================================================

create extension if not exists btree_gist with schema extensions;
create extension if not exists pgcrypto with schema extensions;

-- Schema interno para funções auxiliares (não exposto pela API)
create schema if not exists app;
grant usage on schema app to anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Utilitário: updated_at automático
-- -----------------------------------------------------------------------------
create or replace function app.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Barbearias (tenants)
-- -----------------------------------------------------------------------------
create table public.barbearias (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique
    check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) between 3 and 60),
  nome text not null check (char_length(btrim(nome)) between 2 and 120),
  descricao text,
  telefone text,
  endereco text,
  logo_url text,
  cor_primaria text not null default '#c8a04a' check (cor_primaria ~ '^#[0-9a-fA-F]{6}$'),
  timezone text not null default 'America/Sao_Paulo',
  -- passo da grade de horários exibida ao cliente
  intervalo_slot_min integer not null default 15 check (intervalo_slot_min between 5 and 120),
  -- não deixa agendar "em cima da hora"
  antecedencia_min_minutos integer not null default 60 check (antecedencia_min_minutos between 0 and 10080),
  -- até quando o cliente pode cancelar pelo link
  antecedencia_cancelamento_min integer not null default 120 check (antecedencia_cancelamento_min between 0 and 10080),
  -- quantos dias à frente a agenda pública abre
  janela_max_dias integer not null default 30 check (janela_max_dias between 1 and 365),
  -- anti-abuso: agendamentos futuros simultâneos por cliente
  max_agendamentos_futuros integer not null default 3 check (max_agendamentos_futuros between 1 and 50),
  ativo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger barbearias_updated_at before update on public.barbearias
  for each row execute function app.set_updated_at();

-- Valida o fuso horário (check constraint não pode consultar catálogo)
create or replace function app.validar_timezone()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = new.timezone) then
    raise exception 'Fuso horário inválido: %', new.timezone using errcode = '22023';
  end if;
  return new;
end;
$$;

create trigger barbearias_valida_timezone before insert or update of timezone on public.barbearias
  for each row execute function app.validar_timezone();

-- -----------------------------------------------------------------------------
-- Profissionais
-- -----------------------------------------------------------------------------
create table public.profissionais (
  id uuid primary key default gen_random_uuid(),
  barbearia_id uuid not null references public.barbearias(id) on delete cascade,
  nome text not null check (char_length(btrim(nome)) between 2 and 80),
  foto_url text,
  bio text,
  ativo boolean not null default true,
  ordem integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, barbearia_id)
);

create index profissionais_barbearia_idx on public.profissionais (barbearia_id, ordem);
create trigger profissionais_updated_at before update on public.profissionais
  for each row execute function app.set_updated_at();

-- -----------------------------------------------------------------------------
-- Membros (usuários com acesso ao painel) e convites
-- -----------------------------------------------------------------------------
create table public.membros (
  id uuid primary key default gen_random_uuid(),
  barbearia_id uuid not null references public.barbearias(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  papel text not null check (papel in ('dono', 'colaborador')),
  profissional_id uuid,
  nome text,
  email text,
  created_at timestamptz not null default now(),
  unique (barbearia_id, user_id),
  foreign key (profissional_id, barbearia_id)
    references public.profissionais(id, barbearia_id) on delete set null (profissional_id)
);

-- um profissional só pode estar ligado a um usuário
create unique index membros_profissional_unico on public.membros (profissional_id)
  where profissional_id is not null;
create index membros_user_idx on public.membros (user_id);

create table public.convites (
  id uuid primary key default gen_random_uuid(),
  barbearia_id uuid not null references public.barbearias(id) on delete cascade,
  email text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  papel text not null default 'colaborador' check (papel in ('dono', 'colaborador')),
  profissional_id uuid,
  token uuid not null unique default gen_random_uuid(),
  criado_por uuid references auth.users(id) on delete set null,
  aceito_em timestamptz,
  expira_em timestamptz not null default (now() + interval '7 days'),
  created_at timestamptz not null default now(),
  foreign key (profissional_id, barbearia_id)
    references public.profissionais(id, barbearia_id) on delete cascade
);

create index convites_barbearia_idx on public.convites (barbearia_id);

-- -----------------------------------------------------------------------------
-- Serviços e quais profissionais fazem cada um
-- -----------------------------------------------------------------------------
create table public.servicos (
  id uuid primary key default gen_random_uuid(),
  barbearia_id uuid not null references public.barbearias(id) on delete cascade,
  nome text not null check (char_length(btrim(nome)) between 2 and 80),
  descricao text,
  preco_centavos integer not null check (preco_centavos >= 0),
  duracao_min integer not null check (duracao_min between 5 and 600),
  ativo boolean not null default true,
  ordem integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, barbearia_id)
);

create index servicos_barbearia_idx on public.servicos (barbearia_id, ordem);
create trigger servicos_updated_at before update on public.servicos
  for each row execute function app.set_updated_at();

create table public.profissional_servicos (
  barbearia_id uuid not null,
  profissional_id uuid not null,
  servico_id uuid not null,
  -- sobrescritas opcionais por profissional (null = usa o do serviço)
  preco_centavos integer check (preco_centavos >= 0),
  duracao_min integer check (duracao_min between 5 and 600),
  primary key (profissional_id, servico_id),
  foreign key (profissional_id, barbearia_id)
    references public.profissionais(id, barbearia_id) on delete cascade,
  foreign key (servico_id, barbearia_id)
    references public.servicos(id, barbearia_id) on delete cascade
);

create index profissional_servicos_servico_idx on public.profissional_servicos (servico_id);

-- -----------------------------------------------------------------------------
-- Horário de trabalho (várias faixas por dia; o almoço é o intervalo entre elas)
-- dia_semana: 0 = domingo ... 6 = sábado
-- -----------------------------------------------------------------------------
create table public.horarios_trabalho (
  id uuid primary key default gen_random_uuid(),
  barbearia_id uuid not null,
  profissional_id uuid not null,
  dia_semana smallint not null check (dia_semana between 0 and 6),
  inicio time not null,
  fim time not null,
  check (fim > inicio),
  foreign key (profissional_id, barbearia_id)
    references public.profissionais(id, barbearia_id) on delete cascade
);

create index horarios_trabalho_prof_idx on public.horarios_trabalho (profissional_id, dia_semana);

-- -----------------------------------------------------------------------------
-- Bloqueios (férias, folgas, feriados). profissional_id null = barbearia toda.
-- -----------------------------------------------------------------------------
create table public.bloqueios (
  id uuid primary key default gen_random_uuid(),
  barbearia_id uuid not null references public.barbearias(id) on delete cascade,
  profissional_id uuid,
  periodo tstzrange not null
    check (not isempty(periodo) and not lower_inf(periodo) and not upper_inf(periodo)),
  motivo text,
  created_at timestamptz not null default now(),
  foreign key (profissional_id, barbearia_id)
    references public.profissionais(id, barbearia_id) on delete cascade
);

create index bloqueios_periodo_idx on public.bloqueios using gist (barbearia_id, periodo);

-- -----------------------------------------------------------------------------
-- Clientes (sem conta: identificados por WhatsApp dentro de cada barbearia)
-- -----------------------------------------------------------------------------
create table public.clientes (
  id uuid primary key default gen_random_uuid(),
  barbearia_id uuid not null references public.barbearias(id) on delete cascade,
  nome text not null check (char_length(btrim(nome)) between 2 and 120),
  -- formato E.164, ex.: +5511987654321
  whatsapp text not null check (whatsapp ~ '^\+[1-9][0-9]{9,14}$'),
  email text,
  observacoes text,
  optout_marketing boolean not null default false,
  token_publico uuid not null unique default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (barbearia_id, whatsapp),
  unique (id, barbearia_id)
);

create index clientes_nome_idx on public.clientes (barbearia_id, lower(nome));
create trigger clientes_updated_at before update on public.clientes
  for each row execute function app.set_updated_at();

-- -----------------------------------------------------------------------------
-- Agendamentos
-- -----------------------------------------------------------------------------
create table public.agendamentos (
  id uuid primary key default gen_random_uuid(),
  barbearia_id uuid not null references public.barbearias(id) on delete cascade,
  cliente_id uuid not null,
  profissional_id uuid not null,
  periodo tstzrange not null
    check (not isempty(periodo) and not lower_inf(periodo) and not upper_inf(periodo)),
  status text not null default 'agendado'
    check (status in ('agendado', 'confirmado', 'concluido', 'cancelado', 'faltou')),
  origem text not null default 'online' check (origem in ('online', 'balcao')),
  valor_total_centavos integer not null default 0 check (valor_total_centavos >= 0),
  observacoes text,
  token_publico uuid not null unique default gen_random_uuid(),
  confirmado_em timestamptz,
  concluido_em timestamptz,
  cancelado_em timestamptz,
  cancelado_por text check (cancelado_por in ('cliente', 'barbearia')),
  criado_por uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, barbearia_id),
  foreign key (cliente_id, barbearia_id)
    references public.clientes(id, barbearia_id),
  foreign key (profissional_id, barbearia_id)
    references public.profissionais(id, barbearia_id),
  -- A garantia contra "dois clientes no mesmo horário" fica no banco:
  -- dois agendamentos ativos do mesmo profissional não podem se sobrepor.
  constraint agendamentos_sem_sobreposicao
    exclude using gist (profissional_id with =, periodo with &&)
    where (status in ('agendado', 'confirmado', 'concluido'))
);

create index agendamentos_inicio_idx on public.agendamentos (barbearia_id, (lower(periodo)));
create index agendamentos_cliente_idx on public.agendamentos (cliente_id);
create index agendamentos_prof_idx on public.agendamentos (profissional_id, (lower(periodo)));

create trigger agendamentos_updated_at before update on public.agendamentos
  for each row execute function app.set_updated_at();

-- Carimba as datas de mudança de status
create or replace function app.agendamento_carimbar_status()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    -- "desfazer" (ex.: concluído → agendado) limpa os carimbos que não valem mais
    if new.status <> 'concluido' then new.concluido_em := null; end if;
    if new.status <> 'cancelado' then new.cancelado_em := null; new.cancelado_por := null; end if;
    if new.status = 'confirmado' then new.confirmado_em := coalesce(new.confirmado_em, now()); end if;
    if new.status = 'concluido'  then new.concluido_em  := coalesce(new.concluido_em, now());  end if;
    if new.status = 'cancelado'  then
      new.cancelado_em  := coalesce(new.cancelado_em, now());
      new.cancelado_por := coalesce(new.cancelado_por, 'barbearia');
    end if;
  end if;
  return new;
end;
$$;

create trigger agendamentos_carimbar_status before update on public.agendamentos
  for each row execute function app.agendamento_carimbar_status();

-- Itens (serviços) do agendamento, com preço e duração "congelados"
create table public.agendamento_itens (
  id uuid primary key default gen_random_uuid(),
  barbearia_id uuid not null,
  agendamento_id uuid not null,
  servico_id uuid references public.servicos(id) on delete set null,
  nome text not null,
  preco_centavos integer not null check (preco_centavos >= 0),
  duracao_min integer not null check (duracao_min > 0),
  adicional boolean not null default false,
  ordem smallint not null default 0,
  foreign key (agendamento_id, barbearia_id)
    references public.agendamentos(id, barbearia_id) on delete cascade
);

create index agendamento_itens_ag_idx on public.agendamento_itens (agendamento_id);
create index agendamento_itens_servico_idx on public.agendamento_itens (servico_id);

-- -----------------------------------------------------------------------------
-- Ocupação pública: espelho SEM dados pessoais dos horários ocupados.
-- É a tabela que a página pública escuta via Realtime.
-- -----------------------------------------------------------------------------
create table public.ocupacao_publica (
  agendamento_id uuid primary key references public.agendamentos(id) on delete cascade,
  barbearia_id uuid not null references public.barbearias(id) on delete cascade,
  profissional_id uuid not null,
  periodo tstzrange not null
);

create index ocupacao_publica_barbearia_idx on public.ocupacao_publica (barbearia_id);

create or replace function app.sincronizar_ocupacao()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    return old; -- o "on delete cascade" já remove a linha espelho
  end if;

  if new.status in ('agendado', 'confirmado', 'concluido') then
    insert into public.ocupacao_publica (agendamento_id, barbearia_id, profissional_id, periodo)
    values (new.id, new.barbearia_id, new.profissional_id, new.periodo)
    on conflict (agendamento_id) do update
      set profissional_id = excluded.profissional_id,
          periodo = excluded.periodo;
  else
    delete from public.ocupacao_publica where agendamento_id = new.id;
  end if;
  return new;
end;
$$;

create trigger agendamentos_sincronizar_ocupacao
  after insert or update of status, periodo, profissional_id on public.agendamentos
  for each row execute function app.sincronizar_ocupacao();
