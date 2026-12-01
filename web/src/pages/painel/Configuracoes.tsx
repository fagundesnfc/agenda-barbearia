import { useState, type FormEvent } from 'react';
import { useBarbeariaAtual } from '../../contexts/BarbeariaContext';
import { mensagemErro, supabase, urlDoApp } from '../../lib/supabase';
import { gerarSlug, mascaraTelefone, formatarWhatsapp, normalizarWhatsapp } from '../../lib/formato';
import type { Barbearia } from '../../lib/tipos';
import { Bloqueios } from '../../components/Bloqueios';
import { BotaoCopiar, Campo, Erro } from '../../components/ui';
import { SoDono } from './PainelLayout';

export function Configuracoes() {
  return <SoDono><Conteudo /></SoDono>;
}

function Conteudo() {
  const { barbearia, recarregar } = useBarbeariaAtual();
  const link = urlDoApp(`/b/${barbearia.slug}`);

  return (
    <div className="pilha" style={{ maxWidth: 720 }}>
      <h1>Ajustes da barbearia</h1>

      <section className="card pilha">
        <h2>Seu link de agendamento</h2>
        <div className="link-publico">
          <span className="cresce">{link}</span>
          <BotaoCopiar texto={link} />
        </div>
        <div className="linha">
          <a className="btn btn-pequeno" href={link} target="_blank" rel="noreferrer">Abrir</a>
          <a
            className="btn btn-pequeno"
            href={`https://wa.me/?text=${encodeURIComponent(`Agende seu horário na ${barbearia.nome}: ${link}`)}`}
            target="_blank"
            rel="noreferrer"
          >
            Compartilhar no WhatsApp
          </a>
        </div>
        <small className="suave">Coloque na bio do Instagram, no Google Meu Negócio e no status do WhatsApp.</small>
      </section>

      <FormBarbearia key={barbearia.id + barbearia.slug} b={barbearia} aoSalvar={recarregar} />

      <section className="card pilha">
        <h2>Feriados e fechamentos</h2>
        <small className="suave">Bloqueia a agenda de todos os profissionais.</small>
        <Bloqueios barbeariaId={barbearia.id} profissionalId={null} tz={barbearia.timezone} />
      </section>
    </div>
  );
}

function FormBarbearia({ b, aoSalvar }: { b: Barbearia; aoSalvar: () => Promise<unknown> }) {
  const [f, setF] = useState({
    nome: b.nome,
    slug: b.slug,
    descricao: b.descricao ?? '',
    telefone: formatarWhatsapp(b.telefone),
    endereco: b.endereco ?? '',
    logo_url: b.logo_url ?? '',
    cor_primaria: b.cor_primaria,
    intervalo_slot_min: b.intervalo_slot_min,
    antecedencia_min_minutos: b.antecedencia_min_minutos,
    antecedencia_cancelamento_min: b.antecedencia_cancelamento_min,
    janela_max_dias: b.janela_max_dias,
    max_agendamentos_futuros: b.max_agendamentos_futuros,
  });
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const mudar = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  const salvar = async (e: FormEvent) => {
    e.preventDefault();
    setErro(null);
    setOk(false);
    let telefone: string | null = null;
    if (f.telefone.trim()) {
      telefone = normalizarWhatsapp(f.telefone);
      if (!telefone) return setErro('WhatsApp da barbearia inválido.');
    }
    if (f.slug !== b.slug && !window.confirm('Mudar o endereço faz o link antigo parar de funcionar. Continuar?')) return;
    setSalvando(true);
    const { error } = await supabase
      .from('barbearias')
      .update({
        ...f,
        nome: f.nome.trim(),
        descricao: f.descricao.trim() || null,
        telefone,
        endereco: f.endereco.trim() || null,
        logo_url: f.logo_url.trim() || null,
      })
      .eq('id', b.id);
    setSalvando(false);
    if (error) return setErro(error.code === '23505' ? 'Esse endereço já está em uso.' : mensagemErro(error));
    setOk(true);
    await aoSalvar();
  };

  const numero = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    mudar(k, Number(e.target.value) as never);

  return (
    <form className="card pilha" onSubmit={salvar}>
      <h2>Dados</h2>
      <Campo rotulo="Nome"><input required value={f.nome} onChange={(e) => mudar('nome', e.target.value)} /></Campo>
      <Campo rotulo="Endereço do link" dica={urlDoApp(`/b/${f.slug}`)}>
        <input required value={f.slug} onChange={(e) => mudar('slug', gerarSlug(e.target.value))} />
      </Campo>
      <Campo rotulo="Descrição curta"><textarea value={f.descricao} onChange={(e) => mudar('descricao', e.target.value)} /></Campo>
      <Campo rotulo="WhatsApp da barbearia">
        <input value={f.telefone} inputMode="tel" onChange={(e) => mudar('telefone', mascaraTelefone(e.target.value))} />
      </Campo>
      <Campo rotulo="Endereço"><input value={f.endereco} onChange={(e) => mudar('endereco', e.target.value)} /></Campo>
      <div className="grade-2">
        <Campo rotulo="Logo (URL)"><input value={f.logo_url} inputMode="url" onChange={(e) => mudar('logo_url', e.target.value)} /></Campo>
        <Campo rotulo="Cor principal"><input type="color" value={f.cor_primaria} onChange={(e) => mudar('cor_primaria', e.target.value)} /></Campo>
      </div>

      <h2 style={{ marginTop: 8 }}>Regras da agenda</h2>
      <div className="grade-2">
        <Campo rotulo="Intervalo entre horários">
          <select value={f.intervalo_slot_min} onChange={numero('intervalo_slot_min')}>
            {[5, 10, 15, 20, 30, 45, 60].map((n) => <option key={n} value={n}>{n} min</option>)}
          </select>
        </Campo>
        <Campo rotulo="Antecedência mínima para agendar" dica="Em minutos. Ex.: 60 = não aceita para daqui a menos de 1h.">
          <input type="number" min={0} value={f.antecedencia_min_minutos} onChange={numero('antecedencia_min_minutos')} />
        </Campo>
        <Campo rotulo="Cliente pode cancelar até" dica="Minutos antes do horário.">
          <input type="number" min={0} value={f.antecedencia_cancelamento_min} onChange={numero('antecedencia_cancelamento_min')} />
        </Campo>
        <Campo rotulo="Agenda aberta para os próximos" dica="Dias.">
          <input type="number" min={1} max={365} value={f.janela_max_dias} onChange={numero('janela_max_dias')} />
        </Campo>
        <Campo rotulo="Máx. de agendamentos futuros por cliente">
          <input type="number" min={1} max={50} value={f.max_agendamentos_futuros} onChange={numero('max_agendamentos_futuros')} />
        </Campo>
      </div>

      <Erro erro={erro} />
      {ok && <div className="alerta alerta-sucesso">Salvo ✓</div>}
      <button className="btn btn-primario" disabled={salvando}>Salvar</button>
    </form>
  );
}
