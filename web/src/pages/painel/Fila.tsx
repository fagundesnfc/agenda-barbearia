import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useBarbeariaAtual } from '../../contexts/BarbeariaContext';
import { mensagemErro, supabase, urlDoApp } from '../../lib/supabase';
import { useFila, useProfissionais, useProfissionalServicos, useServicos } from '../../lib/consultas';
import { useMudancasRealtime } from '../../lib/realtime';
import { formatarWhatsapp, linkWhatsapp, mascaraTelefone, moeda } from '../../lib/formato';
import { hojeNoFuso, horaNoFuso } from '../../lib/tz';
import { mensagemSuaVez, textoEspera } from '../../lib/fila';
import { ROTULO_MODO, type EntradaFila, type ModoAtendimento, type Profissional } from '../../lib/tipos';
import { BotaoCopiar, Campo, Carregando, Erro, Modal, QrCode, Vazio } from '../../components/ui';

const ROTULO_STATUS_FILA: Record<EntradaFila['status'], string> = {
  aguardando_sinal: 'Esperando o Pix',
  aguardando: 'Aguardando',
  chamado: 'Chamado',
  em_atendimento: 'Em atendimento',
  atendido: 'Atendido',
  saiu: 'Saiu',
};

/** Fila por ordem de chegada do dia (toda a equipe) */
export function Fila() {
  const { barbearia, ehDono, meuProfissionalId } = useBarbeariaAtual();
  const tz = barbearia.timezone;
  const hoje = hojeNoFuso(tz);
  const qc = useQueryClient();
  const fila = useFila(barbearia.id, hoje);
  const profs = useProfissionais(barbearia.id);
  const servicos = useServicos(barbearia.id);
  const [erro, setErro] = useState<string | null>(null);
  const [novo, setNovo] = useState(false);
  const [iniciando, setIniciando] = useState<EntradaFila | null>(null);
  const [mostrarQr, setMostrarQr] = useState(false);
  const [verEncerrados, setVerEncerrados] = useState(false);

  useMudancasRealtime('fila', barbearia.id, () => qc.invalidateQueries({ queryKey: ['fila', barbearia.id] }));

  const recarregar = () => qc.invalidateQueries({ queryKey: ['fila', barbearia.id] });
  const chamar = async (rpc: string, args: Record<string, unknown>) => {
    setErro(null);
    const { error } = await supabase.rpc(rpc, args);
    if (error) return setErro(mensagemErro(error));
    recarregar();
  };

  const lista = fila.data ?? [];
  const ativos = lista.filter((f) => f.status === 'aguardando' || f.status === 'chamado' || f.status === 'em_atendimento');
  const esperandoPix = lista.filter((f) => f.status === 'aguardando_sinal');
  const aguardando = lista.filter((f) => f.status === 'aguardando');
  const encerrados = lista.filter((f) => f.status === 'atendido' || f.status === 'saiu');
  const atendemFila = (profs.data ?? []).filter((p) => p.ativo && p.modo_atendimento !== 'agenda');
  const meuProf = (profs.data ?? []).find((p) => p.id === meuProfissionalId);
  const nomeProf = (id: string | null) => (profs.data ?? []).find((p) => p.id === id)?.nome;
  const nomesServicos = (ids: string[]) =>
    ids.map((id) => servicos.data?.find((s) => s.id === id)?.nome).filter(Boolean).join(' + ');
  const duracaoEspera = aguardando.reduce(
    (t, f) => t + (f.servico_ids.reduce((d, id) => d + (servicos.data?.find((s) => s.id === id)?.duracao_min ?? 0), 0) || 30),
    0,
  );
  const link = urlDoApp(`/b/${barbearia.slug}/fila`);

  // uma fila para cada barbeiro (a sua primeiro); entradas antigas sem barbeiro ficam à parte
  const idsGrupos = [
    ...atendemFila.map((p) => p.id),
    ...ativos.map((f) => f.profissional_id).filter((id): id is string => id != null),
  ].filter((id, i, a) => a.indexOf(id) === i)
    .sort((a, b) => (a === meuProfissionalId ? -1 : b === meuProfissionalId ? 1 : 0));
  const grupos = [
    ...idsGrupos.map((id) => ({ id, nome: `Fila do ${nomeProf(id) ?? 'barbeiro'}`, itens: ativos.filter((f) => f.profissional_id === id) })),
    { id: 'sem', nome: 'Sem barbeiro escolhido', itens: ativos.filter((f) => f.profissional_id == null) },
  ].filter((g) => g.itens.length > 0 || atendemFila.some((p) => p.id === g.id));

  return (
    <div className="pilha" style={{ maxWidth: 820 }}>
      <div className="linha-entre">
        <div>
          <h1 style={{ margin: 0 }}>Fila de hoje</h1>
          <small className="suave">
            {atendemFila.length === 0
              ? 'Fechada: ninguém está atendendo por ordem de chegada'
              : `${aguardando.length} aguardando · espera de ${textoEspera(Math.ceil(duracaoEspera / Math.max(atendemFila.length, 1)))}`}
          </small>
        </div>
        <button className="btn btn-primario" onClick={() => setNovo(true)}>+ Chegou alguém</button>
      </div>

      {meuProf && <MeuModo p={meuProf} aoMudar={() => qc.invalidateQueries({ queryKey: ['profissionais', barbearia.id] })} />}

      {ehDono && (
        <section className="card card-plano pilha">
          <div className="linha-entre">
            <strong>Quem atende por ordem de chegada</strong>
            <Link to="/painel/profissionais" className="btn btn-pequeno btn-fantasma">Mudar</Link>
          </div>
          <div className="linha">
            {(profs.data ?? []).filter((p) => p.ativo).map((p) => (
              <span key={p.id} className={`badge ${p.modo_atendimento === 'agenda' ? '' : 'badge-confirmado'}`}>
                {p.nome}: {ROTULO_MODO[p.modo_atendimento]}
              </span>
            ))}
          </div>
        </section>
      )}

      <section className="card card-plano pilha">
        <div className="linha-entre">
          <strong>Link da fila para os clientes</strong>
          <button className="btn btn-pequeno" onClick={() => setMostrarQr(true)}>QR Code</button>
        </div>
        <div className="link-publico">
          <span className="cresce">{link}</span>
          <BotaoCopiar texto={link} />
        </div>
      </section>

      <Erro erro={erro} />

      {esperandoPix.length > 0 && (
        <section className="card pilha sinal-pix">
          <div>
            <strong>Esperando o Pix do sinal ({esperandoPix.length})</strong>
            <br />
            <small className="suave">Entram na fila quando você confirma o Pix (a vaga conta a partir daí).</small>
          </div>
          <ul className="lista">
            {esperandoPix.map((f) => (
              <li key={f.id} className="item-lista" style={{ flexWrap: 'wrap', gap: 8 }}>
                <span className="cresce">
                  <strong>{f.nome}</strong> · {moeda(f.sinal_centavos)}
                  <br />
                  <small className="suave">
                    entrou {horaNoFuso(f.created_at, tz)}
                    {f.profissional_id ? ` · fila do ${nomeProf(f.profissional_id)}` : ''}
                    {f.servico_ids.length ? ` · ${nomesServicos(f.servico_ids)}` : ''}
                  </small>
                </span>
                <span className="linha">
                  <button className="btn btn-pequeno btn-primario" onClick={() => chamar('marcar_sinal_fila', { p_id: f.id, p_pago: true })}>
                    Recebi o Pix
                  </button>
                  <button
                    className="btn btn-pequeno"
                    onClick={() => window.confirm(`Colocar ${f.nome} na fila sem o sinal?`) && chamar('atualizar_fila', { p_id: f.id, p_status: 'aguardando' })}
                  >
                    Liberar sem sinal
                  </button>
                  <button
                    className="btn btn-pequeno btn-fantasma"
                    onClick={() => window.confirm(`Tirar ${f.nome}?`) && chamar('atualizar_fila', { p_id: f.id, p_status: 'saiu' })}
                  >
                    Tirar
                  </button>
                  {f.whatsapp && (
                    <a className="btn btn-pequeno btn-fantasma" href={linkWhatsapp(f.whatsapp)} target="_blank" rel="noreferrer">
                      💬 {formatarWhatsapp(f.whatsapp)}
                    </a>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {fila.isLoading ? (
        <Carregando />
      ) : fila.error ? (
        <Erro erro={fila.error} />
      ) : ativos.length === 0 ? (
        <Vazio>Ninguém na fila agora.</Vazio>
      ) : (
        grupos.map((g) => (
        <section key={g.id} className="pilha">
          <h2 style={{ margin: '8px 0 0' }}>
            {g.nome} <small className="suave">· {g.itens.filter((f) => f.status === 'aguardando').length} aguardando</small>
          </h2>
          {g.itens.length === 0 ? (
            <Vazio>Ninguém nesta fila.</Vazio>
          ) : (
        <ol className="lista-fila">
          {g.itens.map((f) => {
            const posicao = g.itens.filter((x) => x.status === 'aguardando').indexOf(f) + 1;
            return (
              <li key={f.id} className={`item-fila fila-${f.status}`}>
                <div className="item-fila-posicao">{f.status === 'aguardando' ? `${posicao}º` : f.status === 'chamado' ? '🔔' : '✂️'}</div>
                <div className="cresce" style={{ minWidth: 0 }}>
                  <div className="linha-entre">
                    <strong>{f.nome}</strong>
                    <span className={`badge ${f.status === 'aguardando' ? 'badge-agendado' : 'badge-confirmado'}`}>
                      {ROTULO_STATUS_FILA[f.status]}
                    </span>
                  </div>
                  <small className="suave">
                    chegou {horaNoFuso(f.created_at, tz)}
                    {f.origem === 'balcao' ? ' · balcão' : ' · pelo link'}
                    {f.servico_ids.length ? ` · ${nomesServicos(f.servico_ids)}` : ''}
                    {f.atendido_por && f.status !== 'aguardando' ? ` · com ${nomeProf(f.atendido_por)}` : ''}
                  </small>
                  {f.sinal_centavos > 0 && f.status !== 'em_atendimento' && (
                    <small className={f.sinal_pago_em ? 'valor-entrada' : 'valor-saida'} style={{ display: 'block' }}>
                      {f.sinal_pago_em ? `✓ sinal pago (${moeda(f.sinal_centavos)})` : `liberado sem sinal`}
                    </small>
                  )}
                  <div className="linha" style={{ marginTop: 8 }}>
                    {f.status === 'aguardando' && (
                      <button className="btn btn-pequeno" onClick={() => chamar('chamar_fila', { p_id: f.id, p_profissional: null })}>
                        🔔 Chamar
                      </button>
                    )}
                    {(f.status === 'aguardando' || f.status === 'chamado') && (
                      <button className="btn btn-pequeno btn-primario" onClick={() => setIniciando(f)}>Iniciar atendimento</button>
                    )}
                    {f.status === 'chamado' && (
                      <button className="btn btn-pequeno" onClick={() => chamar('atualizar_fila', { p_id: f.id, p_status: 'aguardando' })}>
                        Voltar pra fila
                      </button>
                    )}
                    {(f.status === 'aguardando' || f.status === 'chamado') && (
                      <button
                        className="btn btn-pequeno btn-fantasma"
                        onClick={() => window.confirm(`Tirar ${f.nome} da fila?`) && chamar('atualizar_fila', { p_id: f.id, p_status: 'saiu' })}
                      >
                        Não veio
                      </button>
                    )}
                    {f.whatsapp && f.status !== 'em_atendimento' && (
                      <a
                        className="btn btn-pequeno btn-fantasma"
                        href={linkWhatsapp(f.whatsapp, mensagemSuaVez(f.nome, barbearia.nome, nomeProf(f.atendido_por)))}
                        target="_blank"
                        rel="noreferrer"
                      >
                        💬 {formatarWhatsapp(f.whatsapp)}
                      </a>
                    )}
                    {f.status === 'em_atendimento' && (
                      <Link className="btn btn-pequeno" to="/painel/agenda">Fechar na agenda</Link>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
          )}
        </section>
        ))
      )}

      {encerrados.length > 0 && (
        <button className="btn btn-fantasma btn-pequeno" onClick={() => setVerEncerrados((v) => !v)}>
          {verEncerrados ? 'Esconder' : 'Ver'} atendidos e desistências ({encerrados.length})
        </button>
      )}
      {verEncerrados && (
        <div className="card">
          <ul className="lista">
            {encerrados.map((f) => (
              <li key={f.id} className="item-lista">
                <span>{f.nome} <small className="suave">· {horaNoFuso(f.created_at, tz)}</small></span>
                <span className="badge">{ROTULO_STATUS_FILA[f.status]}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <NovoNaFila aberto={novo} aoFechar={() => setNovo(false)} aoCriar={() => { setNovo(false); recarregar(); }} />
      {iniciando && (
        <IniciarAtendimento
          f={iniciando}
          aoFechar={() => setIniciando(null)}
          aoIniciar={() => {
            setIniciando(null);
            recarregar();
            qc.invalidateQueries({ queryKey: ['agenda', barbearia.id] });
          }}
        />
      )}
      <Modal titulo="QR Code da fila" aberto={mostrarQr} aoFechar={() => setMostrarQr(false)}>
        <div className="pilha" style={{ textAlign: 'center' }}>
          <p className="suave">Imprima e cole na porta ou no balcão. O cliente aponta a câmera e entra na fila.</p>
          <QrCode texto={link} tamanho={280} />
          <strong>{barbearia.nome}</strong>
          <small className="suave">Aponte a câmera para entrar na fila</small>
          <button className="btn" onClick={() => window.print()}>Imprimir</button>
        </div>
      </Modal>
    </div>
  );
}

/** O profissional logado escolhe como atende hoje */
function MeuModo({ p, aoMudar }: { p: Profissional; aoMudar: () => void }) {
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const mudar = async (modo: ModoAtendimento) => {
    setSalvando(true);
    setErro(null);
    const { error } = await supabase.rpc('definir_modo_atendimento', { p_profissional: p.id, p_modo: modo });
    setSalvando(false);
    if (error) return setErro(mensagemErro(error));
    aoMudar();
  };
  return (
    <section className="card pilha">
      <strong>Como você está atendendo?</strong>
      <div className="seletor-modo" role="radiogroup">
        {(['agenda', 'ambos', 'fila'] as ModoAtendimento[]).map((m) => (
          <button
            key={m}
            role="radio"
            aria-checked={p.modo_atendimento === m}
            className="aba"
            aria-pressed={p.modo_atendimento === m}
            disabled={salvando}
            onClick={() => mudar(m)}
          >
            {ROTULO_MODO[m]}
          </button>
        ))}
      </div>
      <small className="suave">
        {p.modo_atendimento === 'agenda' && 'Clientes só marcam horário com você pelo link.'}
        {p.modo_atendimento === 'ambos' && 'Você aparece no agendamento e também atende a fila.'}
        {p.modo_atendimento === 'fila' && 'Você sai do agendamento online e atende só por ordem de chegada.'}
      </small>
      <Erro erro={erro} />
    </section>
  );
}

function NovoNaFila({ aberto, aoFechar, aoCriar }: { aberto: boolean; aoFechar: () => void; aoCriar: () => void }) {
  const { barbearia, meuProfissionalId } = useBarbeariaAtual();
  const profs = useProfissionais(barbearia.id);
  const daFila = (profs.data ?? []).filter((p) => p.ativo && p.modo_atendimento !== 'agenda');
  const opcoes = daFila.length ? daFila : (profs.data ?? []).filter((p) => p.ativo);
  const [nome, setNome] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [escolhido, setProf] = useState('');
  const prof = escolhido || (opcoes.length === 1 ? opcoes[0].id : opcoes.some((p) => p.id === meuProfissionalId) ? meuProfissionalId ?? '' : '');
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const salvar = async () => {
    setSalvando(true);
    setErro(null);
    const { error } = await supabase.rpc('adicionar_fila_balcao', {
      p_barbearia: barbearia.id,
      p_nome: nome.trim(),
      p_whatsapp: whatsapp.trim() || null,
      p_servicos: [],
      p_profissional: prof || null,
    });
    setSalvando(false);
    if (error) return setErro(mensagemErro(error));
    setNome('');
    setWhatsapp('');
    setProf('');
    aoCriar();
  };

  return (
    <Modal titulo="Chegou alguém" aberto={aberto} aoFechar={aoFechar}>
      <div className="pilha">
        <Campo rotulo="Nome"><input value={nome} onChange={(e) => setNome(e.target.value)} autoFocus /></Campo>
        <Campo rotulo="WhatsApp (opcional)" dica="Com o número, o atendimento entra no histórico do cliente.">
          <input value={whatsapp} inputMode="tel" onChange={(e) => setWhatsapp(mascaraTelefone(e.target.value))} placeholder="(11) 98765-4321" />
        </Campo>
        <Campo rotulo="Fila de qual barbeiro?">
          <select value={prof} onChange={(e) => setProf(e.target.value)}>
            <option value="" disabled>Escolha</option>
            {opcoes.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
          </select>
        </Campo>
        <Erro erro={erro} />
        <button className="btn btn-primario btn-bloco" disabled={salvando || nome.trim().length < 2 || !prof} onClick={salvar}>
          Colocar na fila
        </button>
      </div>
    </Modal>
  );
}

/** Escolhe profissional e serviços e cria o atendimento de agora */
function IniciarAtendimento({ f, aoFechar, aoIniciar }: { f: EntradaFila; aoFechar: () => void; aoIniciar: () => void }) {
  const { barbearia, ehDono, meuProfissionalId } = useBarbeariaAtual();
  const profs = useProfissionais(barbearia.id);
  const servicos = useServicos(barbearia.id);
  const ps = useProfissionalServicos(barbearia.id);
  const [prof, setProf] = useState(f.atendido_por ?? (ehDono ? f.profissional_id : meuProfissionalId) ?? meuProfissionalId ?? '');
  const [escolhidos, setEscolhidos] = useState<string[]>(f.servico_ids);
  const [whatsapp, setWhatsapp] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const disponiveis = (profs.data ?? []).filter((p) => p.ativo && (ehDono || p.id === meuProfissionalId));
  const nomeDoProf = (profs.data ?? []).find((p) => p.id === prof)?.nome ?? 'Este profissional';
  const servicosDoProf = (servicos.data ?? []).filter(
    (s) => s.ativo && (ps.data ?? []).some((x) => x.profissional_id === prof && x.servico_id === s.id),
  );

  const iniciar = async () => {
    setSalvando(true);
    setErro(null);
    const { error } = await supabase.rpc('iniciar_atendimento_fila', {
      p_id: f.id,
      p_profissional: prof,
      p_servicos: escolhidos.filter((id) => servicosDoProf.some((s) => s.id === id)),
      p_whatsapp: whatsapp.trim() || null,
    });
    setSalvando(false);
    if (error) return setErro(mensagemErro(error));
    aoIniciar();
  };

  return (
    <Modal titulo="Iniciar atendimento" aberto aoFechar={aoFechar}>
      <div className="pilha">
        <div className="card card-plano">
          <small className="suave">Cliente</small>
          <strong style={{ display: 'block', fontSize: '1.1rem', textTransform: 'capitalize' }}>{f.nome}</strong>
        </div>
        <Campo rotulo="Profissional">
          <select value={prof ?? ''} onChange={(e) => setProf(e.target.value)}>
            <option value="" disabled>Escolha</option>
            {disponiveis.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
          </select>
        </Campo>
        <div className="campo">
          <span>Serviços</span>
          {prof && !ps.isLoading && servicosDoProf.length === 0 && (
            <div className="alerta alerta-aviso">
              {nomeDoProf} ainda não tem serviços ligados.{' '}
              {ehDono ? (
                <Link to={`/painel/profissionais/${prof}`}>Marque os serviços que ele faz</Link>
              ) : (
                'Peça ao dono para marcar os serviços que você faz.'
              )}
              {' '}e depois volte aqui.
            </div>
          )}
          {!prof && <small className="suave">Escolha o profissional para ver os serviços.</small>}
          <div className="abas" style={{ flexWrap: 'wrap' }}>
            {servicosDoProf.map((s) => (
              <button
                key={s.id}
                type="button"
                className="aba"
                aria-pressed={escolhidos.includes(s.id)}
                onClick={() => setEscolhidos((a) => (a.includes(s.id) ? a.filter((x) => x !== s.id) : [...a, s.id]))}
              >
                {s.nome}
              </button>
            ))}
          </div>
        </div>
        {!f.cliente_id && (
          <Campo rotulo="WhatsApp do cliente" dica="Precisamos do número para registrar o atendimento no histórico e no caixa.">
            <input value={whatsapp} inputMode="tel" onChange={(e) => setWhatsapp(mascaraTelefone(e.target.value))} placeholder="(11) 98765-4321" />
          </Campo>
        )}
        <Erro erro={erro} />
        <button
          className="btn btn-primario btn-bloco"
          disabled={salvando || !prof || escolhidos.filter((id) => servicosDoProf.some((s) => s.id === id)).length === 0}
          onClick={iniciar}
        >
          Começar agora
        </button>
        <small className="suave">O atendimento aparece na agenda. Ao terminar, feche por lá com o valor e a forma de pagamento.</small>
      </div>
    </Modal>
  );
}
