-- =============================================================================
-- Fase 2 · CRM, financeiro e comissões
--
--   * Fechamento do atendimento: ao marcar "Atendido", o painel informa o valor
--     cobrado e a forma de pagamento. Um trigger lança a entrada no caixa e
--     calcula a comissão do profissional. "Desfazer" remove os dois.
--   * Comissão: % padrão do profissional, com % opcional por serviço.
--     É proporcional ao valor cobrado (desconto reduz a comissão).
--   * Caixa (lancamentos): entradas e saídas. Atendimentos e pagamentos de
--     comissão entram sozinhos; o dono lança o resto (produtos, despesas).
--   * CRM: data de nascimento do cliente e resumo por cliente (visitas,
--     total gasto, última visita) para achar sumidos e aniversariantes.
--
-- Dinheiro sempre em centavos. Datas do caixa no fuso da barbearia.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Colunas novas
-- -----------------------------------------------------------------------------
alter table public.profissionais
  add column comissao_percentual numeric(5, 2) not null default 0
    check (comissao_percentual between 0 and 100);

-- null = usa o % padrão do profissional
alter table public.profissional_servicos
  add column comissao_percentual numeric(5, 2)
    check (comissao_percentual between 0 and 100);

alter table public.clientes
  add column data_nascimento date
    check (data_nascimento between date '1900-01-01' and date '2100-01-01');

alter table public.agendamentos
  add column valor_cobrado_centavos integer check (valor_cobrado_centavos >= 0),
  add column forma_pagamento text
    check (forma_pagamento in ('dinheiro', 'pix', 'debito', 'credito', 'outro'));

-- -----------------------------------------------------------------------------
-- Caixa: entradas e saídas
--   origem = 'atendimento' → criado pelo fechamento do atendimento
--   origem = 'comissao'    → criado ao pagar comissões
--   origem = 'manual'      → lançado pelo dono (venda de produto, aluguel...)
-- -----------------------------------------------------------------------------
create table public.lancamentos (
  id uuid primary key default gen_random_uuid(),
  barbearia_id uuid not null references public.barbearias(id) on delete cascade,
  tipo text not null check (tipo in ('entrada', 'saida')),
  origem text not null default 'manual' check (origem in ('manual', 'atendimento', 'comissao')),
  categoria text not null check (char_length(btrim(categoria)) between 2 and 60),
  descricao text check (char_length(descricao) <= 200),
  valor_centavos integer not null check (valor_centavos > 0),
  forma_pagamento text check (forma_pagamento in ('dinheiro', 'pix', 'debito', 'credito', 'outro')),
  data date not null,
  agendamento_id uuid unique,
  profissional_id uuid,
  criado_por uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, barbearia_id),
  foreign key (agendamento_id, barbearia_id)
    references public.agendamentos(id, barbearia_id) on delete cascade,
  foreign key (profissional_id, barbearia_id)
    references public.profissionais(id, barbearia_id) on delete set null (profissional_id),
  check ((origem = 'atendimento') = (agendamento_id is not null)),
  check (origem <> 'atendimento' or tipo = 'entrada'),
  check (origem <> 'comissao' or tipo = 'saida')
);

create index lancamentos_data_idx on public.lancamentos (barbearia_id, data);
create trigger lancamentos_updated_at before update on public.lancamentos
  for each row execute function app.set_updated_at();

-- -----------------------------------------------------------------------------
-- Comissões: uma linha por atendimento concluído.
-- pagamento_id aponta para a saída no caixa; apagar essa saída "despaga".
-- -----------------------------------------------------------------------------
create table public.comissoes (
  id uuid primary key default gen_random_uuid(),
  barbearia_id uuid not null references public.barbearias(id) on delete cascade,
  agendamento_id uuid not null unique,
  profissional_id uuid not null,
  data date not null,
  base_centavos integer not null check (base_centavos >= 0),
  valor_centavos integer not null check (valor_centavos >= 0),
  pagamento_id uuid,
  created_at timestamptz not null default now(),
  foreign key (agendamento_id, barbearia_id)
    references public.agendamentos(id, barbearia_id) on delete cascade,
  foreign key (profissional_id, barbearia_id)
    references public.profissionais(id, barbearia_id),
  foreign key (pagamento_id, barbearia_id)
    references public.lancamentos(id, barbearia_id) on delete set null (pagamento_id)
);

create index comissoes_prof_data_idx on public.comissoes (barbearia_id, profissional_id, data);
create index comissoes_pagamento_idx on public.comissoes (pagamento_id);

-- -----------------------------------------------------------------------------
-- Fechamento do atendimento → caixa + comissão
-- -----------------------------------------------------------------------------

-- Ao sair de "concluído", limpa valor cobrado e forma de pagamento
create or replace function app.agendamento_carimbar_status()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    -- "desfazer" (ex.: concluído → agendado) limpa os carimbos que não valem mais
    if new.status <> 'concluido' then
      new.concluido_em := null;
      new.valor_cobrado_centavos := null;
      new.forma_pagamento := null;
    end if;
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

-- Deixa caixa e comissão de UM agendamento de acordo com o estado dele.
-- Idempotente: pode ser chamada quantas vezes for preciso.
create or replace function app.sincronizar_financeiro(p_agendamento uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ag public.agendamentos;
  v_tz text;
  v_data date;
  v_cobrado integer;
  v_bruto numeric;
  v_total_itens integer;
  v_pct_prof numeric;
  v_comissao integer;
  v_atual public.comissoes;
  v_descricao text;
begin
  select * into v_ag from public.agendamentos where id = p_agendamento;
  if not found then
    return;
  end if;

  select * into v_atual from public.comissoes where agendamento_id = p_agendamento;

  -- Não concluído: remove caixa e comissão (se a comissão ainda não foi paga)
  if v_ag.status <> 'concluido' then
    if v_atual.pagamento_id is not null then
      raise exception 'A comissão deste atendimento já foi paga. Estorne o pagamento em Comissões antes de desfazer.'
        using errcode = 'P0001';
    end if;
    delete from public.comissoes where agendamento_id = p_agendamento;
    delete from public.lancamentos where agendamento_id = p_agendamento;
    return;
  end if;

  select timezone into v_tz from public.barbearias where id = v_ag.barbearia_id;
  v_data := (lower(v_ag.periodo) at time zone v_tz)::date;
  v_cobrado := coalesce(v_ag.valor_cobrado_centavos, v_ag.valor_total_centavos);

  -- Comissão: % do serviço (se houver) ou do profissional, item a item,
  -- proporcional ao valor efetivamente cobrado.
  select p.comissao_percentual into v_pct_prof
  from public.profissionais p where p.id = v_ag.profissional_id;

  select coalesce(sum(i.preco_centavos * coalesce(ps.comissao_percentual, v_pct_prof)), 0) / 100.0,
         coalesce(sum(i.preco_centavos), 0)
    into v_bruto, v_total_itens
  from public.agendamento_itens i
  left join public.profissional_servicos ps
    on ps.profissional_id = v_ag.profissional_id and ps.servico_id = i.servico_id
  where i.agendamento_id = p_agendamento;

  if v_total_itens > 0 then
    v_comissao := round(v_bruto * v_cobrado / v_total_itens);
  else
    v_comissao := round(v_cobrado * coalesce(v_pct_prof, 0) / 100.0);
  end if;

  if v_atual.pagamento_id is not null
     and (v_atual.profissional_id <> v_ag.profissional_id
          or v_atual.valor_centavos <> v_comissao
          or v_atual.data <> v_data) then
    raise exception 'A comissão deste atendimento já foi paga. Estorne o pagamento em Comissões antes de alterar.'
      using errcode = 'P0001';
  end if;

  insert into public.comissoes (barbearia_id, agendamento_id, profissional_id, data, base_centavos, valor_centavos)
  values (v_ag.barbearia_id, p_agendamento, v_ag.profissional_id, v_data, v_cobrado, v_comissao)
  on conflict (agendamento_id) do update
    set profissional_id = excluded.profissional_id,
        data = excluded.data,
        base_centavos = excluded.base_centavos,
        valor_centavos = excluded.valor_centavos;

  -- Entrada no caixa (cortesia = R$ 0 não entra)
  if v_cobrado > 0 then
    select left(
             coalesce(c.nome, 'Cliente') || coalesce(' · ' || (
               select string_agg(i.nome, ' + ' order by i.ordem)
               from public.agendamento_itens i where i.agendamento_id = p_agendamento), ''),
             200)
      into v_descricao
    from public.clientes c where c.id = v_ag.cliente_id;

    insert into public.lancamentos (barbearia_id, tipo, origem, categoria, descricao, valor_centavos,
                                    forma_pagamento, data, agendamento_id, profissional_id, criado_por)
    values (v_ag.barbearia_id, 'entrada', 'atendimento', 'Atendimentos', v_descricao, v_cobrado,
            v_ag.forma_pagamento, v_data, p_agendamento, v_ag.profissional_id, auth.uid())
    on conflict (agendamento_id) do update
      set descricao = excluded.descricao,
          valor_centavos = excluded.valor_centavos,
          forma_pagamento = excluded.forma_pagamento,
          data = excluded.data,
          profissional_id = excluded.profissional_id;
  else
    delete from public.lancamentos where agendamento_id = p_agendamento;
  end if;
end;
$$;

create or replace function app.agendamento_financeiro()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'concluido' or old.status = 'concluido' then
    perform app.sincronizar_financeiro(new.id);
  end if;
  return null;
end;
$$;

create trigger agendamentos_financeiro
  after update of status, valor_cobrado_centavos, forma_pagamento, profissional_id, periodo
  on public.agendamentos
  for each row execute function app.agendamento_financeiro();

-- Registra o pagamento das comissões em aberto de um profissional num período
create or replace function app.registrar_pagamento_comissoes(
  p_barbearia uuid,
  p_profissional uuid,
  p_de date,
  p_ate date,
  p_forma text,
  p_usuario uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_total integer;
  v_nome text;
  v_tz text;
  v_id uuid;
begin
  select nome into v_nome from public.profissionais
  where id = p_profissional and barbearia_id = p_barbearia;
  if v_nome is null then
    raise exception 'Profissional não encontrado.' using errcode = 'P0001';
  end if;

  perform 1 from public.comissoes
  where barbearia_id = p_barbearia and profissional_id = p_profissional
    and data between p_de and p_ate and pagamento_id is null
  for update;

  select coalesce(sum(valor_centavos), 0) into v_total
  from public.comissoes
  where barbearia_id = p_barbearia and profissional_id = p_profissional
    and data between p_de and p_ate and pagamento_id is null;

  if v_total <= 0 then
    raise exception 'Não há comissão em aberto para este profissional no período.' using errcode = 'P0001';
  end if;

  select timezone into v_tz from public.barbearias where id = p_barbearia;

  insert into public.lancamentos (barbearia_id, tipo, origem, categoria, descricao, valor_centavos,
                                  forma_pagamento, data, profissional_id, criado_por)
  values (p_barbearia, 'saida', 'comissao', 'Comissões',
          format('Comissão %s · %s a %s', v_nome, to_char(p_de, 'DD/MM'), to_char(p_ate, 'DD/MM/YYYY')),
          v_total, p_forma, (now() at time zone v_tz)::date, p_profissional, p_usuario)
  returning id into v_id;

  update public.comissoes
     set pagamento_id = v_id
   where barbearia_id = p_barbearia and profissional_id = p_profissional
     and data between p_de and p_ate and pagamento_id is null;

  return v_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- RPCs do painel
-- -----------------------------------------------------------------------------

-- Dono paga as comissões em aberto de um profissional no período
create or replace function public.pagar_comissoes(
  p_barbearia uuid,
  p_profissional uuid,
  p_de date,
  p_ate date,
  p_forma text default 'pix'
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not app.is_dono(p_barbearia) then
    raise exception 'Só o dono pode pagar comissões.' using errcode = '42501';
  end if;
  if p_de is null or p_ate is null or p_ate < p_de then
    raise exception 'Período inválido.' using errcode = '22023';
  end if;
  return app.registrar_pagamento_comissoes(p_barbearia, p_profissional, p_de, p_ate, p_forma, auth.uid());
end;
$$;

-- Resumo por cliente para o CRM (respeita o RLS de quem chama:
-- o colaborador vê só os clientes e atendimentos dele)
create or replace function public.clientes_resumo(p_barbearia uuid)
returns table (
  id uuid,
  nome text,
  whatsapp text,
  email text,
  data_nascimento date,
  observacoes text,
  optout_marketing boolean,
  created_at timestamptz,
  visitas integer,
  faltas integer,
  total_gasto_centavos integer,
  primeira_visita timestamptz,
  ultima_visita timestamptz,
  proximo_agendamento timestamptz
)
language sql
stable
security invoker
set search_path = ''
as $$
  select c.id, c.nome, c.whatsapp, c.email, c.data_nascimento, c.observacoes, c.optout_marketing, c.created_at,
         (count(a.id) filter (where a.status = 'concluido'))::integer,
         (count(a.id) filter (where a.status = 'faltou'))::integer,
         coalesce(sum(coalesce(a.valor_cobrado_centavos, a.valor_total_centavos))
                    filter (where a.status = 'concluido'), 0)::integer,
         min(lower(a.periodo)) filter (where a.status = 'concluido'),
         max(lower(a.periodo)) filter (where a.status = 'concluido'),
         min(lower(a.periodo)) filter (where a.status in ('agendado', 'confirmado') and lower(a.periodo) >= now())
  from public.clientes c
  left join public.agendamentos a on a.cliente_id = c.id
  where c.barbearia_id = p_barbearia
  group by c.id
  order by lower(c.nome);
$$;

-- Histórico de atendimentos de um cliente (mais recentes primeiro)
create or replace function public.historico_cliente(p_cliente uuid)
returns table (
  id uuid,
  profissional_id uuid,
  inicio timestamptz,
  fim timestamptz,
  status text,
  valor_centavos integer,
  forma_pagamento text,
  servicos text
)
language sql
stable
security invoker
set search_path = ''
as $$
  select a.id, a.profissional_id, lower(a.periodo), upper(a.periodo), a.status,
         coalesce(a.valor_cobrado_centavos, a.valor_total_centavos), a.forma_pagamento,
         (select string_agg(i.nome, ' + ' order by i.ordem)
            from public.agendamento_itens i where i.agendamento_id = a.id)
  from public.agendamentos a
  where a.cliente_id = p_cliente
  order by lower(a.periodo) desc
  limit 200;
$$;

-- agenda_periodo passa a devolver também o fechamento (valor cobrado e forma)
drop function public.agenda_periodo(uuid, date, date, uuid);

create function public.agenda_periodo(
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
  token_publico uuid,
  valor_cobrado_centavos integer,
  forma_pagamento text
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
         a.token_publico, a.valor_cobrado_centavos, a.forma_pagamento
  from public.agendamentos a
  cross join tz
  left join public.clientes c on c.id = a.cliente_id
  where a.barbearia_id = p_barbearia
    and a.periodo && tstzrange(p_de::timestamp at time zone tz.timezone,
                               (p_ate + 1)::timestamp at time zone tz.timezone, '[)')
    and (p_profissional is null or a.profissional_id = p_profissional)
  order by lower(a.periodo);
$$;

-- -----------------------------------------------------------------------------
-- Segurança
-- -----------------------------------------------------------------------------
alter table public.lancamentos enable row level security;
alter table public.comissoes   enable row level security;

-- Caixa: só o dono. Lançamentos automáticos não são editados à mão;
-- o pagamento de comissão pode ser apagado (estorno).
create policy lancamentos_select on public.lancamentos
  for select to authenticated using (app.is_dono(barbearia_id));
create policy lancamentos_insert on public.lancamentos
  for insert to authenticated
  with check (app.is_dono(barbearia_id) and origem = 'manual' and agendamento_id is null);
create policy lancamentos_update on public.lancamentos
  for update to authenticated
  using (app.is_dono(barbearia_id) and origem = 'manual')
  with check (app.is_dono(barbearia_id) and origem = 'manual' and agendamento_id is null);
create policy lancamentos_delete on public.lancamentos
  for delete to authenticated
  using (app.is_dono(barbearia_id) and origem in ('manual', 'comissao'));

-- Comissões: dono vê todas; colaborador só as próprias. Escrita só pelo banco.
create policy comissoes_select on public.comissoes
  for select to authenticated
  using (app.is_dono(barbearia_id) or profissional_id = app.meu_profissional_id(barbearia_id));

revoke all on table public.lancamentos, public.comissoes from anon;
grant select, insert, delete on table public.lancamentos to authenticated;
revoke update on table public.lancamentos from authenticated;
grant update (tipo, categoria, descricao, valor_centavos, forma_pagamento, data, profissional_id)
  on table public.lancamentos to authenticated;
grant select on table public.comissoes to authenticated;
revoke insert, update, delete on table public.comissoes from authenticated;
grant all on table public.lancamentos, public.comissoes to service_role;

-- Fechamento: o painel informa valor cobrado e forma de pagamento
grant update (valor_cobrado_centavos, forma_pagamento) on table public.agendamentos to authenticated;

revoke all on function
  app.sincronizar_financeiro(uuid),
  app.agendamento_financeiro(),
  app.registrar_pagamento_comissoes(uuid, uuid, date, date, text, uuid)
from public;

revoke all on function
  public.pagar_comissoes(uuid, uuid, date, date, text),
  public.clientes_resumo(uuid),
  public.historico_cliente(uuid),
  public.agenda_periodo(uuid, date, date, uuid)
from public, anon, authenticated;

grant execute on function
  public.pagar_comissoes(uuid, uuid, date, date, text),
  public.clientes_resumo(uuid),
  public.historico_cliente(uuid),
  public.agenda_periodo(uuid, date, date, uuid)
to authenticated;

-- Atendimentos já concluídos antes desta migration entram no caixa
do $$
declare
  v_id uuid;
begin
  for v_id in select id from public.agendamentos where status = 'concluido' loop
    perform app.sincronizar_financeiro(v_id);
  end loop;
end $$;
