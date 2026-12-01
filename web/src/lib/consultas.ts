import { useQuery } from '@tanstack/react-query';
import { ou, supabase } from './supabase';
import type {
  Bloqueio, ClienteResumo, Comissao, HorarioTrabalho, Lancamento, Profissional, ProfissionalServico, Servico,
} from './tipos';
import type { Assinatura } from './assinatura';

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

// ---- Fase 2 ----

/** Lançamentos do caixa entre duas datas (inclusive). Só o dono enxerga. */
export function useLancamentos(barbeariaId: string, de: string, ate: string) {
  return useQuery({
    queryKey: ['lancamentos', barbeariaId, de, ate],
    queryFn: async () =>
      ou(
        await supabase
          .from('lancamentos')
          .select('*')
          .eq('barbearia_id', barbeariaId)
          .gte('data', de)
          .lte('data', ate)
          .order('data', { ascending: false })
          .order('created_at', { ascending: false }),
      ) as Lancamento[],
  });
}

/** Comissões entre duas datas. O colaborador recebe só as dele (RLS). */
export function useComissoes(barbeariaId: string, de: string, ate: string) {
  return useQuery({
    queryKey: ['comissoes', barbeariaId, de, ate],
    queryFn: async () =>
      ou(
        await supabase
          .from('comissoes')
          .select('*')
          .eq('barbearia_id', barbeariaId)
          .gte('data', de)
          .lte('data', ate)
          .order('data', { ascending: false }),
      ) as Comissao[],
  });
}

/** Resumo por cliente (visitas, total gasto, última visita). */
export function useClientesResumo(barbeariaId: string) {
  return useQuery({
    queryKey: ['clientes_resumo', barbeariaId],
    queryFn: async () =>
      ou(await supabase.rpc('clientes_resumo', { p_barbearia: barbeariaId })) as ClienteResumo[],
  });
}

// ---- Assinatura do sistema ----

/** Assinatura da barbearia (toda a equipe enxerga, para saber se está liberada). */
export function useAssinatura(barbeariaId: string | undefined) {
  return useQuery({
    queryKey: ['assinatura', barbeariaId],
    enabled: Boolean(barbeariaId),
    queryFn: async () =>
      ou(
        await supabase.from('assinaturas').select('*').eq('barbearia_id', barbeariaId!).maybeSingle(),
      ) as Assinatura | null,
  });
}
