import { useState, type CSSProperties } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { mensagemErro, ou, supabase } from '../../lib/supabase';
import { duracao, linkWhatsapp, moeda } from '../../lib/formato';
import { capitalizar, dataNoFuso, dataPorExtenso, horaNoFuso } from '../../lib/tz';
import type { AgendamentoPublico } from '../../lib/tipos';
import { BadgeStatus, Carregando, Erro } from '../../components/ui';

/** Página do link enviado ao cliente: /a/:token (ver, confirmar, cancelar) */
export function MeuAgendamento() {
  const { token = '' } = useParams();
  const [params] = useSearchParams();
  const qc = useQueryClient();
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const consulta = useQuery({
    queryKey: ['agendamento-publico', token],
    queryFn: async () =>
      ou(await supabase.rpc('agendamento_publico', { p_token: token })) as AgendamentoPublico | null,
  });

  const executar = async (rpc: 'confirmar_agendamento_publico' | 'cancelar_agendamento_publico') => {
    if (rpc === 'cancelar_agendamento_publico' && !window.confirm('Cancelar este agendamento?')) return;
    setOcupado(true);
    setErro(null);
    const { data, error } = await supabase.rpc(rpc, { p_token: token });
    setOcupado(false);
    if (error) return setErro(mensagemErro(error));
    qc.setQueryData(['agendamento-publico', token], data);
  };

  if (consulta.isLoading) return <Carregando />;
  if (consulta.error) return <div className="container"><Erro erro={consulta.error} /></div>;
  const a = consulta.data;
  if (!a) {
    return (
      <div className="centro-tela">
        <div className="caixa-auth card" style={{ textAlign: 'center' }}>
          <div className="marca-app">💈</div>
          <h1>Agendamento não encontrado</h1>
          <p className="suave">O link pode estar incompleto.</p>
        </div>
      </div>
    );
  }

  const tz = a.barbearia.timezone;
  const data = dataNoFuso(a.inicio, tz);
  const novo = params.get('novo') === '1';
  const ativo = a.status === 'agendado' || a.status === 'confirmado';

  return (
    <div style={{ '--primaria': a.barbearia.cor_primaria } as CSSProperties}>
      <header className="capa">
        <div className="container">
          <small>{a.barbearia.nome}</small>
          <h1 style={{ margin: '4px 0 0' }}>
            {novo && ativo ? 'Agendamento feito! ✂️' : `Olá, ${a.cliente_nome.split(' ')[0]}`}
          </h1>
        </div>
      </header>

      <main className="container pilha">
        {novo && ativo && (
          <div className="alerta alerta-sucesso">
            Tudo certo, {a.cliente_nome.split(' ')[0]}! Guarde este link: por ele você pode confirmar ou cancelar.
          </div>
        )}

        <div className="card pilha">
          <div className="linha-entre">
            <h2 style={{ margin: 0 }}>{horaNoFuso(a.inicio, tz)}</h2>
            <BadgeStatus status={a.status} />
          </div>
          <div>
            <strong>{capitalizar(dataPorExtenso(data))}</strong>
            <div className="suave">
              até {horaNoFuso(a.fim, tz)} · com {a.profissional_nome}
            </div>
          </div>
          <ul className="lista">
            {a.itens.map((i, n) => (
              <li key={n} className="item-lista">
                <span>{i.nome} <small className="suave">· {duracao(i.duracao_min)}</small></span>
                <span className="num">{moeda(i.preco_centavos)}</span>
              </li>
            ))}
            <li className="item-lista">
              <strong>Total</strong>
              <strong className="num">{moeda(a.valor_total_centavos)}</strong>
            </li>
          </ul>
          {a.barbearia.endereco && (
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(a.barbearia.endereco)}`}
              target="_blank"
              rel="noreferrer"
            >
              📍 {a.barbearia.endereco}
            </a>
          )}
        </div>

        <Erro erro={erro} />

        {a.pode_confirmar && (
          <button className="btn btn-primario btn-bloco" disabled={ocupado} onClick={() => executar('confirmar_agendamento_publico')}>
            Confirmar presença
          </button>
        )}
        {ativo && (
          <a className="btn btn-bloco" href={linkGoogleAgenda(a)} target="_blank" rel="noreferrer">
            📅 Adicionar à minha agenda
          </a>
        )}
        {a.pode_cancelar && (
          <button className="btn btn-perigo btn-bloco" disabled={ocupado} onClick={() => executar('cancelar_agendamento_publico')}>
            Cancelar agendamento
          </button>
        )}
        {ativo && !a.pode_cancelar && (
          <p className="suave" style={{ textAlign: 'center' }}>
            Cancelamento pelo link só até {duracao(a.antecedencia_cancelamento_min)} antes.
            {a.barbearia.telefone && (
              <> Precisa mudar? <a href={linkWhatsapp(a.barbearia.telefone)} target="_blank" rel="noreferrer">Fale com a barbearia</a>.</>
            )}
          </p>
        )}

        <Link className="btn btn-fantasma btn-bloco" to={`/b/${a.barbearia.slug}`}>
          {ativo ? 'Agendar outro horário' : 'Fazer um novo agendamento'}
        </Link>
      </main>
    </div>
  );
}

function linkGoogleAgenda(a: AgendamentoPublico): string {
  const fmt = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const p = new URLSearchParams({
    action: 'TEMPLATE',
    text: `${a.itens.map((i) => i.nome).join(' + ')} · ${a.barbearia.nome}`,
    dates: `${fmt(a.inicio)}/${fmt(a.fim)}`,
    details: `Com ${a.profissional_nome}. Gerencie seu horário: ${window.location.href.split('?')[0]}`,
    location: a.barbearia.endereco ?? '',
  });
  return `https://calendar.google.com/calendar/render?${p.toString()}`;
}
