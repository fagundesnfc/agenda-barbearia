import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { moeda } from '../../lib/formato';
import {
  PRECO_MENSAL_CENTAVOS, PRECO_PRIMEIRO_MES_CENTAVOS, conviteGuardado, guardarConviteDaUrl, guardarIndicacaoDaUrl,
} from '../../lib/assinatura';

export function Inicio() {
  const { usuario } = useAuth();
  const local = useLocation();
  // link de indicação (?indicacao=ABC123): guarda o código para usar na assinatura
  const [indicacao] = useState(() => guardarIndicacaoDaUrl(local.search));
  // link de convidadas (?convite=CÓDIGO): 1º mês grátis com cartão cadastrado
  const [codigoConvite] = useState(() => guardarConviteDaUrl(local.search) ?? conviteGuardado());
  const convite = useQuery({
    queryKey: ['convite', codigoConvite],
    enabled: Boolean(codigoConvite),
    queryFn: async () => {
      const { data } = await supabase.rpc('convite_valido', { p_codigo: codigoConvite });
      return (data ?? null) as { codigo: string; dias_gratis: number } | null;
    },
  });
  const diasGratis = convite.data?.dias_gratis ?? null;
  return (
    <>
      <header className="capa">
        <div className="container pilha">
          <div className="marca-app" style={{ textAlign: 'left' }}>💈</div>
          <h1 style={{ fontSize: '1.9rem' }}>Agenda Barbearia</h1>
          <p style={{ color: '#cfc6b6', fontSize: '1.05rem' }}>
            Seus clientes agendam pelo celular, 24 horas por dia, sem instalar nada e sem criar conta.
            Você cuida da agenda, da equipe e do caixa num só lugar.
          </p>
        </div>
      </header>
      <main className="container pilha">
        {indicacao && (
          <div className="alerta alerta-sucesso">
            Você foi indicado por outra barbearia! 🎉 Cadastre-se e o código <strong>{indicacao}</strong> já vai preenchido na assinatura.
          </div>
        )}
        {diasGratis && (
          <div className="alerta alerta-sucesso">
            Você recebeu um convite! 🎉 Use o sistema <strong>{diasGratis} dias grátis</strong>. Na assinatura, você
            cadastra o cartão e a primeira cobrança só acontece depois desse prazo. Se cancelar antes, não paga nada.
          </div>
        )}
        <div className="card pilha">
          <div className="linha-entre">
            {diasGratis ? (
              <span><strong>{diasGratis} dias grátis</strong></span>
            ) : (
              <span><strong>{moeda(PRECO_PRIMEIRO_MES_CENTAVOS)}</strong> no 1º mês</span>
            )}
            <small className="suave">depois {moeda(PRECO_MENSAL_CENTAVOS)}/mês</small>
          </div>
          {usuario ? (
            <Link className="btn btn-primario btn-bloco" to="/painel">Abrir meu painel</Link>
          ) : (
            <>
              <Link className="btn btn-primario btn-bloco" to="/entrar?modo=cadastro">Cadastrar minha barbearia</Link>
              <Link className="btn btn-bloco" to="/entrar">Já tenho conta: entrar</Link>
            </>
          )}
          <Link className="btn btn-fantasma btn-bloco" to="/b/navalha-de-ouro">
            Ver demonstração da página de agendamento →
          </Link>
        </div>
        <div className="card card-plano pilha">
          <h2>O que já dá para fazer</h2>
          <ul style={{ margin: 0, paddingLeft: 20 }}>
            <li>Link público exclusivo da barbearia, só com horários realmente livres</li>
            <li>Vários profissionais, cada um com horário, almoço, folgas e serviços</li>
            <li>Agenda do dia atualizada em tempo real, sem risco de horário duplicado</li>
            <li>Equipe com acesso restrito: colaborador vê só a própria agenda</li>
            <li>Clientes (CRM): quem sumiu, aniversariantes e histórico de cada um</li>
            <li>Caixa, ticket médio e comissão de cada barbeiro calculada sozinha</li>
          </ul>
        </div>
      </main>
    </>
  );
}
