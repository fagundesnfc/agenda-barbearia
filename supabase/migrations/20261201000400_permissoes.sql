-- =============================================================================
-- Permissões de tabela para os papéis da API
--
-- Projetos novos do Supabase não dão mais SELECT/INSERT/UPDATE/DELETE
-- automaticamente para "authenticated" nas tabelas criadas por SQL. Sem isso,
-- o painel não consegue ler nem as próprias barbearias (o login funciona,
-- mas o site volta sempre para "Vamos cadastrar sua barbearia").
--
-- Os privilégios abaixo só liberam o acesso "de tabela". Quem decide quais
-- LINHAS cada usuário vê e altera continua sendo o RLS (migration de RLS).
-- Pode ser rodada mais de uma vez.
-- =============================================================================

grant usage on schema public to anon, authenticated, service_role;

grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;

-- Tabelas criadas depois desta migration já nascem com os mesmos privilégios
alter default privileges in schema public
  grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public
  grant all on tables to service_role;
alter default privileges in schema public
  grant usage, select on sequences to authenticated, service_role;

-- Reaplica as restrições de coluna/escrita da Fase 1 (o "grant ... on all
-- tables" acima as desfaria).
revoke insert, update on table public.agendamentos from authenticated;
grant update (status, observacoes, periodo, profissional_id) on table public.agendamentos to authenticated;
revoke insert, update, delete on table public.agendamento_itens from authenticated;
revoke insert, update, delete on table public.ocupacao_publica from authenticated;

-- Anônimo: nenhuma tabela, exceto a ocupação pública (sem dados pessoais)
revoke all on all tables in schema public from anon;
grant select on table public.ocupacao_publica to anon;
