-- =============================================================================
-- Novidades 7 · Sinal via Pix para entrar na fila
--
--   * A barbearia escolhe, separado do agendamento, se cobra sinal para
--     entrar na fila pelo link: sem sinal, % do valor dos serviços ou valor
--     fixo. Usa a mesma chave Pix do sinal do agendamento.
--   * Quem entra pelo link com sinal fica "aguardando sinal": ainda não
--     conta na fila. Quando a equipe marca "Recebi o Pix", a pessoa entra
--     na fila a partir daquele momento (ordem de chegada = hora do Pix).
--   * A equipe também pode liberar sem sinal (ex.: pagou no balcão).
--   * Quem é colocado na fila pelo balcão não paga sinal.
--   * O sinal pago vai junto para o atendimento (agenda), e o caixa já
--     desconta, como no agendamento.
-- =============================================================================

alter table public.barbearias
  add column sinal_fila_tipo text not null default 'nenhum'
    check (sinal_fila_tipo in ('nenhum', 'percentual', 'fixo')),
  -- percentual: 1–100 · fixo: centavos
  add column sinal_fila_valor integer not null default 0 check (sinal_fila_valor >= 0),
  add check (sinal_fila_tipo <> 'percentual' or sinal_fila_valor between 1 and 100);

alter table public.fila
  add column sinal_centavos integer not null default 0 check (sinal_centavos >= 0),
  add column sinal_pago_em timestamptz;

-- novo status: entrou pelo link e ainda não pagou o sinal
alter table public.fila drop constraint fila_status_check;
alter table public.fila
  add constraint fila_status_check check (status in
    ('aguardando_sinal', 'aguardando', 'chamado', 'em_atendimento', 'atendido', 'saiu'));

drop index public.fila_whatsapp_ativo;
create unique index fila_whatsapp_ativo on public.fila (barbearia_id, data, whatsapp)
  where whatsapp is not null and status in ('aguardando_sinal', 'aguardando', 'chamado', 'em_atendimento');

-- A barbearia cobra sinal na fila? (precisa de chave Pix)
create or replace function app.tem_sinal_fila(p_barbearia uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select coalesce((
    select b.sinal_fila_tipo <> 'nenhum' and nullif(btrim(coalesce(b.pix_chave, '')), '') is not null
    from public.barbearias b where b.id = p_barbearia
  ), false);
$$;

-- Valor do sinal da fila para os serviços escolhidos (0 = sem sinal)
create or replace function app.calcular_sinal_fila(p_barbearia uuid, p_servicos uuid[])
returns integer
language sql stable security definer
set search_path = ''
as $$
  with t as (
    select coalesce(sum(s.preco_centavos), 0)::integer as total
    from public.servicos s
    where s.barbearia_id = p_barbearia and s.id = any (coalesce(p_servicos, '{}'))
  )
  select case
    when not app.tem_sinal_fila(b.id) then 0
    when b.sinal_fila_tipo = 'percentual' then round(t.total * b.sinal_fila_valor / 100.0)::integer
    when b.sinal_fila_tipo = 'fixo' then case when t.total > 0 then least(b.sinal_fila_valor, t.total)
                                              else b.sinal_fila_valor end
    else 0
  end
  from public.barbearias b cross join t
  where b.id = p_barbearia;
$$;

-- -----------------------------------------------------------------------------
-- Fila pública: avisa do sinal antes de entrar
-- -----------------------------------------------------------------------------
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
      select jsonb_agg(jsonb_build_object('id', p.id, 'nome', p.nome, 'foto_url', p.foto_url)
                       order by p.ordem, p.nome)
      from public.profissionais p
      where p.barbearia_id = v_b.id and p.ativo and p.modo_atendimento in ('fila', 'ambos')
    ), '[]'::jsonb)
  );
end;
$$;

-- Entra na fila de hoje (com sinal, fica "aguardando sinal" até a equipe confirmar o Pix)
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
          p_profissional, v_servicos, 'online',
          case when v_sinal > 0 then 'aguardando_sinal' else 'aguardando' end, v_sinal)
  returning token_publico into v_token;

  return jsonb_build_object('token', v_token, 'ja_estava', false, 'sinal_centavos', v_sinal);
end;
$$;

-- Acompanhamento da vaga pelo link (agora com o Pix do sinal)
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
    ),
    'sinal', case when f.sinal_centavos > 0 then jsonb_build_object(
      'valor_centavos', f.sinal_centavos,
      'pago', f.sinal_pago_em is not null,
      'pix_chave', b.pix_chave,
      'pix_nome', b.pix_nome,
      'pix_cidade', b.pix_cidade
    ) end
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
   where token_publico = p_token and status in ('aguardando_sinal', 'aguardando', 'chamado');
  return public.minha_vez_fila(p_token);
end;
$$;

-- -----------------------------------------------------------------------------
-- Painel
-- -----------------------------------------------------------------------------

-- Equipe marca (ou desmarca) o Pix do sinal da fila.
-- Ao marcar, quem estava "aguardando sinal" entra na fila nesse momento.
create or replace function public.marcar_sinal_fila(p_id uuid, p_pago boolean)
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
  if v_f.sinal_centavos <= 0 then
    raise exception 'Esta pessoa não tem sinal.' using errcode = 'P0001';
  end if;
  if v_f.status in ('em_atendimento', 'atendido', 'saiu') then
    raise exception 'Esta pessoa não está mais esperando.' using errcode = 'P0001';
  end if;

  if p_pago then
    update public.fila
       set sinal_pago_em = coalesce(sinal_pago_em, now()),
           status = case when status = 'aguardando_sinal' then 'aguardando' else status end,
           -- a ordem de chegada passa a contar da hora do Pix
           created_at = case when status = 'aguardando_sinal' then clock_timestamp() else created_at end
     where id = p_id;
  else
    update public.fila
       set sinal_pago_em = null,
           status = case when status = 'aguardando' then 'aguardando_sinal' else status end
     where id = p_id;
  end if;
end;
$$;

-- Muda a situação sem atendimento: volta para a fila (ou libera sem sinal) ou marca que saiu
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
         chamado_em = case when p_status = 'aguardando' then null else chamado_em end,
         -- liberado sem sinal: entra na fila agora
         created_at = case when v_f.status = 'aguardando_sinal' and p_status = 'aguardando'
                           then clock_timestamp() else created_at end
   where id = p_id;
end;
$$;

-- Começa o atendimento (o sinal pago vai junto para a agenda)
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
  if v_f.status = 'aguardando_sinal' then
    raise exception 'Esta pessoa ainda não pagou o sinal. Marque o Pix ou libere sem sinal.' using errcode = 'P0001';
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
  update public.agendamentos
     set status = 'confirmado',
         sinal_centavos = case when v_f.sinal_pago_em is not null then v_f.sinal_centavos else 0 end,
         sinal_pago_em = v_f.sinal_pago_em
   where id = v_ag.id;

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

-- -----------------------------------------------------------------------------
-- Permissões
-- -----------------------------------------------------------------------------
revoke all on function
  app.tem_sinal_fila(uuid), app.calcular_sinal_fila(uuid, uuid[])
from public, anon, authenticated;

revoke all on function public.marcar_sinal_fila(uuid, boolean) from public, anon, authenticated;
grant execute on function public.marcar_sinal_fila(uuid, boolean) to authenticated;
