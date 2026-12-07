import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useBarbeariaAtual } from '../../contexts/BarbeariaContext';
import { mensagemErro, supabase, urlDoApp } from '../../lib/supabase';
import { usePlanosDoCliente } from '../../lib/consultas';
import { centavosParaCampo, formatarWhatsapp, lerMoeda, linkWhatsapp, moeda } from '../../lib/formato';
import { capitalizar, dataNoFuso, dataPorExtenso, horaNoFuso } from '../../lib/tz';
import { FORMAS_PAGAMENTO, ROTULO_FORMA, type FormaPagamento, type ItemAgenda, type StatusAgendamento } from '../../lib/tipos';
import { BadgeStatus, BotaoCopiar, Campo, Erro, Modal } from '../../components/ui';

export function DetalheAgendamento({
  item, tz, nomeProfissional, aoFechar, aoMudar,
}: {
  item: ItemAgenda | null;
  tz: string;
  nomeProfissional?: string;
  aoFechar: () => void;
  aoMudar: () => void;
}) {
  const qc = useQueryClient();
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  // fechamento do atendimento (valor cobrado + forma de pagamento)
  const [fechando, setFechando] = useState(false);
  const [valor, setValor] = useState('');
  const [forma, setForma] = useState<FormaPagamento>('pix');
  const [planoCliente, setPlanoCliente] = useState<string | null>(null);
  const { barbearia } = useBarbeariaAtual();
  const planos = usePlanosDoCliente(barbearia.id, fechando ? item?.cliente_id : null);

  useEffect(() => {
    setFechando(false);
    setErro(null);
  }, [item?.id]);

  const depoisDeSalvar = () => {
    // caixa, comissões e CRM dependem do fechamento
    qc.invalidateQueries({ queryKey: ['lancamentos'] });
    qc.invalidateQueries({ queryKey: ['comissoes'] });
    qc.invalidateQueries({ queryKey: ['clientes_resumo'] });
    aoMudar();
    aoFechar();
  };

  const mudarStatus = async (status: StatusAgendamento) => {
    if (!item) return;
    if (status === 'cancelado' && !window.confirm('Cancelar este agendamento? O horário fica livre de novo.')) return;
    setSalvando(true);
    setErro(null);
    const { error } = await supabase.from('agendamentos').update({ status }).eq('id', item.id);
    setSalvando(false);
    if (error) return setErro(mensagemErro(error));
    depoisDeSalvar();
  };

  const abrirFechamento = () => {
    if (!item) return;
    // com sinal pago, sugere só o que falta
    const sinalPago = item.sinal_pago_em ? item.sinal_centavos : 0;
    setValor(centavosParaCampo(item.valor_cobrado_centavos ?? Math.max(item.valor_total_centavos - sinalPago, 0)));
    setForma(item.forma_pagamento ?? 'pix');
    setPlanoCliente(item.cliente_plano_id);
    setErro(null);
    setFechando(true);
  };

  const confirmarFechamento = async () => {
    if (!item) return;
    const pelaPlano = forma === 'plano';
    // o sinal já pago entra junto no valor do atendimento
    const sinalPago = item.sinal_pago_em ? item.sinal_centavos : 0;
    const centavos = pelaPlano ? 0 : lerMoeda(valor);
    if (centavos == null) return setErro('Valor inválido. Ex.: 45,00');
    if (pelaPlano && !planoCliente) return setErro('Escolha o plano do cliente.');
    setSalvando(true);
    setErro(null);
    const dados: Record<string, unknown> = {
      valor_cobrado_centavos: pelaPlano ? 0 : centavos + (item.valor_cobrado_centavos == null ? sinalPago : 0),
      forma_pagamento: forma,
      cliente_plano_id: pelaPlano ? planoCliente : null,
    };
    if (item.status !== 'concluido') dados.status = 'concluido';
    const { error } = await supabase.from('agendamentos').update(dados).eq('id', item.id);
    setSalvando(false);
    if (error) return setErro(mensagemErro(error));
    qc.invalidateQueries({ queryKey: ['planos_do_cliente'] });
    qc.invalidateQueries({ queryKey: ['planos_vendidos'] });
    depoisDeSalvar();
  };

  const marcarSinal = async (pago: boolean) => {
    if (!item) return;
    setSalvando(true);
    setErro(null);
    const { error } = await supabase.rpc('marcar_sinal', { p_agendamento: item.id, p_pago: pago });
    setSalvando(false);
    if (error) return setErro(mensagemErro(error));
    aoMudar();
    aoFechar();
  };

  if (!item) return null;
  const link = urlDoApp(`/a/${item.token_publico}`);
  const passou = new Date(item.inicio) < new Date();
  const ativo = item.status === 'agendado' || item.status === 'confirmado';
  const concluido = item.status === 'concluido';
  const mensagem = `Olá, ${item.cliente_nome?.split(' ')[0] ?? ''}! Seu horário é ${dataPorExtenso(dataNoFuso(item.inicio, tz))} às ${horaNoFuso(item.inicio, tz)}. Para confirmar ou cancelar: ${link}`;
  const cobrado = item.valor_cobrado_centavos ?? item.valor_total_centavos;
  const pedirAvaliacao = `Obrigado pela visita, ${item.cliente_nome?.split(' ')[0] ?? ''}! Como foi seu atendimento? Deixe sua nota aqui, leva 10 segundos: ${link}`;
  const planosValidos = (planos.data ?? []).filter((p) => {
    const dia = dataNoFuso(item.inicio, tz);
    return p.status === 'ativo' && dia >= p.inicio && dia <= p.fim
      && (p.usos_total == null || p.usos_feitos < p.usos_total || p.id === item.cliente_plano_id)
      && (p.servico_ids.length === 0 || item.servico_ids.every((s) => p.servico_ids.includes(s)));
  });

  return (
    <Modal titulo={item.cliente_nome ?? 'Agendamento'} aberto={Boolean(item)} aoFechar={() => { setErro(null); aoFechar(); }}>
      <div className="pilha">
        <div className="linha-entre">
          <strong className="num">
            {horaNoFuso(item.inicio, tz)}–{horaNoFuso(item.fim, tz)}
          </strong>
          <BadgeStatus status={item.status} />
        </div>
        <div className="suave">
          {capitalizar(dataPorExtenso(dataNoFuso(item.inicio, tz)))}
          {nomeProfissional ? ` · ${nomeProfissional}` : ''}
        </div>
        <div className="linha-entre">
          <span>{item.servicos}</span>
          <strong className="num">{moeda(item.valor_total_centavos)}</strong>
        </div>
        {concluido && (
          <div className="alerta alerta-sucesso linha-entre">
            <span>
              {item.forma_pagamento === 'plano' ? 'Usou o plano do cliente' : 'Recebido'}
              {item.forma_pagamento && item.forma_pagamento !== 'plano' ? ` · ${ROTULO_FORMA[item.forma_pagamento]}` : ''}
            </span>
            {item.forma_pagamento !== 'plano' && <strong className="num">{moeda(cobrado)}</strong>}
          </div>
        )}
        {item.sinal_centavos > 0 && !concluido && (
          <div className={`alerta ${item.sinal_pago_em ? 'alerta-sucesso' : 'alerta-aviso'} linha-entre`}>
            <span>Sinal {moeda(item.sinal_centavos)} · {item.sinal_pago_em ? 'recebido' : 'pendente'}</span>
            <button className="btn btn-pequeno" disabled={salvando} onClick={() => marcarSinal(!item.sinal_pago_em)}>
              {item.sinal_pago_em ? 'Desfazer' : 'Recebi o Pix'}
            </button>
          </div>
        )}
        {item.observacoes && <div className="alerta alerta-info">{item.observacoes}</div>}

        {item.cliente_whatsapp && (
          <div className="linha">
            <a className="btn btn-pequeno" href={linkWhatsapp(item.cliente_whatsapp, ativo ? mensagem : undefined)} target="_blank" rel="noreferrer">
              💬 {formatarWhatsapp(item.cliente_whatsapp)}
            </a>
            <BotaoCopiar texto={link} rotulo="Copiar link do cliente" />
            {concluido && (
              <a className="btn btn-pequeno" href={linkWhatsapp(item.cliente_whatsapp, pedirAvaliacao)} target="_blank" rel="noreferrer">
                ⭐ Pedir avaliação
              </a>
            )}
          </div>
        )}
        {item.origem === 'fila' && <small className="suave">Atendimento por ordem de chegada.</small>}

        {fechando ? (
          <div className="card card-plano pilha">
            <strong>{concluido ? 'Corrigir pagamento' : 'Fechar atendimento'}</strong>
            <div className="campo">
              <span>Forma de pagamento</span>
              <div className="abas" role="group" aria-label="Forma de pagamento" style={{ flexWrap: 'wrap' }}>
                {FORMAS_PAGAMENTO.map((f) => (
                  <button key={f} type="button" className="aba" aria-pressed={forma === f} onClick={() => setForma(f)}>
                    {ROTULO_FORMA[f]}
                  </button>
                ))}
                {(planosValidos.length > 0 || forma === 'plano') && (
                  <button type="button" className="aba" aria-pressed={forma === 'plano'} onClick={() => { setForma('plano'); setPlanoCliente(planoCliente ?? planosValidos[0]?.id ?? null); }}>
                    🎟️ Plano
                  </button>
                )}
              </div>
            </div>
            {forma === 'plano' ? (
              <Campo rotulo="Plano do cliente" dica="Não entra dinheiro no caixa: o plano já foi pago.">
                <select value={planoCliente ?? ''} onChange={(e) => setPlanoCliente(e.target.value)}>
                  <option value="" disabled>Escolha</option>
                  {planosValidos.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nome} · {p.usos_total == null ? 'ilimitado' : `${p.usos_total - p.usos_feitos} restante(s)`}
                    </option>
                  ))}
                </select>
              </Campo>
            ) : (
              <Campo
                rotulo={item.sinal_pago_em && item.valor_cobrado_centavos == null ? 'Valor recebido agora (R$)' : 'Valor cobrado (R$)'}
                dica={item.sinal_pago_em && item.valor_cobrado_centavos == null
                  ? `O sinal de ${moeda(item.sinal_centavos)} já pago é somado. Deu desconto? Ajuste o valor.`
                  : 'Deu desconto? Coloque o valor que o cliente pagou. Cortesia: 0.'}
              >
                <input inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} autoFocus />
              </Campo>
            )}
            <Erro erro={erro} />
            <div className="grade-2">
              <button className="btn" disabled={salvando} onClick={() => setFechando(false)}>Voltar</button>
              <button className="btn btn-primario" disabled={salvando} onClick={confirmarFechamento}>
                {concluido ? 'Salvar' : 'Confirmar atendimento'}
              </button>
            </div>
          </div>
        ) : (
          <>
            <Erro erro={erro} />
            <div className="grade-2">
              {item.status === 'agendado' && (
                <button className="btn" disabled={salvando} onClick={() => mudarStatus('confirmado')}>✓ Confirmado</button>
              )}
              {ativo && (
                <button className="btn btn-primario" disabled={salvando} onClick={abrirFechamento}>Atendido</button>
              )}
              {ativo && passou && (
                <button className="btn" disabled={salvando} onClick={() => mudarStatus('faltou')}>Faltou</button>
              )}
              {ativo && (
                <button className="btn btn-perigo" disabled={salvando} onClick={() => mudarStatus('cancelado')}>Cancelar</button>
              )}
              {concluido && (
                <button className="btn" disabled={salvando} onClick={abrirFechamento}>Corrigir pagamento</button>
              )}
              {(concluido || item.status === 'faltou') && (
                <button className="btn" disabled={salvando} onClick={() => mudarStatus('agendado')}>Desfazer</button>
              )}
            </div>
          </>
        )}
        {item.status === 'cancelado' && (
          <small className="suave">Cancelado. Para remarcar, crie um novo agendamento.</small>
        )}
      </div>
    </Modal>
  );
}
