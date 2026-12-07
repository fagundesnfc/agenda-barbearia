import { useEffect, useRef } from 'react';
import { supabase } from './supabase';

/**
 * Escuta mudanças numa tabela (filtrada por barbearia) via Supabase Realtime
 * e chama `aoMudar`. Usado para atualizar horários livres e a agenda na hora.
 */
export function useMudancasRealtime(
  tabela: 'ocupacao_publica' | 'agendamentos' | 'fila',
  barbeariaId: string | undefined,
  aoMudar: () => void,
) {
  // guarda sempre a versão mais recente do callback sem recriar o canal
  const callback = useRef(aoMudar);
  callback.current = aoMudar;

  useEffect(() => {
    if (!barbeariaId) return;
    const canal = supabase
      .channel(`${tabela}:${barbeariaId}:${Math.random().toString(36).slice(2)}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: tabela, filter: `barbearia_id=eq.${barbeariaId}` },
        () => callback.current(),
      )
      .subscribe();
    return () => {
      supabase.removeChannel(canal);
    };
  }, [tabela, barbeariaId]);
}
