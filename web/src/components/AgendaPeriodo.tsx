import { useQuery } from '@tanstack/react-query';
import { ou, supabase } from '../lib/supabase';
import { moeda } from '../lib/formato';
import { limitesDoMes } from '../lib/financeiro';
import { NOMES_DIAS_CURTOS, dataNoFuso, diaDaSemana, horaNoFuso, somarDias } from '../lib/tz';
import type { ItemAgenda, Profissional } from '../lib/tipos';
import { Carregando, Erro } from './ui';

export type Visao = 'dia' | 'semana' | 'mes';

/** Cores para diferenciar os barbeiros nas visões de semana e mês. */
const CORES = ['#c08a2e', '#2a7fd4', '#23996a', '#c0453a', '#8a52c7', '#d4762a', '#2a9fb0', '#b0498a'];
export const corDoProfissional = (profs: Profissional[], id: string) => {
  const i = profs.findIndex((p) => p.id === id);
  return CORES[(i < 0 ? 0 : i) % CORES.length];
};

/** Segunda-feira da semana da data (a semana vai de segunda a domingo). */
export function inicioDaSemana(data: string): string {
  return somarDias(data, -((diaDaSemana(data) + 6) % 7));
}

/** Datas que a grade mostra: 7 dias da semana ou as semanas inteiras que cobrem o mês. */
export function diasDaGrade(visao: Exclude<Visao, 'dia'>, data: string): string[] {
  if (visao === 'semana') {
    const ini = inicioDaSemana(data);
    return Array.from({ length: 7 }, (_, i) => somarDias(ini, i));
  }
  const [primeiro, ultimo] = limitesDoMes(data);
  const ini = inicioDaSemana(primeiro);
  const fim = somarDias(inicioDaSemana(ultimo), 6);
  const dias: string[] = [];
  for (let d = ini; d <= fim; d = somarDias(d, 1)) dias.push(d);
  return dias;
}

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto',
  'setembro', 'outubro', 'novembro', 'dezembro'];

/** Título do período: "8 a 14 de dezembro" ou "Dezembro de 2026". */
export function tituloDoPeriodo(visao: Exclude<Visao, 'dia'>, data: string): string {
  const [a, m] = data.split('-').map(Number);
  if (visao === 'mes') return `${MESES[m - 1].charAt(0).toUpperCase()}${MESES[m - 1].slice(1)} de ${a}`;
  const ini = inicioDaSemana(data);
  const fim = somarDias(ini, 6);
  const [, m1, d1] = ini.split('-').map(Number);
  const [, m2, d2] = fim.split('-').map(Number);
  return m1 === m2 ? `${d1} a ${d2} de ${MESES[m2 - 1]}` : `${d1} de ${MESES[m1 - 1]} a ${d2} de ${MESES[m2 - 1]}`;
}

/** Avança ou volta uma semana / um mês. */
export function moverPeriodo(visao: Visao, data: string, passo: number): string {
  if (visao === 'dia') return somarDias(data, passo);
  if (visao === 'semana') return somarDias(data, passo * 7);
  const [a, m] = data.split('-').map(Number);
  const total = a * 12 + (m - 1) + passo;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}-01`;
}

export function AgendaPeriodo({
  visao, data, hoje, barbeariaId, tz, profissionais, visiveis, mostrarCancelados, aoAbrir, aoEscolherDia,
}: {
  visao: Exclude<Visao, 'dia'>;
  data: string;
  hoje: string;
  barbeariaId: string;
  tz: string;
  /** todos os profissionais (para as cores ficarem fixas) */
  profissionais: Profissional[];
  /** ids dos profissionais que aparecem (filtro) */
  visiveis: string[];
  mostrarCancelados: boolean;
  aoAbrir: (a: ItemAgenda) => void;
  aoEscolherDia: (data: string) => void;
}) {
  const dias = diasDaGrade(visao, data);
  const de = dias[0];
  const ate = dias[dias.length - 1];
  const agenda = useQuery({
    queryKey: ['agenda', barbeariaId, 'periodo', de, ate],
    queryFn: async () =>
      ou(await supabase.rpc('agenda_periodo', { p_barbearia: barbeariaId, p_de: de, p_ate: ate })) as ItemAgenda[],
  });

  if (agenda.isLoading) return <Carregando />;
  if (agenda.error) return <Erro erro={agenda.error} />;

  const itens = (agenda.data ?? [])
    .filter((a) => visiveis.includes(a.profissional_id))
    .filter((a) => mostrarCancelados || a.status !== 'cancelado')
    .sort((a, b) => a.inicio.localeCompare(b.inicio));
  const porDia = new Map<string, ItemAgenda[]>();
  for (const a of itens) {
    const d = dataNoFuso(a.inicio, tz);
    porDia.set(d, [...(porDia.get(d) ?? []), a]);
  }
  const contam = (l: ItemAgenda[]) => l.filter((a) => a.status !== 'cancelado' && a.status !== 'faltou');
  const doPeriodo = contam(itens.filter((a) => {
    const d = dataNoFuso(a.inicio, tz);
    return visao === 'semana' || d.slice(0, 7) === data.slice(0, 7);
  }));
  const total = doPeriodo.reduce((t, a) => t + a.valor_total_centavos, 0);
  const nomeProf = (id: string) => profissionais.find((p) => p.id === id)?.nome ?? '';

  return (
    <div className="pilha">
      <small className="suave">
        {doPeriodo.length} atendimento{doPeriodo.length === 1 ? '' : 's'} · {moeda(total)} previsto
        {visao === 'semana' ? ' na semana' : ' no mês'}
      </small>

      {visiveis.length > 1 && (
        <div className="ag-legenda">
          {profissionais.filter((p) => visiveis.includes(p.id)).map((p) => (
            <span key={p.id}><i style={{ background: corDoProfissional(profissionais, p.id) }} />{p.nome}</span>
          ))}
        </div>
      )}

      {visao === 'semana' ? (
        <div className="ag-semana">
          {dias.map((d) => {
            const lista = porDia.get(d) ?? [];
            return (
              <section key={d} className={`ag-dia${d === hoje ? ' ag-hoje' : ''}`}>
                <button className="ag-dia-topo botao-linha" onClick={() => aoEscolherDia(d)}>
                  <span>{NOMES_DIAS_CURTOS[diaDaSemana(d)]}</span>
                  <strong>{Number(d.slice(8))}</strong>
                  {lista.length > 0 && <small>{contam(lista).length}</small>}
                </button>
                {lista.length === 0 ? (
                  <small className="suave ag-livre">Livre</small>
                ) : (
                  lista.map((a) => (
                    <button
                      key={a.id}
                      className={`ag-item ag-${a.status}`}
                      style={{ borderLeftColor: corDoProfissional(profissionais, a.profissional_id) }}
                      onClick={() => aoAbrir(a)}
                      title={`${a.cliente_nome ?? ''} · ${a.servicos ?? ''}`}
                    >
                      <strong className="num">{horaNoFuso(a.inicio, tz)}</strong>
                      <span>{a.cliente_nome ?? 'Cliente'}</span>
                      <small>{a.servicos}{visiveis.length > 1 ? ` · ${nomeProf(a.profissional_id)}` : ''}</small>
                    </button>
                  ))
                )}
              </section>
            );
          })}
        </div>
      ) : (
        <div className="ag-mes">
          {[1, 2, 3, 4, 5, 6, 0].map((dsem) => (
            <div key={dsem} className="ag-mes-cab">{NOMES_DIAS_CURTOS[dsem]}</div>
          ))}
          {dias.map((d) => {
            const lista = porDia.get(d) ?? [];
            const validos = contam(lista);
            const fora = d.slice(0, 7) !== data.slice(0, 7);
            return (
              <button
                key={d}
                className={`ag-mes-dia${d === hoje ? ' ag-hoje' : ''}${fora ? ' ag-fora' : ''}`}
                onClick={() => aoEscolherDia(d)}
                aria-label={`${d}: ${validos.length} atendimento(s)`}
              >
                <span className="ag-mes-num">{Number(d.slice(8))}</span>
                {validos.length > 0 && (
                  <>
                    <span className="ag-mes-qtd">{validos.length}</span>
                    <span className="ag-mes-lista">
                      {validos.slice(0, 3).map((a) => (
                        <span key={a.id} className="ag-mes-item">
                          <i style={{ background: corDoProfissional(profissionais, a.profissional_id) }} />
                          {horaNoFuso(a.inicio, tz)} {(a.cliente_nome ?? '').split(' ')[0]}
                        </span>
                      ))}
                      {validos.length > 3 && <span className="ag-mes-mais">+{validos.length - 3}</span>}
                    </span>
                    <span className="ag-mes-pontos">
                      {validos.slice(0, 4).map((a) => (
                        <i key={a.id} style={{ background: corDoProfissional(profissionais, a.profissional_id) }} />
                      ))}
                    </span>
                  </>
                )}
              </button>
            );
          })}
        </div>
      )}
      <small className="suave">Toque em um dia para ver a agenda completa dele.</small>
    </div>
  );
}
