import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { mensagemErro, ou, supabase } from '../../lib/supabase';
import { duracao, linkWhatsapp, mascaraTelefone, moeda, normalizarWhatsapp } from '../../lib/formato';
import { horaNoFuso } from '../../lib/tz';
import { textoEspera, textoPessoas } from '../../lib/fila';
import type { BarbeariaPublica, FilaPublica, MinhaVezFila } from '../../lib/tipos';
import { pixCopiaECola } from '../../lib/pix';
import { Avatar, BotaoCopiar, Carregando, Erro, QrCode } from '../../components/ui';
import { clienteSalvo, salvarCliente } from './Agendar';

/** Entrar na fila por ordem de chegada: /b/:slug/fila */
export function EntrarFila() {
  const { slug = '' } = useParams();
  const navegar = useNavigate();
  const [nome, setNome] = useState(() => clienteSalvo().nome);
  const [whatsapp, setWhatsapp] = useState(() => clienteSalvo().whatsapp);
  const [servicos, setServicos] = useState<string[]>([]);
  const [busca] = useSearchParams();
  const [profissional, setProfissional] = useState<string | null>(() => busca.get('p'));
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
  // uma fila para cada barbeiro: com mais de um, o cliente escolhe
  const variosBarbeiros = f.barbeiros.length > 1;
  const barbeiroEscolhido = f.barbeiros.find((p) => p.id === profissional) ?? (variosBarbeiros ? null : f.barbeiros[0] ?? null);
  const qtdFila = barbeiroEscolhido ? barbeiroEscolhido.aguardando ?? 0 : f.aguardando;
  const esperaFila = barbeiroEscolhido ? barbeiroEscolhido.estimativa_min ?? 0 : f.estimativa_min;

  // sinal para entrar na fila (a barbearia confirma o Pix e aí a vaga vale)
  const totalServicos = b.servicos.filter((s) => servicos.includes(s.id)).reduce((t, s) => t + s.preco_centavos, 0);
  const servicoObrigatorio = f.sinal?.tipo === 'percentual';
  const sinal = !f.sinal
    ? 0
    : f.sinal.tipo === 'percentual'
      ? Math.round((totalServicos * f.sinal.valor) / 100)
      : totalServicos > 0 ? Math.min(f.sinal.valor, totalServicos) : f.sinal.valor;

  const entrar = async () => {
    const tel = normalizarWhatsapp(whatsapp);
    if (variosBarbeiros && !barbeiroEscolhido) return setErro('Escolha o barbeiro.');
    if (servicoObrigatorio && servicos.length === 0) return setErro('Escolha o que vai fazer.');
    if (nome.trim().length < 2) return setErro('Informe seu nome.');
    if (!tel) return setErro('Informe um WhatsApp válido, com DDD.');
    setEnviando(true);
    setErro(null);
    const { data, error } = await supabase.rpc('entrar_fila', {
      p_slug: slug, p_nome: nome.trim(), p_whatsapp: tel, p_servicos: servicos, p_profissional: barbeiroEscolhido?.id ?? null,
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
            {(barbeiroEscolhido || !variosBarbeiros) && (
              <div className="numeros">
                <div className="numero">
                  <small>{barbeiroEscolhido && variosBarbeiros ? `Fila do ${barbeiroEscolhido.nome}` : 'Esperando'}</small>
                  <strong>{textoPessoas(qtdFila)}</strong>
                </div>
                <div className="numero"><small>Espera estimada</small><strong>{textoEspera(esperaFila)}</strong></div>
              </div>
            )}
            <p className="suave" style={{ margin: 0 }}>
              Entre na fila daqui e acompanhe sua vez pelo celular. Chegue na barbearia quando faltar pouco.
            </p>

            {variosBarbeiros && (
              <section>
                <h2>Fila de qual barbeiro?</h2>
                {f.barbeiros.map((p) => (
                  <button key={p.id} className="opcao" aria-pressed={profissional === p.id} onClick={() => setProfissional(p.id)}>
                    <Avatar nome={p.nome} foto={p.foto_url} />
                    <span className="cresce">
                      <strong>{p.nome}</strong>
                      <br />
                      <small>
                        {(p.aguardando ?? 0) === 0
                          ? 'Ninguém esperando'
                          : `${textoPessoas(p.aguardando ?? 0)} · ${textoEspera(p.estimativa_min)}`}
                      </small>
                    </span>
                  </button>
                ))}
              </section>
            )}

            {b.servicos.length > 0 && (
              <section>
                <h2>O que vai fazer? {!servicoObrigatorio && <small className="suave">(opcional)</small>}</h2>
                <div className="abas" style={{ flexWrap: 'wrap' }}>
                  {b.servicos.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      className="aba"
                      aria-pressed={servicos.includes(s.id)}
                      onClick={() => setServicos((a) => (a.includes(s.id) ? a.filter((x) => x !== s.id) : [...a, s.id]))}
                    >
                      {s.nome} · {f.sinal ? moeda(s.preco_centavos) : duracao(s.duracao_min)}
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
            {f.sinal && (
              <div className="alerta alerta-info">
                Para entrar na fila, a barbearia pede um sinal
                {sinal > 0 ? <> de <strong>{moeda(sinal)}</strong></> : ' (escolha o serviço para ver o valor)'} via Pix.
                Sua vaga vale a partir da confirmação do Pix, e o sinal é descontado no atendimento.
              </div>
            )}
            <Erro erro={erro} />
            <button className="btn btn-primario btn-bloco" disabled={enviando} onClick={entrar}>
              {enviando ? 'Entrando…' : f.sinal ? 'Entrar e pagar o sinal' : 'Entrar na fila'}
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
        {v.status === 'aguardando_sinal' && v.sinal && (
          <>
            <h1 style={{ marginTop: 16 }}>Falta só o sinal, {primeiro}</h1>
            <p className="suave" style={{ margin: 0 }}>
              Pague o Pix abaixo. Assim que a barbearia confirmar, você entra na fila e esta página mostra sua posição.
            </p>
            <SinalFila v={v} token={token} />
          </>
        )}

        {v.status === 'aguardando' && (
          <>
            <p className="suave" style={{ marginTop: 16 }}>
              {primeiro}, {v.profissional_nome ? <>na fila do <strong>{v.profissional_nome}</strong> </> : ''}você é o
            </p>
            <div className="posicao-fila">{v.posicao}º</div>
            <p style={{ fontSize: '1.1rem', margin: 0 }}>
              {v.a_frente === 0 ? <strong>Você é o próximo!</strong> : <>{textoPessoas(v.a_frente)} na sua frente</>}
            </p>
            <p className="suave">Espera estimada: <strong>{textoEspera(v.estimativa_min)}</strong></p>
            {v.sinal?.pago && <div className="alerta alerta-sucesso">Sinal de {moeda(v.sinal.valor_centavos)} recebido. ✓</div>}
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
        {(v.status === 'aguardando_sinal' || v.status === 'aguardando' || v.status === 'chamado') && (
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

/** Pix do sinal da fila: código copia e cola + QR, direto para a conta da barbearia */
function SinalFila({ v, token }: { v: MinhaVezFila; token: string }) {
  const s = v.sinal!;
  if (!s.pix_chave) return null;
  const codigo = pixCopiaECola({
    chave: s.pix_chave,
    nome: s.pix_nome ?? v.barbearia.nome,
    cidade: s.pix_cidade ?? 'BRASIL',
    valorCentavos: s.valor_centavos,
    identificador: token.replace(/-/g, '').slice(0, 20),
  });
  const comprovante = `Oi! Paguei o sinal de ${moeda(s.valor_centavos)} para entrar na fila de hoje (${v.nome}).`;

  return (
    <div className="card pilha sinal-pix" style={{ textAlign: 'left' }}>
      <div className="linha-entre">
        <strong>Sinal via Pix</strong>
        <strong className="num">{moeda(s.valor_centavos)}</strong>
      </div>
      <small className="suave">O pagamento vai direto para a barbearia; o resto você paga no atendimento.</small>
      <div style={{ textAlign: 'center' }}><QrCode texto={codigo} tamanho={200} /></div>
      <div className="link-publico">
        <span className="cresce" style={{ fontFamily: 'monospace', fontSize: '0.75rem' }}>{codigo}</span>
      </div>
      <BotaoCopiar texto={codigo} rotulo="Copiar código Pix" />
      {v.barbearia.telefone && (
        <a className="btn btn-pequeno btn-fantasma" href={linkWhatsapp(v.barbearia.telefone, comprovante)} target="_blank" rel="noreferrer">
          Enviar comprovante no WhatsApp
        </a>
      )}
    </div>
  );
}
