-- =============================================================================
-- Novidades 1 · Fotos, avaliações e reagendamento pelo link
--
--   * Fotos: capa e logo da barbearia, foto de cada serviço e portfólio
--     (fotos de trabalhos) por profissional ou da barbearia toda.
--     Os arquivos ficam no Storage do Supabase, bucket público "fotos",
--     numa pasta com o id da barbearia: fotos/<barbearia_id>/<arquivo>.
--   * Avaliações: depois do atendimento concluído, o cliente dá uma nota
--     de 1 a 5 (e um comentário) pelo mesmo link do agendamento. A média
--     aparece na página pública. O dono pode responder ou esconder.
--   * Reagendar: o cliente troca o horário pelo link, dentro do mesmo prazo
--     do cancelamento. O agendamento antigo fica como cancelado (histórico)
--     e aponta para o novo.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Colunas novas
-- -----------------------------------------------------------------------------
alter table public.barbearias
  add column capa_url text,
  add column instagram text check (instagram ~ '^[A-Za-z0-9._]{1,30}$'),
  -- false = a barbearia não aceita agendamento online (só fila, por exemplo)
  add column agendamento_online boolean not null default true;

alter table public.servicos
  add column foto_url text;

alter table public.agendamentos
  add column reagendado_para uuid references public.agendamentos(id) on delete set null;

-- -----------------------------------------------------------------------------
-- Portfólio: fotos de trabalhos. profissional_id null = galeria da barbearia.
-- -----------------------------------------------------------------------------
create table public.portfolio_fotos (
  id uuid primary key default gen_random_uuid(),
  barbearia_id uuid not null references public.barbearias(id) on delete cascade,
  profissional_id uuid,
  url text not null check (url ~ '^https?://'),
  legenda text check (char_length(legenda) <= 120),
  ordem integer not null default 0,
  created_at timestamptz not null default now(),
  foreign key (profissional_id, barbearia_id)
    references public.profissionais(id, barbearia_id) on delete cascade
);

create index portfolio_fotos_barbearia_idx on public.portfolio_fotos (barbearia_id, profissional_id, ordem);

-- -----------------------------------------------------------------------------
-- Avaliações: uma por atendimento concluído
-- -----------------------------------------------------------------------------
create table public.avaliacoes (
  id uuid primary key default gen_random_uuid(),
  barbearia_id uuid not null references public.barbearias(id) on delete cascade,
  agendamento_id uuid not null unique,
  cliente_id uuid not null,
  profissional_id uuid not null,
  nota smallint not null check (nota between 1 and 5),
  comentario text check (char_length(comentario) <= 500),
  -- o dono pode esconder da página pública (a nota continua na média interna)
  publica boolean not null default true,
  resposta text check (char_length(resposta) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (agendamento_id, barbearia_id)
    references public.agendamentos(id, barbearia_id) on delete cascade,
  foreign key (cliente_id, barbearia_id)
    references public.clientes(id, barbearia_id) on delete cascade,
  foreign key (profissional_id, barbearia_id)
    references public.profissionais(id, barbearia_id) on delete cascade
);

create index avaliacoes_barbearia_idx on public.avaliacoes (barbearia_id, created_at desc);
create index avaliacoes_prof_idx on public.avaliacoes (profissional_id);
create trigger avaliacoes_updated_at before update on public.avaliacoes
  for each row execute function app.set_updated_at();

-- -----------------------------------------------------------------------------
-- RPCs públicas (pelo token do link do agendamento)
-- -----------------------------------------------------------------------------

-- Nota de 1 a 5 (e comentário) de um atendimento concluído nos últimos 30 dias.
-- Pode ser enviada de novo para corrigir.
create or replace function public.avaliar_agendamento_publico(
  p_token uuid,
  p_nota integer,
  p_comentario text default null
)
returns void
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_ag public.agendamentos;
begin
  select * into v_ag from public.agendamentos where token_publico = p_token;
  if not found then
    raise exception 'Agendamento não encontrado.' using errcode = 'P0002';
  end if;
  if v_ag.status <> 'concluido' then
    raise exception 'Só dá para avaliar depois do atendimento.' using errcode = 'P0001';
  end if;
  if coalesce(v_ag.concluido_em, upper(v_ag.periodo)) < now() - interval '30 days' then
    raise exception 'O prazo para avaliar este atendimento já passou.' using errcode = 'P0001';
  end if;
  if p_nota is null or p_nota not between 1 and 5 then
    raise exception 'Escolha uma nota de 1 a 5.' using errcode = '22023';
  end if;

  insert into public.avaliacoes (barbearia_id, agendamento_id, cliente_id, profissional_id, nota, comentario)
  values (v_ag.barbearia_id, v_ag.id, v_ag.cliente_id, v_ag.profissional_id, p_nota,
          nullif(left(btrim(coalesce(p_comentario, '')), 500), ''))
  on conflict (agendamento_id) do update
    set nota = excluded.nota,
        comentario = excluded.comentario;
end;
$$;

-- Troca o horário (e, se quiser, o profissional) de um agendamento.
-- Mantém os mesmos serviços. Devolve o token do novo agendamento.
create or replace function public.reagendar_agendamento_publico(
  p_token uuid,
  p_inicio timestamptz,
  p_profissional uuid default null
)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_ag public.agendamentos;
  v_b public.barbearias;
  v_servicos uuid[];
  v_adicionais uuid[];
  v_prof uuid;
  v_novo public.agendamentos;
begin
  select * into v_ag from public.agendamentos where token_publico = p_token for update;
  if not found then
    raise exception 'Agendamento não encontrado.' using errcode = 'P0002';
  end if;
  select * into v_b from public.barbearias where id = v_ag.barbearia_id;

  if v_ag.status not in ('agendado', 'confirmado') then
    raise exception 'Este agendamento não pode mais ser alterado.' using errcode = 'P0001';
  end if;
  if lower(v_ag.periodo) <= now() + make_interval(mins => v_b.antecedencia_cancelamento_min) then
    raise exception 'Troca de horário pelo link só até % min antes. Fale com a barbearia.',
      v_b.antecedencia_cancelamento_min using errcode = 'P0001';
  end if;

  select array_agg(i.servico_id order by i.ordem),
         coalesce(array_agg(i.servico_id order by i.ordem) filter (where i.adicional), '{}')
    into v_servicos, v_adicionais
  from public.agendamento_itens i
  where i.agendamento_id = v_ag.id;

  if v_servicos is null or array_position(v_servicos, null) is not null then
    raise exception 'Um dos serviços deste agendamento não existe mais. Fale com a barbearia.'
      using errcode = 'P0001';
  end if;

  -- Libera o horário atual (se algo falhar adiante, tudo é desfeito)
  update public.agendamentos
     set status = 'cancelado', cancelado_por = 'cliente', cancelado_em = now()
   where id = v_ag.id;

  v_prof := coalesce(p_profissional, v_ag.profissional_id);
  if not exists (
    select 1 from public.horarios_livres(v_b.slug, v_servicos, (p_inicio at time zone v_b.timezone)::date, v_prof) h
    where h.inicio = p_inicio
  ) then
    raise exception 'Esse horário não está mais disponível. Escolha outro, por favor.'
      using errcode = 'P0001', hint = 'HORARIO_OCUPADO';
  end if;

  v_novo := app.inserir_agendamento(
    v_b.id, v_prof, v_ag.cliente_id, v_servicos, p_inicio, v_ag.origem, null, v_ag.observacoes, v_adicionais
  );

  -- O status já confirmado continua confirmado no novo horário
  if v_ag.status = 'confirmado' then
    update public.agendamentos set status = 'confirmado' where id = v_novo.id;
  end if;

  update public.agendamentos set reagendado_para = v_novo.id where id = v_ag.id;

  return jsonb_build_object('token', v_novo.token_publico);
end;
$$;

-- -----------------------------------------------------------------------------
-- Painel: responder, esconder ou mostrar uma avaliação (só o dono)
-- -----------------------------------------------------------------------------
create or replace function public.responder_avaliacao(
  p_avaliacao uuid,
  p_resposta text default null,
  p_publica boolean default null
)
returns void
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_barbearia uuid;
begin
  select barbearia_id into v_barbearia from public.avaliacoes where id = p_avaliacao;
  if v_barbearia is null or not app.is_dono(v_barbearia) then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  update public.avaliacoes
     set resposta = case when p_resposta is null then resposta
                         else nullif(left(btrim(p_resposta), 500), '') end,
         publica = coalesce(p_publica, publica)
   where id = p_avaliacao;
end;
$$;

-- -----------------------------------------------------------------------------
-- Segurança
-- -----------------------------------------------------------------------------
alter table public.portfolio_fotos enable row level security;
alter table public.avaliacoes      enable row level security;

-- Portfólio: a equipe vê; o dono mexe em tudo, o profissional nas próprias fotos
create policy portfolio_select on public.portfolio_fotos
  for select to authenticated using (app.is_membro(barbearia_id));
create policy portfolio_escrita on public.portfolio_fotos
  for all to authenticated
  using (
    app.is_dono(barbearia_id)
    or (profissional_id is not null and profissional_id = app.meu_profissional_id(barbearia_id))
  )
  with check (
    app.is_dono(barbearia_id)
    or (profissional_id is not null and profissional_id = app.meu_profissional_id(barbearia_id))
  );

-- Avaliações: o dono vê todas; o profissional vê as dele. Escrita só por RPC.
create policy avaliacoes_select on public.avaliacoes
  for select to authenticated
  using (app.is_dono(barbearia_id) or profissional_id = app.meu_profissional_id(barbearia_id));

revoke all on table public.portfolio_fotos, public.avaliacoes from anon;
grant select, insert, update, delete on table public.portfolio_fotos to authenticated;
grant select on table public.avaliacoes to authenticated;
revoke insert, update, delete on table public.avaliacoes from authenticated;
grant all on table public.portfolio_fotos, public.avaliacoes to service_role;

revoke all on function
  public.avaliar_agendamento_publico(uuid, integer, text),
  public.reagendar_agendamento_publico(uuid, timestamptz, uuid),
  public.responder_avaliacao(uuid, text, boolean)
from public, anon, authenticated;

grant execute on function
  public.avaliar_agendamento_publico(uuid, integer, text),
  public.reagendar_agendamento_publico(uuid, timestamptz, uuid)
to anon, authenticated;
grant execute on function public.responder_avaliacao(uuid, text, boolean) to authenticated;

-- -----------------------------------------------------------------------------
-- Storage: bucket público "fotos". Cada barbearia grava só na própria pasta.
-- (Só roda onde existe o Storage do Supabase; nos testes locais é pulado.)
-- -----------------------------------------------------------------------------
create or replace function app.uuid_ou_null(p_texto text)
returns uuid
language plpgsql immutable
set search_path = ''
as $$
begin
  return p_texto::uuid;
exception when others then
  return null;
end;
$$;

grant execute on function app.uuid_ou_null(text) to authenticated, service_role;

do $storage$
begin
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
    raise notice 'Storage não encontrado: bucket "fotos" não foi criado (normal nos testes locais).';
    return;
  end if;

  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('fotos', 'fotos', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
  on conflict (id) do update
    set public = true,
        file_size_limit = excluded.file_size_limit,
        allowed_mime_types = excluded.allowed_mime_types;

  execute $p$drop policy if exists fotos_insert on storage.objects$p$;
  execute $p$drop policy if exists fotos_update on storage.objects$p$;
  execute $p$drop policy if exists fotos_delete on storage.objects$p$;

  execute $p$
    create policy fotos_insert on storage.objects for insert to authenticated
    with check (bucket_id = 'fotos'
                and app.is_membro(app.uuid_ou_null((storage.foldername(name))[1])))
  $p$;
  execute $p$
    create policy fotos_update on storage.objects for update to authenticated
    using (bucket_id = 'fotos'
           and app.is_membro(app.uuid_ou_null((storage.foldername(name))[1])))
  $p$;
  execute $p$
    create policy fotos_delete on storage.objects for delete to authenticated
    using (bucket_id = 'fotos'
           and app.is_membro(app.uuid_ou_null((storage.foldername(name))[1])))
  $p$;
end
$storage$;
