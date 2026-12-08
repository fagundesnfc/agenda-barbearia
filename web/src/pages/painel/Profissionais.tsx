import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useBarbeariaAtual } from '../../contexts/BarbeariaContext';
import { mensagemErro, supabase } from '../../lib/supabase';
import { useProfissionais, useServicos } from '../../lib/consultas';
import { Avatar, Campo, Carregando, Erro, Modal, Vazio } from '../../components/ui';
import { SoDono } from './PainelLayout';

export function Profissionais() {
  return <SoDono><ListaProfissionais /></SoDono>;
}

function ListaProfissionais() {
  const { barbearia } = useBarbeariaAtual();
  const profs = useProfissionais(barbearia.id);
  const servicos = useServicos(barbearia.id);
  const qc = useQueryClient();
  const navegar = useNavigate();

  const [novo, setNovo] = useState(false);
  const [nome, setNome] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const criar = async (e: FormEvent) => {
    e.preventDefault();
    setSalvando(true);
    setErro(null);
    const { data, error } = await supabase
      .from('profissionais')
      .insert({ barbearia_id: barbearia.id, nome: nome.trim(), ordem: (profs.data?.length ?? 0) + 1 })
      .select('id')
      .single();
    if (error) {
      setSalvando(false);
      return setErro(mensagemErro(error));
    }
    // já começa fazendo todos os serviços ativos, com horário padrão (seg–sáb 9–12 e 13–19)
    const ativos = (servicos.data ?? []).filter((s) => s.ativo);
    if (ativos.length) {
      await supabase.from('profissional_servicos').insert(
        ativos.map((s) => ({ barbearia_id: barbearia.id, profissional_id: data.id, servico_id: s.id })),
      );
    }
    const faixas = [1, 2, 3, 4, 5, 6].flatMap((d) => [
      { dia_semana: d, inicio: '09:00', fim: '12:00' },
      { dia_semana: d, inicio: '13:00', fim: '19:00' },
    ]);
    await supabase.rpc('salvar_horarios_profissional', { p_profissional: data.id, p_faixas: faixas });
    setSalvando(false);
    setNovo(false);
    setNome('');
    qc.invalidateQueries({ queryKey: ['profissionais', barbearia.id] });
    qc.invalidateQueries({ queryKey: ['profissional_servicos', barbearia.id] });
    navegar(`/painel/profissionais/${data.id}`);
  };

  return (
    <div className="pilha" style={{ maxWidth: 720 }}>
      <div className="linha-entre">
        <h1 style={{ margin: 0 }}>Profissionais</h1>
        <button className="btn btn-primario" onClick={() => setNovo(true)}>+ Novo</button>
      </div>

      {profs.isLoading ? (
        <Carregando />
      ) : profs.error ? (
        <Erro erro={profs.error} />
      ) : (profs.data ?? []).length === 0 ? (
        <Vazio>Nenhum profissional ainda. Cadastre quem atende na barbearia.</Vazio>
      ) : (
        <div className="card">
          <ul className="lista">
            {profs.data!.map((p) => (
              <li key={p.id}>
                <Link className="item-lista" to={`/painel/profissionais/${p.id}`}>
                  <span className="linha" style={{ flexWrap: 'nowrap' }}>
                    <Avatar nome={p.nome} foto={p.foto_url} />
                    <span>
                      <strong>{p.nome}</strong>
                      {!p.ativo && <> <span className="badge">inativo</span></>}
                      {p.modo_atendimento !== 'agenda' && (
                        <> <span className="badge badge-confirmado">{p.modo_atendimento === 'fila' ? 'só fila' : 'agenda + fila'}</span></>
                      )}
                      {p.bio && <><br /><small className="suave">{p.bio}</small></>}
                    </span>
                  </span>
                  <span className="suave">›</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      <Modal titulo="Novo profissional" aberto={novo} aoFechar={() => setNovo(false)}>
        <form className="pilha" onSubmit={criar}>
          <Campo rotulo="Nome" dica="Ele começa fazendo todos os serviços, com horário seg–sáb 9h–12h e 13h–19h. Você ajusta em seguida.">
            <input required minLength={2} value={nome} onChange={(e) => setNome(e.target.value)} autoFocus />
          </Campo>
          <Erro erro={erro} />
          <button className="btn btn-primario btn-bloco" disabled={salvando}>Cadastrar</button>
        </form>
      </Modal>
    </div>
  );
}
