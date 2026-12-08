import { useBarbeariaAtual } from '../contexts/BarbeariaContext';
import { useComissoes } from '../lib/consultas';
import { moeda } from '../lib/formato';
import { diaDaSemana, hojeNoFuso, somarDias } from '../lib/tz';
import type { ItemAgenda } from '../lib/tipos';

/** Resumo do dia do profissional logado: atendimentos, faturado e comissão */
export function ResumoDoDia({ profissionalId, agendaDeHoje }: { profissionalId: string; agendaDeHoje: ItemAgenda[] }) {
  const { barbearia } = useBarbeariaAtual();
  const hoje = hojeNoFuso(barbearia.timezone);
  // semana começa na segunda
  const segunda = somarDias(hoje, -((diaDaSemana(hoje) + 6) % 7));
  const comissoes = useComissoes(barbearia.id, segunda, hoje);

  const minhas = (comissoes.data ?? []).filter((c) => c.profissional_id === profissionalId);
  const deHoje = minhas.filter((c) => c.data === hoje);
  const faturadoHoje = deHoje.reduce((t, c) => t + c.base_centavos, 0);
  const comissaoHoje = deHoje.reduce((t, c) => t + c.valor_centavos, 0);
  const comissaoSemana = minhas.reduce((t, c) => t + c.valor_centavos, 0);
  const agora = Date.now();
  const faltam = agendaDeHoje.filter(
    (a) => a.profissional_id === profissionalId
      && (a.status === 'agendado' || a.status === 'confirmado')
      && Date.parse(a.fim) > agora,
  ).length;

  return (
    <section className="card resumo-dia" aria-label="Meu dia">
      <div className="linha-entre">
        <strong>Meu dia</strong>
        <small className="suave">
          {faltam === 0 ? 'nenhum horário pela frente' : `${faltam} horário${faltam > 1 ? 's' : ''} pela frente`}
        </small>
      </div>
      <div className="numeros">
        <div className="numero"><small>Atendidos</small><strong>{deHoje.length}</strong></div>
        <div className="numero"><small>Faturado hoje</small><strong>{moeda(faturadoHoje)}</strong></div>
        <div className="numero destaque"><small>Comissão hoje</small><strong>{moeda(comissaoHoje)}</strong></div>
        <div className="numero"><small>Comissão na semana</small><strong>{moeda(comissaoSemana)}</strong></div>
      </div>
    </section>
  );
}
