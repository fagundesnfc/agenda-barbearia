import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useBarbeariaAtual } from '../../contexts/BarbeariaContext';
import { mensagemErro, supabase, urlDoApp } from '../../lib/supabase';
import { useAvaliacoes, useClientesResumo, useProfissionais } from '../../lib/consultas';
import type { Avaliacao } from '../../lib/tipos';
import { BotaoCopiar, Carregando, Erro, Estrelas, Vazio } from '../../components/ui';

/** Avaliações dos clientes: o dono responde e escolhe o que aparece na página */
export function Avaliacoes() {
  const { barbearia, ehDono } = useBarbeariaAtual();
  const avaliacoes = useAvaliacoes(barbearia.id);
  const profs = useProfissionais(barbearia.id);
  const clientes = useClientesResumo(barbearia.id);
  const [filtro, setFiltro] = useState<string>('todos');

  const lista = (avaliacoes.data ?? []).filter((a) => filtro === 'todos' || a.profissional_id === filtro);
  const media = lista.length ? lista.reduce((t, a) => t + a.nota, 0) / lista.length : null;
  const nomeProf = (id: string) => profs.data?.find((p) => p.id === id)?.nome ?? '';
  const nomeCliente = (id: string) => clientes.data?.find((c) => c.id === id)?.nome ?? 'Cliente';
  const distribuicao = [5, 4, 3, 2, 1].map((n) => ({ n, qtd: lista.filter((a) => a.nota === n).length }));

  return (
    <div className="pilha" style={{ maxWidth: 820 }}>
      <h1 style={{ margin: 0 }}>Avaliações</h1>
      <p className="suave" style={{ margin: 0 }}>
        Depois de fechar um atendimento, envie o link do agendamento ao cliente: ele dá a nota por lá. As notas
        aparecem na sua página de agendamento.
      </p>

      {(profs.data ?? []).length > 1 && ehDono && (
        <div className="abas">
          <button className="aba" aria-pressed={filtro === 'todos'} onClick={() => setFiltro('todos')}>Todos</button>
          {profs.data!.map((p) => (
            <button key={p.id} className="aba" aria-pressed={filtro === p.id} onClick={() => setFiltro(p.id)}>{p.nome}</button>
          ))}
        </div>
      )}

      {avaliacoes.isLoading ? (
        <Carregando />
      ) : avaliacoes.error ? (
        <Erro erro={avaliacoes.error} />
      ) : lista.length === 0 ? (
        <Vazio>Nenhuma avaliação ainda.</Vazio>
      ) : (
        <>
          <div className="card resumo-avaliacoes">
            <strong className="nota-grande">{media!.toFixed(1).replace('.', ',')}</strong>
            <div className="cresce pilha" style={{ gap: 2 }}>
              <Estrelas nota={media} total={lista.length} />
              {distribuicao.map((d) => (
                <div key={d.n} className="linha" style={{ flexWrap: 'nowrap', gap: 6 }}>
                  <small style={{ width: 24 }}>{d.n}★</small>
                  <div className="barra cresce"><span style={{ width: `${(d.qtd / lista.length) * 100}%` }} /></div>
                  <small className="num" style={{ width: 24, textAlign: 'right' }}>{d.qtd}</small>
                </div>
              ))}
            </div>
          </div>
          {lista.map((a) => (
            <CartaoAvaliacao key={a.id} a={a} cliente={nomeCliente(a.cliente_id)} profissional={nomeProf(a.profissional_id)} podeEditar={ehDono} />
          ))}
        </>
      )}

      <section className="card card-plano pilha">
        <strong>Sua página com as avaliações</strong>
        <div className="link-publico">
          <span className="cresce">{urlDoApp(`/b/${barbearia.slug}`)}</span>
          <BotaoCopiar texto={urlDoApp(`/b/${barbearia.slug}`)} />
        </div>
      </section>
    </div>
  );
}

function CartaoAvaliacao({
  a, cliente, profissional, podeEditar,
}: {
  a: Avaliacao;
  cliente: string;
  profissional: string;
  podeEditar: boolean;
}) {
  const qc = useQueryClient();
  const [respondendo, setRespondendo] = useState(false);
  const [resposta, setResposta] = useState(a.resposta ?? '');
  const [erro, setErro] = useState<string | null>(null);

  const salvar = async (args: { p_resposta?: string; p_publica?: boolean }) => {
    setErro(null);
    const { error } = await supabase.rpc('responder_avaliacao', { p_avaliacao: a.id, ...args });
    if (error) return setErro(mensagemErro(error));
    setRespondendo(false);
    qc.invalidateQueries({ queryKey: ['avaliacoes', a.barbearia_id] });
  };

  return (
    <div className={`card card-plano pilha avaliacao${a.publica ? '' : ' avaliacao-oculta'}`}>
      <div className="linha-entre">
        <strong>{cliente}</strong>
        <span className="estrelas estrelas-pequenas" aria-label={`Nota ${a.nota}`}>
          {'★'.repeat(a.nota)}<span className="estrelas-vazias">{'★'.repeat(5 - a.nota)}</span>
        </span>
      </div>
      <small className="suave">
        com {profissional} · {new Date(a.created_at).toLocaleDateString('pt-BR')}
        {!a.publica && ' · escondida da página'}
      </small>
      {a.comentario ? <p style={{ margin: 0 }}>{a.comentario}</p> : <small className="suave">Sem comentário.</small>}
      {a.resposta && !respondendo && <p className="resposta-dono"><strong>Sua resposta:</strong> {a.resposta}</p>}

      {respondendo ? (
        <div className="pilha">
          <textarea value={resposta} onChange={(e) => setResposta(e.target.value)} maxLength={500} placeholder="Obrigado pela visita!" autoFocus />
          <div className="linha">
            <button className="btn btn-pequeno btn-primario" onClick={() => salvar({ p_resposta: resposta })}>Salvar resposta</button>
            <button className="btn btn-pequeno" onClick={() => setRespondendo(false)}>Cancelar</button>
          </div>
        </div>
      ) : (
        podeEditar && (
          <div className="linha">
            <button className="btn btn-pequeno" onClick={() => setRespondendo(true)}>{a.resposta ? 'Editar resposta' : 'Responder'}</button>
            <button className="btn btn-pequeno btn-fantasma" onClick={() => salvar({ p_publica: !a.publica })}>
              {a.publica ? 'Esconder da página' : 'Mostrar na página'}
            </button>
          </div>
        )
      )}
      <Erro erro={erro} />
    </div>
  );
}
