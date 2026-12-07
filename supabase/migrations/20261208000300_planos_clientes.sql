-- =============================================================================
-- Novidades 3 · Pacotes e assinaturas para os clientes da barbearia
--
--   * O dono cadastra planos:
--       pacote      → N atendimentos para usar em até X dias (ex.: 4 cortes em 60 dias)
--       assinatura  → atendimentos ilimitados (ou N) por X dias (ex.: clube mensal)
--     Um plano pode valer só para alguns serviços (servico_ids vazio = todos).
--   * Venda: a equipe vende o plano ao cliente (cliente_planos). O valor entra
--     no caixa na hora (origem 'plano'). Renovar = vender de novo.
--   * Uso: ao fechar um atendimento, escolhe-se a forma "Plano". Não entra
--     dinheiro no caixa (já entrou na venda) e o atendimento consome um uso.
--     A comissão do profissional é calculada sobre o preço de tabela do serviço.
--   * Os usos são contados pelos atendimentos concluídos ligados ao plano,
--     então "Desfazer" um atendimento devolve o uso automaticamente.
--   * A página pública mostra os planos; a venda é feita na barbearia.
-- =============================================================================

create table public.planos (
  id uuid primary key default gen_random_uuid(),
  barbearia_id uuid not null references public.barbearias(id) on delete cascade,
  nome text not null check (char_length(btrim(nome)) between 2 and 80),
  descricao text check (char_length(descricao) <= 300),
  tipo text not null check (tipo in ('pacote', 'assinatura')),
  preco_centavos integer not null check (preco_centavos >= 0),
  -- null = ilimitado (só faz sentido em assinatura)
  usos integer check (usos between 1 and 1000),
  validade_dias integer not null default 30 check (validade_dias between 1 and 730),
  -- serviços cobertos (vazio = todos)
  servico_ids uuid[] not null default '{}',
  ativo boolean not null default true,
  ordem integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, barbearia_id),
  check (tipo = 'assinatura' or usos is not null)
);

create index planos_barbearia_idx on public.planos (barbearia_id, ordem);
create trigger planos_updated_at before update on public.planos
  for each row execute function app.set_updated_at();

-- Plano vendido a um cliente (nome, usos e serviços "congelados" na venda)
create table public.cliente_planos (
  id uuid primary key default gen_random_uuid(),
  barbearia_id uuid not null references public.barbearias(id) on delete cascade,
  cliente_id uuid not null,
  plano_id uuid,
  nome text not null,
  tipo text not null check (tipo in ('pacote', 'assinatura')),
  usos_total integer check (usos_total >= 1),
  servico_ids uuid[] not null default '{}',
  inicio date not null,
  fim date not null,
  valor_centavos integer not null check (valor_centavos >= 0),
  forma_pagamento text check (forma_pagamento in ('dinheiro', 'pix', 'debito', 'credito', 'outro')),
  lancamento_id uuid,
  status text not null default 'ativo' check (status in ('ativo', 'cancelado')),
  vendido_por uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  check (fim >= inicio),
  unique (id, barbearia_id),
  foreign key (cliente_id, barbearia_id)
    references public.clientes(id, barbearia_id) on delete cascade,
  foreign key (plano_id, barbearia_id)
    references public.planos(id, barbearia_id) on delete set null (plano_id),
  foreign key (lancamento_id, barbearia_id)
    references public.lancamentos(id, barbearia_id) on delete set null (lancamento_id)
);

create index cliente_planos_cliente_idx on public.cliente_planos (cliente_id, fim);

-- -----------------------------------------------------------------------------
-- Ligações com caixa e agendamentos
-- -----------------------------------------------------------------------------
alter table public.lancamentos drop constraint lancamentos_origem_check;
alter table public.lancamentos
  add constraint lancamentos_origem_check
    check (origem in ('manual', 'atendimento', 'comissao', 'plano'));

alter table public.agendamentos drop constraint agendamentos_forma_pagamento_check;
alter table public.agendamentos
  add constraint agendamentos_forma_pagamento_check
    check (forma_pagamento in ('dinheiro', 'pix', 'debito', 'credito', 'outro', 'plano'));

alter table public.agendamentos
  add column cliente_plano_id uuid,
  add foreign key (cliente_plano_id, barbearia_id)
    references public.cliente_planos(id, barbearia_id) on delete set null (cliente_plano_id);

create index agendamentos_cliente_plano_idx on public.agendamentos (cliente_plano_id)
  where cliente_plano_id is not null;

-- Usos já feitos de um plano vendido
create or replace function app.usos_plano(p_cliente_plano uuid, p_ignorar uuid default null)
returns integer
language sql stable security definer
set search_path = ''
as $$
  select count(*)::integer from public.agendamentos a
  where a.cliente_plano_id = p_cliente_plano
    and a.status = 'concluido'
    and (p_ignorar is null or a.id <> p_ignorar);
$$;

-- Valida o uso do plano ao fechar o atendimento com a forma "Plano"
create or replace function app.agendamento_validar_plano()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cp public.cliente_planos;
  v_data date;
begin
  if new.forma_pagamento is distinct from 'plano' then
    new.cliente_plano_id := null;
    return new;
  end if;

  if new.status <> 'concluido' then
    return new;
  end if;

  if new.cliente_plano_id is null then
    raise exception 'Escolha qual plano do cliente será usado.' using errcode = 'P0001';
  end if;

  select * into v_cp from public.cliente_planos where id = new.cliente_plano_id;
  if not found or v_cp.cliente_id <> new.cliente_id or v_cp.barbearia_id <> new.barbearia_id then
    raise exception 'Este plano não é deste cliente.' using errcode = 'P0001';
  end if;
  if v_cp.status <> 'ativo' then
    raise exception 'Este plano foi cancelado.' using errcode = 'P0001';
  end if;

  select (lower(new.periodo) at time zone b.timezone)::date into v_data
  from public.barbearias b where b.id = new.barbearia_id;
  if v_data not between v_cp.inicio and v_cp.fim then
    raise exception 'O plano "%" vale de % a %.', v_cp.nome,
      to_char(v_cp.inicio, 'DD/MM'), to_char(v_cp.fim, 'DD/MM/YYYY') using errcode = 'P0001';
  end if;
  if v_cp.usos_total is not null and app.usos_plano(v_cp.id, new.id) >= v_cp.usos_total then
    raise exception 'O plano "%" já usou todos os % atendimentos.', v_cp.nome, v_cp.usos_total
      using errcode = 'P0001';
  end if;
  if cardinality(v_cp.servico_ids) > 0 and exists (
    select 1 from public.agendamento_itens i
    where i.agendamento_id = new.id
      and (i.servico_id is null or not (i.servico_id = any (v_cp.servico_ids)))
  ) then
    raise exception 'O plano "%" não cobre todos os serviços deste atendimento.', v_cp.nome
      using errcode = 'P0001';
  end if;

  -- atendimento pelo plano não entra dinheiro no caixa
  new.valor_cobrado_centavos := 0;
  return new;
end;
$$;

create trigger agendamentos_validar_plano
  before update of status, forma_pagamento, cliente_plano_id, valor_cobrado_centavos, periodo
  on public.agendamentos
  for each row execute function app.agendamento_validar_plano();

-- O financeiro passa a considerar o plano: comissão sobre o preço de tabela,
-- sem entrada no caixa. (Mesma função da Fase 2, com essas duas mudanças.)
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
  v_base integer;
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
  -- pelo plano, a comissão é sobre o preço de tabela
  v_base := case when v_ag.forma_pagamento = 'plano' then v_ag.valor_total_centavos else v_cobrado end;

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
    v_comissao := round(v_bruto * v_base / v_total_itens);
  else
    v_comissao := round(v_base * coalesce(v_pct_prof, 0) / 100.0);
  end if;

  if v_atual.pagamento_id is not null
     and (v_atual.profissional_id <> v_ag.profissional_id
          or v_atual.valor_centavos <> v_comissao
          or v_atual.data <> v_data) then
    raise exception 'A comissão deste atendimento já foi paga. Estorne o pagamento em Comissões antes de alterar.'
      using errcode = 'P0001';
  end if;

  insert into public.comissoes (barbearia_id, agendamento_id, profissional_id, data, base_centavos, valor_centavos)
  values (v_ag.barbearia_id, p_agendamento, v_ag.profissional_id, v_data, v_base, v_comissao)
  on conflict (agendamento_id) do update
    set profissional_id = excluded.profissional_id,
        data = excluded.data,
        base_centavos = excluded.base_centavos,
        valor_centavos = excluded.valor_centavos;

  -- Entrada no caixa (cortesia = R$ 0 e uso de plano não entram)
  if v_cobrado > 0 and v_ag.forma_pagamento is distinct from 'plano' then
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

-- O trigger do financeiro também reage à troca de plano
drop trigger agendamentos_financeiro on public.agendamentos;
create trigger agendamentos_financeiro
  after update of status, valor_cobrado_centavos, forma_pagamento, profissional_id, periodo, cliente_plano_id
  on public.agendamentos
  for each row execute function app.agendamento_financeiro();

-- -----------------------------------------------------------------------------
-- RPCs do painel
-- -----------------------------------------------------------------------------

-- Planos de um cliente com usos feitos e restantes (equipe)
create or replace function public.planos_do_cliente(p_barbearia uuid, p_cliente uuid)
returns table (
  id uuid,
  nome text,
  tipo text,
  usos_total integer,
  usos_feitos integer,
  servico_ids uuid[],
  inicio date,
  fim date,
  valor_centavos integer,
  status text,
  created_at timestamptz
)
language sql stable security definer
set search_path = ''
as $$
  select cp.id, cp.nome, cp.tipo, cp.usos_total, app.usos_plano(cp.id), cp.servico_ids,
         cp.inicio, cp.fim, cp.valor_centavos, cp.status, cp.created_at
  from public.cliente_planos cp
  where cp.barbearia_id = p_barbearia and cp.cliente_id = p_cliente
    and app.is_membro(p_barbearia)
  order by cp.fim desc, cp.created_at desc;
$$;

-- Planos vendidos ainda válidos (para a tela de Planos)
create or replace function public.planos_vendidos(p_barbearia uuid)
returns table (
  id uuid,
  cliente_id uuid,
  cliente_nome text,
  cliente_whatsapp text,
  nome text,
  tipo text,
  usos_total integer,
  usos_feitos integer,
  inicio date,
  fim date,
  valor_centavos integer
)
language sql stable security definer
set search_path = ''
as $$
  select cp.id, c.id, c.nome, c.whatsapp, cp.nome, cp.tipo, cp.usos_total, app.usos_plano(cp.id),
         cp.inicio, cp.fim, cp.valor_centavos
  from public.cliente_planos cp
  join public.clientes c on c.id = cp.cliente_id
  join public.barbearias b on b.id = cp.barbearia_id
  where cp.barbearia_id = p_barbearia
    and cp.status = 'ativo'
    and cp.fim >= (now() at time zone b.timezone)::date - 7
    and app.is_membro(p_barbearia)
  order by cp.fim, c.nome;
$$;

-- Vende um plano: registra o plano do cliente e a entrada no caixa
create or replace function public.vender_plano(
  p_barbearia uuid,
  p_cliente uuid,
  p_plano uuid,
  p_forma text,
  p_valor_centavos integer default null,
  p_inicio date default null
)
returns uuid
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_p public.planos;
  v_c public.clientes;
  v_tz text;
  v_inicio date;
  v_valor integer;
  v_lanc uuid;
  v_id uuid;
begin
  if not app.is_membro(p_barbearia) then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  select * into v_p from public.planos where id = p_plano and barbearia_id = p_barbearia;
  if not found or not v_p.ativo then
    raise exception 'Plano não encontrado ou inativo.' using errcode = 'P0001';
  end if;
  select * into v_c from public.clientes where id = p_cliente and barbearia_id = p_barbearia;
  if not found then
    raise exception 'Cliente não encontrado.' using errcode = 'P0001';
  end if;
  if p_forma not in ('dinheiro', 'pix', 'debito', 'credito', 'outro') then
    raise exception 'Forma de pagamento inválida.' using errcode = '22023';
  end if;

  select timezone into v_tz from public.barbearias where id = p_barbearia;
  v_inicio := coalesce(p_inicio, (now() at time zone v_tz)::date);
  v_valor := coalesce(p_valor_centavos, v_p.preco_centavos);
  if v_valor < 0 then
    raise exception 'Valor inválido.' using errcode = '22023';
  end if;

  if v_valor > 0 then
    insert into public.lancamentos (barbearia_id, tipo, origem, categoria, descricao, valor_centavos,
                                    forma_pagamento, data, criado_por)
    values (p_barbearia, 'entrada', 'plano', 'Planos', left(v_p.nome || ' · ' || v_c.nome, 200), v_valor,
            p_forma, (now() at time zone v_tz)::date, auth.uid())
    returning id into v_lanc;
  end if;

  insert into public.cliente_planos (barbearia_id, cliente_id, plano_id, nome, tipo, usos_total, servico_ids,
                                     inicio, fim, valor_centavos, forma_pagamento, lancamento_id)
  values (p_barbearia, p_cliente, p_plano, v_p.nome, v_p.tipo, v_p.usos, v_p.servico_ids,
          v_inicio, v_inicio + v_p.validade_dias - 1, v_valor, p_forma, v_lanc)
  returning id into v_id;

  return v_id;
end;
$$;

-- Cancela um plano vendido (só o dono). Se ainda não foi usado, a entrada
-- no caixa é removida; se já foi, ela fica (o dono ajusta no Financeiro).
create or replace function public.cancelar_plano_cliente(p_cliente_plano uuid)
returns void
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_cp public.cliente_planos;
begin
  select * into v_cp from public.cliente_planos where id = p_cliente_plano for update;
  if not found or not app.is_dono(v_cp.barbearia_id) then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  update public.cliente_planos set status = 'cancelado' where id = v_cp.id;
  if app.usos_plano(v_cp.id) = 0 and v_cp.lancamento_id is not null then
    delete from public.lancamentos where id = v_cp.lancamento_id;
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Segurança
-- -----------------------------------------------------------------------------
alter table public.planos         enable row level security;
alter table public.cliente_planos enable row level security;

create policy planos_select on public.planos
  for select to authenticated using (app.is_membro(barbearia_id));
create policy planos_dono on public.planos
  for all to authenticated using (app.is_dono(barbearia_id)) with check (app.is_dono(barbearia_id));

create policy cliente_planos_select on public.cliente_planos
  for select to authenticated using (app.is_membro(barbearia_id));

revoke all on table public.planos, public.cliente_planos from anon;
grant select, insert, update, delete on table public.planos to authenticated;
grant select on table public.cliente_planos to authenticated;
revoke insert, update, delete on table public.cliente_planos from authenticated;
grant all on table public.planos, public.cliente_planos to service_role;

-- fechar atendimento pelo plano
grant update (cliente_plano_id) on table public.agendamentos to authenticated;

revoke all on function app.usos_plano(uuid, uuid) from public, anon, authenticated;

revoke all on function
  public.planos_do_cliente(uuid, uuid),
  public.planos_vendidos(uuid),
  public.vender_plano(uuid, uuid, uuid, text, integer, date),
  public.cancelar_plano_cliente(uuid)
from public, anon, authenticated;

grant execute on function
  public.planos_do_cliente(uuid, uuid),
  public.planos_vendidos(uuid),
  public.vender_plano(uuid, uuid, uuid, text, integer, date),
  public.cancelar_plano_cliente(uuid)
to authenticated;
