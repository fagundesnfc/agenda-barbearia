import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useBarbeariaAtual } from '../../contexts/BarbeariaContext';
import { ou, supabase } from '../../lib/supabase';
import { useClientesResumo, useComissoes, useProfissionais, useServicos } from '../../lib/consultas';
import { moeda } from '../../lib/formato';
import { diaMes, diasEntre, limitesDoMes, nomeDoMes, somarMeses, somarPor } from '../../lib/financeiro';
import { NOMES_DIAS, dataNoFuso, diaDaSemana, hojeNoFuso, horaNoFuso, somarDias } from '../../lib/tz';
import { ROTULO_FORMA, type ItemAgenda } from '../../lib/tipos';
import { Carregando, Erro, Vazio } from '../../components/ui';
import { SoDono } from './PainelLayout';

/** Relatórios do dono: faturamento, serviços, barbeiros, dias e horários, clientes e pagamentos. */
export function Relatorios() {
  return <SoDono><Tela /></SoDono>;
}

type Periodo = 'mes' | 'mes_passado' | '30' | '90' | 'ano';
const ROTULO_PERIODO: Record<Periodo, string> = {
  mes: 'Este mês',
  mes_passado: 'Mês passado',
  '30': 'Últimos 30 dias',
  '90': 'Últimos 90 dias',
  ano: 'Este ano',
};

/** [de, ate] do período e do período anterior de mesmo tamanho (para comparar). */
function limites(periodo: Periodo, hoje: string): { de: string; ate: string; antDe: string; antAte: string; nome: string } {
  if (periodo === 'mes' || periodo === 'mes_passado') {
    const base = periodo === 'mes' ? hoje : somarMeses(hoje, -1);
    const [de, fimMes] = limitesDoMes(base);
    const ate = periodo === 'mes' ? hoje : fimMes;
    const [antDe, antFim] = limitesDoMes(somarMeses(base, -1));
    // compara com o mesmo pedaço do mês anterior (ex.: dias 1 a 11)
    const dias = diasEntre(de, ate);
    const antAte = somarDias(antDe, dias) > antFim ? antFim : somarDias(antDe, dias);
    return { de, ate, antDe, antAte, nome: nomeDoMes(base) };
  }
  if (periodo === 'ano') {
    const de = `${hoje.slice(0, 4)}-01-01`;
    const antDe = `${Number(hoje.slice(0, 4)) - 1}-01-01`;
    return { de, ate: hoje, antDe, antAte: somarDias(antDe, diasEntre(de, hoje)), nome: `Ano de ${hoje.slice(0, 4)}` };
  }
  const n = Number(periodo);
  const de = somarDias(hoje, -(n - 1));
  return { de, ate: hoje, antDe: somarDias(de, -n), antAte: somarDias(de, -1), nome: `${diaMes(de)} a ${diaMes(hoje)}` };
}

const valorAtendido = (a: ItemAgenda) => a.valor_cobrado_centavos ?? a.valor_total_centavos;

function Tela() {
  const { barbearia } = useBarbeariaAtual();
  const tz = barbearia.timezone;
  const hoje = hojeNoFuso(tz);
  const [periodo, setPeriodo] = useState<Periodo>('mes');
  const { de, ate, antDe, antAte, nome } = limites(periodo, hoje);

  const buscar = (p1: string, p2: string) => async () =>
    ou(await supabase.rpc('agenda_periodo', { p_barbearia: barbearia.id, p_de: p1, p_ate: p2 })) as ItemAgenda[];
  const atual = useQuery({ queryKey: ['agenda', barbearia.id, 'relatorio', de, ate], queryFn: buscar(de, ate) });
  const anterior = useQuery({ queryKey: ['agenda', barbearia.id, 'relatorio', antDe, antAte], queryFn: buscar(antDe, antAte) });
  const comissoes = useComissoes(barbearia.id, de, ate);
  const profs = useProfissionais(barbearia.id);
  const servicos = useServicos(barbearia.id);
  const clientes = useClientesResumo(barbearia.id);

  const resumo = (lista: ItemAgenda[]) => {
    const atendidos = lista.filter((a) => a.status === 'concluido');
    const faltas = lista.filter((a) => a.status === 'faltou').length;
    const faturado = atendidos.reduce((t, a) => t + valorAtendido(a), 0);
    return {
      atendidos,
      faturado,
      qtd: atendidos.length,
      ticket: atendidos.length ? Math.round(faturado / atendidos.length) : 0,
      faltas,
      taxaFalta: atendidos.length + faltas ? faltas / (atendidos.length + faltas) : 0,
      cancelados: lista.filter((a) => a.status === 'cancelado').length,
      clientes: new Set(atendidos.map((a) => a.cliente_id)).size,
    };
  };

  const itens = atual.data ?? [];
  const r = resumo(itens);
  const ant = resumo(anterior.data ?? []);
  const novos = (clientes.data ?? []).filter((c) => {
    if (!c.primeira_visita) return false;
    const d = dataNoFuso(c.primeira_visita, tz);
    return d >= de && d <= ate;
  }).length;

  // faturamento ao longo do período (por dia até ~31 dias, senão por semana / mês)
  const totalDias = diasEntre(de, ate) + 1;
  const agrupar = totalDias <= 31 ? 'dia' : totalDias <= 120 ? 'semana' : 'mes';
  const chaveTempo = (d: string) =>
    agrupar === 'dia' ? d : agrupar === 'semana' ? somarDias(d, -((diaDaSemana(d) + 6) % 7)) : d.slice(0, 7);
  const colunasTempo: string[] = [];
  for (let d = de; d <= ate; d = somarDias(d, 1)) {
    const k = chaveTempo(d);
    if (!colunasTempo.includes(k)) colunasTempo.push(k);
  }
  const porTempo = new Map<string, number>();
  for (const a of r.atendidos) {
    const k = chaveTempo(dataNoFuso(a.inicio, tz));
    porTempo.set(k, (porTempo.get(k) ?? 0) + valorAtendido(a));
  }
  const rotuloTempo = (k: string) => {
    if (agrupar === 'mes') return ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][Number(k.slice(5, 7)) - 1];
    return agrupar === 'dia' ? String(Number(k.slice(8))) : diaMes(k);
  };

  // serviços: o valor de cada atendimento é dividido entre os serviços pelo preço de tabela
  const precoServ = new Map((servicos.data ?? []).map((s) => [s.id, s.preco_centavos]));
  const nomeServ = new Map((servicos.data ?? []).map((s) => [s.id, s.nome]));
  const servQtd = new Map<string, number>();
  const servValor = new Map<string, number>();
  for (const a of r.atendidos) {
    const ids = a.servico_ids ?? [];
    const base = ids.reduce((t, id) => t + (precoServ.get(id) ?? 0), 0);
    for (const id of ids) {
      const nomeS = nomeServ.get(id) ?? 'Serviço removido';
      servQtd.set(nomeS, (servQtd.get(nomeS) ?? 0) + 1);
      const parte = base > 0 ? ((precoServ.get(id) ?? 0) / base) * valorAtendido(a) : valorAtendido(a) / ids.length;
      servValor.set(nomeS, (servValor.get(nomeS) ?? 0) + Math.round(parte));
    }
  }
  const topServicos = [...servQtd.entries()]
    .map(([nomeS, qtd]) => ({ nome: nomeS, qtd, valor: servValor.get(nomeS) ?? 0 }))
    .sort((a, b) => b.valor - a.valor || b.qtd - a.qtd);

  // barbeiros
  const barbeiros = (profs.data ?? [])
    .map((p) => {
      const deles = itens.filter((a) => a.profissional_id === p.id);
      const rr = resumo(deles);
      const comissao = (comissoes.data ?? []).filter((c) => c.profissional_id === p.id).reduce((t, c) => t + c.valor_centavos, 0);
      return { id: p.id, nome: p.nome, ativo: p.ativo, ...rr, comissao };
    })
    .filter((b) => b.ativo || b.qtd > 0)
    .sort((a, b) => b.faturado - a.faturado);

  // dias da semana e horários
  const porDiaSemana = [1, 2, 3, 4, 5, 6, 0].map((dsem) => ({
    rotulo: NOMES_DIAS[dsem],
    qtd: r.atendidos.filter((a) => diaDaSemana(dataNoFuso(a.inicio, tz)) === dsem).length,
  }));
  const porHora = somarPor(r.atendidos, (a) => horaNoFuso(a.inicio, tz).slice(0, 2), () => 1)
    .sort((a, b) => a[0].localeCompare(b[0]));

  // como os clientes chegaram e como pagaram
  const ROTULO_ORIGEM: Record<ItemAgenda['origem'], string> = { online: 'Link online', balcao: 'Balcão', fila: 'Fila' };
  const porOrigem = somarPor(r.atendidos, (a) => ROTULO_ORIGEM[a.origem], () => 1);
  const porForma = somarPor(r.atendidos, (a) => (a.forma_pagamento ? ROTULO_FORMA[a.forma_pagamento] : 'Não informado'), valorAtendido);

  const baixarCsv = () => {
    const linhas = [
      ['Data', 'Hora', 'Cliente', 'Barbeiro', 'Serviços', 'Status', 'Origem', 'Forma de pagamento', 'Valor (R$)'],
      ...itens.map((a) => [
        dataNoFuso(a.inicio, tz).split('-').reverse().join('/'),
        horaNoFuso(a.inicio, tz),
        a.cliente_nome ?? '',
        profs.data?.find((p) => p.id === a.profissional_id)?.nome ?? '',
        a.servicos ?? '',
        a.status,
        ROTULO_ORIGEM[a.origem],
        a.forma_pagamento ? ROTULO_FORMA[a.forma_pagamento] : '',
        ((a.status === 'concluido' ? valorAtendido(a) : a.valor_total_centavos) / 100).toFixed(2).replace('.', ','),
      ]),
    ];
    const csv = linhas.map((l) => l.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `relatorio-${barbearia.slug}-${de}-a-${ate}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="pilha rel">
      <div className="linha-entre">
        <div>
          <h1 style={{ margin: 0 }}>Relatórios</h1>
          <small className="suave">{nome}</small>
        </div>
        <button className="btn btn-pequeno" onClick={baixarCsv} disabled={!itens.length}>⬇ Baixar planilha</button>
      </div>

      <div className="abas" role="group" aria-label="Período">
        {(['mes', 'mes_passado', '30', '90', 'ano'] as Periodo[]).map((p) => (
          <button key={p} className="aba" aria-pressed={periodo === p} onClick={() => setPeriodo(p)}>{ROTULO_PERIODO[p]}</button>
        ))}
      </div>

      {atual.isLoading ? (
        <Carregando />
      ) : atual.error ? (
        <Erro erro={atual.error} />
      ) : (
        <>
          <div className="rel-numeros">
            <Numero rotulo="Faturamento" valor={moeda(r.faturado)} atual={r.faturado} anterior={ant.faturado} />
            <Numero rotulo="Atendimentos" valor={String(r.qtd)} atual={r.qtd} anterior={ant.qtd} />
            <Numero rotulo="Ticket médio" valor={moeda(r.ticket)} atual={r.ticket} anterior={ant.ticket} />
            <Numero rotulo="Clientes atendidos" valor={String(r.clientes)} atual={r.clientes} anterior={ant.clientes} />
            <Numero rotulo="Clientes novos" valor={String(novos)} />
            <Numero
              rotulo="Faltas"
              valor={`${r.faltas} · ${Math.round(r.taxaFalta * 100)}%`}
              atual={r.taxaFalta}
              anterior={ant.taxaFalta}
              menorMelhor
            />
          </div>
          <small className="suave">
            Comparado com o período anterior de mesmo tamanho. {r.cancelados} cancelamento{r.cancelados === 1 ? '' : 's'} no período.
          </small>

          {r.qtd === 0 ? (
            <Vazio>Nenhum atendimento concluído neste período. Os números aparecem quando você marca “Atendido” na agenda.</Vazio>
          ) : (
            <>
              <section className="card pilha">
                <h2 className="rel-titulo">Faturamento {agrupar === 'dia' ? 'por dia' : agrupar === 'semana' ? 'por semana' : 'por mês'}</h2>
                <Colunas dados={colunasTempo.map((k) => ({ rotulo: rotuloTempo(k), valor: porTempo.get(k) ?? 0, destaque: k === chaveTempo(hoje) }))} moedaNoTopo />
              </section>

              <div className="grade-2">
                <section className="card pilha">
                  <h2 className="rel-titulo">Serviços que mais faturam</h2>
                  <Barras linhas={topServicos.slice(0, 8).map((s) => ({ rotulo: s.nome, detalhe: `${s.qtd}×`, valor: s.valor }))} />
                </section>

                <section className="card pilha">
                  <h2 className="rel-titulo">Por barbeiro</h2>
                  <div className="rel-tabela-rolagem">
                    <table className="rel-tabela">
                      <thead>
                        <tr><th>Barbeiro</th><th>Atend.</th><th>Faturado</th><th>Ticket</th><th>Comissão</th><th>Faltas</th></tr>
                      </thead>
                      <tbody>
                        {barbeiros.map((b) => (
                          <tr key={b.id}>
                            <td><strong>{b.nome}</strong></td>
                            <td className="num">{b.qtd}</td>
                            <td className="num">{moeda(b.faturado)}</td>
                            <td className="num">{moeda(b.ticket)}</td>
                            <td className="num">{moeda(b.comissao)}</td>
                            <td className="num">{b.faltas}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>

                <section className="card pilha">
                  <h2 className="rel-titulo">Dias mais movimentados</h2>
                  <Barras linhas={porDiaSemana.map((d) => ({ rotulo: d.rotulo, valor: d.qtd }))} contagem />
                </section>

                <section className="card pilha">
                  <h2 className="rel-titulo">Horários mais procurados</h2>
                  <Colunas dados={porHora.map(([h, qtd]) => ({ rotulo: `${h}h`, valor: qtd }))} />
                </section>

                <section className="card pilha">
                  <h2 className="rel-titulo">Como os clientes chegaram</h2>
                  <Barras linhas={porOrigem.map(([rotulo, qtd]) => ({ rotulo, valor: qtd }))} contagem />
                </section>

                <section className="card pilha">
                  <h2 className="rel-titulo">Formas de pagamento</h2>
                  <Barras linhas={porForma.map(([rotulo, valor]) => ({ rotulo, valor }))} />
                </section>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

function Numero({
  rotulo, valor, atual, anterior, menorMelhor,
}: { rotulo: string; valor: string; atual?: number; anterior?: number; menorMelhor?: boolean }) {
  let variacao: { texto: string; bom: boolean } | null = null;
  if (atual != null && anterior != null && anterior > 0) {
    const pct = Math.round(((atual - anterior) / anterior) * 100);
    if (pct !== 0) variacao = { texto: `${pct > 0 ? '▲' : '▼'} ${Math.abs(pct)}%`, bom: menorMelhor ? pct < 0 : pct > 0 };
  }
  return (
    <div className="numero">
      <small>{rotulo}</small>
      <strong>{valor}</strong>
      {variacao && <span className={`rel-variacao ${variacao.bom ? 'valor-entrada' : 'valor-saida'}`}>{variacao.texto}</span>}
    </div>
  );
}

function Barras({
  linhas, contagem,
}: { linhas: { rotulo: string; detalhe?: string; valor: number }[]; contagem?: boolean }) {
  const maior = Math.max(1, ...linhas.map((l) => l.valor));
  if (linhas.length === 0) return <small className="suave">Sem dados no período.</small>;
  return (
    <div className="pilha">
      {linhas.map((l) => (
        <div key={l.rotulo} className="barra-linha">
          <div className="linha-entre">
            <small>{l.rotulo}{l.detalhe ? <span className="suave"> · {l.detalhe}</span> : null}</small>
            <small className="num"><strong>{contagem ? l.valor : moeda(l.valor)}</strong></small>
          </div>
          <div className="barra"><span style={{ width: `${Math.round((l.valor / maior) * 100)}%` }} /></div>
        </div>
      ))}
    </div>
  );
}

function Colunas({
  dados, moedaNoTopo,
}: { dados: { rotulo: string; valor: number; destaque?: boolean }[]; moedaNoTopo?: boolean }) {
  const maior = Math.max(1, ...dados.map((d) => d.valor));
  if (dados.length === 0) return <small className="suave">Sem dados no período.</small>;
  return (
    <div className="rel-colunas" style={{ gridTemplateColumns: `repeat(${dados.length}, minmax(0, 1fr))` }}>
      {dados.map((d, i) => (
        <div
          key={`${d.rotulo}-${i}`}
          className={`rel-coluna${d.destaque ? ' rel-coluna-destaque' : ''}`}
          title={`${d.rotulo}: ${moedaNoTopo ? moeda(d.valor) : d.valor}`}
        >
          <span className="rel-coluna-barra" style={{ height: `${Math.max(d.valor > 0 ? 4 : 0, Math.round((d.valor / maior) * 100))}%` }} />
          <small>{dados.length <= 12 || i % Math.ceil(dados.length / 10) === 0 ? d.rotulo : '\u00a0'}</small>
        </div>
      ))}
    </div>
  );
}
