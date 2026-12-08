import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ou, supabase } from '../lib/supabase';
import { useMudancasRealtime } from '../lib/realtime';
import { NOMES_DIAS_CURTOS, dataCurta, dataPorExtenso, diaDaSemana, hojeNoFuso, horaNoFuso, somarDias } from '../lib/tz';
import type { HorarioLivre } from '../lib/tipos';
import { Carregando, Erro, Vazio } from './ui';

/**
 * Escolha de dia e horário livres (página de agendamento e troca de horário).
 * Atualiza sozinho quando alguém ocupa ou libera um horário.
 */
export function SeletorHorario({
  slug,
  barbeariaId,
  servicos,
  profissional,
  janelaMaxDias,
  tz,
  valor,
  aoEscolher,
  diaInicial,
  aoMudarDia,
  rodapeSemHorario,
}: {
  slug: string;
  barbeariaId: string | undefined;
  servicos: string[];
  /** null = sem preferência */
  profissional: string | null;
  janelaMaxDias: number;
  tz: string;
  valor: HorarioLivre | null;
  aoEscolher: (h: HorarioLivre | null) => void;
  /** volta para o dia já escolhido (ex.: cliente voltou uma etapa) */
  diaInicial?: string | null;
  aoMudarDia?: (data: string | null) => void;
  /** aparece quando o dia não tem horário (ex.: botão da lista de espera) */
  rodapeSemHorario?: ReactNode;
}) {
  const qc = useQueryClient();
  const [data, setData] = useState<string | null>(diaInicial ?? null);
  const [aviso, setAviso] = useState<string | null>(null);
  const chave = [slug, [...servicos].sort().join(','), profissional ?? 'qualquer'];

  const dias = useQuery({
    queryKey: ['dias-livres', ...chave],
    enabled: servicos.length > 0,
    queryFn: async () =>
      ou(
        await supabase.rpc('dias_com_horario', { p_slug: slug, p_servicos: servicos, p_profissional: profissional }),
      ) as string[],
  });

  // começa no primeiro dia com horário
  useEffect(() => {
    if (dias.data && (!data || !dias.data.includes(data))) setData(dias.data[0] ?? null);
  }, [dias.data, data]);

  useEffect(() => {
    aoMudarDia?.(data);
  }, [data, aoMudarDia]);

  const horarios = useQuery({
    queryKey: ['horarios-livres', ...chave, data],
    enabled: servicos.length > 0 && Boolean(data),
    queryFn: async () =>
      ou(
        await supabase.rpc('horarios_livres', {
          p_slug: slug, p_servicos: servicos, p_data: data, p_profissional: profissional,
        }),
      ) as HorarioLivre[],
  });

  // em "sem preferência", cada horário aparece uma vez só
  const unicos = useMemo(() => {
    const vistos = new Map<string, HorarioLivre>();
    for (const h of horarios.data ?? []) if (!vistos.has(h.inicio)) vistos.set(h.inicio, h);
    return [...vistos.values()];
  }, [horarios.data]);

  useMudancasRealtime('ocupacao_publica', barbeariaId, () => {
    qc.invalidateQueries({ queryKey: ['horarios-livres', slug] });
    qc.invalidateQueries({ queryKey: ['dias-livres', slug] });
  });

  // o horário escolhido foi ocupado por outra pessoa
  useEffect(() => {
    if (valor && horarios.data && !horarios.data.some((h) => h.inicio === valor.inicio)) {
      aoEscolher(null);
      setAviso('O horário que você escolheu acabou de ser reservado por outra pessoa. Escolha outro.');
    }
  }, [horarios.data, valor, aoEscolher]);

  const hoje = hojeNoFuso(tz);
  const listaDias = Array.from({ length: janelaMaxDias + 1 }, (_, i) => somarDias(hoje, i));

  if (dias.isLoading) return <Carregando />;
  if (dias.error) return <Erro erro={dias.error} />;
  if ((dias.data ?? []).length === 0) {
    return (
      <div className="pilha">
        <Vazio>Não há horários livres nos próximos {janelaMaxDias} dias.</Vazio>
        {rodapeSemHorario}
      </div>
    );
  }

  return (
    <div className="pilha">
      {aviso && <div className="alerta alerta-aviso" role="alert">{aviso}</div>}
      <div className="dias" role="group" aria-label="Dias">
        {listaDias.map((d) => {
          const livre = dias.data?.includes(d);
          return (
            <button
              key={d}
              type="button"
              className="dia"
              aria-pressed={d === data}
              disabled={!livre}
              onClick={() => { setData(d); aoEscolher(null); setAviso(null); }}
            >
              <small>{d === hoje ? 'Hoje' : NOMES_DIAS_CURTOS[diaDaSemana(d)]}</small>
              <strong>{d.slice(8)}</strong>
              <small>{dataCurta(d).slice(3)}</small>
            </button>
          );
        })}
      </div>

      {data && <p className="suave" style={{ margin: 0 }}>{dataPorExtenso(data)}</p>}

      {horarios.isLoading ? (
        <Carregando />
      ) : horarios.error ? (
        <Erro erro={horarios.error} />
      ) : unicos.length === 0 ? (
        <>
          <Vazio>Sem horários livres neste dia.</Vazio>
          {rodapeSemHorario}
        </>
      ) : (
        <>
          <div className="horarios" role="group" aria-label="Horários">
            {unicos.map((h) => (
              <button
                key={h.inicio}
                type="button"
                className="horario"
                aria-pressed={valor?.inicio === h.inicio}
                onClick={() => { aoEscolher(h); setAviso(null); }}
              >
                {horaNoFuso(h.inicio, tz)}
              </button>
            ))}
          </div>
          {rodapeSemHorario}
        </>
      )}
    </div>
  );
}
