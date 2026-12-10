import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { mensagemErro, ou, supabase } from '../../lib/supabase';
import { duracao, linkWhatsapp, mascaraTelefone, moeda, normalizarWhatsapp } from '../../lib/formato';
import { dataPorExtenso, horaNoFuso } from '../../lib/tz';
import { textoEspera, textoPessoas } from '../../lib/fila';
import {
  ROTULO_TURNO, type BarbeariaPublica, type FilaPublica, type HorarioLivre, type ProfissionalPublico, type Turno,
} from '../../lib/tipos';
import { Avatar, Carregando, Erro, Estrelas, Modal, Vazio } from '../../components/ui';
import { GradeFotos } from '../../components/Fotos';
import { SeletorHorario } from '../../components/SeletorHorario';

type Etapa = 'servicos' | 'profissional' | 'horario' | 'dados';
const ETAPAS: Etapa[] = ['servicos', 'profissional', 'horario', 'dados'];
type Aba = 'servicos' | 'equipe' | 'fotos' | 'avaliacoes' | 'planos';
export const CHAVE_CLIENTE = 'agenda-barbearia:cliente';

/** Nome e WhatsApp usados antes neste aparelho */
export function clienteSalvo(): { nome: string; whatsapp: string } {
  try {
    const salvo = JSON.parse(localStorage.getItem(CHAVE_CLIENTE) ?? 'null');
    return { nome: salvo?.nome ?? '', whatsapp: salvo?.whatsapp ?? '' };
  } catch {
    return { nome: '', whatsapp: '' };
  }
}

export function salvarCliente(nome: string, whatsapp: string) {
  try {
    localStorage.setItem(CHAVE_CLIENTE, JSON.stringify({ nome: nome.trim(), whatsapp }));
  } catch {
    /* sem armazenamento: tudo bem */
  }
}

/** Página pública da barbearia: vitrine + agendamento. /b/:slug */
export function Agendar() {
  const { slug = '' } = useParams();
  const navegar = useNavigate();
  const qc = useQueryClient();

  const [etapa, setEtapa] = useState<Etapa>('servicos');
  const [aba, setAba] = useState<Aba>('servicos');
  const [servicos, setServicos] = useState<string[]>([]);
  // undefined = ainda não escolheu; null = "sem preferência"
  const [profissional, setProfissional] = useState<string | null | undefined>(undefined);
  const [horario, setHorario] = useState<HorarioLivre | null>(null);
  const [dia, setDia] = useState<string | null>(null);
  const [nome, setNome] = useState(() => clienteSalvo().nome);
  const [whatsapp, setWhatsapp] = useState(() => clienteSalvo().whatsapp);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [esperaAberta, setEsperaAberta] = useState(false);

  const vitrine = useQuery({
    queryKey: ['vitrine', slug],
    queryFn: async () =>
      ou(await supabase.rpc('barbearia_publica', { p_slug: slug })) as BarbeariaPublica | null,
  });
  const b = vitrine.data;
  const tz = b?.timezone ?? 'America/Sao_Paulo';

  const fila = useQuery({
    queryKey: ['fila-publica', slug],
    enabled: Boolean(b?.fila_aberta),
    refetchInterval: 30_000,
    queryFn: async () => ou(await supabase.rpc('fila_publica', { p_slug: slug })) as FilaPublica | null,
  });

  useEffect(() => {
    if (b) document.title = `${b.nome} · Agendar`;
  }, [b]);

  // quem atende só por fila não aparece no agendamento online
  const profissionaisAptos = useMemo(
    () =>
      (b?.profissionais ?? []).filter(
        (p) => p.modo_atendimento !== 'fila' && servicos.every((s) => p.servicos.some((ps) => ps.servico_id === s)),
      ),
    [b, servicos],
  );

  if (vitrine.isLoading) return <Carregando />;
  if (vitrine.error) return <div className="container"><Erro erro={vitrine.error} /></div>;
  if (!b) {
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

  const estiloCor = { '--primaria': b.cor_primaria } as CSSProperties;
  const servicosEscolhidos = b.servicos.filter((s) => servicos.includes(s.id));
  const totalBase = servicosEscolhidos.reduce((t, s) => t + s.preco_centavos, 0);
  const duracaoBase = servicosEscolhidos.reduce((t, s) => t + s.duracao_min, 0);
  const nomeProf = (id: string | null | undefined) => b.profissionais.find((p) => p.id === id)?.nome;
  const indice = ETAPAS.indexOf(etapa);
  const agendaOnline = b.agendamento_online && b.profissionais.some((p) => p.modo_atendimento !== 'fila');
  const totalFinal = horario?.preco_centavos ?? totalBase;
  const sinal = !b.sinal
    ? 0
    : b.sinal.tipo === 'percentual'
      ? Math.round((totalFinal * b.sinal.valor) / 100)
      : Math.min(b.sinal.valor, totalFinal);

  const irPara = (e: Etapa) => {
    setErro(null);
    setAviso(null);
    setEtapa(e);
    window.scrollTo({ top: 0 });
  };

  const alternarServico = (id: string) => {
    setServicos((atual) => (atual.includes(id) ? atual.filter((x) => x !== id) : [...atual, id]));
    setProfissional(undefined);
    setHorario(null);
  };

  const confirmar = async () => {
    if (!horario) return;
    const tel = normalizarWhatsapp(whatsapp);
    if (nome.trim().length < 2) return setErro('Informe seu nome.');
    if (!tel) return setErro('Informe um WhatsApp válido, com DDD.');

    setEnviando(true);
    setErro(null);
    const { data: res, error } = await supabase.rpc('criar_agendamento_publico', {
      p_slug: slug,
      p_servicos: servicos,
      p_inicio: horario.inicio,
      p_nome: nome.trim(),
      p_whatsapp: tel,
      p_profissional: profissional ?? null,
    });
    setEnviando(false);

    if (error) {
      if (error.hint === 'HORARIO_OCUPADO') {
        await qc.invalidateQueries({ queryKey: ['horarios-livres', slug] });
        setHorario(null);
        setEtapa('horario');
        setAviso(error.message);
      } else {
        setErro(mensagemErro(error));
      }
      return;
    }
    salvarCliente(nome, whatsapp);
    navegar(`/a/${(res as { token: string }).token}?novo=1`);
  };

  // ---- botão do rodapé por etapa ----
  let rodape: { rotulo: string; ok: boolean; acao: () => void } | null = null;
  if (etapa === 'servicos') {
    rodape = agendaOnline && servicos.length > 0
      ? { rotulo: 'Escolher horário', ok: true, acao: () => irPara('profissional') }
      : null;
  } else if (etapa === 'profissional') {
    rodape = { rotulo: 'Ver horários', ok: profissional !== undefined, acao: () => irPara('horario') };
  } else if (etapa === 'horario') {
    rodape = { rotulo: 'Continuar', ok: Boolean(horario), acao: () => irPara('dados') };
  } else {
    rodape = { rotulo: enviando ? 'Agendando…' : 'Confirmar agendamento', ok: !enviando, acao: confirmar };
  }

  // abas da vitrine (só as que têm conteúdo)
  const todasFotos = [...b.galeria, ...b.profissionais.flatMap((p) => p.fotos)];
  const abas: { id: Aba; rotulo: string }[] = [
    { id: 'servicos', rotulo: 'Serviços' },
    { id: 'equipe', rotulo: 'Equipe' },
    ...(todasFotos.length ? [{ id: 'fotos' as Aba, rotulo: 'Fotos' }] : []),
    ...(b.avaliacoes.total ? [{ id: 'avaliacoes' as Aba, rotulo: 'Avaliações' }] : []),
    ...(b.planos.length ? [{ id: 'planos' as Aba, rotulo: 'Planos' }] : []),
  ];

  return (
    <div style={estiloCor} className="pagina-publica">
      {etapa === 'servicos' ? (
        <Capa b={b} />
      ) : (
        <header className="capa capa-compacta">
          <div className="container linha" style={{ flexWrap: 'nowrap' }}>
            <button className="btn btn-fantasma btn-pequeno capa-voltar" onClick={() => irPara(ETAPAS[indice - 1])} aria-label="Voltar">
              ←
            </button>
            <div className="logo logo-pequeno">{b.logo_url ? <img src={b.logo_url} alt="" /> : '💈'}</div>
            <strong className="cresce" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.nome}</strong>
          </div>
        </header>
      )}

      <main className="container pilha">
        {etapa !== 'servicos' && (
          <div className="passos" aria-hidden="true">
            {ETAPAS.map((e, i) => <span key={e} className={i <= indice ? 'feito' : ''} />)}
          </div>
        )}

        {aviso && <div className="alerta alerta-aviso" role="alert">{aviso}</div>}

        {/* 1. VITRINE + SERVIÇOS */}
        {etapa === 'servicos' && (
          <>
            {b.fila_aberta && <CartaoFila slug={slug} fila={fila.data ?? null} />}

            {abas.length > 1 && (
              <div className="abas abas-vitrine" role="tablist">
                {abas.map((a) => (
                  <button key={a.id} role="tab" className="aba" aria-pressed={aba === a.id} aria-selected={aba === a.id} onClick={() => setAba(a.id)}>
                    {a.rotulo}
                  </button>
                ))}
              </div>
            )}

            {aba === 'servicos' && (
              <section className="pilha">
                {b.servicos.length === 0 ? null : agendaOnline ? (
                  <p className="suave" style={{ margin: 0 }}>Escolha um ou mais serviços para ver os horários.</p>
                ) : (
                  <div className="alerta alerta-info">
                    {b.fila_aberta
                      ? 'Aqui o atendimento é por ordem de chegada. Entre na fila pelo botão acima.'
                      : 'O agendamento online está pausado. Fale com a barbearia pelo WhatsApp.'}
                  </div>
                )}
                {b.servicos.length === 0 && <Vazio>Esta barbearia ainda não cadastrou serviços.</Vazio>}
                <div className="lista-servicos">
                  {b.servicos.map((s) => {
                    const marcado = servicos.includes(s.id);
                    return (
                      <button
                        key={s.id}
                        className="servico"
                        aria-pressed={marcado}
                        disabled={!agendaOnline}
                        onClick={() => alternarServico(s.id)}
                      >
                        {s.foto_url ? (
                          <img className="servico-foto" src={s.foto_url} alt="" loading="lazy" />
                        ) : (
                          <span className="servico-foto servico-foto-vazia" aria-hidden="true">✂️</span>
                        )}
                        <span className="cresce">
                          <strong>{s.nome}</strong>
                          {s.descricao && <small className="servico-descricao">{s.descricao}</small>}
                          <small className="suave">{duracao(s.duracao_min)}</small>
                        </span>
                        <span className="servico-preco">
                          <strong className="num">{moeda(s.preco_centavos)}</strong>
                          {agendaOnline && <span className="marca">{marcado ? '✓' : '+'}</span>}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {aba === 'equipe' && (
              <section className="pilha">
                {b.profissionais.map((p) => <CartaoProfissional key={p.id} p={p} />)}
              </section>
            )}

            {aba === 'fotos' && (
              <section className="pilha">
                <GradeFotos fotos={todasFotos} />
              </section>
            )}

            {aba === 'avaliacoes' && <Avaliacoes b={b} />}

            {aba === 'planos' && (
              <section className="pilha">
                <p className="suave" style={{ margin: 0 }}>Economize vindo sempre. A contratação é feita na barbearia.</p>
                {b.planos.map((pl) => (
                  <div key={pl.id} className="card plano">
                    <div className="linha-entre" style={{ alignItems: 'flex-start' }}>
                      <div>
                        <span className="badge">{pl.tipo === 'assinatura' ? 'Assinatura' : 'Pacote'}</span>
                        <h3 style={{ margin: '6px 0 2px' }}>{pl.nome}</h3>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <strong className="plano-preco num">{moeda(pl.preco_centavos)}</strong>
                        <br />
                        <small className="suave">
                          {pl.tipo === 'assinatura' && pl.validade_dias === 30 ? 'por mês' : `${pl.validade_dias} dias`}
                        </small>
                      </div>
                    </div>
                    <p className="suave" style={{ margin: '4px 0 8px' }}>
                      {pl.usos == null ? 'Atendimentos ilimitados' : `${pl.usos} atendimento${pl.usos > 1 ? 's' : ''}`}
                      {pl.servicos.length ? ` · ${pl.servicos.join(', ')}` : ''}
                    </p>
                    {pl.descricao && <p style={{ margin: '0 0 8px' }}>{pl.descricao}</p>}
                    {b.telefone && (
                      <a
                        className="btn btn-pequeno"
                        href={linkWhatsapp(b.telefone, `Oi! Tenho interesse no plano "${pl.nome}".`)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Quero este plano
                      </a>
                    )}
                  </div>
                ))}
              </section>
            )}
          </>
        )}

        {/* 2. PROFISSIONAL */}
        {etapa === 'profissional' && (
          <section>
            <h2>Com quem?</h2>
            {profissionaisAptos.length === 0 ? (
              <Vazio>Nenhum profissional faz todos esses serviços juntos. Volte e ajuste a escolha.</Vazio>
            ) : (
              <>
                {profissionaisAptos.length > 1 && (
                  <button className="opcao" aria-pressed={profissional === null} onClick={() => { setProfissional(null); setHorario(null); }}>
                    <span className="avatar">★</span>
                    <span className="cresce">
                      <strong>Sem preferência</strong>
                      <br />
                      <small>Mostra mais horários</small>
                    </span>
                  </button>
                )}
                {profissionaisAptos.map((p) => (
                  <OpcaoProfissional
                    key={p.id}
                    p={p}
                    servicos={servicos}
                    marcado={profissional === p.id}
                    aoEscolher={() => { setProfissional(p.id); setHorario(null); }}
                  />
                ))}
              </>
            )}
          </section>
        )}

        {/* 3. DIA E HORÁRIO */}
        {etapa === 'horario' && (
          <section className="pilha">
            <h2>Quando?</h2>
            <SeletorHorario
              slug={slug}
              barbeariaId={b.id}
              servicos={servicos}
              profissional={profissional ?? null}
              janelaMaxDias={b.janela_max_dias}
              tz={tz}
              valor={horario}
              aoEscolher={setHorario}
              diaInicial={dia}
              aoMudarDia={setDia}
              rodapeSemHorario={
                <button type="button" className="btn btn-fantasma btn-bloco" onClick={() => setEsperaAberta(true)}>
                  Não achou um horário bom? Entrar na lista de espera
                </button>
              }
            />
          </section>
        )}

        {/* 4. DADOS */}
        {etapa === 'dados' && horario && (
          <section className="pilha">
            <h2>Seus dados</h2>
            <div className="card card-plano pilha">
              <div className="linha-entre">
                <strong>{servicosEscolhidos.map((s) => s.nome).join(' + ')}</strong>
                <strong className="num">{moeda(horario.preco_centavos)}</strong>
              </div>
              <div className="suave">
                {dia && dataPorExtenso(dia)} às {horaNoFuso(horario.inicio, tz)} · {duracao(horario.duracao_min)}
                <br />
                com {profissional ? nomeProf(profissional) : `${nomeProf(horario.profissional_id)} (sem preferência)`}
              </div>
            </div>
            {sinal > 0 && (
              <div className="alerta alerta-info">
                Para garantir o horário, a barbearia pede um sinal de <strong>{moeda(sinal)}</strong> via Pix.
                O código aparece na próxima tela. O resto você paga no atendimento.
              </div>
            )}
            <label className="campo">
              <span>Seu nome</span>
              <input value={nome} onChange={(e) => setNome(e.target.value)} autoComplete="name" placeholder="Como podemos te chamar?" />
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
              <small className="suave">Para a confirmação e os lembretes. Não precisa criar conta.</small>
            </label>
            <Erro erro={erro} />
          </section>
        )}
      </main>

      {rodape && (
        <div className="rodape-fixo">
          <div className="container linha" style={{ flexWrap: 'nowrap' }}>
            {servicos.length > 0 && etapa !== 'dados' && (
              <div className="cresce">
                <strong className="num">{moeda(totalFinal)}</strong>
                <br />
                <small className="suave">
                  {servicos.length} serviço{servicos.length > 1 ? 's' : ''} · {duracao(horario?.duracao_min ?? duracaoBase)}
                </small>
              </div>
            )}
            <button
              className={`btn btn-primario ${etapa === 'dados' ? 'btn-bloco' : ''}`}
              disabled={!rodape.ok}
              onClick={rodape.acao}
              style={{ minWidth: 160 }}
            >
              {rodape.rotulo}
            </button>
          </div>
        </div>
      )}

      <ListaEspera
        aberta={esperaAberta}
        aoFechar={() => setEsperaAberta(false)}
        slug={slug}
        data={dia}
        servicos={servicos}
        profissional={profissional ?? null}
        nomeInicial={nome}
        whatsappInicial={whatsapp}
      />
    </div>
  );
}

/** Topo da vitrine: capa, logo, nota e atalhos */
function Capa({ b }: { b: BarbeariaPublica }) {
  const mapa = b.endereco ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(b.endereco)}` : null;
  return (
    <header className={`capa capa-vitrine${b.capa_url ? ' com-foto' : ''}`}>
      {b.capa_url && <img className="capa-foto" src={b.capa_url} alt="" />}
      <div className="container capa-conteudo">
        <div className="logo">{b.logo_url ? <img src={b.logo_url} alt="" /> : '💈'}</div>
        <h1>{b.nome}</h1>
        {b.avaliacoes.total > 0 && <Estrelas nota={b.avaliacoes.media} total={b.avaliacoes.total} />}
        {b.descricao && <p className="capa-descricao">{b.descricao}</p>}
        <div className="atalhos">
          {b.telefone && (
            <a className="atalho" href={linkWhatsapp(b.telefone)} target="_blank" rel="noreferrer">💬 WhatsApp</a>
          )}
          {b.instagram && (
            <a className="atalho" href={`https://instagram.com/${b.instagram}`} target="_blank" rel="noreferrer">📸 Instagram</a>
          )}
          {mapa && (
            <a className="atalho" href={mapa} target="_blank" rel="noreferrer">📍 Como chegar</a>
          )}
        </div>
      </div>
    </header>
  );
}

/** Situação da fila de agora, com botão para entrar */
function CartaoFila({ slug, fila }: { slug: string; fila: FilaPublica | null }) {
  // vários barbeiros: uma fila para cada um
  if (fila && fila.barbeiros.length > 1) {
    return (
      <div className="card pilha cartao-fila" style={{ display: 'block' }}>
        <small className="rotulo-vivo"><span className="ponto-vivo" /> Fila aberta agora · escolha o barbeiro</small>
        {fila.barbeiros.map((p) => {
          const qtd = p.aguardando ?? 0;
          return (
            <div key={p.id} className="linha" style={{ flexWrap: 'nowrap', gap: 12, marginTop: 10 }}>
              <Avatar nome={p.nome} foto={p.foto_url} />
              <div className="cresce" style={{ minWidth: 0 }}>
                <strong style={{ display: 'block' }}>{p.nome}</strong>
                <small className="suave">
                  {qtd === 0 ? 'Ninguém esperando' : `${textoPessoas(qtd)} · espera de ${textoEspera(p.estimativa_min)}`}
                </small>
              </div>
              <Link className="btn btn-primario btn-pequeno" to={`/b/${slug}/fila?p=${p.id}`}>Entrar</Link>
            </div>
          );
        })}
      </div>
    );
  }
  return (
    <div className="card cartao-fila">
      <div className="cresce">
        <small className="rotulo-vivo"><span className="ponto-vivo" /> Fila aberta agora</small>
        <strong style={{ display: 'block', fontSize: '1.1rem' }}>
          {fila ? (fila.aguardando === 0 ? 'Ninguém esperando' : `${textoPessoas(fila.aguardando)} na sua frente`) : '…'}
        </strong>
        {fila && fila.aguardando > 0 && <small className="suave">Espera de {textoEspera(fila.estimativa_min)}</small>}
      </div>
      <Link className="btn btn-primario" to={`/b/${slug}/fila`}>Entrar na fila</Link>
    </div>
  );
}

function CartaoProfissional({ p }: { p: ProfissionalPublico }) {
  return (
    <div className="card pilha">
      <div className="linha" style={{ flexWrap: 'nowrap', gap: 12 }}>
        <Avatar nome={p.nome} foto={p.foto_url} grande />
        <div className="cresce">
          <strong style={{ fontSize: '1.05rem' }}>{p.nome}</strong>
          {p.avaliacoes > 0 && <div><Estrelas nota={p.nota_media} total={p.avaliacoes} pequeno /></div>}
          {p.modo_atendimento !== 'agenda' && (
            <span className="badge badge-confirmado">
              {p.modo_atendimento === 'fila' ? 'Ordem de chegada' : 'Agenda e ordem de chegada'}
            </span>
          )}
        </div>
      </div>
      {p.bio && <p style={{ margin: 0 }}>{p.bio}</p>}
      <GradeFotos fotos={p.fotos.slice(0, 9)} />
    </div>
  );
}

function Avaliacoes({ b }: { b: BarbeariaPublica }) {
  const { media, total, ultimas } = b.avaliacoes;
  return (
    <section className="pilha">
      <div className="card resumo-avaliacoes">
        <strong className="nota-grande">{(media ?? 0).toFixed(1).replace('.', ',')}</strong>
        <div>
          <Estrelas nota={media} />
          <small className="suave">{total} avaliaç{total === 1 ? 'ão' : 'ões'} de clientes atendidos</small>
        </div>
      </div>
      {ultimas.map((a, i) => (
        <div key={i} className="card card-plano avaliacao">
          <div className="linha-entre">
            <strong>{a.nome}</strong>
            <span className="estrelas estrelas-pequenas" aria-label={`Nota ${a.nota}`}>
              {'★'.repeat(a.nota)}<span className="estrelas-vazias">{'★'.repeat(5 - a.nota)}</span>
            </span>
          </div>
          <small className="suave">com {a.profissional} · {new Date(a.data).toLocaleDateString('pt-BR')}</small>
          {a.comentario && <p style={{ margin: '6px 0 0' }}>{a.comentario}</p>}
          {a.resposta && <p className="resposta-dono"><strong>{b.nome}:</strong> {a.resposta}</p>}
        </div>
      ))}
    </section>
  );
}

function OpcaoProfissional({
  p, servicos, marcado, aoEscolher,
}: {
  p: ProfissionalPublico;
  servicos: string[];
  marcado: boolean;
  aoEscolher: () => void;
}) {
  const preco = p.servicos
    .filter((s) => servicos.includes(s.servico_id))
    .reduce((t, s) => t + s.preco_centavos, 0);
  return (
    <button className="opcao" aria-pressed={marcado} onClick={aoEscolher}>
      <Avatar nome={p.nome} foto={p.foto_url} />
      <span className="cresce">
        <strong>{p.nome}</strong>
        {p.avaliacoes > 0 && <><br /><Estrelas nota={p.nota_media} total={p.avaliacoes} pequeno /></>}
        {p.bio && (<><br /><small>{p.bio}</small></>)}
      </span>
      <strong className="num">{moeda(preco)}</strong>
    </button>
  );
}

/** Formulário da lista de espera para o dia escolhido */
function ListaEspera({
  aberta, aoFechar, slug, data, servicos, profissional, nomeInicial, whatsappInicial,
}: {
  aberta: boolean;
  aoFechar: () => void;
  slug: string;
  data: string | null;
  servicos: string[];
  profissional: string | null;
  nomeInicial: string;
  whatsappInicial: string;
}) {
  const [nome, setNome] = useState(nomeInicial);
  const [whatsapp, setWhatsapp] = useState(whatsappInicial);
  const [turno, setTurno] = useState<Turno>('qualquer');
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    if (aberta) {
      setOk(false);
      setErro(null);
    }
  }, [aberta]);

  const enviar = async () => {
    const tel = normalizarWhatsapp(whatsapp);
    if (nome.trim().length < 2) return setErro('Informe seu nome.');
    if (!tel) return setErro('Informe um WhatsApp válido, com DDD.');
    if (!data) return setErro('Escolha o dia.');
    setEnviando(true);
    setErro(null);
    const { error } = await supabase.rpc('entrar_lista_espera', {
      p_slug: slug, p_data: data, p_servicos: servicos, p_nome: nome.trim(), p_whatsapp: tel,
      p_profissional: profissional, p_turno: turno,
    });
    setEnviando(false);
    if (error) return setErro(mensagemErro(error));
    salvarCliente(nome, whatsapp);
    setOk(true);
  };

  return (
    <Modal titulo="Lista de espera" aberto={aberta} aoFechar={aoFechar}>
      {ok ? (
        <div className="pilha">
          <div className="alerta alerta-sucesso">
            Pronto! Se abrir um horário {data ? `em ${dataPorExtenso(data)}` : ''}, a barbearia te avisa pelo WhatsApp.
          </div>
          <button className="btn btn-bloco" onClick={aoFechar}>Fechar</button>
        </div>
      ) : (
        <div className="pilha">
          <p className="suave" style={{ margin: 0 }}>
            {data ? <>Para <strong>{dataPorExtenso(data)}</strong>. </> : null}
            Se alguém cancelar, a barbearia te chama no WhatsApp.
          </p>
          <div className="campo">
            <span>Melhor horário para você</span>
            <div className="abas" style={{ flexWrap: 'wrap' }}>
              {(Object.keys(ROTULO_TURNO) as Turno[]).map((t) => (
                <button key={t} type="button" className="aba" aria-pressed={turno === t} onClick={() => setTurno(t)}>
                  {ROTULO_TURNO[t]}
                </button>
              ))}
            </div>
          </div>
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
          </label>
          <Erro erro={erro} />
          <button className="btn btn-primario btn-bloco" disabled={enviando} onClick={enviar}>
            {enviando ? 'Enviando…' : 'Entrar na lista de espera'}
          </button>
        </div>
      )}
    </Modal>
  );
}
