import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { mensagemErro, ou, supabase } from '../../lib/supabase';
import { duracao, linkWhatsapp, mascaraTelefone, normalizarWhatsapp } from '../../lib/formato';
import { horaNoFuso } from '../../lib/tz';
import { textoEspera, textoPessoas } from '../../lib/fila';
import type { BarbeariaPublica, FilaPublica, MinhaVezFila } from '../../lib/tipos';
import { Avatar, Carregando, Erro } from '../../components/ui';
import { clienteSalvo, salvarCliente } from './Agendar';

/** Entrar na fila por ordem de chegada: /b/:slug/fila */
export function EntrarFila() {
  const { slug = '' } = useParams();
  const navegar = useNavigate();
  const [nome, setNome] = useState(() => clienteSalvo().nome);
  const [whatsapp, setWhatsapp] = useState(() => clienteSalvo().whatsapp);
  const [servicos, setServicos] = useState<string[]>([]);
  const [profissional, setProfissional] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const vitrine = useQuery({
    queryKey: ['vitrine', slug],
    queryFn: async () => ou(await supabase.rpc('barbearia_publica', { p_slug: slug })) as BarbeariaPublica | null,
  });
  const fila = useQuery({
    queryKey: ['fila-publica', slug],
    refetchInterval: 20_000,
    queryFn: async () => ou(await supabase.rpc('fila_publica', { p_slug: slug })) as FilaPublica | null,
  });

  const b = vitrine.data;
  useEffect(() => {
    if (b) document.title = `Fila · ${b.nome}`;
  }, [b]);

  if (vitrine.isLoading || fila.isLoading) return <Carregando />;
  if (vitrine.error || fila.error) {
    return <div className="container"><Erro erro={vitrine.error ?? fila.error} /></div>;
  }
  if (!b || !fila.data) {
    return (
      <div className="centro-tela">
        <div className="caixa-auth card" style={{ textAlign: 'center' }}>
          <div className="marca-app">💈</div>
          <h1>Barbearia não encontrada</h1>
          <p className="suave">Confira o link com a barbearia.</p>
        </div>
      </div>
    );
  }
  const f = fila.data;

  const entrar = async () => {
    const tel = normalizarWhatsapp(whatsapp);
    if (nome.trim().length < 2) return setErro('Informe seu nome.');
    if (!tel) return setErro('Informe um WhatsApp válido, com DDD.');
    setEnviando(true);
    setErro(null);
    const { data, error } = await supabase.rpc('entrar_fila', {
      p_slug: slug, p_nome: nome.trim(), p_whatsapp: tel, p_servicos: servicos, p_profissional: profissional,
    });
    setEnviando(false);
    if (error) return setErro(mensagemErro(error));
    salvarCliente(nome, whatsapp);
    navegar(`/f/${(data as { token: string }).token}`);
  };

  return (
    <div style={{ '--primaria': b.cor_primaria } as CSSProperties} className="pagina-publica">
      <header className="capa capa-compacta">
        <div className="container linha" style={{ flexWrap: 'nowrap' }}>
          <Link className="btn btn-fantasma btn-pequeno capa-voltar" to={`/b/${slug}`} aria-label="Voltar">←</Link>
          <div className="logo logo-pequeno">{b.logo_url ? <img src={b.logo_url} alt="" /> : '💈'}</div>
          <strong className="cresce">{b.nome}</strong>
        </div>
      </header>

      <main className="container pilha">
        <h1 style={{ marginTop: 8 }}>Fila por ordem de chegada</h1>

        {!f.aberta ? (
          <div className="alerta alerta-aviso">
            A fila está fechada agora.{' '}
            {b.agendamento_online && <Link to={`/b/${slug}`}>Agende um horário</Link>}
          </div>
        ) : (
          <>
            <div className="numeros">
              <div className="numero"><small>Esperando</small><strong>{textoPessoas(f.aguardando)}</strong></div>
              <div className="numero"><small>Espera estimada</small><strong>{textoEspera(f.estimativa_min)}</strong></div>
            </div>
            <p className="suave" style={{ margin: 0 }}>
              Entre na fila daqui e acompanhe sua vez pelo celular. Chegue na barbearia quando faltar pouco.
            </p>

            {f.barbeiros.length > 1 && (
              <section>
                <h2>Prefere alguém?</h2>
                <button className="opcao" aria-pressed={profissional === null} onClick={() => setProfissional(null)}>
                  <span className="avatar">★</span>
                  <span className="cresce"><strong>O primeiro que estiver livre</strong><br /><small>Mais rápido</small></span>
                </button>
                {f.barbeiros.map((p) => (
                  <button key={p.id} className="opcao" aria-pressed={profissional === p.id} onClick={() => setProfissional(p.id)}>
                    <Avatar nome={p.nome} foto={p.foto_url} />
                    <span className="cresce"><strong>{p.nome}</strong></span>
                  </button>
                ))}
              </section>
            )}

            {b.servicos.length > 0 && (
              <section>
                <h2>O que vai fazer? <small className="suave">(opcional)</small></h2>
                <div className="abas" style={{ flexWrap: 'wrap' }}>
                  {b.servicos.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      className="aba"
                      aria-pressed={servicos.includes(s.id)}
                      onClick={() => setServicos((a) => (a.includes(s.id) ? a.filter((x) => x !== s.id) : [...a, s.id]))}
                    >
                      {s.nome} · {duracao(s.duracao_min)}
                    </button>
                  ))}
                </div>
              </section>
            )}

            <label className="campo">
              <span>Seu nome</span>
              <input value={nome} onChange={(e) => setNome(e.target.value)} autoComplete="name" />
            </label>
            <label className="campo">
              <span>WhatsApp</span>
              <input
                value={whatsapp}
                onChange={(e) => setWhatsapp(mascaraTelefone(e.target.value))}
                inputMode="tel"
                autoComplete="tel-national"
                placeholder="(11) 98765-4321"
              />
              <small className="suave">A barbearia pode te chamar por aqui quando chegar sua vez.</small>
            </label>
            <Erro erro={erro} />
            <button className="btn btn-primario btn-bloco" disabled={enviando} onClick={entrar}>
              {enviando ? 'Entrando…' : 'Entrar na fila'}
            </button>
          </>
        )}
      </main>
    </div>
  );
}

/** Acompanhar a vez na fila: /f/:token */
export function MinhaVez() {
  const { token = '' } = useParams();
  const [erro, setErro] = useState<string | null>(null);
  const statusAnterior = useRef<string | null>(null);

  const consulta = useQuery({
    queryKey: ['minha-vez', token],
    // atualiza sozinho; mais rápido quando está perto
    refetchInterval: (q: { state: { data?: MinhaVezFila | null } }) => {
      const d = q.state.data;
      if (!d || d.status === 'atendido' || d.status === 'saiu') return false;
      return (d.posicao ?? 99) <= 2 ? 10_000 : 20_000;
    },
    queryFn: async () => ou(await supabase.rpc('minha_vez_fila', { p_token: token })) as MinhaVezFila | null,
  });
  const v = consulta.data;

  // quando chega a vez: vibra o celular e muda o título da aba
  useEffect(() => {
    if (!v) return;
    if (v.status === 'chamado' && statusAnterior.current && statusAnterior.current !== 'chamado') {
      try {
        navigator.vibrate?.([300, 150, 300, 150, 600]);
      } catch {
        /* sem vibração */
      }
    }
    statusAnterior.current = v.status;
    document.title = v.status === 'chamado' ? '🔔 Sua vez!' : v.posicao ? `${v.posicao}º na fila · ${v.barbearia.nome}` : v.barbearia.nome;
  }, [v]);

  if (consulta.isLoading) return <Carregando />;
  if (!v) {
    return (
      <div className="centro-tela">
        <div className="caixa-auth card" style={{ textAlign: 'center' }}>
          <div className="marca-app">💈</div>
          <h1>Vaga não encontrada</h1>
          <p className="suave">O link pode estar incompleto.</p>
        </div>
      </div>
    );
  }

  const sair = async () => {
    if (!window.confirm('Sair da fila?')) return;
    setErro(null);
    const { error } = await supabase.rpc('sair_fila', { p_token: token });
    if (error) return setErro(mensagemErro(error));
    consulta.refetch();
  };

  const primeiro = v.nome.split(' ')[0];

  return (
    <div style={{ '--primaria': v.barbearia.cor_primaria } as CSSProperties} className="pagina-publica">
      <header className="capa capa-compacta">
        <div className="container linha" style={{ flexWrap: 'nowrap' }}>
          <div className="logo logo-pequeno">{v.barbearia.logo_url ? <img src={v.barbearia.logo_url} alt="" /> : '💈'}</div>
          <strong className="cresce">{v.barbearia.nome}</strong>
        </div>
      </header>

      <main className="container pilha" style={{ textAlign: 'center' }}>
        {v.status === 'aguardando' && (
          <>
            <p className="suave" style={{ marginTop: 16 }}>{primeiro}, você é o</p>
            <div className="posicao-fila">{v.posicao}º</div>
            <p style={{ fontSize: '1.1rem', margin: 0 }}>
              {v.a_frente === 0 ? <strong>Você é o próximo!</strong> : <>{textoPessoas(v.a_frente)} na sua frente</>}
            </p>
            <p className="suave">Espera estimada: <strong>{textoEspera(v.estimativa_min)}</strong></p>
            <div className="alerta alerta-info" style={{ textAlign: 'left' }}>
              Deixe esta página aberta: ela atualiza sozinha. Quando chegar sua vez, o celular vibra.
            </div>
          </>
        )}

        {v.status === 'chamado' && (
          <div className="sua-vez">
            <div style={{ fontSize: '3rem' }}>🔔</div>
            <h1>É a sua vez, {primeiro}!</h1>
            <p>{v.profissional_nome ? `${v.profissional_nome} está te esperando.` : 'Dirija-se ao balcão.'}</p>
          </div>
        )}

        {v.status === 'em_atendimento' && (
          <div className="alerta alerta-sucesso" style={{ marginTop: 16 }}>
            Atendimento em andamento{v.profissional_nome ? ` com ${v.profissional_nome}` : ''}. ✂️
          </div>
        )}
        {v.status === 'atendido' && (
          <div className="alerta alerta-sucesso" style={{ marginTop: 16 }}>Atendimento concluído. Obrigado e volte sempre! 💈</div>
        )}
        {v.status === 'saiu' && (
          <div className="alerta alerta-aviso" style={{ marginTop: 16 }}>Você não está mais na fila.</div>
        )}

        <div className="card card-plano" style={{ textAlign: 'left' }}>
          <small className="suave">Entrou às {horaNoFuso(v.created_at, v.barbearia.timezone)}</small>
          {v.servicos.length > 0 && <div>{v.servicos.join(' + ')}</div>}
          {v.barbearia.endereco && (
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(v.barbearia.endereco)}`}
              target="_blank"
              rel="noreferrer"
            >
              📍 {v.barbearia.endereco}
            </a>
          )}
        </div>

        <Erro erro={erro} />
        {(v.status === 'aguardando' || v.status === 'chamado') && (
          <button className="btn btn-perigo btn-bloco" onClick={sair}>Sair da fila</button>
        )}
        {v.barbearia.telefone && (
          <a className="btn btn-fantasma btn-bloco" href={linkWhatsapp(v.barbearia.telefone)} target="_blank" rel="noreferrer">
            Falar com a barbearia
          </a>
        )}
        {(v.status === 'saiu' || v.status === 'atendido') && (
          <Link className="btn btn-bloco" to={`/b/${v.barbearia.slug}`}>Voltar para a barbearia</Link>
        )}
      </main>
    </div>
  );
}
