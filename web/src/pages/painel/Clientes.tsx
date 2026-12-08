import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useBarbeariaAtual } from '../../contexts/BarbeariaContext';
import { mensagemErro, ou, supabase, urlDoApp } from '../../lib/supabase';
import { useClientesResumo, usePlanos, usePlanosDoCliente, useProfissionais } from '../../lib/consultas';
import { VenderPlano } from './Planos';
import {
  formatarWhatsapp, linkWhatsapp, mascaraTelefone, moeda, normalizarWhatsapp,
} from '../../lib/formato';
import { aniversarianteDoMes, diaMes, diasAteAniversario, diasEntre } from '../../lib/financeiro';
import { dataNoFuso, hojeNoFuso, horaNoFuso } from '../../lib/tz';
import { ROTULO_FORMA, type ClienteResumo, type ItemHistorico } from '../../lib/tipos';
import { BadgeStatus, Campo, Carregando, Erro, Modal, Vazio } from '../../components/ui';

type Filtro = 'todos' | 'sumidos' | 'aniversario' | 'novos';

const ROTULO_FILTRO: Record<Filtro, string> = {
  todos: 'Todos',
  sumidos: 'Sumidos',
  aniversario: 'Aniversariantes',
  novos: 'Novos',
};

export function Clientes() {
  const { barbearia, ehDono } = useBarbeariaAtual();
  const tz = barbearia.timezone;
  const hoje = hojeNoFuso(tz);
  const clientes = useClientesResumo(barbearia.id);

  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState<Filtro>('todos');
  const [diasSumido, setDiasSumido] = useState(45);
  const [aberto, setAberto] = useState<ClienteResumo | null>(null);
  const [novo, setNovo] = useState(false);

  // dias desde a última visita (null = nunca veio)
  const diasSemVir = (c: ClienteResumo) => (c.ultima_visita ? diasEntre(dataNoFuso(c.ultima_visita, tz), hoje) : null);
  const ehSumido = (c: ClienteResumo) => {
    const d = diasSemVir(c);
    return d != null && d >= diasSumido && !c.proximo_agendamento;
  };
  const ehNovo = (c: ClienteResumo) =>
    Boolean(c.primeira_visita) && diasEntre(dataNoFuso(c.primeira_visita!, tz), hoje) <= 30;

  const todos = clientes.data ?? [];
  const contagem: Record<Filtro, number> = {
    todos: todos.length,
    sumidos: todos.filter(ehSumido).length,
    aniversario: todos.filter((c) => aniversarianteDoMes(c.data_nascimento, hoje)).length,
    novos: todos.filter(ehNovo).length,
  };

  const lista = (() => {
    const termo = busca.trim().toLowerCase();
    const digitos = busca.replace(/\D/g, '');
    let l = todos.filter((c) =>
      !termo
      || c.nome.toLowerCase().includes(termo)
      || (digitos.length >= 3 && c.whatsapp.replace(/\D/g, '').includes(digitos)));
    if (filtro === 'sumidos') l = l.filter(ehSumido).sort((a, b) => (diasSemVir(b) ?? 0) - (diasSemVir(a) ?? 0));
    if (filtro === 'aniversario') {
      l = l.filter((c) => aniversarianteDoMes(c.data_nascimento, hoje))
        .sort((a, b) => a.data_nascimento!.slice(8).localeCompare(b.data_nascimento!.slice(8)));
    }
    if (filtro === 'novos') l = l.filter(ehNovo);
    return l;
  })();

  const visitas = todos.reduce((t, c) => t + c.visitas, 0);
  const faturado = todos.reduce((t, c) => t + c.total_gasto_centavos, 0);

  return (
    <div className="pilha" style={{ maxWidth: 820 }}>
      <div className="linha-entre">
        <h1 style={{ margin: 0 }}>Clientes</h1>
        {ehDono && <button className="btn btn-primario" onClick={() => setNovo(true)}>+ Novo</button>}
      </div>

      {todos.length > 0 && (
        <div className="numeros">
          <div className="numero"><small>Clientes</small><strong>{todos.length}</strong></div>
          <div className="numero"><small>Atendimentos</small><strong>{visitas}</strong></div>
          <div className="numero"><small>Ticket médio</small><strong>{moeda(visitas ? Math.round(faturado / visitas) : 0)}</strong></div>
          <div className="numero"><small>Sumidos ({diasSumido}+ dias)</small><strong>{contagem.sumidos}</strong></div>
        </div>
      )}

      <input
        type="search"
        placeholder="Buscar por nome ou WhatsApp"
        value={busca}
        onChange={(e) => setBusca(e.target.value)}
        aria-label="Buscar cliente"
      />

      <div className="abas" role="group" aria-label="Filtro">
        {(Object.keys(ROTULO_FILTRO) as Filtro[]).map((f) => (
          <button key={f} className="aba" aria-pressed={filtro === f} onClick={() => setFiltro(f)}>
            {ROTULO_FILTRO[f]} <span className="suave">{contagem[f]}</span>
          </button>
        ))}
      </div>

      {filtro === 'sumidos' && (
        <div className="linha">
          <small className="suave">Sem voltar há pelo menos</small>
          <select value={diasSumido} onChange={(e) => setDiasSumido(Number(e.target.value))} style={{ width: 'auto', minHeight: 36 }}>
            {[30, 45, 60, 90].map((d) => <option key={d} value={d}>{d} dias</option>)}
          </select>
          <small className="suave">e sem horário marcado. Chame no WhatsApp para voltarem.</small>
        </div>
      )}

      {clientes.isLoading ? (
        <Carregando />
      ) : clientes.error ? (
        <Erro erro={clientes.error} />
      ) : lista.length === 0 ? (
        <Vazio>
          {todos.length === 0
            ? 'Nenhum cliente ainda. Eles aparecem aqui quando agendam pelo seu link.'
            : 'Nenhum cliente neste filtro.'}
        </Vazio>
      ) : (
        <div className="card">
          <ul className="lista">
            {lista.map((c) => {
              const dias = diasSemVir(c);
              return (
                <li key={c.id}>
                  <button className="item-lista botao-linha" onClick={() => setAberto(c)}>
                    <span className="cresce">
                      <strong>{c.nome}</strong>
                      {aniversarianteDoMes(c.data_nascimento, hoje) && (
                        <span className="badge badge-confirmado" style={{ marginLeft: 6 }}>🎂 {diaMes(c.data_nascimento!)}</span>
                      )}
                      {ehSumido(c) && <span className="badge badge-faltou" style={{ marginLeft: 6 }}>sumido</span>}
                      <br />
                      <small className="suave">
                        {c.visitas} visita{c.visitas === 1 ? '' : 's'}
                        {c.proximo_agendamento
                          ? ` · próximo: ${diaMes(dataNoFuso(c.proximo_agendamento, tz))}`
                          : dias != null
                            ? ` · última há ${dias} dia${dias === 1 ? '' : 's'}`
                            : ' · ainda não veio'}
                      </small>
                    </span>
                    <strong className="num">{moeda(c.total_gasto_centavos)}</strong>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <DetalheCliente
        cliente={aberto}
        sumido={aberto ? ehSumido(aberto) : false}
        aoFechar={() => setAberto(null)}
      />
      <NovoCliente aberto={novo} aoFechar={() => setNovo(false)} />
    </div>
  );
}

// -----------------------------------------------------------------------------
// Ficha do cliente
// -----------------------------------------------------------------------------
function DetalheCliente({
  cliente, sumido, aoFechar,
}: {
  cliente: ClienteResumo | null;
  sumido: boolean;
  aoFechar: () => void;
}) {
  const { barbearia, ehDono } = useBarbeariaAtual();
  const tz = barbearia.timezone;
  const hoje = hojeNoFuso(tz);
  const profs = useProfissionais(barbearia.id);
  const planosCliente = usePlanosDoCliente(barbearia.id, cliente?.id);
  const planos = usePlanos(barbearia.id);
  const [vendendo, setVendendo] = useState(false);
  const historico = useQuery({
    queryKey: ['historico_cliente', cliente?.id],
    enabled: Boolean(cliente),
    queryFn: async () =>
      ou(await supabase.rpc('historico_cliente', { p_cliente: cliente!.id })) as ItemHistorico[],
  });

  if (!cliente) return null;
  const c = cliente;
  const primeiroNome = c.nome.split(' ')[0];
  const linkAgendar = urlDoApp(`/b/${barbearia.slug}`);
  const aniversario = c.data_nascimento ? diasAteAniversario(c.data_nascimento, hoje) : null;

  let mensagem: string | undefined;
  if (!c.optout_marketing) {
    if (aniversario != null && aniversario <= 7) {
      mensagem = `Feliz aniversário, ${primeiroNome}! 🎉 A ${barbearia.nome} deseja tudo de bom. Que tal comemorar de visual novo? Agende aqui: ${linkAgendar}`;
    } else if (sumido) {
      mensagem = `Olá, ${primeiroNome}! Sentimos sua falta aqui na ${barbearia.nome}. Bora dar aquele trato no visual? Agende pelo link: ${linkAgendar}`;
    }
  }

  return (
    <Modal titulo={c.nome} aberto={Boolean(cliente)} aoFechar={aoFechar}>
      <div className="pilha">
        <div className="numeros">
          <div className="numero"><small>Visitas</small><strong>{c.visitas}</strong></div>
          <div className="numero"><small>Total gasto</small><strong>{moeda(c.total_gasto_centavos)}</strong></div>
          <div className="numero">
            <small>Ticket médio</small>
            <strong>{moeda(c.visitas ? Math.round(c.total_gasto_centavos / c.visitas) : 0)}</strong>
          </div>
          <div className="numero"><small>Faltas</small><strong>{c.faltas}</strong></div>
        </div>

        <div className="linha">
          <a className="btn btn-pequeno" href={linkWhatsapp(c.whatsapp, mensagem)} target="_blank" rel="noreferrer">
            💬 {formatarWhatsapp(c.whatsapp)}
          </a>
          {mensagem && (
            <small className="suave">
              {aniversario != null && aniversario <= 7 ? 'Mensagem de aniversário pronta' : 'Mensagem de “sentimos sua falta” pronta'}
            </small>
          )}
        </div>
        {aniversario != null && (
          <small className="suave">
            🎂 Aniversário {diaMes(c.data_nascimento!)}
            {aniversario === 0 ? ' · é hoje!' : ` · daqui a ${aniversario} dia${aniversario === 1 ? '' : 's'}`}
          </small>
        )}

        {ehDono ? (
          <FormCliente key={c.id} cliente={c} aoSalvar={aoFechar} />
        ) : (
          c.observacoes && <div className="alerta alerta-info">{c.observacoes}</div>
        )}

        {((planosCliente.data ?? []).length > 0 || (planos.data ?? []).some((p) => p.ativo)) && (
          <>
            <div className="linha-entre">
              <h3 style={{ margin: 0 }}>Planos</h3>
              {(planos.data ?? []).some((p) => p.ativo) && (
                <button className="btn btn-pequeno" onClick={() => setVendendo(true)}>Vender plano</button>
              )}
            </div>
            {(planosCliente.data ?? []).filter((p) => p.status === 'ativo').slice(0, 4).map((p) => (
              <div key={p.id} className="linha-entre card card-plano" style={{ padding: 10 }}>
                <span>
                  <strong>{p.nome}</strong>
                  <br />
                  <small className="suave">
                    {p.usos_total == null ? `${p.usos_feitos} uso(s)` : `${p.usos_total - p.usos_feitos} de ${p.usos_total} restantes`}
                    {' · '}
                    {p.fim < hoje ? 'vencido' : `até ${p.fim.split('-').reverse().slice(0, 2).join('/')}`}
                  </small>
                </span>
                {ehDono && (
                  <button
                    className="btn btn-pequeno btn-fantasma"
                    onClick={async () => {
                      if (!window.confirm(`Cancelar o plano "${p.nome}"? Se ainda não foi usado, a entrada sai do caixa.`)) return;
                      const { error } = await supabase.rpc('cancelar_plano_cliente', { p_cliente_plano: p.id });
                      if (error) return window.alert(mensagemErro(error));
                      planosCliente.refetch();
                    }}
                  >
                    Cancelar
                  </button>
                )}
              </div>
            ))}
            {vendendo && (
              <VenderPlano clienteId={c.id} aoFechar={() => { setVendendo(false); planosCliente.refetch(); }} />
            )}
          </>
        )}

        <h3 style={{ marginBottom: 0 }}>Histórico</h3>
        {historico.isLoading ? (
          <Carregando />
        ) : historico.error ? (
          <Erro erro={historico.error} />
        ) : (historico.data ?? []).length === 0 ? (
          <small className="suave">Nenhum atendimento ainda.</small>
        ) : (
          <ul className="lista">
            {historico.data!.map((h) => (
              <li key={h.id} className="item-lista">
                <span className="cresce">
                  <strong className="num">{diaMes(dataNoFuso(h.inicio, tz))}</strong>{' '}
                  <small className="suave">{horaNoFuso(h.inicio, tz)}</small> · {h.servicos}
                  <br />
                  <small className="suave">
                    {profs.data?.find((p) => p.id === h.profissional_id)?.nome ?? ''}
                    {h.forma_pagamento ? ` · ${ROTULO_FORMA[h.forma_pagamento]}` : ''}
                  </small>
                </span>
                <span style={{ textAlign: 'right' }}>
                  <BadgeStatus status={h.status} />
                  <br />
                  <small className="num">{moeda(h.valor_centavos)}</small>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}

function FormCliente({ cliente, aoSalvar }: { cliente: ClienteResumo; aoSalvar: () => void }) {
  const qc = useQueryClient();
  const [nome, setNome] = useState(cliente.nome);
  const [whats, setWhats] = useState(formatarWhatsapp(cliente.whatsapp));
  const [email, setEmail] = useState(cliente.email ?? '');
  const [nascimento, setNascimento] = useState(cliente.data_nascimento ?? '');
  const [obs, setObs] = useState(cliente.observacoes ?? '');
  const [optout, setOptout] = useState(cliente.optout_marketing);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const salvar = async (e: FormEvent) => {
    e.preventDefault();
    const whatsapp = normalizarWhatsapp(whats);
    if (!whatsapp) return setErro('WhatsApp inválido. Informe DDD + número.');
    setSalvando(true);
    setErro(null);
    const { error } = await supabase
      .from('clientes')
      .update({
        nome: nome.trim(),
        whatsapp,
        email: email.trim() || null,
        data_nascimento: nascimento || null,
        observacoes: obs.trim() || null,
        optout_marketing: optout,
      })
      .eq('id', cliente.id);
    setSalvando(false);
    if (error) return setErro(mensagemErro(error));
    qc.invalidateQueries({ queryKey: ['clientes_resumo'] });
    aoSalvar();
  };

  return (
    <form className="pilha" onSubmit={salvar}>
      <div className="grade-2">
        <Campo rotulo="Nome"><input required minLength={2} value={nome} onChange={(e) => setNome(e.target.value)} /></Campo>
        <Campo rotulo="WhatsApp">
          <input required inputMode="tel" value={whats} onChange={(e) => setWhats(mascaraTelefone(e.target.value))} />
        </Campo>
        <Campo rotulo="Data de nascimento">
          <input type="date" value={nascimento} onChange={(e) => setNascimento(e.target.value)} />
        </Campo>
        <Campo rotulo="E-mail (opcional)">
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Campo>
      </div>
      <Campo rotulo="Observações" dica="Preferências do cliente: tipo de corte, máquina, assuntos…">
        <textarea value={obs} onChange={(e) => setObs(e.target.value)} />
      </Campo>
      <label className="check">
        <input type="checkbox" checked={optout} onChange={(e) => setOptout(e.target.checked)} />
        Não quer receber mensagens de promoção
      </label>
      <Erro erro={erro} />
      <button className="btn btn-primario" disabled={salvando}>Salvar cliente</button>
    </form>
  );
}

// -----------------------------------------------------------------------------
// Cadastro manual
// -----------------------------------------------------------------------------
function NovoCliente({ aberto, aoFechar }: { aberto: boolean; aoFechar: () => void }) {
  const { barbearia } = useBarbeariaAtual();
  const qc = useQueryClient();
  const [nome, setNome] = useState('');
  const [whats, setWhats] = useState('');
  const [nascimento, setNascimento] = useState('');
  const [obs, setObs] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const fechar = () => {
    setNome('');
    setWhats('');
    setNascimento('');
    setObs('');
    setErro(null);
    aoFechar();
  };

  const salvar = async (e: FormEvent) => {
    e.preventDefault();
    const whatsapp = normalizarWhatsapp(whats);
    if (!whatsapp) return setErro('WhatsApp inválido. Informe DDD + número.');
    setSalvando(true);
    setErro(null);
    const { error } = await supabase.from('clientes').insert({
      barbearia_id: barbearia.id,
      nome: nome.trim(),
      whatsapp,
      data_nascimento: nascimento || null,
      observacoes: obs.trim() || null,
    });
    setSalvando(false);
    if (error) {
      return setErro(error.code === '23505' ? 'Já existe um cliente com esse WhatsApp.' : mensagemErro(error));
    }
    qc.invalidateQueries({ queryKey: ['clientes_resumo'] });
    fechar();
  };

  return (
    <Modal titulo="Novo cliente" aberto={aberto} aoFechar={fechar}>
      <form className="pilha" onSubmit={salvar}>
        <Campo rotulo="Nome"><input required minLength={2} value={nome} onChange={(e) => setNome(e.target.value)} /></Campo>
        <Campo rotulo="WhatsApp">
          <input required inputMode="tel" value={whats} onChange={(e) => setWhats(mascaraTelefone(e.target.value))} placeholder="(11) 98765-4321" />
        </Campo>
        <Campo rotulo="Data de nascimento (opcional)">
          <input type="date" value={nascimento} onChange={(e) => setNascimento(e.target.value)} />
        </Campo>
        <Campo rotulo="Observações (opcional)">
          <textarea value={obs} onChange={(e) => setObs(e.target.value)} />
        </Campo>
        <Erro erro={erro} />
        <button className="btn btn-primario btn-bloco" disabled={salvando}>Cadastrar</button>
      </form>
    </Modal>
  );
}
