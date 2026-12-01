import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { mensagemErro, ou, supabase } from '../../lib/supabase';
import { useMudancasRealtime } from '../../lib/realtime';
import { duracao, linkWhatsapp, mascaraTelefone, moeda, normalizarWhatsapp } from '../../lib/formato';
import {
  NOMES_DIAS_CURTOS, dataCurta, dataPorExtenso, diaDaSemana, hojeNoFuso, horaNoFuso, somarDias,
} from '../../lib/tz';
import type { BarbeariaPublica, HorarioLivre, ProfissionalPublico } from '../../lib/tipos';
import { Avatar, Carregando, Erro, Vazio } from '../../components/ui';

type Etapa = 'servicos' | 'profissional' | 'horario' | 'dados';
const ETAPAS: Etapa[] = ['servicos', 'profissional', 'horario', 'dados'];
const CHAVE_CLIENTE = 'agenda-barbearia:cliente';

/** Página pública de agendamento: /b/:slug */
export function Agendar() {
  const { slug = '' } = useParams();
  const navegar = useNavigate();
  const qc = useQueryClient();

  const [etapa, setEtapa] = useState<Etapa>('servicos');
  const [servicos, setServicos] = useState<string[]>([]);
  // undefined = ainda não escolheu; null = "sem preferência"
  const [profissional, setProfissional] = useState<string | null | undefined>(undefined);
  const [data, setData] = useState<string | null>(null);
  const [horario, setHorario] = useState<HorarioLivre | null>(null);
  const [nome, setNome] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  // lembra nome/WhatsApp de agendamentos anteriores neste aparelho
  useEffect(() => {
    try {
      const salvo = JSON.parse(localStorage.getItem(CHAVE_CLIENTE) ?? 'null');
      if (salvo) {
        setNome(salvo.nome ?? '');
        setWhatsapp(salvo.whatsapp ?? '');
      }
    } catch {
      /* sem armazenamento: segue sem preencher */
    }
  }, []);

  const vitrine = useQuery({
    queryKey: ['vitrine', slug],
    queryFn: async () =>
      ou(await supabase.rpc('barbearia_publica', { p_slug: slug })) as BarbeariaPublica | null,
  });
  const b = vitrine.data;
  const tz = b?.timezone ?? 'America/Sao_Paulo';

  useEffect(() => {
    if (b) document.title = `Agendar · ${b.nome}`;
  }, [b]);

  // profissionais que fazem TODOS os serviços escolhidos
  const profissionaisAptos = useMemo(
    () =>
      (b?.profissionais ?? []).filter((p) =>
        servicos.every((s) => p.servicos.some((ps) => ps.servico_id === s)),
      ),
    [b, servicos],
  );

  const chaveDisponibilidade = [slug, [...servicos].sort().join(','), profissional ?? 'qualquer'];

  const dias = useQuery({
    queryKey: ['dias-livres', ...chaveDisponibilidade],
    enabled: etapa === 'horario' && servicos.length > 0,
    queryFn: async () =>
      ou(
        await supabase.rpc('dias_com_horario', {
          p_slug: slug,
          p_servicos: servicos,
          p_profissional: profissional ?? null,
        }),
      ) as string[],
  });

  // escolhe automaticamente o primeiro dia disponível
  useEffect(() => {
    if (etapa === 'horario' && dias.data && (!data || !dias.data.includes(data))) {
      setData(dias.data[0] ?? null);
    }
  }, [etapa, dias.data, data]);

  const horarios = useQuery({
    queryKey: ['horarios-livres', ...chaveDisponibilidade, data],
    enabled: etapa !== 'servicos' && servicos.length > 0 && Boolean(data),
    queryFn: async () =>
      ou(
        await supabase.rpc('horarios_livres', {
          p_slug: slug,
          p_servicos: servicos,
          p_data: data,
          p_profissional: profissional ?? null,
        }),
      ) as HorarioLivre[],
  });

  // em "sem preferência", mostra cada horário uma vez só
  const horariosUnicos = useMemo(() => {
    const vistos = new Map<string, HorarioLivre>();
    for (const h of horarios.data ?? []) if (!vistos.has(h.inicio)) vistos.set(h.inicio, h);
    return [...vistos.values()];
  }, [horarios.data]);

  // Realtime: alguém ocupou/liberou um horário → recarrega a disponibilidade
  useMudancasRealtime('ocupacao_publica', b?.id, () => {
    qc.invalidateQueries({ queryKey: ['horarios-livres', slug] });
    qc.invalidateQueries({ queryKey: ['dias-livres', slug] });
  });

  // se o horário escolhido sumiu (ocupado por outra pessoa), avisa
  useEffect(() => {
    if (horario && horarios.data && !horarios.data.some((h) => h.inicio === horario.inicio)) {
      setHorario(null);
      setAviso('O horário que você escolheu acabou de ser reservado por outra pessoa. Escolha outro.');
      if (etapa === 'dados') setEtapa('horario');
    }
  }, [horarios.data, horario, etapa]);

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
    try {
      localStorage.setItem(CHAVE_CLIENTE, JSON.stringify({ nome: nome.trim(), whatsapp }));
    } catch {
      /* ok */
    }
    navegar(`/a/${(res as { token: string }).token}?novo=1`);
  };

  // ---- botão do rodapé por etapa ----
  let rodape: { rotulo: string; ok: boolean; acao: () => void } | null = null;
  if (etapa === 'servicos') {
    rodape = { rotulo: 'Continuar', ok: servicos.length > 0, acao: () => irPara('profissional') };
  } else if (etapa === 'profissional') {
    rodape = { rotulo: 'Ver horários', ok: profissional !== undefined, acao: () => irPara('horario') };
  } else if (etapa === 'horario') {
    rodape = { rotulo: 'Continuar', ok: Boolean(horario), acao: () => irPara('dados') };
  } else {
    rodape = { rotulo: enviando ? 'Agendando…' : 'Confirmar agendamento', ok: !enviando, acao: confirmar };
  }

  const hoje = hojeNoFuso(tz);
  const listaDias = Array.from({ length: b.janela_max_dias + 1 }, (_, i) => somarDias(hoje, i));

  return (
    <div style={estiloCor}>
      <header className="capa">
        <div className="container">
          <div className="linha" style={{ gap: 12, flexWrap: 'nowrap' }}>
            <div className="logo">{b.logo_url ? <img src={b.logo_url} alt="" /> : '💈'}</div>
            <div className="cresce">
              <h1 style={{ margin: 0, fontSize: '1.3rem' }}>{b.nome}</h1>
              {b.endereco && <small>{b.endereco}</small>}
            </div>
          </div>
          {b.descricao && etapa === 'servicos' && <p style={{ margin: '12px 0 0', color: '#cfc6b6' }}>{b.descricao}</p>}
        </div>
      </header>

      <main className="container pilha">
        <div className="passos" aria-hidden="true">
          {ETAPAS.map((e, i) => <span key={e} className={i <= indice ? 'feito' : ''} />)}
        </div>

        {indice > 0 && (
          <button className="btn btn-fantasma btn-pequeno" style={{ paddingLeft: 0 }} onClick={() => irPara(ETAPAS[indice - 1])}>
            ← Voltar
          </button>
        )}

        {aviso && <div className="alerta alerta-aviso" role="alert">{aviso}</div>}

        {/* 1. SERVIÇOS */}
        {etapa === 'servicos' && (
          <section>
            <h2>Escolha o(s) serviço(s)</h2>
            {b.servicos.length === 0 && <Vazio>Esta barbearia ainda não cadastrou serviços.</Vazio>}
            {b.servicos.map((s) => {
              const marcado = servicos.includes(s.id);
              return (
                <button key={s.id} className="opcao" aria-pressed={marcado} onClick={() => alternarServico(s.id)}>
                  <span className="marca">{marcado ? '✓' : ''}</span>
                  <span className="cresce">
                    <strong>{s.nome}</strong>
                    <br />
                    <small>{duracao(s.duracao_min)}{s.descricao ? ` · ${s.descricao}` : ''}</small>
                  </span>
                  <strong className="num">{moeda(s.preco_centavos)}</strong>
                </button>
              );
            })}
          </section>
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
            {dias.isLoading ? (
              <Carregando />
            ) : dias.error ? (
              <Erro erro={dias.error} />
            ) : (dias.data ?? []).length === 0 ? (
              <Vazio>Não há horários livres nos próximos {b.janela_max_dias} dias.</Vazio>
            ) : (
              <>
                <div className="dias" role="group" aria-label="Dias">
                  {listaDias.map((d) => {
                    const livre = dias.data?.includes(d);
                    return (
                      <button
                        key={d}
                        className="dia"
                        aria-pressed={d === data}
                        disabled={!livre}
                        onClick={() => { setData(d); setHorario(null); setAviso(null); }}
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
                ) : horariosUnicos.length === 0 ? (
                  <Vazio>Sem horários livres neste dia.</Vazio>
                ) : (
                  <div className="horarios" role="group" aria-label="Horários">
                    {horariosUnicos.map((h) => (
                      <button
                        key={h.inicio}
                        className="horario"
                        aria-pressed={horario?.inicio === h.inicio}
                        onClick={() => { setHorario(h); setAviso(null); }}
                      >
                        {horaNoFuso(h.inicio, tz)}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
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
                {data && dataPorExtenso(data)} às {horaNoFuso(horario.inicio, tz)} · {duracao(horario.duracao_min)}
                <br />
                com {profissional ? nomeProf(profissional) : `${nomeProf(horario.profissional_id)} (sem preferência)`}
              </div>
            </div>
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
              <small className="suave">Enviamos a confirmação e os lembretes por aqui. Não precisa criar conta.</small>
            </label>
            <Erro erro={erro} />
          </section>
        )}

        {b.telefone && etapa === 'servicos' && (
          <p className="suave" style={{ textAlign: 'center' }}>
            Dúvidas? <a href={linkWhatsapp(b.telefone)} target="_blank" rel="noreferrer">Fale com a barbearia</a>
          </p>
        )}
      </main>

      {rodape && (
        <div className="rodape-fixo">
          <div className="container linha" style={{ flexWrap: 'nowrap' }}>
            {servicos.length > 0 && etapa !== 'dados' && (
              <div className="cresce">
                <strong className="num">{moeda(horario?.preco_centavos ?? totalBase)}</strong>
                <br />
                <small className="suave">{duracao(horario?.duracao_min ?? duracaoBase)}</small>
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
    </div>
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
        {p.bio && (<><br /><small>{p.bio}</small></>)}
      </span>
      <strong className="num">{moeda(preco)}</strong>
    </button>
  );
}
