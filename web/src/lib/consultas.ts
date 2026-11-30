import { useQuery } from '@tanstack/react-query';
import { ou, supabase } from './supabase';
import type { Bloqueio, HorarioTrabalho, Profissional, ProfissionalServico, Servico } from './tipos';

export function useProfissionais(barbeariaId: string) {
  return useQuery({
    queryKey: ['profissionais', barbeariaId],
    queryFn: async () =>
      ou(
        await supabase
          .from('profissionais')
          .select('*')
          .eq('barbearia_id', barbeariaId)
          .order('ordem')
          .order('nome'),
      ) as Profissional[],
  });
}

export function useServicos(barbeariaId: string) {
  return useQuery({
    queryKey: ['servicos', barbeariaId],
    queryFn: async () =>
      ou(
        await supabase
          .from('servicos')
          .select('*')
          .eq('barbearia_id', barbeariaId)
          .order('ordem')
          .order('nome'),
      ) as Servico[],
  });
}

export function useProfissionalServicos(barbeariaId: string) {
  return useQuery({
    queryKey: ['profissional_servicos', barbeariaId],
    queryFn: async () =>
      ou(await supabase.from('profissional_servicos').select('*').eq('barbearia_id', barbeariaId)) as ProfissionalServico[],
  });
}

export function useHorarios(profissionalId: string) {
  return useQuery({
    queryKey: ['horarios', profissionalId],
    queryFn: async () =>
      ou(
        await supabase
          .from('horarios_trabalho')
          .select('*')
          .eq('profissional_id', profissionalId)
          .order('dia_semana')
          .order('inicio'),
      ) as HorarioTrabalho[],
  });
}

/** Bloqueios que ainda não terminaram. profissionalId null = só os da barbearia toda. */
export function useBloqueios(barbeariaId: string, profissionalId: string | null) {
  return useQuery({
    queryKey: ['bloqueios', barbeariaId, profissionalId],
    queryFn: async () => {
      let q = supabase
        .from('bloqueios')
        .select('*')
        .eq('barbearia_id', barbeariaId)
        .overlaps('periodo', `[${new Date().toISOString()},)`) // ainda não terminou
        .order('periodo');
      q = profissionalId ? q.eq('profissional_id', profissionalId) : q.is('profissional_id', null);
      return ou(await q) as Bloqueio[];
    },
  });
}
