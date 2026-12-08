import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useBarbeariaAtual } from '../../contexts/BarbeariaContext';
import { mensagemErro, supabase, urlDoApp } from '../../lib/supabase';
import { useProfissionais, useServicos } from '../../lib/consultas';
import { centavosParaCampo, duracao, lerMoeda, moeda } from '../../lib/formato';
import type { Servico } from '../../lib/tipos';
import { BotaoCopiar, Campo, Carregando, Erro, Modal, Vazio } from '../../components/ui';
import { CampoFoto } from '../../components/Fotos';
import { SoDono } from './PainelLayout';

export function Servicos() {
  return <SoDono><ListaServicos /></SoDono>;
}

function ListaServicos() {
  const { barbearia } = useBarbeariaAtual();
  const [params] = useSearchParams();
  const servicos = useServicos(barbearia.id);
  const [editando, setEditando] = useState<Servico | 'novo' | null>(null);
  const boasVindas = params.get('boas-vindas') === '1';

  return (
    <div className="pilha" style={{ maxWidth: 720 }}>
      {boasVindas && (
        <div className="alerta alerta-sucesso pilha">
          <strong>Barbearia criada! 🎉</strong>
          <span>Agora cadastre seus serviços. Depois é só divulgar seu link:</span>
          <div className="link-publico">
            <span className="cresce">{urlDoApp(`/b/${barbearia.slug}`)}</span>
            <BotaoCopiar texto={urlDoApp(`/b/${barbearia.slug}`)} />
          </div>
        </div>
      )}

      <div className="linha-entre">
        <h1 style={{ margin: 0 }}>Serviços</h1>
        <button className="btn btn-primario" onClick={() => setEditando('novo')}>+ Novo</button>
      </div>

      {servicos.isLoading ? (
        <Carregando />
      ) : servicos.error ? (
        <Erro erro={servicos.error} />
      ) : (servicos.data ?? []).length === 0 ? (
        <Vazio>Nenhum serviço ainda. Comece por “Corte masculino”, por exemplo.</Vazio>
      ) : (
        <div className="card">
          <ul className="lista">
            {servicos.data!.map((s) => (
              <li key={s.id}>
                <button
                  className="item-lista"
                  style={{ width: '100%', background: 'none', border: 0, font: 'inherit', textAlign: 'left', cursor: 'pointer' }}
                  onClick={() => setEditando(s)}
                >
                  {s.foto_url ? (
                    <img className="servico-foto servico-foto-pequena" src={s.foto_url} alt="" />
                  ) : (
                    <span className="servico-foto servico-foto-pequena servico-foto-vazia" aria-hidden="true">✂️</span>
                  )}
                  <span className="cresce">
                    <strong>{s.nome}</strong> {!s.ativo && <span className="badge">inativo</span>}
                    <br />
                    <small className="suave">{duracao(s.duracao_min)}{s.descricao ? ` · ${s.descricao}` : ''}</small>
                  </span>
                  <strong className="num">{moeda(s.preco_centavos)}</strong>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <FormServico
        servico={editando}
        proximaOrdem={(servicos.data?.length ?? 0) + 1}
        aoFechar={() => setEditando(null)}
      />
    </div>
  );
}

function FormServico({
  servico, proximaOrdem, aoFechar,
}: {
  servico: Servico | 'novo' | null;
  proximaOrdem: number;
  aoFechar: () => void;
}) {
  const { barbearia } = useBarbeariaAtual();
  const profs = useProfissionais(barbearia.id);
  const qc = useQueryClient();
  const s = servico && servico !== 'novo' ? servico : null;
  const chave = servico === 'novo' ? 'novo' : s?.id ?? 'fechado';

  return (
    <Modal titulo={s ? 'Editar serviço' : 'Novo serviço'} aberto={servico !== null} aoFechar={aoFechar}>
      <Formulario
        key={chave}
        s={s}
        aoSalvar={async (dados, todosFazem) => {
          if (s) {
            const { error } = await supabase.from('servicos').update(dados).eq('id', s.id);
            if (error) return mensagemErro(error);
          } else {
            const { data, error } = await supabase
              .from('servicos')
              .insert({ ...dados, barbearia_id: barbearia.id, ordem: proximaOrdem })
              .select('id')
              .single();
            if (error) return mensagemErro(error);
            const ativos = (profs.data ?? []).filter((p) => p.ativo);
            if (todosFazem && ativos.length) {
              const r = await supabase.from('profissional_servicos').insert(
                ativos.map((p) => ({ barbearia_id: barbearia.id, profissional_id: p.id, servico_id: data.id })),
              );
              if (r.error) return mensagemErro(r.error);
            }
          }
          qc.invalidateQueries({ queryKey: ['servicos', barbearia.id] });
          qc.invalidateQueries({ queryKey: ['profissional_servicos', barbearia.id] });
          aoFechar();
          return null;
        }}
        aoExcluir={
          s
            ? async () => {
                if (!window.confirm(`Excluir "${s.nome}"? O histórico de atendimentos é mantido.`)) return null;
                const { error } = await supabase.from('servicos').delete().eq('id', s.id);
                if (error) return mensagemErro(error);
                qc.invalidateQueries({ queryKey: ['servicos', barbearia.id] });
                aoFechar();
                return null;
              }
            : undefined
        }
      />
    </Modal>
  );
}

type DadosServico = Pick<Servico, 'nome' | 'descricao' | 'preco_centavos' | 'duracao_min' | 'ativo' | 'ordem' | 'foto_url'>;

function Formulario({
  s, aoSalvar, aoExcluir,
}: {
  s: Servico | null;
  aoSalvar: (d: Omit<DadosServico, 'ordem'> & Partial<Pick<DadosServico, 'ordem'>>, todosFazem: boolean) => Promise<string | null>;
  aoExcluir?: () => Promise<string | null>;
}) {
  const { barbearia } = useBarbeariaAtual();
  const [nome, setNome] = useState(s?.nome ?? '');
  const [foto, setFoto] = useState<string | null>(s?.foto_url ?? null);
  const [descricao, setDescricao] = useState(s?.descricao ?? '');
  const [preco, setPreco] = useState(s ? centavosParaCampo(s.preco_centavos) : '');
  const [dur, setDur] = useState(String(s?.duracao_min ?? 30));
  const [ativo, setAtivo] = useState(s?.ativo ?? true);
  const [ordem, setOrdem] = useState(s?.ordem ?? 0);
  const [todosFazem, setTodosFazem] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    const centavos = lerMoeda(preco);
    const minutos = Number(dur);
    if (centavos == null) return setErro('Preço inválido. Ex.: 45,00');
    if (!Number.isInteger(minutos) || minutos < 5) return setErro('Duração mínima de 5 minutos.');
    setSalvando(true);
    const msg = await aoSalvar(
      {
        nome: nome.trim(), descricao: descricao.trim() || null, preco_centavos: centavos, duracao_min: minutos, ativo,
        foto_url: foto, ...(s ? { ordem } : {}),
      },
      todosFazem,
    );
    setSalvando(false);
    setErro(msg);
  };

  return (
    <form className="pilha" onSubmit={enviar}>
      <CampoFoto
        barbeariaId={barbearia.id}
        pasta="servicos"
        url={foto}
        aoMudar={setFoto}
        rotulo="Foto do serviço (aparece na página)"
      />
      <Campo rotulo="Nome"><input required minLength={2} value={nome} onChange={(e) => setNome(e.target.value)} /></Campo>
      <Campo rotulo="Descrição (opcional)"><input value={descricao} onChange={(e) => setDescricao(e.target.value)} /></Campo>
      <div className="grade-2" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <Campo rotulo="Preço (R$)"><input required inputMode="decimal" value={preco} onChange={(e) => setPreco(e.target.value)} placeholder="45,00" /></Campo>
        <Campo rotulo="Duração (min)"><input required inputMode="numeric" value={dur} onChange={(e) => setDur(e.target.value.replace(/\D/g, ''))} /></Campo>
      </div>
      {s && <Campo rotulo="Ordem de exibição"><input type="number" value={ordem} onChange={(e) => setOrdem(Number(e.target.value))} /></Campo>}
      <label className="check">
        <input type="checkbox" checked={ativo} onChange={(e) => setAtivo(e.target.checked)} />
        Ativo (aparece na página de agendamento)
      </label>
      {!s && (
        <label className="check">
          <input type="checkbox" checked={todosFazem} onChange={(e) => setTodosFazem(e.target.checked)} />
          Todos os profissionais fazem este serviço
        </label>
      )}
      <Erro erro={erro} />
      <button className="btn btn-primario btn-bloco" disabled={salvando}>Salvar</button>
      {aoExcluir && (
        <button type="button" className="btn btn-perigo btn-bloco" onClick={async () => setErro(await aoExcluir())}>
          Excluir serviço
        </button>
      )}
    </form>
  );
}
