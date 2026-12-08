import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useBarbeariaAtual } from '../../contexts/BarbeariaContext';
import { mensagemErro, supabase } from '../../lib/supabase';
import { useComissoes, useProfissionais } from '../../lib/consultas';
import { moeda } from '../../lib/formato';
import { pixCopiaECola } from '../../lib/pix';
import { diaMes, limitesDoMes, percentual, somarMeses } from '../../lib/financeiro';
import { diaDaSemana, hojeNoFuso, somarDias } from '../../lib/tz';
import { FORMAS_PAGAMENTO, ROTULO_FORMA, type Comissao, type FormaPagamento, type Profissional } from '../../lib/tipos';
import { BotaoCopiar, Carregando, Erro, QrCode, Vazio } from '../../components/ui';

type Atalho = 'semana' | 'semana-passada' | 'mes' | 'mes-passado';

/** Segunda-feira da semana da data */
function inicioDaSemana(data: string): string {
  return somarDias(data, -((diaDaSemana(data) + 6) % 7));
}

function periodoDoAtalho(a: Atalho, hoje: string): [string, string] {
  if (a === 'semana') return [inicioDaSemana(hoje), somarDias(inicioDaSemana(hoje), 6)];
  if (a === 'semana-passada') {
    const ini = somarDias(inicioDaSemana(hoje), -7);
    return [ini, somarDias(ini, 6)];
  }
  if (a === 'mes') return limitesDoMes(hoje);
  return limitesDoMes(somarMeses(hoje, -1));
}

const ROTULO_ATALHO: Record<Atalho, string> = {
  semana: 'Esta semana',
  'semana-passada': 'Semana passada',
  mes: 'Este mês',
  'mes-passado': 'Mês passado',
};

interface Resumo {
  atendimentos: number;
  base: number;
  total: number;
  pago: number;
  aberto: number;
}

function resumir(lista: Comissao[]): Resumo {
  const r: Resumo = { atendimentos: lista.length, base: 0, total: 0, pago: 0, aberto: 0 };
  for (const c of lista) {
    r.base += c.base_centavos;
    r.total += c.valor_centavos;
    if (c.pagamento_id) r.pago += c.valor_centavos;
    else r.aberto += c.valor_centavos;
  }
  return r;
}

export function Comissoes() {
  const { barbearia, ehDono, meuProfissionalId } = useBarbeariaAtual();
  const hoje = hojeNoFuso(barbearia.timezone);
  const [atalho, setAtalho] = useState<Atalho | null>('mes');
  const [periodo, setPeriodo] = useState<[string, string]>(() => limitesDoMes(hoje));
  const [de, ate] = periodo;
  const comissoes = useComissoes(barbearia.id, de, ate);
  const profs = useProfissionais(barbearia.id);

  const escolherAtalho = (a: Atalho) => {
    setAtalho(a);
    setPeriodo(periodoDoAtalho(a, hoje));
  };

  if (!ehDono && !meuProfissionalId) {
    return <Vazio>Seu usuário ainda não está ligado a um profissional. Peça ao dono para fazer o vínculo em Equipe.</Vazio>;
  }

  const lista = comissoes.data ?? [];
  const visiveis = (profs.data ?? []).filter((p) =>
    ehDono ? p.ativo || lista.some((c) => c.profissional_id === p.id) : p.id === meuProfissionalId);

  return (
    <div className="pilha" style={{ maxWidth: 820 }}>
      <h1 style={{ margin: 0 }}>{ehDono ? 'Comissões' : 'Minhas comissões'}</h1>

      <div className="abas" role="group" aria-label="Período">
        {(Object.keys(ROTULO_ATALHO) as Atalho[]).map((a) => (
          <button key={a} className="aba" aria-pressed={atalho === a} onClick={() => escolherAtalho(a)}>
            {ROTULO_ATALHO[a]}
          </button>
        ))}
      </div>
      <div className="linha" style={{ flexWrap: 'nowrap' }}>
        <input type="date" value={de} aria-label="De" style={{ minHeight: 36 }}
          onChange={(e) => { if (e.target.value) { setAtalho(null); setPeriodo([e.target.value, ate < e.target.value ? e.target.value : ate]); } }} />
        <small className="suave">até</small>
        <input type="date" value={ate} aria-label="Até" style={{ minHeight: 36 }}
          onChange={(e) => { if (e.target.value) { setAtalho(null); setPeriodo([de > e.target.value ? e.target.value : de, e.target.value]); } }} />
      </div>

      {comissoes.isLoading || profs.isLoading ? (
        <Carregando />
      ) : comissoes.error ? (
        <Erro erro={comissoes.error} />
      ) : visiveis.length === 0 ? (
        <Vazio>Nenhum profissional cadastrado.</Vazio>
      ) : (
        visiveis.map((p) => (
          <CartaoProfissional
            key={p.id}
            p={p}
            comissoes={lista.filter((c) => c.profissional_id === p.id)}
            de={de}
            ate={ate}
            podePagar={ehDono}
          />
        ))
      )}

      {ehDono && (
        <small className="suave">
          O % de cada profissional (e, se quiser, por serviço) fica em Profissionais. A comissão é calculada
          quando o atendimento é marcado como “Atendido”, sobre o valor que o cliente pagou.
          Pagou errado? Estorne o pagamento no Financeiro.
        </small>
      )}
    </div>
  );
}

function CartaoProfissional({
  p, comissoes, de, ate, podePagar,
}: {
  p: Profissional;
  comissoes: Comissao[];
  de: string;
  ate: string;
  podePagar: boolean;
}) {
  const { barbearia } = useBarbeariaAtual();
  const qc = useQueryClient();
  const [verLista, setVerLista] = useState(false);
  const [forma, setForma] = useState<FormaPagamento>('pix');
  const [erro, setErro] = useState<string | null>(null);
  const [pagando, setPagando] = useState(false);
  const r = resumir(comissoes);

  const pagar = async () => {
    if (!window.confirm(`Registrar o pagamento de ${moeda(r.aberto)} para ${p.nome} (${diaMes(de)} a ${diaMes(ate)})?`)) return;
    setPagando(true);
    setErro(null);
    const { error } = await supabase.rpc('pagar_comissoes', {
      p_barbearia: barbearia.id,
      p_profissional: p.id,
      p_de: de,
      p_ate: ate,
      p_forma: forma,
    });
    setPagando(false);
    if (error) return setErro(mensagemErro(error));
    qc.invalidateQueries({ queryKey: ['comissoes'] });
    qc.invalidateQueries({ queryKey: ['lancamentos'] });
  };

  return (
    <section className="card pilha">
      <div className="linha-entre">
        <h2 style={{ margin: 0 }}>{p.nome}</h2>
        {podePagar ? (
          <Link to={`/painel/profissionais/${p.id}`} className="suave" style={{ fontSize: '0.85rem' }}>
            {percentual(p.comissao_percentual)} padrão
          </Link>
        ) : (
          <small className="suave">{percentual(p.comissao_percentual)} padrão</small>
        )}
      </div>

      <div className="numeros">
        <div className="numero"><small>Atendimentos</small><strong>{r.atendimentos}</strong></div>
        <div className="numero"><small>Faturado</small><strong>{moeda(r.base)}</strong></div>
        <div className="numero"><small>Comissão</small><strong>{moeda(r.total)}</strong></div>
        <div className="numero">
          <small>A pagar</small>
          <strong className={r.aberto > 0 ? 'valor-saida' : undefined}>{moeda(r.aberto)}</strong>
        </div>
      </div>
      {r.pago > 0 && <small className="suave">Já pago no período: {moeda(r.pago)}</small>}

      {podePagar && r.aberto > 0 && forma === 'pix' && (
        p.pix_chave ? (
          <PixDaComissao p={p} valor={r.aberto} cidade={barbearia.pix_cidade} />
        ) : (
          <small className="suave">
            Cadastre o Pix de {p.nome} em <Link to={`/painel/profissionais/${p.id}`}>Profissionais</Link> para gerar o código de pagamento.
          </small>
        )
      )}
      {!podePagar && <MeuPix p={p} />}
      {podePagar && r.aberto > 0 && (
        <div className="linha">
          <select value={forma} onChange={(e) => setForma(e.target.value as FormaPagamento)} style={{ width: 'auto', minHeight: 36 }} aria-label="Forma de pagamento">
            {FORMAS_PAGAMENTO.map((f) => <option key={f} value={f}>{ROTULO_FORMA[f]}</option>)}
          </select>
          <button className="btn btn-primario btn-pequeno" disabled={pagando} onClick={pagar}>
            {forma === 'pix' && p.pix_chave ? `Já paguei ${moeda(r.aberto)}` : `Pagar ${moeda(r.aberto)}`}
          </button>
        </div>
      )}
      <Erro erro={erro} />

      {comissoes.length > 0 && (
        <button className="btn btn-fantasma btn-pequeno" style={{ alignSelf: 'flex-start', paddingLeft: 0 }} onClick={() => setVerLista(!verLista)}>
          {verLista ? 'Esconder atendimentos' : 'Ver atendimentos'}
        </button>
      )}
      {verLista && (
        <ul className="lista">
          {comissoes.map((c) => (
            <li key={c.id} className="item-lista">
              <span className="cresce">
                <strong className="num">{diaMes(c.data)}</strong>{' '}
                <small className="suave">atendimento de {moeda(c.base_centavos)}</small>
              </span>
              <span style={{ textAlign: 'right' }}>
                <strong className="num">{moeda(c.valor_centavos)}</strong>
                <br />
                <span className={`badge ${c.pagamento_id ? 'badge-confirmado' : 'badge-faltou'}`}>
                  {c.pagamento_id ? 'pago' : 'a pagar'}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Pix copia-e-cola com o valor da comissão, para pagar pelo app do banco */
function PixDaComissao({ p, valor, cidade }: { p: Profissional; valor: number; cidade: string | null }) {
  const [aberto, setAberto] = useState(false);
  const codigo = pixCopiaECola({
    chave: p.pix_chave!,
    nome: p.nome,
    cidade: cidade ?? 'BRASIL',
    valorCentavos: valor,
    identificador: 'COMISSAO',
  });
  return (
    <div className="card card-plano pilha sinal-pix">
      <div className="linha-entre">
        <span><strong>Pix para {p.nome}</strong><br /><small className="suave">{p.pix_chave}</small></span>
        <strong className="num">{moeda(valor)}</strong>
      </div>
      <div className="linha">
        <BotaoCopiar texto={codigo} rotulo="Copiar Pix copia e cola" />
        <button className="btn btn-pequeno btn-fantasma" onClick={() => setAberto(!aberto)}>
          {aberto ? 'Esconder QR' : 'Ver QR Code'}
        </button>
      </div>
      {aberto && <div style={{ textAlign: 'center' }}><QrCode texto={codigo} tamanho={200} /></div>}
      <small className="suave">Pague no app do banco e depois toque em “Já paguei” para registrar.</small>
    </div>
  );
}

/** O profissional cadastra a própria chave Pix para receber a comissão */
function MeuPix({ p }: { p: Profissional }) {
  const qc = useQueryClient();
  const [chave, setChave] = useState(p.pix_chave ?? '');
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const salvar = async () => {
    setErro(null);
    setOk(false);
    const { error } = await supabase.rpc('definir_pix_profissional', { p_profissional: p.id, p_chave: chave });
    if (error) return setErro(mensagemErro(error));
    setOk(true);
    qc.invalidateQueries({ queryKey: ['profissionais', p.barbearia_id] });
  };
  return (
    <div className="pilha">
      <label className="campo">
        <span>Seu Pix para receber a comissão</span>
        <div className="linha" style={{ flexWrap: 'nowrap' }}>
          <input value={chave} onChange={(e) => { setChave(e.target.value); setOk(false); }} placeholder="CPF, e-mail, celular ou chave aleatória" autoCapitalize="none" />
          <button type="button" className="btn btn-pequeno" onClick={salvar}>{ok ? 'Salvo ✓' : 'Salvar'}</button>
        </div>
      </label>
      <Erro erro={erro} />
    </div>
  );
}
