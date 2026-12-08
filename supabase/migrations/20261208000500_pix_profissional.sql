-- =============================================================================
-- Novidades 5 · Chave Pix de cada profissional
--
-- Na hora de pagar a comissão, o painel gera um Pix copia-e-cola com o valor
-- certo para a chave do profissional. O dono cadastra a chave de qualquer um;
-- o profissional pode cadastrar a própria.
-- =============================================================================

alter table public.profissionais
  add column if not exists pix_chave text check (char_length(pix_chave) <= 77);

create or replace function public.definir_pix_profissional(p_profissional uuid, p_chave text)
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
  update public.profissionais
     set pix_chave = nullif(left(btrim(coalesce(p_chave, '')), 77), '')
   where id = p_profissional;
end;
$$;

revoke all on function public.definir_pix_profissional(uuid, text) from public, anon, authenticated;
grant execute on function public.definir_pix_profissional(uuid, text) to authenticated;
