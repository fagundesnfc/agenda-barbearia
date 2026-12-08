import { useState, type CSSProperties } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { mensagemErro, ou, supabase } from '../../lib/supabase';
import { duracao, linkWhatsapp, moeda } from '../../lib/formato';
import { capitalizar, dataNoFuso, dataPorExtenso, horaNoFuso } from '../../lib/tz';
import { pixCopiaECola } from '../../lib/pix';
import type { AgendamentoPublico, BarbeariaPublica, HorarioLivre } from '../../lib/tipos';
import { Avatar, BadgeStatus, BotaoCopiar, Carregando, Erro, EscolherNota, Modal, QrCode } from '../../components/ui';
import { SeletorHorario } from '../../components/SeletorHorario';

/** Página do link enviado ao cliente: /a/:token (ver, confirmar, trocar, cancelar, pagar sinal, avaliar) */
export function MeuAgendamento() {
  const { token = '' } = useParams();
  const [params] = useSearchParams();
  const navegar = useNavigate();
  const qc = useQueryClient();
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [trocando, setTrocando] = useState(false);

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
  const primeiro = a.cliente_nome.split(' ')[0];

  return (
    <div style={{ '--primaria': a.barbearia.cor_primaria } as CSSProperties} className="pagina-publica">
      <header className="capa">
        <div className="container linha" style={{ flexWrap: 'nowrap', gap: 12 }}>
          <div className="logo">{a.barbearia.logo_url ? <img src={a.barbearia.logo_url} alt="" /> : '💈'}</div>
          <div className="cresce">
            <small>{a.barbearia.nome}</small>
            <h1 style={{ margin: '2px 0 0' }}>
              {novo && ativo ? 'Agendamento feito! ✂️' : `Olá, ${primeiro}`}
            </h1>
          </div>
        </div>
      </header>

      <main className="container pilha">
        {a.reagendado_para && (
          <div className="alerta alerta-info linha-entre">
            <span>Este horário foi trocado.</span>
            <Link className="btn btn-pequeno" to={`/a/${a.reagendado_para}`}>Ver novo horário</Link>
          </div>
        )}

        {novo && ativo && (
          <div className="alerta alerta-sucesso">
            Tudo certo, {primeiro}! Guarde este link: por ele você confirma, troca o horário ou cancela.
          </div>
        )}

        <div className="card pilha">
          <div className="linha-entre">
            <h2 style={{ margin: 0, fontSize: '1.8rem' }} className="num">{horaNoFuso(a.inicio, tz)}</h2>
            <BadgeStatus status={a.status} />
          </div>
          <div>
            <strong>{capitalizar(dataPorExtenso(data))}</strong>
            <div className="suave">até {horaNoFuso(a.fim, tz)} · com {a.profissional_nome}</div>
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

        {a.sinal && ativo && <Sinal a={a} />}

        {a.status === 'concluido' && (a.pode_avaliar || a.avaliacao) && (
          <Avaliar a={a} token={token} aoSalvar={() => consulta.refetch()} />
        )}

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
        {a.pode_reagendar && (
          <button className="btn btn-bloco" disabled={ocupado} onClick={() => setTrocando(true)}>
            🔁 Trocar horário
          </button>
        )}
        {a.pode_cancelar && (
          <button className="btn btn-perigo btn-bloco" disabled={ocupado} onClick={() => executar('cancelar_agendamento_publico')}>
            Cancelar agendamento
          </button>
        )}
        {ativo && !a.pode_cancelar && (
          <p className="suave" style={{ textAlign: 'center' }}>
            Troca e cancelamento pelo link só até {duracao(a.antecedencia_cancelamento_min)} antes.
            {a.barbearia.telefone && (
              <> Precisa mudar? <a href={linkWhatsapp(a.barbearia.telefone)} target="_blank" rel="noreferrer">Fale com a barbearia</a>.</>
            )}
          </p>
        )}

        <Link className="btn btn-fantasma btn-bloco" to={`/b/${a.barbearia.slug}`}>
          {ativo ? 'Agendar outro horário' : 'Fazer um novo agendamento'}
        </Link>
      </main>

      {trocando && (
        <TrocarHorario
          a={a}
          token={token}
          aoFechar={() => setTrocando(false)}
          aoTrocar={(novoToken) => {
            setTrocando(false);
            navegar(`/a/${novoToken}?novo=1`);
          }}
        />
      )}
    </div>
  );
}

/** Sinal via Pix: código copia e cola + QR, direto para a conta da barbearia */
function Sinal({ a }: { a: AgendamentoPublico }) {
  const s = a.sinal!;
  if (s.pago) {
    return <div className="alerta alerta-sucesso">Sinal de {moeda(s.valor_centavos)} recebido. ✓</div>;
  }
  if (!s.pix_chave) return null;
  const codigo = pixCopiaECola({
    chave: s.pix_chave,
    nome: s.pix_nome ?? a.barbearia.nome,
    cidade: s.pix_cidade ?? 'BRASIL',
    valorCentavos: s.valor_centavos,
    identificador: a.id.replace(/-/g, '').slice(0, 20),
  });
  const comprovante = `Oi! Paguei o sinal de ${moeda(s.valor_centavos)} do meu horário de ${dataPorExtenso(dataNoFuso(a.inicio, a.barbearia.timezone))} às ${horaNoFuso(a.inicio, a.barbearia.timezone)} (${a.cliente_nome}).`;

  return (
    <div className="card pilha sinal-pix">
      <div className="linha-entre">
        <strong>Sinal via Pix</strong>
        <strong className="num">{moeda(s.valor_centavos)}</strong>
      </div>
      <small className="suave">
        Para garantir o horário. O pagamento vai direto para a barbearia; o resto você paga no atendimento.
      </small>
      <div style={{ textAlign: 'center' }}><QrCode texto={codigo} tamanho={200} /></div>
      <div className="link-publico">
        <span className="cresce" style={{ fontFamily: 'monospace', fontSize: '0.75rem' }}>{codigo}</span>
      </div>
      <BotaoCopiar texto={codigo} rotulo="Copiar código Pix" />
      {a.barbearia.telefone && (
        <a className="btn btn-pequeno btn-fantasma" href={linkWhatsapp(a.barbearia.telefone, comprovante)} target="_blank" rel="noreferrer">
          Enviar comprovante no WhatsApp
        </a>
      )}
    </div>
  );
}

function Avaliar({ a, token, aoSalvar }: { a: AgendamentoPublico; token: string; aoSalvar: () => void }) {
  const [nota, setNota] = useState(a.avaliacao?.nota ?? 0);
  const [comentario, setComentario] = useState(a.avaliacao?.comentario ?? '');
  const [editando, setEditando] = useState(!a.avaliacao);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  if (!editando && a.avaliacao) {
    return (
      <div className="card pilha">
        <strong>Sua avaliação</strong>
        <span className="estrelas" aria-label={`Nota ${a.avaliacao.nota}`}>
          {'★'.repeat(a.avaliacao.nota)}<span className="estrelas-vazias">{'★'.repeat(5 - a.avaliacao.nota)}</span>
        </span>
        {a.avaliacao.comentario && <p style={{ margin: 0 }}>{a.avaliacao.comentario}</p>}
        {a.avaliacao.resposta && <p className="resposta-dono"><strong>{a.barbearia.nome}:</strong> {a.avaliacao.resposta}</p>}
        {a.pode_avaliar && <button className="btn btn-pequeno" onClick={() => setEditando(true)}>Editar</button>}
      </div>
    );
  }

  const enviar = async () => {
    if (nota < 1) return setErro('Toque nas estrelas para dar sua nota.');
    setEnviando(true);
    setErro(null);
    const { error } = await supabase.rpc('avaliar_agendamento_publico', {
      p_token: token, p_nota: nota, p_comentario: comentario.trim() || null,
    });
    setEnviando(false);
    if (error) return setErro(mensagemErro(error));
    setEditando(false);
    aoSalvar();
  };

  return (
    <div className="card pilha" style={{ textAlign: 'center' }}>
      <strong>Como foi seu atendimento com {a.profissional_nome}?</strong>
      <EscolherNota valor={nota} aoMudar={setNota} />
      <textarea
        value={comentario}
        onChange={(e) => setComentario(e.target.value)}
        maxLength={500}
        placeholder="Conte como foi (opcional)"
      />
      <Erro erro={erro} />
      <button className="btn btn-primario btn-bloco" disabled={enviando} onClick={enviar}>
        {enviando ? 'Enviando…' : 'Enviar avaliação'}
      </button>
    </div>
  );
}

function TrocarHorario({
  a, token, aoFechar, aoTrocar,
}: {
  a: AgendamentoPublico;
  token: string;
  aoFechar: () => void;
  aoTrocar: (novoToken: string) => void;
}) {
  const [horario, setHorario] = useState<HorarioLivre | null>(null);
  // null = qualquer profissional livre
  const [profissional, setProfissional] = useState<string | null>(a.profissional_id);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  // quem faz todos os serviços deste agendamento e atende com horário marcado
  const vitrine = useQuery({
    queryKey: ['vitrine', a.barbearia.slug],
    queryFn: async () =>
      ou(await supabase.rpc('barbearia_publica', { p_slug: a.barbearia.slug })) as BarbeariaPublica | null,
  });
  const aptos = (vitrine.data?.profissionais ?? []).filter(
    (p) => p.modo_atendimento !== 'fila' && a.servico_ids.every((s) => p.servicos.some((ps) => ps.servico_id === s)),
  );
  const nomeProf = (id: string | null | undefined) =>
    vitrine.data?.profissionais.find((p) => p.id === id)?.nome ?? a.profissional_nome;

  const escolherProfissional = (id: string | null) => {
    setProfissional(id);
    setHorario(null);
    setErro(null);
  };

  const confirmar = async () => {
    if (!horario) return;
    setEnviando(true);
    setErro(null);
    const { data, error } = await supabase.rpc('reagendar_agendamento_publico', {
      p_token: token, p_inicio: horario.inicio, p_profissional: profissional ?? horario.profissional_id,
    });
    setEnviando(false);
    if (error) {
      setHorario(null);
      return setErro(mensagemErro(error));
    }
    aoTrocar((data as { token: string }).token);
  };

  return (
    <Modal titulo="Trocar horário" aberto aoFechar={aoFechar}>
      <div className="pilha">
        <p className="suave" style={{ margin: 0 }}>
          Mesmos serviços. Seu horário atual só é liberado quando você confirmar o novo.
        </p>
        {aptos.length > 1 && (
          <div className="campo">
            <span>Com quem?</span>
            <div className="abas" style={{ flexWrap: 'wrap' }}>
              {aptos.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="aba aba-pessoa"
                  aria-pressed={profissional === p.id}
                  onClick={() => escolherProfissional(p.id)}
                >
                  <Avatar nome={p.nome} foto={p.foto_url} />
                  {p.nome}
                </button>
              ))}
              <button type="button" className="aba" aria-pressed={profissional === null} onClick={() => escolherProfissional(null)}>
                Qualquer um
              </button>
            </div>
          </div>
        )}
        <SeletorHorario
          key={profissional ?? 'qualquer'}
          slug={a.barbearia.slug}
          barbeariaId={undefined}
          servicos={a.servico_ids}
          profissional={profissional}
          janelaMaxDias={a.barbearia.janela_max_dias}
          tz={a.barbearia.timezone}
          valor={horario}
          aoEscolher={setHorario}
        />
        <Erro erro={erro} />
        <button className="btn btn-primario btn-bloco" disabled={!horario || enviando} onClick={confirmar}>
          {enviando
            ? 'Trocando…'
            : horario
              ? `Trocar para ${horaNoFuso(horario.inicio, a.barbearia.timezone)} com ${nomeProf(profissional ?? horario.profissional_id)}`
              : 'Escolha o novo horário'}
        </button>
      </div>
    </Modal>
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
