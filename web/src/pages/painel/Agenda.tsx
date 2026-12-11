import { useMemo, useState, type CSSProperties } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { useBarbeariaAtual } from '../../contexts/BarbeariaContext';
import { mensagemErro, ou, supabase, urlDoApp } from '../../lib/supabase';
import { useProfissionais } from '../../lib/consultas';
import { useMudancasRealtime } from '../../lib/realtime';
import { formatarWhatsapp, linkWhatsapp, moeda } from '../../lib/formato';
import { mensagemVagaAberta } from '../../lib/fila';
import { capitalizar, dataPorExtenso, hojeNoFuso, horaNoFuso, somarDias } from '../../lib/tz';
import { ROTULO_TURNO, type ItemAgenda, type ItemListaEspera } from '../../lib/tipos';
import { BadgeStatus, Carregando, Erro, Modal, Vazio } from '../../components/ui';
import { ResumoDoDia } from '../../components/ResumoDoDia';
import { AgendaPeriodo, moverPeriodo, tituloDoPeriodo, type Visao } from '../../components/AgendaPeriodo';
import { DetalheAgendamento } from './DetalheAgendamento';
import { NovoAgendamento } from './NovoAgendamento';

export function Agenda() {
  const { barbearia, ehDono, meuProfissionalId } = useBarbeariaAtual();
  const tz = barbearia.timezone;
  const qc = useQueryClient();

  const [data, setData] = useState(() => hojeNoFuso(tz));
  const [visao, setVisao] = useState<Visao>('dia');
  const [filtro, setFiltro] = useState<string | 'todos'>('todos');
  const [aberto, setAberto] = useState<ItemAgenda | null>(null);
  // ?novo=1 (atalho do Início) já abre o formulário de novo agendamento
  const [params] = useSearchParams();
  const [novo, setNovo] = useState(() => params.get('novo') === '1');
  const [mostrarCancelados, setMostrarCancelados] = useState(false);
  const [verEspera, setVerEspera] = useState(false);

  const profs = useProfissionais(barbearia.id);
  const chave = ['agenda', barbearia.id, data];
  const agenda = useQuery({
    queryKey: chave,
    queryFn: async () =>
      ou(
        await supabase.rpc('agenda_periodo', { p_barbearia: barbearia.id, p_de: data, p_ate: data }),
      ) as ItemAgenda[],
  });

  const espera = useQuery({
    queryKey: ['lista_espera', barbearia.id, data],
    queryFn: async () =>
      ou(await supabase.rpc('lista_espera_dia', { p_barbearia: barbearia.id, p_data: data })) as ItemListaEspera[],
  });

  // atualiza sozinho quando alguém agenda/cancela (inclusive pela página pública)
  useMudancasRealtime('agendamentos', barbearia.id, () => {
    qc.invalidateQueries({ queryKey: ['agenda', barbearia.id] });
    qc.invalidateQueries({ queryKey: ['lista_espera', barbearia.id] });
    qc.invalidateQueries({ queryKey: ['comissoes', barbearia.id] });
  });

  // colunas: dono vê todos os profissionais ativos; colaborador só ele mesmo
  const colunas = useMemo(() => {
    const lista = (profs.data ?? []).filter((p) => p.ativo || agenda.data?.some((a) => a.profissional_id === p.id));
    return ehDono ? lista : lista.filter((p) => p.id === meuProfissionalId);
  }, [profs.data, agenda.data, ehDono, meuProfissionalId]);

  const visiveis = colunas.filter((p) => filtro === 'todos' || p.id === filtro);
  const itens = (agenda.data ?? []).filter((a) => mostrarCancelados || a.status !== 'cancelado');
  const ativos = (agenda.data ?? []).filter((a) => a.status !== 'cancelado' && a.status !== 'faltou');
  const previsto = ativos.reduce((t, a) => t + a.valor_total_centavos, 0);
  const hoje = hojeNoFuso(tz);

  if (!ehDono && !meuProfissionalId) {
    return <Vazio>Seu usuário ainda não está ligado a um profissional. Peça ao dono para fazer o vínculo em Equipe.</Vazio>;
  }

  return (
    <div className="pilha">
      <div className="linha-entre">
        <div>
          <h1 style={{ margin: 0 }}>
            {visao !== 'dia'
              ? tituloDoPeriodo(visao, data)
              : data === hoje ? 'Hoje' : data === somarDias(hoje, 1) ? 'Amanhã' : capitalizar(dataPorExtenso(data).split(',')[0])}
          </h1>
          <small className="suave">{visao === 'dia' ? dataPorExtenso(data) : visao === 'semana' ? 'Semana' : 'Mês'}</small>
        </div>
        <button className="btn btn-primario" onClick={() => setNovo(true)}>+ Agendar</button>
      </div>

      <div className="abas" role="group" aria-label="Visão da agenda">
        {(['dia', 'semana', 'mes'] as Visao[]).map((v) => (
          <button key={v} className="aba" aria-pressed={visao === v} onClick={() => setVisao(v)}>
            {v === 'dia' ? 'Dia' : v === 'semana' ? 'Semana' : 'Mês'}
          </button>
        ))}
      </div>

      {visao === 'dia' && meuProfissionalId && data === hoje && (
        <ResumoDoDia profissionalId={meuProfissionalId} agendaDeHoje={agenda.data ?? []} />
      )}

      <div className="linha" style={{ flexWrap: 'nowrap' }}>
        <button className="btn btn-pequeno" onClick={() => setData(moverPeriodo(visao, data, -1))} aria-label="Anterior">←</button>
        <input type="date" value={data} onChange={(e) => e.target.value && setData(e.target.value)} style={{ minHeight: 36 }} />
        <button className="btn btn-pequeno" onClick={() => setData(moverPeriodo(visao, data, 1))} aria-label="Próximo">→</button>
        {data !== hoje && <button className="btn btn-pequeno" onClick={() => setData(hoje)}>Hoje</button>}
      </div>

      {visao === 'dia' && <div className="linha-entre">
        <small className="suave">
          {ativos.length} atendimento{ativos.length === 1 ? '' : 's'} · {moeda(previsto)} previsto
        </small>
        {(espera.data ?? []).length > 0 && (
          <button className="btn btn-pequeno" onClick={() => setVerEspera(true)}>
            ⏳ Lista de espera ({espera.data!.length})
          </button>
        )}
        <label className="check" style={{ minHeight: 0, fontSize: '0.85rem' }}>
          <input type="checkbox" checked={mostrarCancelados} onChange={(e) => setMostrarCancelados(e.target.checked)} />
          cancelados
        </label>
      </div>}

      {ehDono && colunas.length > 1 && (
        <div className="abas" role="group" aria-label="Profissional">
          <button className="aba" aria-pressed={filtro === 'todos'} onClick={() => setFiltro('todos')}>Todos</button>
          {colunas.map((p) => (
            <button key={p.id} className="aba" aria-pressed={filtro === p.id} onClick={() => setFiltro(p.id)}>{p.nome}</button>
          ))}
        </div>
      )}

      {visao !== 'dia' && colunas.length > 0 ? (
        <>
          <label className="check" style={{ minHeight: 0, fontSize: '0.85rem' }}>
            <input type="checkbox" checked={mostrarCancelados} onChange={(e) => setMostrarCancelados(e.target.checked)} />
            mostrar cancelados
          </label>
          <AgendaPeriodo
            visao={visao}
            data={data}
            hoje={hoje}
            barbeariaId={barbearia.id}
            tz={tz}
            profissionais={profs.data ?? []}
            visiveis={visiveis.map((p) => p.id)}
            mostrarCancelados={mostrarCancelados}
            aoAbrir={setAberto}
            aoEscolherDia={(d) => { setData(d); setVisao('dia'); }}
          />
        </>
      ) : agenda.isLoading || profs.isLoading ? (
        <Carregando />
      ) : agenda.error ? (
        <Erro erro={agenda.error} />
      ) : colunas.length === 0 ? (
        <Vazio>Cadastre um profissional para começar a usar a agenda.</Vazio>
      ) : (
        <div className="agenda-colunas" style={{ '--colunas': visiveis.length } as CSSProperties}>
          {visiveis.map((p) => {
            const doProf = itens.filter((a) => a.profissional_id === p.id);
            return (
              <section key={p.id} className="card card-plano" style={{ padding: 12 }}>
                <div className="linha-entre" style={{ marginBottom: 8 }}>
                  <h3 style={{ margin: 0 }}>{p.nome}</h3>
                  <small className="suave">{doProf.filter((a) => a.status !== 'cancelado').length}</small>
                </div>
                {doProf.length === 0 ? (
                  <small className="suave">Nenhum horário marcado.</small>
                ) : (
                  doProf.map((a) => (
                    <button key={a.id} className={`evento evento-${a.status}`} onClick={() => setAberto(a)}>
                      <div className="linha-entre">
                        <span className="evento-hora">{horaNoFuso(a.inicio, tz)}–{horaNoFuso(a.fim, tz)}</span>
                        <BadgeStatus status={a.status} />
                      </div>
                      <div className="evento-nome"><strong>{a.cliente_nome}</strong></div>
                      <small className="suave">
                        {a.servicos} · {moeda(a.valor_total_centavos)}
                        {a.origem === 'balcao' ? ' · balcão' : a.origem === 'fila' ? ' · fila' : ''}
                        {a.forma_pagamento === 'plano' ? ' · plano' : ''}
                      </small>
                      {a.sinal_centavos > 0 && a.status !== 'concluido' && a.status !== 'cancelado' && (
                        <small className={a.sinal_pago_em ? 'valor-entrada' : 'valor-saida'} style={{ display: 'block' }}>
                          {a.sinal_pago_em ? '✓ sinal pago' : '⚠ sinal pendente'} ({moeda(a.sinal_centavos)})
                        </small>
                      )}
                    </button>
                  ))
                )}
              </section>
            );
          })}
        </div>
      )}

      <DetalheAgendamento
        item={aberto}
        tz={tz}
        nomeProfissional={profs.data?.find((p) => p.id === aberto?.profissional_id)?.nome}
        aoFechar={() => setAberto(null)}
        aoMudar={() => qc.invalidateQueries({ queryKey: ['agenda', barbearia.id] })}
      />
      <Modal titulo={`Lista de espera · ${dataPorExtenso(data)}`} aberto={verEspera} aoFechar={() => setVerEspera(false)}>
        <ListaEspera
          itens={espera.data ?? []}
          nomeProf={(id) => profs.data?.find((p) => p.id === id)?.nome}
          mensagem={(nome) => mensagemVagaAberta(nome, barbearia.nome, dataPorExtenso(data), urlDoApp(`/b/${barbearia.slug}`))}
          aoMudar={() => qc.invalidateQueries({ queryKey: ['lista_espera', barbearia.id] })}
        />
      </Modal>

      <NovoAgendamento
        aberto={novo}
        dataInicial={data}
        aoFechar={() => setNovo(false)}
        aoCriar={(d) => {
          setNovo(false);
          setData(d);
          qc.invalidateQueries({ queryKey: ['agenda', barbearia.id] });
        }}
      />
    </div>
  );
}

function ListaEspera({
  itens, nomeProf, mensagem, aoMudar,
}: {
  itens: ItemListaEspera[];
  nomeProf: (id: string) => string | undefined;
  mensagem: (nome: string) => string;
  aoMudar: () => void;
}) {
  const [erro, setErro] = useState<string | null>(null);
  const marcar = async (id: string, status: string) => {
    setErro(null);
    const { error } = await supabase.rpc('marcar_lista_espera', { p_id: id, p_status: status });
    if (error) return setErro(mensagemErro(error));
    aoMudar();
  };

  if (itens.length === 0) return <Vazio>Ninguém esperando neste dia.</Vazio>;
  return (
    <div className="pilha">
      <small className="suave">Abriu um horário? Avise pela ordem de chegada na lista.</small>
      <ul className="lista">
        {itens.map((l) => (
          <li key={l.id} className="item-lista" style={{ alignItems: 'flex-start' }}>
            <span style={{ minWidth: 0 }}>
              <strong>{l.cliente_nome}</strong>
              {l.status === 'avisado' && <span className="badge badge-confirmado" style={{ marginLeft: 6 }}>avisado</span>}
              <br />
              <small className="suave">
                {ROTULO_TURNO[l.turno]}
                {l.servicos ? ` · ${l.servicos}` : ''}
                {l.profissional_id ? ` · com ${nomeProf(l.profissional_id)}` : ''}
              </small>
            </span>
            <span className="linha" style={{ justifyContent: 'flex-end' }}>
              <a
                className="btn btn-pequeno"
                href={linkWhatsapp(l.cliente_whatsapp, mensagem(l.cliente_nome))}
                target="_blank"
                rel="noreferrer"
                onClick={() => l.status === 'aguardando' && marcar(l.id, 'avisado')}
                aria-label={`Avisar ${formatarWhatsapp(l.cliente_whatsapp)}`}
              >
                💬 Avisar
              </a>
              <button className="btn btn-pequeno btn-fantasma" onClick={() => marcar(l.id, 'cancelado')} aria-label="Tirar da lista">✕</button>
            </span>
          </li>
        ))}
      </ul>
      <Erro erro={erro} />
    </div>
  );
}
