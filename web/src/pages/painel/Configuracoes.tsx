import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useBarbeariaAtual } from '../../contexts/BarbeariaContext';
import { mensagemErro, supabase, urlDoApp } from '../../lib/supabase';
import {
  centavosParaCampo, gerarSlug, lerMoeda, mascaraTelefone, formatarWhatsapp, moeda, normalizarWhatsapp,
} from '../../lib/formato';
import { usePortfolio } from '../../lib/consultas';
import { apagarFoto } from '../../lib/fotos';
import type { Barbearia, TipoSinal } from '../../lib/tipos';
import { AdicionarFotos, CampoFoto, GradeFotos } from '../../components/Fotos';
import { Bloqueios } from '../../components/Bloqueios';
import { BotaoCopiar, Campo, Erro, Modal, QrCode } from '../../components/ui';
import { qrCodeSvg } from '../../lib/qrcode';
import { SoDono } from './PainelLayout';

export function Configuracoes() {
  return <SoDono><Conteudo /></SoDono>;
}

function Conteudo() {
  const { barbearia, recarregar } = useBarbeariaAtual();
  const link = urlDoApp(`/b/${barbearia.slug}`);
  const [mostrarQr, setMostrarQr] = useState(false);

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
          <button type="button" className="btn btn-pequeno" onClick={() => setMostrarQr(true)}>QR Code</button>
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

      <Modal titulo="QR Code da barbearia" aberto={mostrarQr} aoFechar={() => setMostrarQr(false)}>
        <div className="pilha" style={{ textAlign: 'center' }}>
          <p className="suave">
            Imprima e cole no balcão, no espelho ou na porta. O cliente aponta a câmera e agenda um horário ou entra na fila.
          </p>
          <QrCode texto={link} tamanho={280} />
          <strong>{barbearia.nome}</strong>
          <small className="suave">Aponte a câmera para agendar ou entrar na fila</small>
          <a
            className="btn"
            download={`qrcode-${barbearia.slug}.svg`}
            href={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrCodeSvg(link))}`}
          >
            Baixar imagem
          </a>
          <button type="button" className="btn" onClick={() => window.print()}>Imprimir</button>
        </div>
      </Modal>

      <FormBarbearia key={barbearia.id + barbearia.slug} b={barbearia} aoSalvar={recarregar} />

      <FormSinal key={`sinal-${barbearia.id}`} b={barbearia} aoSalvar={recarregar} />

      <section className="card pilha">
        <h2>Fotos da barbearia</h2>
        <small className="suave">O ambiente, a fachada, os produtos. Aparecem na aba Fotos da sua página.</small>
        <Galeria barbeariaId={barbearia.id} />
      </section>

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
    logo_url: b.logo_url,
    capa_url: b.capa_url,
    instagram: b.instagram ?? '',
    agendamento_online: b.agendamento_online,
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
    // aceita "@perfil", "perfil" ou o link do Instagram
    const instagram = f.instagram.trim().replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/^@/, '').replace(/\/.*$/, '');
    if (instagram && !/^[A-Za-z0-9._]{1,30}$/.test(instagram)) return setErro('Instagram inválido. Use só o @ do perfil.');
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
        instagram: instagram || null,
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
      <Campo rotulo="Instagram" dica="Só o @ do perfil.">
        <input value={f.instagram} onChange={(e) => mudar('instagram', e.target.value)} placeholder="@suabarbearia" autoCapitalize="none" />
      </Campo>
      <div className="grade-2">
        <CampoFoto barbeariaId={b.id} pasta="marca" url={f.logo_url} aoMudar={(u) => mudar('logo_url', u)} rotulo="Logo" maxLado={512} />
        <Campo rotulo="Cor principal"><input type="color" value={f.cor_primaria} onChange={(e) => mudar('cor_primaria', e.target.value)} /></Campo>
      </div>
      <CampoFoto
        barbeariaId={b.id}
        pasta="marca"
        url={f.capa_url}
        aoMudar={(u) => mudar('capa_url', u)}
        rotulo="Foto de capa (topo da página)"
        formato="largo"
      />

      <h2 style={{ marginTop: 8 }}>Regras da agenda</h2>
      <label className="check">
        <input type="checkbox" checked={f.agendamento_online} onChange={(e) => mudar('agendamento_online', e.target.checked)} />
        Aceitar agendamento online
      </label>
      {!f.agendamento_online && (
        <small className="suave">A página mostra os serviços, mas não deixa marcar horário (útil em época de só ordem de chegada).</small>
      )}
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

/** Sinal via Pix no agendamento online (o dinheiro vai direto para a barbearia) */
function FormSinal({ b, aoSalvar }: { b: Barbearia; aoSalvar: () => Promise<unknown> }) {
  const [tipo, setTipo] = useState<TipoSinal>(b.sinal_tipo);
  const [percentual, setPercentual] = useState(String(b.sinal_tipo === 'percentual' ? b.sinal_valor : 30));
  const [fixo, setFixo] = useState(b.sinal_tipo === 'fixo' ? centavosParaCampo(b.sinal_valor) : '20,00');
  const [tipoFila, setTipoFila] = useState<TipoSinal>(b.sinal_fila_tipo ?? 'nenhum');
  const [percentualFila, setPercentualFila] = useState(String(b.sinal_fila_tipo === 'percentual' ? b.sinal_fila_valor : 30));
  const [fixoFila, setFixoFila] = useState(b.sinal_fila_tipo === 'fixo' ? centavosParaCampo(b.sinal_fila_valor) : '10,00');
  const [chave, setChave] = useState(b.pix_chave ?? '');
  const [nome, setNome] = useState(b.pix_nome ?? b.nome.slice(0, 25));
  const [cidade, setCidade] = useState(b.pix_cidade ?? '');
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const [salvando, setSalvando] = useState(false);

  const salvar = async (e: FormEvent) => {
    e.preventDefault();
    setErro(null);
    setOk(false);
    const lerValor = (t: TipoSinal, pct: string, fx: string, onde: string): number | string => {
      if (t === 'percentual') {
        const v = Number(pct);
        return Number.isInteger(v) && v >= 1 && v <= 100 ? v : `Porcentagem ${onde} de 1 a 100.`;
      }
      if (t === 'fixo') {
        const c = lerMoeda(fx);
        return c != null && c > 0 ? c : `Valor do sinal ${onde} inválido.`;
      }
      return 0;
    };
    const valor = lerValor(tipo, percentual, fixo, 'do agendamento');
    if (typeof valor === 'string') return setErro(valor);
    const valorFila = lerValor(tipoFila, percentualFila, fixoFila, 'da fila');
    if (typeof valorFila === 'string') return setErro(valorFila);
    if ((tipo !== 'nenhum' || tipoFila !== 'nenhum') && !chave.trim()) {
      return setErro('Informe a chave Pix que vai receber o sinal.');
    }
    setSalvando(true);
    const { error } = await supabase
      .from('barbearias')
      .update({
        sinal_tipo: tipo,
        sinal_valor: valor,
        sinal_fila_tipo: tipoFila,
        sinal_fila_valor: valorFila,
        pix_chave: chave.trim() || null,
        pix_nome: nome.trim().slice(0, 25) || null,
        pix_cidade: cidade.trim().slice(0, 15) || null,
      })
      .eq('id', b.id);
    setSalvando(false);
    if (error) return setErro(mensagemErro(error));
    setOk(true);
    await aoSalvar();
  };

  return (
    <form className="card pilha" onSubmit={salvar}>
      <h2>Sinal via Pix</h2>
      <small className="suave">
        Peça um sinal para garantir o horário e diminuir as faltas. O cliente paga pelo Pix direto para a sua conta;
        você marca “Recebi o Pix” no agendamento.
      </small>
      <strong>No agendamento</strong>
      <EscolhaSinal
        tipo={tipo} setTipo={setTipo}
        percentual={percentual} setPercentual={setPercentual}
        fixo={fixo} setFixo={setFixo}
        exemplo="corte"
      />
      <strong>Para entrar na fila</strong>
      <small className="suave">
        Quem entra na fila pelo link só ganha a vaga depois que você marca “Recebi o Pix” na tela da fila.
        Quem você coloca pelo balcão não paga sinal.
      </small>
      <EscolhaSinal
        tipo={tipoFila} setTipo={setTipoFila}
        percentual={percentualFila} setPercentual={setPercentualFila}
        fixo={fixoFila} setFixo={setFixoFila}
        exemplo="fila"
      />
      {(tipo !== 'nenhum' || tipoFila !== 'nenhum') && (
        <>
          <Campo rotulo="Chave Pix" dica="CPF/CNPJ (só números), e-mail, celular com +55 (ex.: +5511987654321) ou chave aleatória.">
            <input value={chave} onChange={(e) => setChave(e.target.value)} autoCapitalize="none" />
          </Campo>
          <div className="grade-2">
            <Campo rotulo="Nome de quem recebe" dica="Até 25 letras, como no banco.">
              <input value={nome} maxLength={25} onChange={(e) => setNome(e.target.value)} />
            </Campo>
            <Campo rotulo="Cidade" dica="Até 15 letras.">
              <input value={cidade} maxLength={15} onChange={(e) => setCidade(e.target.value)} placeholder="Sao Paulo" />
            </Campo>
          </div>
        </>
      )}
      <Erro erro={erro} />
      {ok && <div className="alerta alerta-sucesso">Salvo ✓</div>}
      <button className="btn btn-primario" disabled={salvando}>Salvar</button>
    </form>
  );
}

/** Sem sinal / % do valor / valor fixo */
function EscolhaSinal(props: {
  tipo: TipoSinal;
  setTipo: (t: TipoSinal) => void;
  percentual: string;
  setPercentual: (v: string) => void;
  fixo: string;
  setFixo: (v: string) => void;
  exemplo: 'corte' | 'fila';
}) {
  const { tipo, setTipo, percentual, setPercentual, fixo, setFixo, exemplo } = props;
  const pct = Number(percentual) || 0;
  return (
    <>
      <div className="abas">
        {(['nenhum', 'percentual', 'fixo'] as TipoSinal[]).map((t) => (
          <button key={t} type="button" className="aba" aria-pressed={tipo === t} onClick={() => setTipo(t)}>
            {t === 'nenhum' ? 'Sem sinal' : t === 'percentual' ? '% do valor' : 'Valor fixo'}
          </button>
        ))}
      </div>
      {tipo === 'percentual' && (
        <Campo
          rotulo="Porcentagem do total"
          dica={`Ex.: corte de ${moeda(4500)} com ${pct}% = ${moeda(Math.round((4500 * pct) / 100))}${
            exemplo === 'fila' ? '. O cliente escolhe o serviço ao entrar na fila.' : ''
          }`}
        >
          <input inputMode="numeric" value={percentual} onChange={(e) => setPercentual(e.target.value.replace(/\D/g, ''))} />
        </Campo>
      )}
      {tipo === 'fixo' && (
        <Campo rotulo="Valor do sinal (R$)" dica="Se o serviço custar menos, o sinal é o valor do serviço.">
          <input inputMode="decimal" value={fixo} onChange={(e) => setFixo(e.target.value)} />
        </Campo>
      )}
    </>
  );
}

function Galeria({ barbeariaId }: { barbeariaId: string }) {
  const qc = useQueryClient();
  const fotos = usePortfolio(barbeariaId, null);
  const [erro, setErro] = useState<string | null>(null);
  const recarregar = () => qc.invalidateQueries({ queryKey: ['portfolio', barbeariaId, null] });
  return (
    <>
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
        barbeariaId={barbeariaId}
        pasta="galeria"
        aoEnviar={async (urls) => {
          const { error } = await supabase
            .from('portfolio_fotos')
            .insert(urls.map((url) => ({ barbearia_id: barbeariaId, profissional_id: null, url })));
          if (error) setErro(mensagemErro(error));
          recarregar();
        }}
      />
      <Erro erro={erro} />
    </>
  );
}
