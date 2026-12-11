import { useMemo, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useBarbeariaAtual } from '../../contexts/BarbeariaContext';
import { ou, supabase, urlDoApp } from '../../lib/supabase';
import {
  useClientesResumo, useFila, useLancamentos, usePlanosVendidos, useProfissionais,
} from '../../lib/consultas';
import { useMudancasRealtime } from '../../lib/realtime';
import { linkWhatsapp, moeda } from '../../lib/formato';
import { diasAteAniversario, diasEntre, limitesDoMes, nomeDoMes, somarMeses } from '../../lib/financeiro';
import { dataCurta, dataNoFuso, hojeNoFuso, horaNoFuso, somarDias } from '../../lib/tz';
import type { ClienteResumo, ItemAgenda } from '../../lib/tipos';
import { BadgeStatus, Carregando, Erro } from '../../components/ui';
import { SoDono } from './PainelLayout';

/** Tela de início do dono: o dia, o mês, os próximos da cadeira e quem chamar de volta. */
export function Dashboard() {
  return <SoDono><Painel /></SoDono>;
}

/** dias sem vir para contar como "sumido" (o mesmo padrão da tela Clientes) */
const DIAS_SUMIDO = 45;
/** quem veio pelo menos estas vezes e voltou nos últimos 45 dias conta como cliente fiel */
const VISITAS_FIEL = 3;

const valorAtendido = (a: ItemAgenda) => a.valor_cobrado_centavos ?? a.valor_total_centavos;
const primeiroNome = (nome: string | null) => (nome ?? 'Cliente').split(' ')[0];

function Painel() {
  const { barbearia } = useBarbeariaAtual();
  const tz = barbearia.timezone;
  const qc = useQueryClient();
  const hoje = hojeNoFuso(tz);
  const [inicioMes, fimMes] = limitesDoMes(hoje);
  const [inicioMesPassado, fimMesPassado] = limitesDoMes(somarMeses(hoje, -1));

  const mes = useQuery({
    queryKey: ['agenda', barbearia.id, 'mes', inicioMes],
    queryFn: async () =>
      ou(await supabase.rpc('agenda_periodo', { p_barbearia: barbearia.id, p_de: inicioMes, p_ate: fimMes })) as ItemAgenda[],
  });
  const proximos = useQuery({
    queryKey: ['agenda', barbearia.id, 'proximos', hoje],
    queryFn: async () =>
      ou(await supabase.rpc('agenda_periodo', { p_barbearia: barbearia.id, p_de: hoje, p_ate: somarDias(hoje, 14) })) as ItemAgenda[],
  });
  const caixaMes = useLancamentos(barbearia.id, inicioMes, fimMes);
  const caixaMesPassado = useLancamentos(barbearia.id, inicioMesPassado, fimMesPassado);
  const fila = useFila(barbearia.id, hoje);
  const planos = usePlanosVendidos(barbearia.id);
  const clientes = useClientesResumo(barbearia.id);
  const profs = useProfissionais(barbearia.id);

  useMudancasRealtime('agendamentos', barbearia.id, () => {
    qc.invalidateQueries({ queryKey: ['agenda', barbearia.id] });
    qc.invalidateQueries({ queryKey: ['lancamentos', barbearia.id] });
  });

  const nomeProf = (id: string | null) => profs.data?.find((p) => p.id === id)?.nome ?? '';

  // ---------- hoje ----------
  const doMes = mes.data ?? [];
  const deHoje = doMes.filter((a) => dataNoFuso(a.inicio, tz) === hoje && a.status !== 'cancelado');
  const entradasMes = (caixaMes.data ?? []).filter((l) => l.tipo === 'entrada');
  const caixaHoje = entradasMes.filter((l) => l.data === hoje).reduce((t, l) => t + l.valor_centavos, 0);
  const naFila = (fila.data ?? []).filter((f) => f.status === 'aguardando' || f.status === 'chamado').length;

  // ---------- receita do mês ----------
  const receita = useMemo(() => {
    const soma = (lista: ItemAgenda[], valor: (a: ItemAgenda) => number) => lista.reduce((t, a) => t + valor(a), 0);
    const aConfirmar = doMes.filter((a) => a.status === 'agendado');
    const confirmados = doMes.filter((a) => a.status === 'confirmado');
    const atendidos = doMes.filter((a) => a.status === 'concluido');
    const planosVendidos = entradasMes.filter((l) => l.origem === 'plano');
    const valores = {
      aConfirmar: soma(aConfirmar, (a) => a.valor_total_centavos),
      confirmados: soma(confirmados, (a) => a.valor_total_centavos),
      atendidos: soma(atendidos, valorAtendido),
      planos: planosVendidos.reduce((t, l) => t + l.valor_centavos, 0),
    };
    return {
      linhas: [
        { rotulo: 'A confirmar', qtd: aConfirmar.length, unidade: 'agendamento', valor: valores.aConfirmar, cor: 'aviso' },
        { rotulo: 'Confirmados', qtd: confirmados.length, unidade: 'agendamento', valor: valores.confirmados, cor: 'info' },
        { rotulo: 'Atendidos', qtd: atendidos.length, unidade: 'atendimento', valor: valores.atendidos, cor: 'sucesso' },
        { rotulo: 'Planos vendidos', qtd: planosVendidos.length, unidade: 'plano', valor: valores.planos, cor: 'primaria' },
      ],
      jaEntrou: valores.atendidos + valores.planos,
      total: valores.aConfirmar + valores.confirmados + valores.atendidos + valores.planos,
      atendidos,
    };
  }, [doMes, entradasMes]);

  const entrouMesPassado = (caixaMesPassado.data ?? [])
    .filter((l) => l.tipo === 'entrada')
    .reduce((t, l) => t + l.valor_centavos, 0);

  // ---------- planos dos clientes ----------
  const planosAtivos = (planos.data ?? []).filter((p) => p.fim >= hoje);
  const vencendo = planosAtivos.filter((p) => diasEntre(hoje, p.fim) <= 7);

  // ---------- clientes ----------
  const todos = clientes.data ?? [];
  const diasSemVir = (c: ClienteResumo) => (c.ultima_visita ? diasEntre(dataNoFuso(c.ultima_visita, tz), hoje) : null);
  const fieis = todos.filter((c) => c.visitas >= VISITAS_FIEL && (diasSemVir(c) ?? 999) <= DIAS_SUMIDO);
  const novos = todos.filter((c) => c.primeira_visita && diasEntre(dataNoFuso(c.primeira_visita, tz), hoje) <= 30);
  const sumidos = todos
    .filter((c) => (diasSemVir(c) ?? 0) >= DIAS_SUMIDO && !c.proximo_agendamento && !c.optout_marketing)
    .sort((a, b) => (diasSemVir(a) ?? 0) - (diasSemVir(b) ?? 0));
  const aniversariantes = todos
    .filter((c) => c.data_nascimento && diasAteAniversario(c.data_nascimento, hoje) <= 7 && !c.optout_marketing)
    .sort((a, b) => diasAteAniversario(a.data_nascimento!, hoje) - diasAteAniversario(b.data_nascimento!, hoje));

  // ---------- próximos da cadeira ----------
  const agora = new Date().toISOString();
  const lista = (proximos.data ?? [])
    .filter((a) => (a.status === 'agendado' || a.status === 'confirmado') && a.fim >= agora)
    .sort((a, b) => a.inicio.localeCompare(b.inicio))
    .slice(0, 6);

  // ---------- ranking (só com mais de um barbeiro ativo) ----------
  const ativos = (profs.data ?? []).filter((p) => p.ativo);
  const ranking = ativos
    .map((p) => {
      const deles = receita.atendidos.filter((a) => a.profissional_id === p.id);
      const faturado = deles.reduce((t, a) => t + valorAtendido(a), 0);
      return { id: p.id, nome: p.nome, atendimentos: deles.length, faturado, ticket: deles.length ? Math.round(faturado / deles.length) : 0 };
    })
    .sort((a, b) => b.faturado - a.faturado || b.atendimentos - a.atendimentos);
  const maiorFaturado = Math.max(1, ...ranking.map((r) => r.faturado));

  const linkAgendar = urlDoApp(`/b/${barbearia.slug}`);
  const erro = mes.error ?? caixaMes.error ?? clientes.error;

  if (mes.isLoading || caixaMes.isLoading) return <Carregando />;

  return (
    <div className="pilha dash">
      <div className="linha-entre">
        <div>
          <h1 style={{ margin: 0 }}>Início</h1>
          <small className="suave">{saudacao()}! Este é o resumo da {barbearia.nome}.</small>
        </div>
        <Link className="btn btn-primario" to="/painel/agenda?novo=1">+ Agendar</Link>
      </div>

      <Erro erro={erro} />

      {/* hoje */}
      <div className="dash-hoje">
        <Link to="/painel/agenda" className="dash-hoje-item">
          <small>Na agenda hoje</small>
          <strong>{deHoje.length}</strong>
          <span>{deHoje.filter((a) => a.status === 'concluido').length} já atendido{deHoje.filter((a) => a.status === 'concluido').length === 1 ? '' : 's'}</span>
        </Link>
        <Link to="/painel/financeiro" className="dash-hoje-item">
          <small>Caixa de hoje</small>
          <strong>{moeda(caixaHoje)}</strong>
          <span>entradas registradas</span>
        </Link>
        <Link to="/painel/fila" className="dash-hoje-item">
          <small>Fila agora</small>
          <strong>{naFila}</strong>
          <span>{naFila === 1 ? 'pessoa esperando' : 'pessoas esperando'}</span>
        </Link>
      </div>

      <div className="dash-grade">
        {/* receita do mês */}
        <Cartao icone="💰" titulo="Receita do mês" sub={nomeDoMes(hoje)}>
          <ul className="dash-receita">
            {receita.linhas.map((l) => (
              <li key={l.rotulo}>
                <span>
                  <small className="suave">{l.rotulo}</small>
                  <strong>{l.qtd} {l.unidade}{l.qtd === 1 ? '' : 's'}</strong>
                </span>
                <strong className={`num dash-cor-${l.cor}`}>{moeda(l.valor)}</strong>
              </li>
            ))}
          </ul>
          <div className="dash-total">
            <span>
              <strong>Previsto no mês</strong>
              <small className="suave">já entrou {moeda(receita.jaEntrou)}</small>
            </span>
            <strong className="num">{moeda(receita.total)}</strong>
          </div>
          {entrouMesPassado > 0 && (
            <small className="suave">Mês passado entrou {moeda(entrouMesPassado)} no caixa.</small>
          )}
          <Link className="btn btn-fantasma btn-bloco" to="/painel/relatorios">Ver relatórios completos</Link>
        </Cartao>

        {/* planos + clientes */}
        <div className="pilha dash-coluna">
          <Cartao icone="🎟️" titulo="Planos dos clientes" sub="Pacotes e assinaturas" destaque>
            <div className="dash-grande">
              <strong>{planosAtivos.length}</strong>
              <span>plano{planosAtivos.length === 1 ? '' : 's'} ativo{planosAtivos.length === 1 ? '' : 's'}</span>
            </div>
            {vencendo.length > 0 ? (
              <ul className="dash-mini">
                {vencendo.slice(0, 3).map((p) => (
                  <li key={p.id}>
                    <span className="cresce">
                      <strong>{p.cliente_nome}</strong>
                      <small className="suave">{p.nome} · vence {dataCurta(p.fim)}</small>
                    </span>
                    <a
                      className="btn btn-pequeno"
                      target="_blank"
                      rel="noreferrer"
                      href={linkWhatsapp(p.cliente_whatsapp, `Oi, ${primeiroNome(p.cliente_nome)}! Seu plano "${p.nome}" vence em ${dataCurta(p.fim)}. Quer renovar? 💈`)}
                    >
                      Renovar
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <small className="suave">Nenhum plano vencendo nos próximos 7 dias.</small>
            )}
            <Link className="btn btn-primario btn-bloco" to="/painel/planos">+ Vender plano</Link>
          </Cartao>

          <Cartao icone="🙋" titulo="Clientes" sub="Quem corta com você">
            <div className="numeros dash-numeros">
              <div className="numero"><small>Total</small><strong>{todos.length}</strong></div>
              <div className="numero"><small>Fiéis</small><strong>{fieis.length}</strong></div>
              <div className="numero"><small>Novos (30 dias)</small><strong>{novos.length}</strong></div>
            </div>
            <small className="suave">Fiel: veio {VISITAS_FIEL} vezes ou mais e voltou nos últimos {DIAS_SUMIDO} dias.</small>
          </Cartao>
        </div>

        {/* próximos agendamentos */}
        <Cartao icone="📅" titulo="Próximos da cadeira" sub="Agendamentos dos próximos dias">
          {proximos.isLoading ? (
            <Carregando />
          ) : lista.length === 0 ? (
            <div className="pilha">
              <small className="suave">Nenhum horário marcado. Divulgue seu link para os clientes agendarem.</small>
            </div>
          ) : (
            <ul className="dash-proximos">
              {lista.map((a) => {
                const dia = dataNoFuso(a.inicio, tz);
                return (
                  <li key={a.id}>
                    <div className="linha-entre">
                      <strong>{a.cliente_nome ?? 'Cliente'}</strong>
                      <span className="dash-preco num">{moeda(a.valor_total_centavos)}</span>
                    </div>
                    <small className="suave">{a.servicos ?? 'Serviço'}{nomeProf(a.profissional_id) ? ` · ${nomeProf(a.profissional_id)}` : ''}</small>
                    <div className="linha dash-quando">
                      <strong className="num">
                        {dia === hoje ? 'Hoje' : dia === somarDias(hoje, 1) ? 'Amanhã' : dataCurta(dia)} · {horaNoFuso(a.inicio, tz)}
                      </strong>
                      <BadgeStatus status={a.status} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <Link className="btn btn-fantasma btn-bloco" to="/painel/agenda">Ver agenda completa</Link>
        </Cartao>
      </div>

      <div className="dash-grade dash-grade-2">
        {/* ranking: só faz sentido com mais de um barbeiro */}
        {ativos.length > 1 && (
          <Cartao icone="🏆" titulo="Ranking dos barbeiros" sub={`Atendimentos de ${nomeDoMes(hoje).toLowerCase()} · só você vê`}>
            <ol className="dash-ranking">
              {ranking.map((r, i) => (
                <li key={r.id}>
                  <span className="dash-posicao">{i < 3 && r.faturado > 0 ? ['🥇', '🥈', '🥉'][i] : `${i + 1}º`}</span>
                  <span className="cresce">
                    <span className="linha-entre">
                      <strong>{r.nome}</strong>
                      <strong className="num">{moeda(r.faturado)}</strong>
                    </span>
                    <span className="barra"><span style={{ width: `${Math.round((r.faturado / maiorFaturado) * 100)}%` }} /></span>
                    <small className="suave">
                      {r.atendimentos} atendimento{r.atendimentos === 1 ? '' : 's'} · ticket médio {moeda(r.ticket)}
                    </small>
                  </span>
                </li>
              ))}
            </ol>
          </Cartao>
        )}

        {/* chamar de volta */}
        <Cartao icone="📲" titulo="Chamar de volta" sub="Mensagem pronta no WhatsApp">
          {sumidos.length === 0 && aniversariantes.length === 0 ? (
            <small className="suave">Ninguém sumido nem fazendo aniversário esta semana. 👊</small>
          ) : (
            <ul className="dash-mini">
              {aniversariantes.slice(0, 3).map((c) => {
                const dias = diasAteAniversario(c.data_nascimento!, hoje);
                return (
                  <LinhaContato
                    key={`aniv-${c.id}`}
                    nome={c.nome}
                    detalhe={`🎂 Aniversário ${dias === 0 ? 'hoje' : dias === 1 ? 'amanhã' : `em ${dias} dias`}`}
                    link={linkWhatsapp(c.whatsapp, `Feliz aniversário, ${primeiroNome(c.nome)}! 🎉 A ${barbearia.nome} deseja tudo de bom. Que tal comemorar de visual novo? Agende aqui: ${linkAgendar}`)}
                  />
                );
              })}
              {sumidos.slice(0, 5).map((c) => (
                <LinhaContato
                  key={`sumido-${c.id}`}
                  nome={c.nome}
                  detalhe={`Sumido há ${diasSemVir(c)} dias`}
                  link={linkWhatsapp(c.whatsapp, `Olá, ${primeiroNome(c.nome)}! Sentimos sua falta aqui na ${barbearia.nome}. Bora dar aquele trato no visual? Agende pelo link: ${linkAgendar}`)}
                />
              ))}
            </ul>
          )}
          {sumidos.length > 5 && (
            <Link className="btn btn-fantasma btn-bloco" to="/painel/clientes">Ver todos os {sumidos.length} sumidos</Link>
          )}
        </Cartao>
      </div>
    </div>
  );
}

function Cartao({
  icone, titulo, sub, destaque, children,
}: { icone: string; titulo: string; sub?: string; destaque?: boolean; children: ReactNode }) {
  return (
    <section className={`card pilha dash-cartao${destaque ? ' dash-destaque' : ''}`}>
      <div>
        <h2 className="dash-titulo"><span aria-hidden="true">{icone}</span> {titulo}</h2>
        {sub && <small className="suave">{sub}</small>}
      </div>
      {children}
    </section>
  );
}

function LinhaContato({ nome, detalhe, link }: { nome: string; detalhe: string; link: string }) {
  return (
    <li>
      <span className="cresce">
        <strong>{nome}</strong>
        <small className="suave">{detalhe}</small>
      </span>
      <a className="btn btn-pequeno" href={link} target="_blank" rel="noreferrer">WhatsApp</a>
    </li>
  );
}

function saudacao(): string {
  const h = new Date().getHours();
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
}
