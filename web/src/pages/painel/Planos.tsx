import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useBarbeariaAtual } from '../../contexts/BarbeariaContext';
import { mensagemErro, supabase } from '../../lib/supabase';
import { useClientesResumo, usePlanos, usePlanosVendidos, useServicos } from '../../lib/consultas';
import { centavosParaCampo, formatarWhatsapp, lerMoeda, linkWhatsapp, moeda } from '../../lib/formato';
import { dataCurta, hojeNoFuso, somarDias } from '../../lib/tz';
import { diasEntre } from '../../lib/financeiro';
import { FORMAS_PAGAMENTO, ROTULO_FORMA, type FormaPagamento, type Plano, type TipoPlano } from '../../lib/tipos';
import { Campo, Carregando, Erro, Modal, Vazio } from '../../components/ui';

/** Pacotes e assinaturas para os clientes */
export function Planos() {
  const { barbearia, ehDono } = useBarbeariaAtual();
  const hoje = hojeNoFuso(barbearia.timezone);
  const planos = usePlanos(barbearia.id);
  const vendidos = usePlanosVendidos(barbearia.id);
  const [editando, setEditando] = useState<Plano | 'novo' | null>(null);
  const [vendendo, setVendendo] = useState<{ clienteId?: string; planoId?: string } | null>(null);

  const ativos = (planos.data ?? []).filter((p) => p.ativo);

  return (
    <div className="pilha" style={{ maxWidth: 820 }}>
      <div className="linha-entre">
        <h1 style={{ margin: 0 }}>Planos</h1>
        <div className="linha">
          {ehDono && <button className="btn" onClick={() => setEditando('novo')}>+ Novo plano</button>}
          {ativos.length > 0 && <button className="btn btn-primario" onClick={() => setVendendo({})}>Vender</button>}
        </div>
      </div>
      <p className="suave" style={{ margin: 0 }}>
        Pacotes (ex.: 4 cortes em 60 dias) e assinaturas (ex.: clube mensal). O cliente paga na venda; depois, é só
        fechar o atendimento com a forma “Plano”.
      </p>

      {planos.isLoading ? (
        <Carregando />
      ) : (planos.data ?? []).length === 0 ? (
        <Vazio>Nenhum plano ainda. {ehDono ? 'Crie o primeiro: um clube mensal costuma fidelizar bem.' : ''}</Vazio>
      ) : (
        <div className="grade-2">
          {planos.data!.map((p) => (
            <div key={p.id} className="card pilha plano">
              <div className="linha-entre" style={{ alignItems: 'flex-start' }}>
                <div>
                  <span className="badge">{p.tipo === 'assinatura' ? 'Assinatura' : 'Pacote'}</span>
                  {!p.ativo && <span className="badge" style={{ marginLeft: 4 }}>inativo</span>}
                  <h3 style={{ margin: '6px 0 0' }}>{p.nome}</h3>
                </div>
                <strong className="plano-preco num">{moeda(p.preco_centavos)}</strong>
              </div>
              <small className="suave">
                {p.usos == null ? 'Ilimitado' : `${p.usos} atendimento${p.usos > 1 ? 's' : ''}`} · vale {p.validade_dias} dias
              </small>
              <div className="linha">
                {ehDono && <button className="btn btn-pequeno" onClick={() => setEditando(p)}>Editar</button>}
                {p.ativo && <button className="btn btn-pequeno" onClick={() => setVendendo({ planoId: p.id })}>Vender</button>}
              </div>
            </div>
          ))}
        </div>
      )}

      <h2 style={{ marginTop: 12 }}>Clientes com plano</h2>
      {vendidos.isLoading ? (
        <Carregando />
      ) : (vendidos.data ?? []).length === 0 ? (
        <Vazio>Nenhum plano vendido em vigor.</Vazio>
      ) : (
        <div className="card">
          <ul className="lista">
            {vendidos.data!.map((v) => {
              const vence = diasEntre(hoje, v.fim);
              const restantes = v.usos_total == null ? null : v.usos_total - v.usos_feitos;
              return (
                <li key={v.id} className="item-lista" style={{ alignItems: 'flex-start' }}>
                  <span style={{ minWidth: 0 }}>
                    <strong>{v.cliente_nome}</strong> <small className="suave">· {v.nome}</small>
                    <br />
                    <small className={vence < 0 ? 'valor-saida' : vence <= 5 ? 'valor-saida' : 'suave'}>
                      {vence < 0 ? `venceu em ${dataCurta(v.fim)}` : vence === 0 ? 'vence hoje' : `vence em ${vence} dia${vence > 1 ? 's' : ''} (${dataCurta(v.fim)})`}
                      {' · '}
                      {restantes == null ? `${v.usos_feitos} uso${v.usos_feitos === 1 ? '' : 's'}` : `${restantes} de ${v.usos_total} restantes`}
                    </small>
                  </span>
                  <span className="linha" style={{ justifyContent: 'flex-end' }}>
                    {(vence <= 5 || restantes === 0) && (
                      <button className="btn btn-pequeno" onClick={() => setVendendo({ clienteId: v.cliente_id })}>Renovar</button>
                    )}
                    <a
                      className="btn btn-pequeno btn-fantasma"
                      href={linkWhatsapp(
                        v.cliente_whatsapp,
                        `Oi, ${v.cliente_nome.split(' ')[0]}! Seu plano "${v.nome}" ${vence < 0 ? 'venceu' : `vence em ${dataCurta(v.fim)}`}. Quer renovar? 💈`,
                      )}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`WhatsApp ${formatarWhatsapp(v.cliente_whatsapp)}`}
                    >
                      💬
                    </a>
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {editando && <FormPlano plano={editando === 'novo' ? null : editando} aoFechar={() => setEditando(null)} />}
      {vendendo && (
        <VenderPlano
          clienteId={vendendo.clienteId}
          planoId={vendendo.planoId}
          aoFechar={() => setVendendo(null)}
        />
      )}
    </div>
  );
}

function FormPlano({ plano, aoFechar }: { plano: Plano | null; aoFechar: () => void }) {
  const { barbearia } = useBarbeariaAtual();
  const servicos = useServicos(barbearia.id);
  const qc = useQueryClient();
  const [tipo, setTipo] = useState<TipoPlano>(plano?.tipo ?? 'assinatura');
  const [nome, setNome] = useState(plano?.nome ?? '');
  const [descricao, setDescricao] = useState(plano?.descricao ?? '');
  const [preco, setPreco] = useState(plano ? centavosParaCampo(plano.preco_centavos) : '');
  const [ilimitado, setIlimitado] = useState(plano ? plano.usos == null : true);
  const [usos, setUsos] = useState(String(plano?.usos ?? 4));
  const [validade, setValidade] = useState(String(plano?.validade_dias ?? 30));
  const [cobertos, setCobertos] = useState<string[]>(plano?.servico_ids ?? []);
  const [ativo, setAtivo] = useState(plano?.ativo ?? true);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const salvar = async (e: FormEvent) => {
    e.preventDefault();
    const centavos = lerMoeda(preco);
    if (centavos == null) return setErro('Preço inválido. Ex.: 99,90');
    const dias = Number(validade);
    if (!Number.isInteger(dias) || dias < 1) return setErro('Validade em dias, ex.: 30.');
    const qtd = tipo === 'assinatura' && ilimitado ? null : Number(usos);
    if (qtd != null && (!Number.isInteger(qtd) || qtd < 1)) return setErro('Quantidade de atendimentos inválida.');
    setSalvando(true);
    setErro(null);
    const dados = {
      nome: nome.trim(), descricao: descricao.trim() || null, tipo, preco_centavos: centavos,
      usos: qtd, validade_dias: dias, servico_ids: cobertos, ativo,
    };
    const { error } = plano
      ? await supabase.from('planos').update(dados).eq('id', plano.id)
      : await supabase.from('planos').insert({ ...dados, barbearia_id: barbearia.id });
    setSalvando(false);
    if (error) return setErro(mensagemErro(error));
    qc.invalidateQueries({ queryKey: ['planos', barbearia.id] });
    aoFechar();
  };

  return (
    <Modal titulo={plano ? 'Editar plano' : 'Novo plano'} aberto aoFechar={aoFechar}>
      <form className="pilha" onSubmit={salvar}>
        <div className="abas">
          <button type="button" className="aba" aria-pressed={tipo === 'assinatura'} onClick={() => setTipo('assinatura')}>Assinatura</button>
          <button type="button" className="aba" aria-pressed={tipo === 'pacote'} onClick={() => { setTipo('pacote'); setIlimitado(false); }}>Pacote</button>
        </div>
        <Campo rotulo="Nome"><input required value={nome} onChange={(e) => setNome(e.target.value)} placeholder={tipo === 'assinatura' ? 'Clube do Corte' : '4 cortes'} /></Campo>
        <Campo rotulo="Descrição (opcional)"><input value={descricao} onChange={(e) => setDescricao(e.target.value)} /></Campo>
        <div className="grade-2" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <Campo rotulo="Preço (R$)"><input required inputMode="decimal" value={preco} onChange={(e) => setPreco(e.target.value)} placeholder="99,90" /></Campo>
          <Campo rotulo="Vale por (dias)"><input required inputMode="numeric" value={validade} onChange={(e) => setValidade(e.target.value.replace(/\D/g, ''))} /></Campo>
        </div>
        {tipo === 'assinatura' && (
          <label className="check">
            <input type="checkbox" checked={ilimitado} onChange={(e) => setIlimitado(e.target.checked)} />
            Atendimentos ilimitados no período
          </label>
        )}
        {!(tipo === 'assinatura' && ilimitado) && (
          <Campo rotulo="Quantidade de atendimentos">
            <input inputMode="numeric" value={usos} onChange={(e) => setUsos(e.target.value.replace(/\D/g, ''))} />
          </Campo>
        )}
        <div className="campo">
          <span>Serviços incluídos</span>
          <small className="suave">Nenhum marcado = vale para todos.</small>
          <div className="abas" style={{ flexWrap: 'wrap' }}>
            {(servicos.data ?? []).filter((s) => s.ativo).map((s) => (
              <button
                key={s.id}
                type="button"
                className="aba"
                aria-pressed={cobertos.includes(s.id)}
                onClick={() => setCobertos((a) => (a.includes(s.id) ? a.filter((x) => x !== s.id) : [...a, s.id]))}
              >
                {s.nome}
              </button>
            ))}
          </div>
        </div>
        <label className="check">
          <input type="checkbox" checked={ativo} onChange={(e) => setAtivo(e.target.checked)} />
          Ativo (aparece na página e pode ser vendido)
        </label>
        <Erro erro={erro} />
        <button className="btn btn-primario btn-bloco" disabled={salvando}>Salvar</button>
      </form>
    </Modal>
  );
}

/** Vende um plano a um cliente (cliente e plano podem vir escolhidos) */
export function VenderPlano({
  clienteId, planoId, aoFechar,
}: {
  clienteId?: string;
  planoId?: string;
  aoFechar: () => void;
}) {
  const { barbearia } = useBarbeariaAtual();
  const qc = useQueryClient();
  const planos = usePlanos(barbearia.id);
  const clientes = useClientesResumo(barbearia.id);
  const hoje = hojeNoFuso(barbearia.timezone);
  const [cliente, setCliente] = useState(clienteId ?? '');
  const [busca, setBusca] = useState('');
  const [plano, setPlano] = useState(planoId ?? '');
  const [forma, setForma] = useState<FormaPagamento>('pix');
  const [valor, setValor] = useState('');
  const [inicio, setInicio] = useState(hoje);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const ativos = (planos.data ?? []).filter((p) => p.ativo);
  const escolhido = ativos.find((p) => p.id === plano);
  const clienteEscolhido = (clientes.data ?? []).find((c) => c.id === cliente);
  const termo = busca.trim().toLowerCase();
  const digitos = busca.replace(/\D/g, '');
  const sugestoes = termo.length < 2
    ? []
    : (clientes.data ?? [])
        .filter((c) => c.nome.toLowerCase().includes(termo) || (digitos.length >= 3 && c.whatsapp.includes(digitos)))
        .slice(0, 6);

  const vender = async () => {
    if (!cliente || !escolhido) return setErro('Escolha o cliente e o plano.');
    const centavos = valor.trim() ? lerMoeda(valor) : escolhido.preco_centavos;
    if (centavos == null) return setErro('Valor inválido.');
    setSalvando(true);
    setErro(null);
    const { error } = await supabase.rpc('vender_plano', {
      p_barbearia: barbearia.id, p_cliente: cliente, p_plano: plano, p_forma: forma,
      p_valor_centavos: centavos, p_inicio: inicio,
    });
    setSalvando(false);
    if (error) return setErro(mensagemErro(error));
    qc.invalidateQueries({ queryKey: ['planos_vendidos', barbearia.id] });
    qc.invalidateQueries({ queryKey: ['planos_do_cliente', barbearia.id] });
    qc.invalidateQueries({ queryKey: ['lancamentos'] });
    aoFechar();
  };

  return (
    <Modal titulo="Vender plano" aberto aoFechar={aoFechar}>
      <div className="pilha">
        {clienteEscolhido ? (
          <div className="linha-entre card card-plano">
            <span><strong>{clienteEscolhido.nome}</strong><br /><small className="suave">{formatarWhatsapp(clienteEscolhido.whatsapp)}</small></span>
            {!clienteId && <button className="btn btn-pequeno" onClick={() => setCliente('')}>Trocar</button>}
          </div>
        ) : (
          <Campo rotulo="Cliente" dica="Digite o nome ou o WhatsApp. Cliente novo? Cadastre em Clientes.">
            <input value={busca} onChange={(e) => setBusca(e.target.value)} autoFocus />
          </Campo>
        )}
        {!clienteEscolhido && sugestoes.length > 0 && (
          <div className="card card-plano">
            <ul className="lista">
              {sugestoes.map((c) => (
                <li key={c.id}>
                  <button className="item-lista botao-linha" onClick={() => setCliente(c.id)}>
                    <span>{c.nome}</span>
                    <small className="suave">{formatarWhatsapp(c.whatsapp)}</small>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <Campo rotulo="Plano">
          <select value={plano} onChange={(e) => { setPlano(e.target.value); setValor(''); }}>
            <option value="" disabled>Escolha</option>
            {ativos.map((p) => <option key={p.id} value={p.id}>{p.nome} · {moeda(p.preco_centavos)}</option>)}
          </select>
        </Campo>
        {escolhido && (
          <>
            <div className="grade-2" style={{ gridTemplateColumns: '1fr 1fr' }}>
              <Campo rotulo="Valor cobrado (R$)" dica="Vazio = preço do plano">
                <input inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} placeholder={centavosParaCampo(escolhido.preco_centavos)} />
              </Campo>
              <Campo rotulo="Começa em" dica={`Vale até ${dataCurta(somarDias(inicio, escolhido.validade_dias - 1))}`}>
                <input type="date" value={inicio} onChange={(e) => e.target.value && setInicio(e.target.value)} />
              </Campo>
            </div>
            <div className="campo">
              <span>Forma de pagamento</span>
              <div className="abas" style={{ flexWrap: 'wrap' }}>
                {FORMAS_PAGAMENTO.map((f) => (
                  <button key={f} type="button" className="aba" aria-pressed={forma === f} onClick={() => setForma(f)}>{ROTULO_FORMA[f]}</button>
                ))}
              </div>
            </div>
          </>
        )}
        <Erro erro={erro} />
        <button className="btn btn-primario btn-bloco" disabled={salvando || !cliente || !escolhido} onClick={vender}>
          Confirmar venda
        </button>
      </div>
    </Modal>
  );
}
