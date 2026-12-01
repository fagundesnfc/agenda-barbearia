import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useBarbeariaAtual } from '../../contexts/BarbeariaContext';
import { mensagemErro, supabase } from '../../lib/supabase';
import { useLancamentos, useProfissionais } from '../../lib/consultas';
import { centavosParaCampo, lerMoeda, moeda } from '../../lib/formato';
import { diaMes, limitesDoMes, nomeDoMes, somarMeses, somarPor } from '../../lib/financeiro';
import { hojeNoFuso } from '../../lib/tz';
import { FORMAS_PAGAMENTO, ROTULO_FORMA, type FormaPagamento, type Lancamento } from '../../lib/tipos';
import { Campo, Carregando, Erro, Modal, Vazio } from '../../components/ui';
import { SoDono } from './PainelLayout';

export function Financeiro() {
  return <SoDono><Caixa /></SoDono>;
}

const CATEGORIAS_SAIDA = ['Aluguel', 'Contas', 'Produtos', 'Manutenção', 'Marketing', 'Impostos', 'Vale', 'Outros'];
const CATEGORIAS_ENTRADA = ['Venda de produto', 'Outros'];

type Aba = 'todos' | 'entrada' | 'saida';

function Caixa() {
  const { barbearia } = useBarbeariaAtual();
  const hoje = hojeNoFuso(barbearia.timezone);
  const [mes, setMes] = useState(() => limitesDoMes(hoje)[0]);
  const [de, ate] = limitesDoMes(mes);
  const lancs = useLancamentos(barbearia.id, de, ate);
  const profs = useProfissionais(barbearia.id);
  const [aba, setAba] = useState<Aba>('todos');
  const [editando, setEditando] = useState<Lancamento | 'novo' | null>(null);

  const todos = lancs.data ?? [];
  const entradas = todos.filter((l) => l.tipo === 'entrada');
  const saidas = todos.filter((l) => l.tipo === 'saida');
  const totalEntradas = entradas.reduce((t, l) => t + l.valor_centavos, 0);
  const totalSaidas = saidas.reduce((t, l) => t + l.valor_centavos, 0);
  const atendimentos = entradas.filter((l) => l.origem === 'atendimento');
  const faturadoAtend = atendimentos.reduce((t, l) => t + l.valor_centavos, 0);

  const porForma = somarPor(entradas, (l) => (l.forma_pagamento ? ROTULO_FORMA[l.forma_pagamento] : 'Não informado'), (l) => l.valor_centavos);
  const nomeProf = (id: string | null) => profs.data?.find((p) => p.id === id)?.nome ?? 'Sem profissional';
  const porProf = somarPor(atendimentos, (l) => nomeProf(l.profissional_id), (l) => l.valor_centavos);
  const porCategoria = somarPor(saidas, (l) => l.categoria, (l) => l.valor_centavos);
  const lista = todos.filter((l) => aba === 'todos' || l.tipo === aba);

  return (
    <div className="pilha" style={{ maxWidth: 900 }}>
      <div className="linha-entre">
        <h1 style={{ margin: 0 }}>Financeiro</h1>
        <button className="btn btn-primario" onClick={() => setEditando('novo')}>+ Lançamento</button>
      </div>

      <div className="linha" style={{ flexWrap: 'nowrap' }}>
        <button className="btn btn-pequeno" onClick={() => setMes(somarMeses(mes, -1))} aria-label="Mês anterior">←</button>
        <strong className="cresce" style={{ textAlign: 'center' }}>{nomeDoMes(mes)}</strong>
        <button className="btn btn-pequeno" onClick={() => setMes(somarMeses(mes, 1))} aria-label="Próximo mês">→</button>
      </div>

      {lancs.isLoading ? (
        <Carregando />
      ) : lancs.error ? (
        <Erro erro={lancs.error} />
      ) : (
        <>
          <div className="numeros">
            <div className="numero"><small>Entradas</small><strong className="valor-entrada">{moeda(totalEntradas)}</strong></div>
            <div className="numero"><small>Saídas</small><strong className="valor-saida">{moeda(totalSaidas)}</strong></div>
            <div className="numero">
              <small>Saldo do mês</small>
              <strong className={totalEntradas - totalSaidas >= 0 ? 'valor-entrada' : 'valor-saida'}>
                {moeda(totalEntradas - totalSaidas)}
              </strong>
            </div>
            <div className="numero">
              <small>{atendimentos.length} atendimento{atendimentos.length === 1 ? '' : 's'} · ticket médio</small>
              <strong>{moeda(atendimentos.length ? Math.round(faturadoAtend / atendimentos.length) : 0)}</strong>
            </div>
          </div>

          {todos.length > 0 && (
            <div className="grade-2">
              <Barras titulo="Entradas por forma de pagamento" linhas={porForma} />
              <Barras titulo="Atendimentos por profissional" linhas={porProf} />
              {porCategoria.length > 0 && <Barras titulo="Saídas por categoria" linhas={porCategoria} />}
            </div>
          )}

          <div className="abas" role="group" aria-label="Tipo">
            {(['todos', 'entrada', 'saida'] as Aba[]).map((a) => (
              <button key={a} className="aba" aria-pressed={aba === a} onClick={() => setAba(a)}>
                {a === 'todos' ? 'Todos' : a === 'entrada' ? 'Entradas' : 'Saídas'}
              </button>
            ))}
          </div>

          {lista.length === 0 ? (
            <Vazio>
              Nenhum lançamento neste mês. Os atendimentos entram sozinhos quando você marca “Atendido” na agenda.
            </Vazio>
          ) : (
            <div className="card">
              <ul className="lista">
                {lista.map((l) => (
                  <li key={l.id}>
                    <button className="item-lista botao-linha" onClick={() => setEditando(l)}>
                      <span className="cresce">
                        <small className="suave num">{diaMes(l.data)}</small> <strong>{l.categoria}</strong>
                        {l.origem === 'comissao' && <span className="badge" style={{ marginLeft: 6 }}>comissão</span>}
                        <br />
                        <small className="suave">
                          {l.descricao ?? ''}
                          {l.forma_pagamento ? ` · ${ROTULO_FORMA[l.forma_pagamento]}` : ''}
                        </small>
                      </span>
                      <strong className={`num ${l.tipo === 'entrada' ? 'valor-entrada' : 'valor-saida'}`}>
                        {l.tipo === 'entrada' ? '+' : '−'} {moeda(l.valor_centavos)}
                      </strong>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}

      <FormLancamento lancamento={editando} hoje={hoje} aoFechar={() => setEditando(null)} />
    </div>
  );
}

function Barras({ titulo, linhas }: { titulo: string; linhas: [string, number][] }) {
  const maior = Math.max(1, ...linhas.map(([, v]) => v));
  return (
    <section className="card pilha">
      <h3 style={{ margin: 0 }}>{titulo}</h3>
      {linhas.length === 0 ? (
        <small className="suave">Sem dados no mês.</small>
      ) : (
        linhas.map(([rotulo, valor]) => (
          <div key={rotulo} className="barra-linha">
            <div className="linha-entre">
              <small>{rotulo}</small>
              <small className="num"><strong>{moeda(valor)}</strong></small>
            </div>
            <div className="barra"><span style={{ width: `${Math.round((valor / maior) * 100)}%` }} /></div>
          </div>
        ))
      )}
    </section>
  );
}

// -----------------------------------------------------------------------------
// Novo / editar lançamento
// -----------------------------------------------------------------------------
function FormLancamento({
  lancamento, hoje, aoFechar,
}: {
  lancamento: Lancamento | 'novo' | null;
  hoje: string;
  aoFechar: () => void;
}) {
  const l = lancamento && lancamento !== 'novo' ? lancamento : null;
  const titulo = !l ? 'Novo lançamento' : l.origem === 'manual' ? 'Editar lançamento' : l.categoria;
  return (
    <Modal titulo={titulo} aberto={lancamento !== null} aoFechar={aoFechar}>
      {l && l.origem === 'atendimento' ? (
        <div className="pilha">
          <div className="linha-entre"><span>{l.descricao}</span><strong className="num">{moeda(l.valor_centavos)}</strong></div>
          <div className="alerta alerta-info">
            Esta entrada veio de um atendimento. Para corrigir o valor ou a forma de pagamento,
            abra o atendimento na Agenda e use “Corrigir pagamento”.
          </div>
        </div>
      ) : l && l.origem === 'comissao' ? (
        <EstornoComissao l={l} aoFechar={aoFechar} />
      ) : (
        <Formulario key={l?.id ?? 'novo'} l={l} hoje={hoje} aoFechar={aoFechar} />
      )}
    </Modal>
  );
}

function EstornoComissao({ l, aoFechar }: { l: Lancamento; aoFechar: () => void }) {
  const qc = useQueryClient();
  const [erro, setErro] = useState<string | null>(null);
  const estornar = async () => {
    if (!window.confirm('Estornar este pagamento? As comissões voltam a ficar “a pagar”.')) return;
    const { error } = await supabase.from('lancamentos').delete().eq('id', l.id);
    if (error) return setErro(mensagemErro(error));
    qc.invalidateQueries({ queryKey: ['lancamentos'] });
    qc.invalidateQueries({ queryKey: ['comissoes'] });
    aoFechar();
  };
  return (
    <div className="pilha">
      <div className="linha-entre"><span>{l.descricao}</span><strong className="num">{moeda(l.valor_centavos)}</strong></div>
      <small className="suave">Pago em {diaMes(l.data)}{l.forma_pagamento ? ` · ${ROTULO_FORMA[l.forma_pagamento]}` : ''}</small>
      <Erro erro={erro} />
      <button className="btn btn-perigo" onClick={estornar}>Estornar pagamento</button>
    </div>
  );
}

function Formulario({ l, hoje, aoFechar }: { l: Lancamento | null; hoje: string; aoFechar: () => void }) {
  const { barbearia } = useBarbeariaAtual();
  const qc = useQueryClient();
  const [tipo, setTipo] = useState<'entrada' | 'saida'>(l?.tipo ?? 'saida');
  const [categoria, setCategoria] = useState(l?.categoria ?? '');
  const [descricao, setDescricao] = useState(l?.descricao ?? '');
  const [valor, setValor] = useState(l ? centavosParaCampo(l.valor_centavos) : '');
  const [forma, setForma] = useState<FormaPagamento | ''>(l ? (l.forma_pagamento ?? '') : 'pix');
  const [data, setData] = useState(l?.data ?? hoje);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const sugestoes = tipo === 'saida' ? CATEGORIAS_SAIDA : CATEGORIAS_ENTRADA;

  const atualizar = () => {
    qc.invalidateQueries({ queryKey: ['lancamentos'] });
    aoFechar();
  };

  const salvar = async (e: FormEvent) => {
    e.preventDefault();
    const centavos = lerMoeda(valor);
    if (centavos == null || centavos <= 0) return setErro('Valor inválido. Ex.: 150,00');
    if (categoria.trim().length < 2) return setErro('Escolha ou digite uma categoria.');
    if (!data) return setErro('Informe a data.');
    setSalvando(true);
    setErro(null);
    const dados = {
      tipo,
      categoria: categoria.trim(),
      descricao: descricao.trim() || null,
      valor_centavos: centavos,
      forma_pagamento: forma || null,
      data,
    };
    const { error } = l
      ? await supabase.from('lancamentos').update(dados).eq('id', l.id)
      : await supabase.from('lancamentos').insert({ ...dados, barbearia_id: barbearia.id });
    setSalvando(false);
    if (error) return setErro(mensagemErro(error));
    atualizar();
  };

  const excluir = async () => {
    if (!l || !window.confirm('Excluir este lançamento?')) return;
    const { error } = await supabase.from('lancamentos').delete().eq('id', l.id);
    if (error) return setErro(mensagemErro(error));
    atualizar();
  };

  return (
    <form className="pilha" onSubmit={salvar}>
      <div className="grade-2" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <button type="button" className="btn" aria-pressed={tipo === 'saida'}
          style={tipo === 'saida' ? { borderColor: 'var(--perigo)', color: 'var(--perigo)' } : undefined}
          onClick={() => setTipo('saida')}>
          − Saída
        </button>
        <button type="button" className="btn" aria-pressed={tipo === 'entrada'}
          style={tipo === 'entrada' ? { borderColor: 'var(--sucesso)', color: 'var(--sucesso)' } : undefined}
          onClick={() => setTipo('entrada')}>
          + Entrada
        </button>
      </div>
      <Campo rotulo="Categoria">
        <input required list="categorias-lancamento" value={categoria} onChange={(e) => setCategoria(e.target.value)}
          placeholder={tipo === 'saida' ? 'Ex.: Aluguel' : 'Ex.: Venda de produto'} />
      </Campo>
      <datalist id="categorias-lancamento">
        {sugestoes.map((c) => <option key={c} value={c} />)}
      </datalist>
      <div className="abas" role="group" aria-label="Sugestões" style={{ flexWrap: 'wrap' }}>
        {sugestoes.map((c) => (
          <button key={c} type="button" className="aba" aria-pressed={categoria === c} onClick={() => setCategoria(c)}>{c}</button>
        ))}
      </div>
      <Campo rotulo="Descrição (opcional)">
        <input value={descricao} maxLength={200} onChange={(e) => setDescricao(e.target.value)} />
      </Campo>
      <div className="grade-2" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <Campo rotulo="Valor (R$)">
          <input required inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="150,00" />
        </Campo>
        <Campo rotulo="Data">
          <input required type="date" value={data} onChange={(e) => setData(e.target.value)} />
        </Campo>
      </div>
      <Campo rotulo="Forma de pagamento">
        <select value={forma} onChange={(e) => setForma(e.target.value as FormaPagamento | '')}>
          {FORMAS_PAGAMENTO.map((f) => <option key={f} value={f}>{ROTULO_FORMA[f]}</option>)}
          <option value="">Não informar</option>
        </select>
      </Campo>
      <Erro erro={erro} />
      <button className="btn btn-primario btn-bloco" disabled={salvando}>Salvar</button>
      {l && <button type="button" className="btn btn-perigo btn-bloco" onClick={excluir}>Excluir lançamento</button>}
    </form>
  );
}
