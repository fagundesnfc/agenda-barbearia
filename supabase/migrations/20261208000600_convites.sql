-- =============================================================================
-- Novidades 6 · Convite com 1º mês grátis (cartão obrigatório)
--
--   * Dois links de cadastro:
--       normal     → https://…/agenda-barbearia/              (1º mês de entrada)
--       convidadas → https://…/agenda-barbearia/?convite=CÓDIGO
--   * Quem chega pelo convite cadastra o cartão de crédito na página do
--     Asaas (Checkout recorrente). Nada é cobrado na hora: a 1ª mensalidade
--     (preço cheio) vence depois dos dias grátis do convite e é cobrada
--     sozinha no cartão. Se cancelar antes, não paga nada.
--   * Cada convite tem um limite de usos, para o link não se espalhar.
--     No fim desta migration aparece o link do primeiro convite.
--     Para criar outro:  insert into public.convites_assinatura (descricao) values ('Turma 2');
--     Para ver os links: select * from public.links_convite;
--
-- No Asaas, o webhook precisa ter os eventos de Assinaturas e de Checkout
-- ligados, além de Cobranças.
-- =============================================================================

create table public.convites_assinatura (
  codigo text primary key
    default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
  descricao text,
  dias_gratis integer not null default 30 check (dias_gratis between 1 and 90),
  limite integer not null default 20 check (limite >= 1),
  usos integer not null default 0,
  ativo boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.assinaturas
  add column convite text references public.convites_assinatura(codigo) on delete set null,
  add column checkout_id text;

-- Só o banco e as Edge Functions mexem nos convites
alter table public.convites_assinatura enable row level security;
revoke all on table public.convites_assinatura from anon, authenticated;
grant all on table public.convites_assinatura to service_role;

-- Link de cada convite (consulta para o dono do sistema, no SQL Editor)
create view public.links_convite as
  select codigo,
         descricao,
         'https://fagundesnfc.github.io/agenda-barbearia/?convite=' || codigo as link,
         dias_gratis,
         usos || ' de ' || limite as usados,
         ativo
  from public.convites_assinatura
  order by created_at;
revoke all on public.links_convite from anon, authenticated;

-- Confere se o convite vale (a tela mostra antes de cadastrar o cartão)
create or replace function public.convite_valido(p_codigo text)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object('codigo', c.codigo, 'dias_gratis', c.dias_gratis)
  from public.convites_assinatura c
  where c.codigo = upper(btrim(p_codigo)) and c.ativo and c.usos < c.limite;
$$;

-- Usado pela Edge Function "assinar": liga o convite à barbearia (uma vez)
-- e devolve os dias grátis. Erro se o convite não vale mais.
create or replace function public.aplicar_convite(p_barbearia uuid, p_codigo text)
returns integer
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_ass public.assinaturas;
  v_conv public.convites_assinatura;
begin
  select * into v_ass from public.assinaturas where barbearia_id = p_barbearia for update;
  if not found then
    raise exception 'Barbearia não encontrada.' using errcode = 'P0002';
  end if;
  if v_ass.primeiro_pagamento_em is not null or v_ass.asaas_subscription_id is not null then
    raise exception 'O convite só vale para quem ainda não assinou.' using errcode = 'P0001';
  end if;

  -- já usou um convite: mantém o mesmo
  if v_ass.convite is not null then
    select * into v_conv from public.convites_assinatura where codigo = v_ass.convite;
    return coalesce(v_conv.dias_gratis, 30);
  end if;

  select * into v_conv from public.convites_assinatura
  where codigo = upper(btrim(p_codigo)) and ativo for update;
  if not found or v_conv.usos >= v_conv.limite then
    raise exception 'Este convite não vale mais. Fale com quem te convidou.' using errcode = 'P0001';
  end if;

  update public.convites_assinatura set usos = usos + 1 where codigo = v_conv.codigo;
  update public.assinaturas set convite = v_conv.codigo where barbearia_id = p_barbearia;
  return v_conv.dias_gratis;
end;
$$;

-- -----------------------------------------------------------------------------
-- Webhook: a assinatura criada pelo Checkout do convite é ligada à barbearia.
-- O resto da função é igual à versão anterior (…000600_assinatura_indicacao).
-- -----------------------------------------------------------------------------
create or replace function public.asaas_processar_evento(p_evento jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_evento text := p_evento ->> 'event';
  v_pay jsonb := p_evento -> 'payment';
  v_sub_evento jsonb := p_evento -> 'subscription';
  v_ass public.assinaturas;
  v_indicador public.assinaturas;
  v_pag public.pagamentos_assinatura;
  v_venc date;
  v_acoes jsonb := '{}'::jsonb;
begin
  if p_evento ->> 'id' is not null then
    insert into public.asaas_eventos (id, evento) values (p_evento ->> 'id', coalesce(v_evento, '?'))
    on conflict (id) do nothing;
    if not found then
      return jsonb_build_object('resultado', 'duplicado');
    end if;
  end if;

  -- Convite: o cartão foi cadastrado e o Asaas criou a assinatura
  if v_evento = 'SUBSCRIPTION_CREATED' then
    select * into v_ass from public.assinaturas
    where asaas_subscription_id is null
      and convite is not null
      and (asaas_customer_id = v_sub_evento ->> 'customer'
           or barbearia_id::text = v_sub_evento ->> 'externalReference')
    order by updated_at desc
    limit 1
    for update;
    if not found then
      return jsonb_build_object('resultado', 'assinatura sem convite (ignorada)');
    end if;
    v_venc := (v_sub_evento ->> 'nextDueDate')::date;
    update public.assinaturas
       set asaas_subscription_id = v_sub_evento ->> 'id',
           asaas_customer_id = coalesce(asaas_customer_id, v_sub_evento ->> 'customer'),
           status = case when status = 'isenta' then 'isenta' else 'ativa' end,
           acesso_ate = greatest(acesso_ate, (coalesce(v_venc, current_date + 30) + interval '3 days')::timestamptz)
     where barbearia_id = v_ass.barbearia_id;
    return jsonb_build_object('resultado', 'convite: cartão cadastrado');
  end if;

  -- Eventos da assinatura em si
  if v_evento in ('SUBSCRIPTION_DELETED', 'SUBSCRIPTION_INACTIVATED') then
    update public.assinaturas set status = 'cancelada'
    where asaas_subscription_id = v_sub_evento ->> 'id' and status <> 'isenta';
    return jsonb_build_object('resultado', 'assinatura cancelada');
  end if;

  if v_pay is null then
    return jsonb_build_object('resultado', 'ignorado');
  end if;

  -- cobrança da assinatura mensal ou a cobrança avulsa do 1º mês
  if v_pay ->> 'subscription' is not null then
    select * into v_ass from public.assinaturas
    where asaas_subscription_id = v_pay ->> 'subscription' for update;
  else
    select * into v_ass from public.assinaturas
    where primeira_cobranca_id = v_pay ->> 'id' for update;
  end if;
  if not found then
    return jsonb_build_object('resultado', 'cobrança desconhecida');
  end if;

  v_venc := (v_pay ->> 'dueDate')::date;

  insert into public.pagamentos_assinatura (id, barbearia_id, valor_centavos, vencimento, status, link)
  values (v_pay ->> 'id', v_ass.barbearia_id, round((v_pay ->> 'value')::numeric * 100)::integer,
          v_venc, case when v_evento = 'PAYMENT_DELETED' then 'DELETED' else coalesce(v_pay ->> 'status', v_evento) end,
          v_pay ->> 'invoiceUrl')
  on conflict (id) do update
    set valor_centavos = excluded.valor_centavos,
        vencimento = excluded.vencimento,
        status = excluded.status,
        link = coalesce(excluded.link, public.pagamentos_assinatura.link)
  returning * into v_pag;

  if v_evento in ('PAYMENT_CONFIRMED', 'PAYMENT_RECEIVED') then
    -- cartão manda CONFIRMED e, semanas depois, RECEIVED: libera uma vez só
    if v_pag.pago_em is not null then
      return jsonb_build_object('resultado', 'pagamento já registrado');
    end if;
    update public.pagamentos_assinatura set pago_em = now() where id = v_pag.id;

    update public.assinaturas
       set status = case when status = 'isenta' then 'isenta' else 'ativa' end,
           -- 1 mês a partir do vencimento pago, com 3 dias de folga
           acesso_ate = greatest(acesso_ate, (coalesce(v_venc, current_date) + interval '1 month' + interval '3 days')::timestamptz),
           primeiro_pagamento_em = coalesce(primeiro_pagamento_em, now()),
           meses_gratis_pendentes = case when asaas_subscription_id is null then 0 else meses_gratis_pendentes end
     where barbearia_id = v_ass.barbearia_id;

    -- pagou o 1º mês: a função cria a mensalidade (preço cheio) no Asaas,
    -- pulando os meses grátis que a barbearia já ganhou por indicação
    if v_ass.asaas_subscription_id is null then
      v_acoes := v_acoes || jsonb_build_object('criar_assinatura', jsonb_build_object(
        'barbearia_id', v_ass.barbearia_id,
        'customer', v_ass.asaas_customer_id,
        'proximo_vencimento', (coalesce(v_venc, current_date)
                               + make_interval(months => 1 + v_ass.meses_gratis_pendentes))::date));
    end if;

    -- indicação: quem indicou ganha 1 mês grátis quando a indicada paga a
    -- primeira MENSALIDADE (preço cheio), não o 1º mês de entrada.
    -- Uma vez por indicada.
    if v_pay ->> 'subscription' is not null
       and v_ass.indicada_por is not null and not v_ass.indicacao_recompensada then
      update public.assinaturas set indicacao_recompensada = true where barbearia_id = v_ass.barbearia_id;

      select * into v_indicador from public.assinaturas where barbearia_id = v_ass.indicada_por for update;
      if found and v_indicador.meses_gratis_ganhos >= 3 then
        null; -- teto de 3 meses grátis atingido
      elsif found and v_indicador.status <> 'isenta' then
        update public.assinaturas
           set acesso_ate = greatest(acesso_ate, now()) + interval '1 month',
               meses_gratis_ganhos = meses_gratis_ganhos + 1,
               meses_gratis_pendentes = meses_gratis_pendentes
                 + case when asaas_subscription_id is null then 1 else 0 end
         where barbearia_id = v_indicador.barbearia_id;
        if v_indicador.asaas_subscription_id is not null then
          -- a função adia a próxima mensalidade do indicador em 1 mês
          v_acoes := v_acoes || jsonb_build_object('ganhou_mes_gratis', v_indicador.asaas_subscription_id);
        end if;
      elsif found then
        update public.assinaturas set meses_gratis_ganhos = meses_gratis_ganhos + 1
        where barbearia_id = v_indicador.barbearia_id;
      end if;
    end if;

    return v_acoes || jsonb_build_object('resultado', 'pagamento registrado');
  end if;

  if v_evento = 'PAYMENT_OVERDUE' then
    update public.assinaturas set status = 'atrasada'
    where barbearia_id = v_ass.barbearia_id and status in ('ativa', 'pendente');
    return jsonb_build_object('resultado', 'em atraso');
  end if;

  return jsonb_build_object('resultado', 'cobrança atualizada');
end;
$$;

revoke all on function
  public.convite_valido(text),
  public.aplicar_convite(uuid, text)
from public, anon, authenticated;
grant execute on function public.convite_valido(text) to anon, authenticated;
grant execute on function public.aplicar_convite(uuid, text) to service_role;

-- O primeiro convite (até 20 barbearias, 30 dias grátis)
insert into public.convites_assinatura (descricao) values ('Clientes convidados para testar');

-- Mostra o link para copiar
select link, dias_gratis, usados from public.links_convite;
