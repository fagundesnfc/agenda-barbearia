import { createClient, type PostgrestError } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const supabaseConfigurado = Boolean(url && anonKey);

export const supabase = createClient(url ?? 'http://localhost:54321', anonKey ?? 'chave-ausente', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

/** Mensagem amigável para erros do Supabase/Postgres. */
export function mensagemErro(erro: unknown): string {
  if (!erro) return 'Erro desconhecido.';
  const e = erro as Partial<PostgrestError> & { message?: string };
  const msg = e.message ?? String(erro);

  if (e.code === '23505') return 'Já existe um registro com esses dados.';
  if (e.code === '42501') return msg.includes('row-level security') ? 'Você não tem permissão para isso.' : msg;
  if (e.code === '23P01') return 'Esse horário conflita com outro agendamento.';
  if (msg.includes('Invalid login credentials')) return 'E-mail ou senha incorretos.';
  if (msg.includes('Email not confirmed')) return 'Confirme seu e-mail antes de entrar (veja sua caixa de entrada).';
  if (msg.includes('User already registered')) return 'Este e-mail já tem cadastro. Use "Entrar".';
  if (msg.includes('Password should be')) return 'A senha precisa ter pelo menos 6 caracteres.';
  if (msg.includes('Failed to fetch')) return 'Sem conexão com o servidor. Verifique sua internet.';
  return msg;
}

/** Lança o erro do Supabase (para usar com React Query). */
export function ou<T>(resp: { data: T; error: unknown }): T {
  if (resp.error) throw new Error(mensagemErro(resp.error));
  return resp.data;
}

/** URL absoluta de uma rota do app (respeita o base path do GitHub Pages). */
export function urlDoApp(caminho: string): string {
  const base = import.meta.env.BASE_URL.replace(/\/$/, '');
  return `${window.location.origin}${base}${caminho.startsWith('/') ? caminho : '/' + caminho}`;
}
