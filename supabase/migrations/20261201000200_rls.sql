-- =============================================================================
-- Fase 1 · Row Level Security
--
--   Dono        → tudo da própria barbearia.
--   Colaborador → só a própria agenda (agendamentos do seu profissional),
--                 os clientes desses agendamentos e os próprios bloqueios.
--   Anônimo     → nenhuma tabela com dado pessoal. A página pública usa
--                 apenas funções RPC (ver migration de RPCs) e a tabela
--                 ocupacao_publica, que não tem dados pessoais.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Funções auxiliares usadas pelas políticas
-- (security definer para não entrar em recursão de RLS em "membros")
-- -----------------------------------------------------------------------------
create or replace function app.is_membro(p_barbearia uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.membros m
    where m.barbearia_id = p_barbearia and m.user_id = auth.uid()
  );
$$;

create or replace function app.is_dono(p_barbearia uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.membros m
    where m.barbearia_id = p_barbearia and m.user_id = auth.uid() and m.papel = 'dono'
  );
$$;

create or replace function app.meu_profissional_id(p_barbearia uuid)
returns uuid
language sql stable security definer
set search_path = ''
as $$
  select m.profissional_id from public.membros m
  where m.barbearia_id = p_barbearia and m.user_id = auth.uid()
  limit 1;
$$;

revoke all on all functions in schema app from public;
grant execute on function app.is_membro(uuid), app.is_dono(uuid), app.meu_profissional_id(uuid)
  to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Anônimos não acessam tabelas diretamente (defesa em profundidade: além do RLS)
-- -----------------------------------------------------------------------------
revoke all on table
  public.barbearias, public.profissionais, public.membros, public.convites,
  public.servicos, public.profissional_servicos, public.horarios_trabalho,
  public.bloqueios, public.clientes, public.agendamentos, public.agendamento_itens,
  public.ocupacao_publica
from anon;

grant select on table public.ocupacao_publica to anon;

alter table public.barbearias            enable row level security;
alter table public.profissionais         enable row level security;
alter table public.membros               enable row level security;
alter table public.convites              enable row level security;
alter table public.servicos              enable row level security;
alter table public.profissional_servicos enable row level security;
alter table public.horarios_trabalho     enable row level security;
alter table public.bloqueios             enable row level security;
alter table public.clientes              enable row level security;
alter table public.agendamentos          enable row level security;
alter table public.agendamento_itens     enable row level security;
alter table public.ocupacao_publica      enable row level security;

-- -----------------------------------------------------------------------------
-- barbearias: criação via RPC criar_barbearia
-- -----------------------------------------------------------------------------
create policy barbearias_select on public.barbearias
  for select to authenticated using (app.is_membro(id));
create policy barbearias_update on public.barbearias
  for update to authenticated using (app.is_dono(id)) with check (app.is_dono(id));

-- -----------------------------------------------------------------------------
-- membros: entrada via convite (RPC aceitar_convite)
-- -----------------------------------------------------------------------------
create policy membros_select on public.membros
  for select to authenticated using (app.is_membro(barbearia_id));
create policy membros_update on public.membros
  for update to authenticated using (app.is_dono(barbearia_id)) with check (app.is_dono(barbearia_id));
create policy membros_delete on public.membros
  for delete to authenticated using (app.is_dono(barbearia_id) and user_id <> auth.uid());

-- Impede que a barbearia fique sem nenhum dono
create or replace function app.garantir_um_dono()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- exclusões em cascata (barbearia ou usuário apagados) passam
  if auth.uid() is null
     or not exists (select 1 from public.barbearias b where b.id = old.barbearia_id) then
    return coalesce(new, old);
  end if;

  if old.papel = 'dono' and (tg_op = 'DELETE' or new.papel <> 'dono') then
    if not exists (
      select 1 from public.membros m
      where m.barbearia_id = old.barbearia_id and m.papel = 'dono' and m.id <> old.id
    ) then
      raise exception 'A barbearia precisa ter pelo menos um dono.' using errcode = 'P0001';
    end if;
  end if;
  return coalesce(new, old);
end;
$$;

create trigger membros_garantir_dono before update or delete on public.membros
  for each row execute function app.garantir_um_dono();

-- -----------------------------------------------------------------------------
-- convites: só o dono
-- -----------------------------------------------------------------------------
create policy convites_dono on public.convites
  for all to authenticated using (app.is_dono(barbearia_id)) with check (app.is_dono(barbearia_id));

-- -----------------------------------------------------------------------------
-- Cadastros (leitura para a equipe, escrita só para o dono)
-- -----------------------------------------------------------------------------
create policy profissionais_select on public.profissionais
  for select to authenticated using (app.is_membro(barbearia_id));
create policy profissionais_dono on public.profissionais
  for all to authenticated using (app.is_dono(barbearia_id)) with check (app.is_dono(barbearia_id));

create policy servicos_select on public.servicos
  for select to authenticated using (app.is_membro(barbearia_id));
create policy servicos_dono on public.servicos
  for all to authenticated using (app.is_dono(barbearia_id)) with check (app.is_dono(barbearia_id));

create policy profissional_servicos_select on public.profissional_servicos
  for select to authenticated using (app.is_membro(barbearia_id));
create policy profissional_servicos_dono on public.profissional_servicos
  for all to authenticated using (app.is_dono(barbearia_id)) with check (app.is_dono(barbearia_id));

create policy horarios_select on public.horarios_trabalho
  for select to authenticated using (app.is_membro(barbearia_id));
create policy horarios_dono on public.horarios_trabalho
  for all to authenticated using (app.is_dono(barbearia_id)) with check (app.is_dono(barbearia_id));

-- bloqueios: o colaborador pode lançar as próprias folgas
create policy bloqueios_select on public.bloqueios
  for select to authenticated using (app.is_membro(barbearia_id));
create policy bloqueios_escrita on public.bloqueios
  for all to authenticated
  using (
    app.is_dono(barbearia_id)
    or (profissional_id is not null and profissional_id = app.meu_profissional_id(barbearia_id))
  )
  with check (
    app.is_dono(barbearia_id)
    or (profissional_id is not null and profissional_id = app.meu_profissional_id(barbearia_id))
  );

-- -----------------------------------------------------------------------------
-- agendamentos: dono vê tudo; colaborador só os do próprio profissional.
-- Inserção sempre via RPC (criar_agendamento_publico / agendar_balcao).
-- -----------------------------------------------------------------------------
create policy agendamentos_select on public.agendamentos
  for select to authenticated
  using (app.is_dono(barbearia_id) or profissional_id = app.meu_profissional_id(barbearia_id));

create policy agendamentos_update on public.agendamentos
  for update to authenticated
  using (app.is_dono(barbearia_id) or profissional_id = app.meu_profissional_id(barbearia_id))
  with check (app.is_dono(barbearia_id) or profissional_id = app.meu_profissional_id(barbearia_id));

create policy agendamentos_delete on public.agendamentos
  for delete to authenticated using (app.is_dono(barbearia_id));

-- Só estas colunas podem ser alteradas direto pela API
revoke insert, update on table public.agendamentos from authenticated;
grant update (status, observacoes, periodo, profissional_id) on table public.agendamentos to authenticated;

create policy agendamento_itens_select on public.agendamento_itens
  for select to authenticated
  using (exists (select 1 from public.agendamentos a where a.id = agendamento_id));
revoke insert, update, delete on table public.agendamento_itens from authenticated;

-- -----------------------------------------------------------------------------
-- clientes: dono gerencia; colaborador lê só quem tem agendamento com ele
-- -----------------------------------------------------------------------------
create policy clientes_dono on public.clientes
  for all to authenticated using (app.is_dono(barbearia_id)) with check (app.is_dono(barbearia_id));

create policy clientes_colaborador_select on public.clientes
  for select to authenticated
  using (exists (
    select 1 from public.agendamentos a
    where a.cliente_id = clientes.id
      and a.profissional_id = app.meu_profissional_id(clientes.barbearia_id)
  ));

-- -----------------------------------------------------------------------------
-- ocupacao_publica: leitura livre (não tem dado pessoal). Escrita só por trigger.
-- -----------------------------------------------------------------------------
create policy ocupacao_publica_select on public.ocupacao_publica
  for select to anon, authenticated using (true);
revoke insert, update, delete on table public.ocupacao_publica from authenticated;
