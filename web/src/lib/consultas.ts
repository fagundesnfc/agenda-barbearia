import { useQuery } from '@tanstack/react-query';
import { ou, supabase } from './supabase';
import type {
  Avaliacao, Bloqueio, ClienteResumo, Comissao, EntradaFila, FotoPortfolio, HorarioTrabalho, Lancamento, Plano,
  PlanoDoCliente, PlanoVendido, Profissional, ProfissionalServico, Servico,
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

// ---- Novidades: planos, fila, avaliações e fotos ----

export function usePlanos(barbeariaId: string) {
  return useQuery({
    queryKey: ['planos', barbeariaId],
    queryFn: async () =>
      ou(
        await supabase.from('planos').select('*').eq('barbearia_id', barbeariaId).order('ordem').order('preco_centavos'),
      ) as Plano[],
  });
}

export function usePlanosVendidos(barbeariaId: string) {
  return useQuery({
    queryKey: ['planos_vendidos', barbeariaId],
    queryFn: async () =>
      ou(await supabase.rpc('planos_vendidos', { p_barbearia: barbeariaId })) as PlanoVendido[],
  });
}

/** Planos de um cliente (com usos). clienteId null = não busca. */
export function usePlanosDoCliente(barbeariaId: string, clienteId: string | null | undefined) {
  return useQuery({
    queryKey: ['planos_do_cliente', barbeariaId, clienteId],
    enabled: Boolean(clienteId),
    queryFn: async () =>
      ou(await supabase.rpc('planos_do_cliente', { p_barbearia: barbeariaId, p_cliente: clienteId })) as PlanoDoCliente[],
  });
}

/** Fila de um dia (a equipe toda vê) */
export function useFila(barbeariaId: string, data: string) {
  return useQuery({
    queryKey: ['fila', barbeariaId, data],
    queryFn: async () =>
      ou(
        await supabase.from('fila').select('*').eq('barbearia_id', barbeariaId).eq('data', data).order('created_at'),
      ) as EntradaFila[],
  });
}

export function useAvaliacoes(barbeariaId: string) {
  return useQuery({
    queryKey: ['avaliacoes', barbeariaId],
    queryFn: async () =>
      ou(
        await supabase
          .from('avaliacoes')
          .select('*')
          .eq('barbearia_id', barbeariaId)
          .order('created_at', { ascending: false })
          .limit(300),
      ) as Avaliacao[],
  });
}

/** Fotos do portfólio. profissionalId null = galeria da barbearia. */
export function usePortfolio(barbeariaId: string, profissionalId: string | null) {
  return useQuery({
    queryKey: ['portfolio', barbeariaId, profissionalId],
    queryFn: async () => {
      let q = supabase.from('portfolio_fotos').select('*').eq('barbearia_id', barbeariaId);
      q = profissionalId ? q.eq('profissional_id', profissionalId) : q.is('profissional_id', null);
      return ou(await q.order('ordem').order('created_at', { ascending: false })) as FotoPortfolio[];
    },
  });
}
