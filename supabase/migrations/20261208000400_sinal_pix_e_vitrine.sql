-- =============================================================================
-- Novidades 4 · Sinal via Pix e a nova página pública (vitrine)
--
--   * Sinal: a barbearia pode pedir um sinal no agendamento online
--     (porcentagem do total ou valor fixo). O cliente paga direto no Pix
--     da barbearia (o dinheiro não passa pelo sistema) e a equipe marca
--     "sinal recebido" no painel. Sem chave Pix cadastrada, não há sinal.
--   * Vitrine: barbearia_publica e agendamento_publico passam a devolver
--     fotos, avaliações, planos, fila, sinal etc. Mesmas assinaturas de
--     antes, então as permissões continuam valendo.
-- =============================================================================

alter table public.barbearias
  add column sinal_tipo text not null default 'nenhum'
    check (sinal_tipo in ('nenhum', 'percentual', 'fixo')),
  -- percentual: 1–100 · fixo: centavos
  add column sinal_valor integer not null default 0 check (sinal_valor >= 0),
  add column pix_chave text check (char_length(pix_chave) <= 77),
  add column pix_nome text check (char_length(pix_nome) <= 25),
  add column pix_cidade text check (char_length(pix_cidade) <= 15),
  add check (sinal_tipo <> 'percentual' or sinal_valor between 1 and 100);

alter table public.agendamentos
  add column sinal_centavos integer not null default 0 check (sinal_centavos >= 0),
  add column sinal_pago_em timestamptz;

-- Valor do sinal para um total (0 = sem sinal)
create or replace function app.calcular_sinal(p_barbearia uuid, p_total integer)
returns integer
language sql stable security definer
set search_path = ''
as $$
  select case
    when b.pix_chave is null or btrim(b.pix_chave) = '' or p_total <= 0 then 0
    when b.sinal_tipo = 'percentual' then round(p_total * b.sinal_valor / 100.0)::integer
    when b.sinal_tipo = 'fixo' then least(b.sinal_valor, p_total)
    else 0
  end
  from public.barbearias b where b.id = p_barbearia;
$$;

-- Agendamento online: igual ao de antes, agora com o sinal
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
  v_sinal integer;
begin
  select * into v_b from public.barbearias where slug = lower(p_slug) and ativo;
  if not found then
    raise exception 'Barbearia não encontrada.' using errcode = 'P0002';
  end if;

  v_data := (p_inicio at time zone v_b.timezone)::date;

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

  v_sinal := app.calcular_sinal(v_b.id, v_ag.valor_total_centavos);
  if v_sinal > 0 then
    update public.agendamentos set sinal_centavos = v_sinal where id = v_ag.id;
  end if;

  -- quem estava na lista de espera desse dia e conseguiu horário sai da lista
  update public.lista_espera set status = 'agendou'
   where barbearia_id = v_b.id and cliente_id = v_cliente and data = v_data
     and status in ('aguardando', 'avisado');

  return jsonb_build_object(
    'token', v_ag.token_publico,
    'inicio', lower(v_ag.periodo),
    'fim', upper(v_ag.periodo),
    'profissional_id', v_ag.profissional_id,
    'valor_total_centavos', v_ag.valor_total_centavos,
    'sinal_centavos', v_sinal
  );
end;
$$;

-- O sinal acompanha o agendamento quando o cliente troca de horário
create or replace function app.reagendamento_copia_sinal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.reagendado_para is not null and old.reagendado_para is null then
    update public.agendamentos
       set sinal_centavos = old.sinal_centavos,
           sinal_pago_em = old.sinal_pago_em
     where id = new.reagendado_para;
  end if;
  return null;
end;
$$;

create trigger agendamentos_reagendamento_sinal
  after update of reagendado_para on public.agendamentos
  for each row execute function app.reagendamento_copia_sinal();

-- Equipe marca (ou desmarca) o sinal como recebido
create or replace function public.marcar_sinal(p_agendamento uuid, p_pago boolean)
returns void
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_ag public.agendamentos;
begin
  select * into v_ag from public.agendamentos where id = p_agendamento;
  if not found
     or not (app.is_dono(v_ag.barbearia_id)
             or coalesce(app.meu_profissional_id(v_ag.barbearia_id) = v_ag.profissional_id, false)) then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  if v_ag.sinal_centavos <= 0 then
    raise exception 'Este agendamento não tem sinal.' using errcode = 'P0001';
  end if;
  update public.agendamentos
     set sinal_pago_em = case when p_pago then coalesce(sinal_pago_em, now()) end
   where id = p_agendamento;
end;
$$;

-- -----------------------------------------------------------------------------
-- Vitrine pública
-- -----------------------------------------------------------------------------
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
    'capa_url', b.capa_url,
    'instagram', b.instagram,
    'cor_primaria', b.cor_primaria,
    'timezone', b.timezone,
    'janela_max_dias', b.janela_max_dias,
    'agendamento_online', b.agendamento_online,
    'fila_aberta', app.fila_aberta(b.id),
    'sinal', case when app.calcular_sinal(b.id, 10000) > 0
                  then jsonb_build_object('tipo', b.sinal_tipo, 'valor', b.sinal_valor) end,
    'servicos', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'nome', s.nome, 'descricao', s.descricao, 'foto_url', s.foto_url,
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
        'modo_atendimento', p.modo_atendimento,
        'nota_media', (select round(avg(a.nota), 1) from public.avaliacoes a where a.profissional_id = p.id),
        'avaliacoes', (select count(*) from public.avaliacoes a where a.profissional_id = p.id),
        'fotos', coalesce((
          select jsonb_agg(jsonb_build_object('url', f.url, 'legenda', f.legenda) order by f.ordem, f.created_at desc)
          from public.portfolio_fotos f where f.profissional_id = p.id
        ), '[]'::jsonb),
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
    ), '[]'::jsonb),
    'galeria', coalesce((
      select jsonb_agg(jsonb_build_object('url', f.url, 'legenda', f.legenda) order by f.ordem, f.created_at desc)
      from public.portfolio_fotos f where f.barbearia_id = b.id and f.profissional_id is null
    ), '[]'::jsonb),
    'avaliacoes', (
      select jsonb_build_object(
        'media', round(avg(a.nota), 1),
        'total', count(*),
        'ultimas', coalesce((
          select jsonb_agg(x.item order by x.criado desc)
          from (
            select a2.created_at as criado,
                   jsonb_build_object(
                     'nota', a2.nota,
                     'comentario', a2.comentario,
                     'resposta', a2.resposta,
                     'nome', split_part(c.nome, ' ', 1),
                     'profissional', p.nome,
                     'data', a2.created_at
                   ) as item
            from public.avaliacoes a2
            join public.clientes c on c.id = a2.cliente_id
            join public.profissionais p on p.id = a2.profissional_id
            where a2.barbearia_id = b.id and a2.publica and a2.comentario is not null
            order by a2.created_at desc
            limit 12
          ) x
        ), '[]'::jsonb)
      )
      from public.avaliacoes a where a.barbearia_id = b.id
    ),
    'planos', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', pl.id, 'nome', pl.nome, 'descricao', pl.descricao, 'tipo', pl.tipo,
        'preco_centavos', pl.preco_centavos, 'usos', pl.usos, 'validade_dias', pl.validade_dias,
        'servicos', coalesce((
          select jsonb_agg(s.nome order by s.ordem, s.nome) from public.servicos s where s.id = any (pl.servico_ids)
        ), '[]'::jsonb)
      ) order by pl.ordem, pl.preco_centavos)
      from public.planos pl where pl.barbearia_id = b.id and pl.ativo
    ), '[]'::jsonb)
  )
  from public.barbearias b
  where b.slug = lower(p_slug) and b.ativo;
$$;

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
    'profissional_id', a.profissional_id,
    'profissional_nome', p.nome,
    'profissional_foto', p.foto_url,
    'servico_ids', coalesce((
      select jsonb_agg(i.servico_id order by i.ordem) from public.agendamento_itens i where i.agendamento_id = a.id
    ), '[]'::jsonb),
    'barbearia', jsonb_build_object(
      'nome', b.nome, 'slug', b.slug, 'endereco', b.endereco,
      'telefone', b.telefone, 'timezone', b.timezone, 'cor_primaria', b.cor_primaria,
      'logo_url', b.logo_url, 'janela_max_dias', b.janela_max_dias
    ),
    'itens', coalesce((
      select jsonb_agg(jsonb_build_object('nome', i.nome, 'preco_centavos', i.preco_centavos,
                                          'duracao_min', i.duracao_min, 'adicional', i.adicional)
                       order by i.ordem)
      from public.agendamento_itens i where i.agendamento_id = a.id
    ), '[]'::jsonb),
    'pode_cancelar', a.status in ('agendado', 'confirmado')
      and lower(a.periodo) > now() + make_interval(mins => b.antecedencia_cancelamento_min),
    'pode_reagendar', a.status in ('agendado', 'confirmado')
      and lower(a.periodo) > now() + make_interval(mins => b.antecedencia_cancelamento_min)
      and b.agendamento_online
      and not exists (select 1 from public.agendamento_itens i
                      where i.agendamento_id = a.id and i.servico_id is null),
    'pode_confirmar', a.status = 'agendado' and lower(a.periodo) > now(),
    'pode_avaliar', a.status = 'concluido'
      and coalesce(a.concluido_em, upper(a.periodo)) >= now() - interval '30 days',
    'avaliacao', (select jsonb_build_object('nota', av.nota, 'comentario', av.comentario, 'resposta', av.resposta)
                  from public.avaliacoes av where av.agendamento_id = a.id),
    'antecedencia_cancelamento_min', b.antecedencia_cancelamento_min,
    'reagendado_para', (select n.token_publico from public.agendamentos n where n.id = a.reagendado_para),
    'sinal', case when a.sinal_centavos > 0 then jsonb_build_object(
      'valor_centavos', a.sinal_centavos,
      'pago', a.sinal_pago_em is not null,
      'pix_chave', b.pix_chave,
      'pix_nome', b.pix_nome,
      'pix_cidade', b.pix_cidade
    ) end
  )
  from public.agendamentos a
  join public.clientes c on c.id = a.cliente_id
  join public.profissionais p on p.id = a.profissional_id
  join public.barbearias b on b.id = a.barbearia_id
  where a.token_publico = p_token;
$$;

-- -----------------------------------------------------------------------------
-- Agenda do painel: devolve também sinal e plano
-- -----------------------------------------------------------------------------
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
  forma_pagamento text,
  sinal_centavos integer,
  sinal_pago_em timestamptz,
  cliente_plano_id uuid,
  servico_ids uuid[]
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
         a.token_publico, a.valor_cobrado_centavos, a.forma_pagamento,
         a.sinal_centavos, a.sinal_pago_em, a.cliente_plano_id,
         coalesce((select array_agg(i.servico_id order by i.ordem)
                     from public.agendamento_itens i
                    where i.agendamento_id = a.id and i.servico_id is not null), '{}')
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
-- Permissões
-- -----------------------------------------------------------------------------
revoke all on function app.calcular_sinal(uuid, integer) from public, anon, authenticated;

revoke all on function
  public.marcar_sinal(uuid, boolean),
  public.agenda_periodo(uuid, date, date, uuid)
from public, anon, authenticated;

grant execute on function
  public.marcar_sinal(uuid, boolean),
  public.agenda_periodo(uuid, date, date, uuid)
to authenticated;
