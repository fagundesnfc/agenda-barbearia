import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useBarbeariaAtual } from '../../contexts/BarbeariaContext';
import { mensagemErro, supabase } from '../../lib/supabase';
import { useHorarios, usePortfolio, useProfissionais, useProfissionalServicos, useServicos } from '../../lib/consultas';
import { apagarFoto } from '../../lib/fotos';
import { centavosParaCampo, duracao, lerMoeda, moeda } from '../../lib/formato';
import { NOMES_DIAS } from '../../lib/tz';
import { lerPercentual, percentual } from '../../lib/financeiro';
import { ROTULO_MODO, type ModoAtendimento, type Profissional } from '../../lib/tipos';
import { AdicionarFotos, CampoFoto, GradeFotos } from '../../components/Fotos';
import { Bloqueios } from '../../components/Bloqueios';
import { Campo, Carregando, Erro, Vazio } from '../../components/ui';
import { SoDono } from './PainelLayout';

export function ProfissionalDetalhe() {
  return <SoDono><Detalhe /></SoDono>;
}

function Detalhe() {
  const { id = '' } = useParams();
  const { barbearia } = useBarbeariaAtual();
  const profs = useProfissionais(barbearia.id);
  const p = profs.data?.find((x) => x.id === id);

  if (profs.isLoading) return <Carregando />;
  if (!p) return <Vazio>Profissional não encontrado.</Vazio>;

  return (
    <div className="pilha" style={{ maxWidth: 720 }}>
      <Link to="/painel/profissionais" className="btn btn-fantasma btn-pequeno" style={{ paddingLeft: 0, alignSelf: 'flex-start' }}>
        ← Profissionais
      </Link>
      <h1>{p.nome}</h1>
      <Secao titulo="Dados"><Dados p={p} /></Secao>
      <Secao titulo="Como atende"><ModoAtendimentoProf p={p} /></Secao>
      <Secao titulo="Fotos dos trabalhos"><Portfolio p={p} /></Secao>
      <Secao titulo="Serviços que realiza"><ServicosDoProfissional p={p} /></Secao>
      <Secao titulo="Horário de trabalho"><EditorHorarios p={p} /></Secao>
      <Secao titulo="Folgas, férias e bloqueios">
        <Bloqueios barbeariaId={barbearia.id} profissionalId={p.id} tz={barbearia.timezone} />
      </Secao>
    </div>
  );
}

function Secao({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className="card pilha">
      <h2>{titulo}</h2>
      {children}
    </section>
  );
}

function Mensagem({ erro, ok }: { erro: string | null; ok: boolean }) {
  if (erro) return <Erro erro={erro} />;
  if (ok) return <div className="alerta alerta-sucesso">Salvo ✓</div>;
  return null;
}

function Dados({ p }: { p: Profissional }) {
  const qc = useQueryClient();
  const [nome, setNome] = useState(p.nome);
  const [bio, setBio] = useState(p.bio ?? '');
  const [foto, setFoto] = useState<string | null>(p.foto_url);
  const [pix, setPix] = useState(p.pix_chave ?? '');
  const [ativo, setAtivo] = useState(p.ativo);
  const [ordem, setOrdem] = useState(p.ordem);
  const [comissao, setComissao] = useState(String(Number(p.comissao_percentual ?? 0)).replace('.', ','));
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState(false);

  const salvar = async () => {
    setErro(null);
    setOk(false);
    const pct = lerPercentual(comissao);
    if (pct == null) return setErro('Comissão inválida. Use um número de 0 a 100, ex.: 50 ou 37,5.');
    const { error } = await supabase
      .from('profissionais')
      .update({
        nome: nome.trim(), bio: bio.trim() || null, foto_url: foto, ativo, ordem,
        pix_chave: pix.trim() || null,
        comissao_percentual: pct,
      })
      .eq('id', p.id);
    if (error) return setErro(mensagemErro(error));
    setOk(true);
    qc.invalidateQueries({ queryKey: ['profissionais', p.barbearia_id] });
  };

  return (
    <>
      <Campo rotulo="Nome"><input value={nome} onChange={(e) => setNome(e.target.value)} /></Campo>
      <Campo rotulo="Apresentação curta" dica="Aparece para o cliente na hora de escolher.">
        <input value={bio} onChange={(e) => setBio(e.target.value)} placeholder="Ex.: especialista em degradê" />
      </Campo>
      <CampoFoto barbeariaId={p.barbearia_id} pasta="equipe" url={foto} aoMudar={setFoto} formato="redondo" rotulo="Foto" />
      <Campo rotulo="Chave Pix (para pagar a comissão)" dica="Gera o Pix copia e cola na tela Comissões. Celular no formato +5511987654321.">
        <input value={pix} onChange={(e) => setPix(e.target.value)} autoCapitalize="none" maxLength={77} />
      </Campo>
      <Campo rotulo="Ordem de exibição"><input type="number" value={ordem} onChange={(e) => setOrdem(Number(e.target.value))} /></Campo>
      <Campo rotulo="Comissão (%)" dica="Sobre o valor pago pelo cliente. Dá para usar um % diferente por serviço logo abaixo. Dono que não tira comissão: 0.">
        <input inputMode="decimal" value={comissao} onChange={(e) => setComissao(e.target.value)} placeholder="50" />
      </Campo>
      <label className="check">
        <input type="checkbox" checked={ativo} onChange={(e) => setAtivo(e.target.checked)} />
        Ativo (aparece para agendamento)
      </label>
      <Mensagem erro={erro} ok={ok} />
      <button className="btn btn-primario" onClick={salvar}>Salvar dados</button>
    </>
  );
}

function ServicosDoProfissional({ p }: { p: Profissional }) {
  const qc = useQueryClient();
  const servicos = useServicos(p.barbearia_id);
  const vinculos = useProfissionalServicos(p.barbearia_id);
  // servico_id → { preço, duração } (campos de texto; vazio = usa o padrão do serviço)
  const [marcados, setMarcados] = useState<Record<string, { preco: string; dur: string; pct: string }>>({});
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState(false);

  useEffect(() => {
    if (!vinculos.data) return;
    const m: Record<string, { preco: string; dur: string; pct: string }> = {};
    for (const v of vinculos.data.filter((v) => v.profissional_id === p.id)) {
      m[v.servico_id] = {
        preco: v.preco_centavos != null ? centavosParaCampo(v.preco_centavos) : '',
        dur: v.duracao_min != null ? String(v.duracao_min) : '',
        pct: v.comissao_percentual != null ? String(Number(v.comissao_percentual)).replace('.', ',') : '',
      };
    }
    setMarcados(m);
  }, [vinculos.data, p.id]);

  const salvar = async () => {
    setErro(null);
    setOk(false);
    const linhas = [];
    for (const [servico_id, v] of Object.entries(marcados)) {
      const preco = v.preco.trim() ? lerMoeda(v.preco) : null;
      if (v.preco.trim() && preco == null) return setErro('Preço inválido.');
      const dur = v.dur.trim() ? Number(v.dur) : null;
      if (dur != null && (!Number.isInteger(dur) || dur < 5)) return setErro('Duração inválida (mínimo 5 min).');
      const pct = v.pct.trim() ? lerPercentual(v.pct) : null;
      if (v.pct.trim() && pct == null) return setErro('Comissão inválida (0 a 100).');
      linhas.push({
        barbearia_id: p.barbearia_id, profissional_id: p.id, servico_id,
        preco_centavos: preco, duracao_min: dur, comissao_percentual: pct,
      });
    }
    const ids = linhas.map((l) => l.servico_id);
    let resp = await supabase.from('profissional_servicos').delete().eq('profissional_id', p.id)
      .not('servico_id', 'in', `(${ids.length ? ids.join(',') : '00000000-0000-0000-0000-000000000000'})`);
    if (!resp.error && linhas.length) {
      resp = await supabase.from('profissional_servicos').upsert(linhas, { onConflict: 'profissional_id,servico_id' });
    }
    if (resp.error) return setErro(mensagemErro(resp.error));
    setOk(true);
    qc.invalidateQueries({ queryKey: ['profissional_servicos', p.barbearia_id] });
  };

  if (servicos.isLoading || vinculos.isLoading) return <Carregando />;
  if (!servicos.data?.length) return <small className="suave">Cadastre serviços primeiro.</small>;

  return (
    <>
      <small className="suave">
        Deixe preço, duração ou comissão em branco para usar o padrão
        (serviço: preço e duração; profissional: comissão de {percentual(p.comissao_percentual)}).
      </small>
      {servicos.data.map((s) => {
        const m = marcados[s.id];
        return (
          <div key={s.id} className="pilha" style={{ borderBottom: '1px solid var(--borda)', paddingBottom: 8 }}>
            <label className="check">
              <input
                type="checkbox"
                checked={Boolean(m)}
                onChange={(e) =>
                  setMarcados((x) => {
                    const n = { ...x };
                    if (e.target.checked) n[s.id] = { preco: '', dur: '', pct: '' };
                    else delete n[s.id];
                    return n;
                  })
                }
              />
              <span className="cresce">
                {s.nome} {!s.ativo && <span className="badge">inativo</span>}
                <br />
                <small className="suave">padrão: {moeda(s.preco_centavos)} · {duracao(s.duracao_min)}</small>
              </span>
            </label>
            {m && (
              <div className="grade-2" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
                <input
                  aria-label={`Preço de ${s.nome}`}
                  placeholder={`Preço (${centavosParaCampo(s.preco_centavos)})`}
                  value={m.preco}
                  inputMode="decimal"
                  onChange={(e) => setMarcados((x) => ({ ...x, [s.id]: { ...m, preco: e.target.value } }))}
                />
                <input
                  aria-label={`Duração de ${s.nome}`}
                  placeholder={`Minutos (${s.duracao_min})`}
                  value={m.dur}
                  inputMode="numeric"
                  onChange={(e) => setMarcados((x) => ({ ...x, [s.id]: { ...m, dur: e.target.value.replace(/\D/g, '') } }))}
                />
                <input
                  aria-label={`Comissão de ${s.nome}`}
                  placeholder={`Comissão (${percentual(p.comissao_percentual)})`}
                  value={m.pct}
                  inputMode="decimal"
                  onChange={(e) => setMarcados((x) => ({ ...x, [s.id]: { ...m, pct: e.target.value } }))}
                />
              </div>
            )}
          </div>
        );
      })}
      <Mensagem erro={erro} ok={ok} />
      <button className="btn btn-primario" onClick={salvar}>Salvar serviços</button>
    </>
  );
}

interface Faixa { inicio: string; fim: string }

function EditorHorarios({ p }: { p: Profissional }) {
  const qc = useQueryClient();
  const horarios = useHorarios(p.id);
  const [dias, setDias] = useState<Faixa[][]>(() => Array.from({ length: 7 }, () => []));
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState(false);

  useEffect(() => {
    if (!horarios.data) return;
    const d: Faixa[][] = Array.from({ length: 7 }, () => []);
    for (const h of horarios.data) d[h.dia_semana].push({ inicio: h.inicio.slice(0, 5), fim: h.fim.slice(0, 5) });
    setDias(d);
  }, [horarios.data]);

  const alterar = (dia: number, fn: (f: Faixa[]) => Faixa[]) =>
    setDias((x) => x.map((f, i) => (i === dia ? fn(f) : f)));

  const salvar = async () => {
    setErro(null);
    setOk(false);
    const faixas = dias.flatMap((f, dia) => f.map((x) => ({ dia_semana: dia, ...x })));
    for (const f of faixas) {
      if (!f.inicio || !f.fim || f.fim <= f.inicio) {
        return setErro(`${NOMES_DIAS[f.dia_semana]}: o fim precisa ser depois do início.`);
      }
    }
    for (let d = 0; d < 7; d++) {
      const ord = [...dias[d]].sort((a, b) => a.inicio.localeCompare(b.inicio));
      for (let i = 1; i < ord.length; i++) {
        if (ord[i].inicio < ord[i - 1].fim) return setErro(`${NOMES_DIAS[d]}: faixas sobrepostas.`);
      }
    }
    const { error } = await supabase.rpc('salvar_horarios_profissional', { p_profissional: p.id, p_faixas: faixas });
    if (error) return setErro(mensagemErro(error));
    setOk(true);
    qc.invalidateQueries({ queryKey: ['horarios', p.id] });
  };

  const copiarSegundaParaTodos = () =>
    setDias((x) => x.map((f, i) => (i >= 2 && i <= 6 ? x[1].map((y) => ({ ...y })) : f)));

  if (horarios.isLoading) return <Carregando />;

  return (
    <div className="tabela-horarios pilha">
      <small className="suave">
        Use duas faixas para ter intervalo de almoço (ex.: 09:00–12:00 e 13:00–19:00). Dia sem faixa = folga.
      </small>
      {dias.map((faixas, dia) => (
        <div key={dia} className="pilha" style={{ borderBottom: '1px solid var(--borda)', paddingBottom: 10 }}>
          <div className="linha-entre">
            <strong>{NOMES_DIAS[dia]}</strong>
            {faixas.length === 0 && <span className="badge">folga</span>}
          </div>
          {faixas.map((f, i) => (
            <div key={i} className="faixa">
              <input type="time" value={f.inicio} aria-label="Início"
                onChange={(e) => alterar(dia, (x) => x.map((y, j) => (j === i ? { ...y, inicio: e.target.value } : y)))} />
              <input type="time" value={f.fim} aria-label="Fim"
                onChange={(e) => alterar(dia, (x) => x.map((y, j) => (j === i ? { ...y, fim: e.target.value } : y)))} />
              <button type="button" className="btn btn-pequeno btn-fantasma" aria-label="Remover faixa"
                onClick={() => alterar(dia, (x) => x.filter((_, j) => j !== i))}>✕</button>
            </div>
          ))}
          <button
            type="button"
            className="btn btn-pequeno"
            style={{ alignSelf: 'flex-start' }}
            onClick={() =>
              alterar(dia, (x) => [...x, x.length ? { inicio: x[x.length - 1].fim, fim: '19:00' } : { inicio: '09:00', fim: '12:00' }])
            }
          >
            + faixa
          </button>
        </div>
      ))}
      <button type="button" className="btn btn-fantasma btn-pequeno" onClick={copiarSegundaParaTodos}>
        Copiar segunda-feira para terça a sábado
      </button>
      <Mensagem erro={erro} ok={ok} />
      <button className="btn btn-primario" onClick={salvar}>Salvar horários</button>
    </div>
  );
}

function ModoAtendimentoProf({ p }: { p: Profissional }) {
  const qc = useQueryClient();
  const [erro, setErro] = useState<string | null>(null);
  const mudar = async (modo: ModoAtendimento) => {
    setErro(null);
    const { error } = await supabase.rpc('definir_modo_atendimento', { p_profissional: p.id, p_modo: modo });
    if (error) return setErro(mensagemErro(error));
    qc.invalidateQueries({ queryKey: ['profissionais', p.barbearia_id] });
  };
  return (
    <>
      <div className="seletor-modo">
        {(['agenda', 'ambos', 'fila'] as ModoAtendimento[]).map((m) => (
          <button key={m} type="button" className="aba" aria-pressed={p.modo_atendimento === m} onClick={() => mudar(m)}>
            {ROTULO_MODO[m]}
          </button>
        ))}
      </div>
      <small className="suave">
        Ordem de chegada: o cliente entra na fila pelo link ou no balcão. O próprio profissional também pode mudar isso na tela Fila.
      </small>
      <Erro erro={erro} />
    </>
  );
}

function Portfolio({ p }: { p: Profissional }) {
  const qc = useQueryClient();
  const fotos = usePortfolio(p.barbearia_id, p.id);
  const [erro, setErro] = useState<string | null>(null);
  const recarregar = () => qc.invalidateQueries({ queryKey: ['portfolio', p.barbearia_id, p.id] });

  return (
    <>
      <small className="suave">Cortes, barbas e acabamentos. Aparecem na página pública, no perfil do profissional.</small>
      <GradeFotos
        fotos={(fotos.data ?? []).map((f) => ({ id: f.id, url: f.url, legenda: f.legenda }))}
        aoRemover={async (i) => {
          const f = fotos.data![i];
          if (!window.confirm('Remover esta foto?')) return;
          const { error } = await supabase.from('portfolio_fotos').delete().eq('id', f.id);
          if (error) return setErro(mensagemErro(error));
          await apagarFoto(f.url).catch(() => undefined);
          recarregar();
        }}
      />
      <AdicionarFotos
        barbeariaId={p.barbearia_id}
        pasta="portfolio"
        aoEnviar={async (urls) => {
          const { error } = await supabase
            .from('portfolio_fotos')
            .insert(urls.map((url) => ({ barbearia_id: p.barbearia_id, profissional_id: p.id, url })));
          if (error) setErro(mensagemErro(error));
          recarregar();
        }}
      />
      <Erro erro={erro} />
    </>
  );
}
