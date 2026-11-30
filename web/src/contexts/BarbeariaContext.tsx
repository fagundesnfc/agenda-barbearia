import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ou, supabase } from '../lib/supabase';
import type { Barbearia, MembroComBarbearia, Papel } from '../lib/tipos';
import { useAuth } from './AuthContext';

const CHAVE_ATUAL = 'agenda-barbearia:atual';

interface BarbeariaValor {
  carregando: boolean;
  vinculos: MembroComBarbearia[];
  barbearia: Barbearia | null;
  papel: Papel | null;
  ehDono: boolean;
  /** profissional ligado ao usuário logado (se ele atende) */
  meuProfissionalId: string | null;
  trocar: (barbeariaId: string) => void;
  recarregar: () => Promise<unknown>;
}

const BarbeariaContext = createContext<BarbeariaValor | null>(null);

export function BarbeariaProvider({ children }: { children: ReactNode }) {
  const { usuario } = useAuth();
  const [atualId, setAtualId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(CHAVE_ATUAL);
    } catch {
      return null;
    }
  });

  const consulta = useQuery({
    queryKey: ['vinculos', usuario?.id],
    enabled: Boolean(usuario),
    queryFn: async () =>
      ou(
        await supabase
          .from('membros')
          .select('*, barbearias(*)')
          .eq('user_id', usuario!.id)
          .order('created_at'),
      ) as MembroComBarbearia[],
  });

  const vinculos = useMemo(() => consulta.data ?? [], [consulta.data]);
  const atual = vinculos.find((v) => v.barbearia_id === atualId) ?? vinculos[0] ?? null;

  useEffect(() => {
    if (atual && atual.barbearia_id !== atualId) setAtualId(atual.barbearia_id);
  }, [atual, atualId]);

  const valor: BarbeariaValor = {
    carregando: consulta.isLoading,
    vinculos,
    barbearia: atual?.barbearias ?? null,
    papel: atual?.papel ?? null,
    ehDono: atual?.papel === 'dono',
    meuProfissionalId: atual?.profissional_id ?? null,
    trocar: (id) => {
      setAtualId(id);
      try {
        localStorage.setItem(CHAVE_ATUAL, id);
      } catch {
        /* armazenamento indisponível: só não lembra a escolha */
      }
    },
    recarregar: () => consulta.refetch(),
  };

  return <BarbeariaContext.Provider value={valor}>{children}</BarbeariaContext.Provider>;
}

export function useBarbearia(): BarbeariaValor {
  const ctx = useContext(BarbeariaContext);
  if (!ctx) throw new Error('useBarbearia fora do BarbeariaProvider');
  return ctx;
}

/** Versão que garante barbearia carregada (usar dentro do painel). */
export function useBarbeariaAtual() {
  const ctx = useBarbearia();
  if (!ctx.barbearia) throw new Error('Nenhuma barbearia selecionada');
  return { ...ctx, barbearia: ctx.barbearia };
}
