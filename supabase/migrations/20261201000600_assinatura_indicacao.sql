-- =============================================================================
-- Assinatura do sistema (Asaas) e programa de indicação
--
--   * Cada barbearia tem uma assinatura. Barbearia nova ganha alguns dias
--     para configurar e pagar; depois disso o painel fica bloqueado até o
--     pagamento (o dono continua vendo a tela de Assinatura).
--   * 1º mês: uma cobrança avulsa no Asaas com o preço de entrada. Quando ela
--     é paga, a Edge Function cria a assinatura mensal com o preço cheio,
--     vencendo 1 mês depois. (O Asaas não deixa mudar o valor de uma
--     assinatura pela API, por isso o 1º mês é uma cobrança separada.)
--     Quem chama o Asaas são as Edge Functions (supabase/functions);
--     a chave do Asaas nunca vai para o navegador.
--   * Indicação: cada barbearia tem um código. A indicada paga o 1º mês de
--     entrada normalmente; quando ela paga a primeira MENSALIDADE (preço
--     cheio), quem indicou ganha 1 mês grátis (no máximo 3
--     meses grátis por barbearia; depois disso a indicação conta, mas não
--     dá mais meses).
--   * Barbearias que já existiam (testes do dono do sistema) ficam isentas.
--     Para isentar outra: Table Editor → assinaturas → status = 'isenta'.
-- =============================================================================

create table public.assinaturas (
  barbearia_id uuid primary key references public.barbearias(id) on delete cascade,
  status text not null default 'pendente'
    check (status in ('pendente', 'ativa', 'atrasada', 'cancelada', 'isenta')),
  -- até quando o painel fica liberado
  acesso_ate timestamptz not null default (now() + interval '7 days'),
  asaas_customer_id text,
  asaas_subscription_id text unique,
  primeira_cobranca_id text unique, -- cobrança avulsa do 1º mês (pay_...)
  primeiro_pagamento_em timestamptz,
  codigo_indicacao text not null unique
    default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6)),
  indicada_por uuid references public.barbearias(id) on delete set null,
  indicacao_recompensada boolean not null default false,
  meses_gratis_ganhos integer not null default 0,
  -- meses grátis ganhos antes de existir a assinatura mensal no Asaas
  meses_gratis_pendentes integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (indicada_por is distinct from barbearia_id)
);

create index assinaturas_indicada_por_idx on public.assinaturas (indicada_por);
create trigger assinaturas_updated_at before update on public.assinaturas
  for each row execute function app.set_updated_at();

-- Cobranças do Asaas (espelho para mostrar o histórico no painel)
create table public.pagamentos_assinatura (
  id text primary key, -- id da cobrança no Asaas (pay_...)
  barbearia_id uuid not null references public.barbearias(id) on delete cascade,
  valor_centavos integer not null,
  vencimento date,
  status text not null,
  link text,
  pago_em timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index pagamentos_assinatura_barbearia_idx on public.pagamentos_assinatura (barbearia_id, vencimento desc);
create trigger pagamentos_assinatura_updated_at before update on public.pagamentos_assinatura
  for each row execute function app.set_updated_at();

-- Eventos já processados (o Asaas pode reenviar o mesmo evento)
create table public.asaas_eventos (
  id text primary key,
  evento text not null,
  recebido_em timestamptz not null default now()
);

-- Toda barbearia nova nasce com assinatura pendente
create or replace function app.criar_assinatura()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.assinaturas (barbearia_id) values (new.id) on conflict do nothing;
  return new;
end;
$$;

create trigger barbearias_criar_assinatura after insert on public.barbearias
  for each row execute function app.criar_assinatura();

-- Barbearias que já existiam: isentas
insert into public.assinaturas (barbearia_id, status, acesso_ate)
select id, 'isenta', 'infinity'::timestamptz from public.barbearias
on conflict do nothing;

-- -----------------------------------------------------------------------------
-- Processa um evento do webhook do Asaas. Chamada só pela Edge Function
-- (service_role). Devolve o que a função ainda precisa fazer no Asaas:
--   criar_assinatura  → {barbearia_id, customer, proximo_vencimento}
--   ganhou_mes_gratis → id da assinatura do indicador (adiar 1 cobrança)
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

-- Usado pelas funções: guarda os ids do Asaas e a indicação
create or replace function public.asaas_vincular(
  p_barbearia uuid,
  p_customer text default null,
  p_subscription text default null,
  p_primeira_cobranca text default null,
  p_codigo_indicacao text default null
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_indicador uuid;
begin
  if p_codigo_indicacao is not null and btrim(p_codigo_indicacao) <> '' then
    select barbearia_id into v_indicador from public.assinaturas
    where codigo_indicacao = upper(btrim(p_codigo_indicacao)) and barbearia_id <> p_barbearia;
  end if;

  update public.assinaturas
     set asaas_customer_id = coalesce(p_customer, asaas_customer_id),
         asaas_subscription_id = coalesce(p_subscription, asaas_subscription_id),
         primeira_cobranca_id = coalesce(p_primeira_cobranca, primeira_cobranca_id),
         status = case when p_subscription is not null and status = 'cancelada' then 'pendente' else status end,
         -- o código só pode ser informado antes do primeiro pagamento
         indicada_por = case when primeiro_pagamento_em is null and indicada_por is null
                             then v_indicador else indicada_por end
   where barbearia_id = p_barbearia;
end;
$$;

-- Indicações da minha barbearia (o dono não enxerga as assinaturas das outras)
create or replace function public.minhas_indicacoes(p_barbearia uuid)
returns table (cadastradas integer, pagaram integer)
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer, (count(*) filter (where indicacao_recompensada))::integer
  from public.assinaturas
  where indicada_por = p_barbearia and app.is_dono(p_barbearia);
$$;

-- -----------------------------------------------------------------------------
-- Segurança: a equipe só LÊ a assinatura (para saber se está liberada).
-- Escrita só pelas funções (service_role).
-- -----------------------------------------------------------------------------
alter table public.assinaturas enable row level security;
alter table public.pagamentos_assinatura enable row level security;
alter table public.asaas_eventos enable row level security;

create policy assinaturas_select on public.assinaturas
  for select to authenticated using (app.is_membro(barbearia_id));
create policy pagamentos_assinatura_select on public.pagamentos_assinatura
  for select to authenticated using (app.is_dono(barbearia_id));

revoke all on table public.assinaturas, public.pagamentos_assinatura, public.asaas_eventos from anon, authenticated;
grant select on table public.assinaturas, public.pagamentos_assinatura to authenticated;
grant all on table public.assinaturas, public.pagamentos_assinatura, public.asaas_eventos to service_role;

revoke all on function
  app.criar_assinatura(),
  public.asaas_processar_evento(jsonb),
  public.asaas_vincular(uuid, text, text, text, text),
  public.minhas_indicacoes(uuid)
from public, anon, authenticated;

grant execute on function
  public.asaas_processar_evento(jsonb),
  public.asaas_vincular(uuid, text, text, text, text)
to service_role;
grant execute on function public.minhas_indicacoes(uuid) to authenticated;
