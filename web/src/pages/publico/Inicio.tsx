import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { moeda } from '../../lib/formato';
import {
  PRECO_MENSAL_CENTAVOS, PRECO_PRIMEIRO_MES_CENTAVOS, conviteGuardado, guardarConviteDaUrl, guardarIndicacaoDaUrl,
} from '../../lib/assinatura';

// Página de entrada (vendas) do sistema. Estrutura inspirada em landing pages de SaaS de agenda:
// topo fixo, chamada com prévia da agenda, dores, "sua semana", funcionalidades, preço, dúvidas e chamada final.
// Os horários da prévia são só ilustrativos.

const AGENDA_EXEMPLO = [
  { hora: '09:00', nome: 'Rafael Souza', servico: 'Corte degradê', min: 40 },
  { hora: '09:40', nome: 'Diego Martins', servico: 'Barba completa', min: 30 },
  { hora: '10:10', nome: 'Bruno Lima', servico: 'Corte + Barba', min: 60 },
  { hora: '11:10', nome: 'Thiago Alves', servico: 'Pigmentação', min: 45 },
];

const DORES = [
  { icone: '📱', titulo: 'Agenda no WhatsApp', texto: 'Você para o corte para responder mensagem, confirmar horário e remarcar. E ainda perde cliente no meio da conversa.' },
  { icone: '💸', titulo: 'Caixa no escuro', texto: 'No fim do mês ninguém sabe o lucro de verdade, quanto cada barbeiro fez nem quanto pagar de comissão.' },
  { icone: '🪑', titulo: 'Cadeira vazia', texto: 'Cliente que falta, horário que sobra e fila na porta sem ordem. Tempo parado é dinheiro que não volta.' },
];

const SEMANA = [
  { titulo: 'Segunda de manhã', texto: 'Você abre o celular e a agenda da semana já está montada. Os clientes marcaram sozinhos, só nos horários livres de cada barbeiro.' },
  { titulo: 'Durante os cortes', texto: 'Ninguém para para responder WhatsApp. Quem chega sem horário entra na fila pelo QR Code da porta e acompanha a vez no celular.' },
  { titulo: 'Na hora de marcar', texto: 'Se você quiser, o cliente paga um sinal via Pix direto na conta da barbearia. Menos furo, mais compromisso.' },
  { titulo: 'No fim do dia', texto: 'Toque em "Atendido", informe a forma de pagamento e pronto: o caixa e a comissão de cada barbeiro já saem calculados.' },
  { titulo: 'No fim do mês', texto: 'Você vê o faturamento, o ticket médio, os serviços que mais vendem e quem sumiu da cadeira para chamar de volta.' },
];

const FUNCIONALIDADES = [
  'Link próprio da barbearia para os clientes agendarem 24h',
  'Cliente agenda só com nome e WhatsApp, sem instalar app',
  'Vários barbeiros, cada um com horário, almoço e folgas',
  'Fila por ordem de chegada com QR Code na porta',
  'Sinal via Pix na conta da própria barbearia',
  'Caixa, ticket médio e comissão calculada sozinha',
  'Clientes (CRM): aniversariantes e quem sumiu',
  'Pacotes e assinaturas para os seus clientes',
  'Avaliações, fotos dos cortes e lista de espera',
  'Equipe com acesso restrito à própria agenda',
  'Funciona no celular e no computador',
];

const DUVIDAS = [
  { p: 'Preciso instalar alguma coisa?', r: 'Não. O sistema funciona direto no navegador, no celular ou no computador. Seus clientes também não instalam nada nem criam conta.' },
  { p: 'Como meus clientes agendam?', r: 'Sua barbearia ganha um link próprio. Você coloca na bio do Instagram, no WhatsApp ou no QR Code do balcão. O cliente escolhe serviço, barbeiro e horário em poucos toques.' },
  { p: 'Dá para atender por ordem de chegada?', r: 'Dá. Cada barbeiro escolhe se atende só com horário marcado, só por ordem de chegada ou os dois. A fila aparece no celular do cliente com a posição e a espera estimada.' },
  { p: 'É difícil de configurar?', r: 'Não. Você cadastra a barbearia, os serviços e os barbeiros, e o link já está pronto para divulgar.' },
  { p: 'Posso cancelar quando quiser?', r: 'Pode. Não tem fidelidade nem multa.' },
  { p: 'Quais formas de pagamento vocês aceitam?', r: 'Pix, cartão de crédito ou boleto.' },
];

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

  const textoComecar = diasGratis
    ? `Comece com ${diasGratis} dias grátis`
    : `Comece por ${moeda(PRECO_PRIMEIRO_MES_CENTAVOS)}`;

  const botaoPrincipal = (texto: string, extra = '') =>
    usuario ? (
      <Link className={`btn btn-primario ${extra}`} to="/painel">Abrir meu painel</Link>
    ) : (
      <Link className={`btn btn-primario ${extra}`} to="/entrar?modo=cadastro">{texto}</Link>
    );

  return (
    <div className="lp">
      {/* ---------- topo ---------- */}
      <nav className="lp-topo">
        <div className="lp-largura lp-topo-linha">
          <a className="lp-marca" href="#topo">
            <span className="lp-marca-icone">💈</span> Agenda Barbearia
          </a>
          <div className="lp-menu">
            <a href="#funcionalidades">Funcionalidades</a>
            <a href="#como-funciona">Como funciona</a>
            <a href="#preco">Preço</a>
          </div>
          <div className="linha lp-topo-acoes">
            {usuario ? (
              <Link className="btn btn-primario btn-pequeno" to="/painel">Meu painel</Link>
            ) : (
              <>
                <Link className="btn btn-fantasma btn-pequeno lp-entrar" to="/entrar">Entrar</Link>
                <Link className="btn btn-primario btn-pequeno" to="/entrar?modo=cadastro">Assinar agora</Link>
              </>
            )}
          </div>
        </div>
      </nav>

      {/* ---------- chamada principal ---------- */}
      <header className="lp-hero" id="topo">
        <div className="lp-largura lp-hero-grade">
          <div className="lp-hero-texto">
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
            <span className="lp-selo">Agenda online para barbearias</span>
            <h1>Seus clientes agendam sozinhos. Você só corta.</h1>
            <p className="lp-sub">
              Agenda online, fila por ordem de chegada, caixa e comissões da sua barbearia num só lugar.
            </p>
            <div className="lp-acoes">
              {botaoPrincipal(textoComecar, 'lp-btn-grande')}
              <Link className="btn lp-btn-grande lp-btn-claro" to="/b/navalha-de-ouro">Ver demonstração</Link>
            </div>
            <ul className="lp-checks">
              <li>Cancele quando quiser</li>
              <li>Pagamento 100% seguro</li>
              <li>Pronto para usar no mesmo dia</li>
            </ul>
          </div>

          <figure className="lp-previa">
            <div className="lp-previa-cartao">
              <small className="suave">Sexta-feira, 11 de dezembro</small>
              <div className="linha-entre">
                <strong>Agenda do dia</strong>
                <span className="lp-pilula">4 confirmados</span>
              </div>
              <ul className="lp-previa-lista">
                {AGENDA_EXEMPLO.map((a) => (
                  <li key={a.hora}>
                    <span className="lp-previa-hora num">{a.hora}</span>
                    <span className="cresce">
                      <strong>{a.nome}</strong>
                      <small>{a.servico}, {a.min} min</small>
                    </span>
                    <span className="lp-ok">Confirmado</span>
                  </li>
                ))}
              </ul>
            </div>
            <figcaption>Exemplo da agenda do dia no sistema.</figcaption>
          </figure>
        </div>

        <div className="lp-largura lp-faixa">
          <div><strong>24 horas</strong> agendamento online por dia</div>
          <div><strong>Fila na porta</strong> com QR Code e vez no celular</div>
          <div><strong>Comissão</strong> de cada barbeiro calculada sozinha</div>
        </div>
      </header>

      {/* ---------- dores ---------- */}
      <section className="lp-secao">
        <div className="lp-largura">
          <h2 className="lp-titulo">O que tira o lucro da barbearia não é falta de técnica</h2>
          <p className="lp-intro">Você pode ser o melhor barbeiro do bairro. Mas sem organização, trabalha muito e ganha pouco.</p>
          <div className="lp-grade-3">
            {DORES.map((d) => (
              <div className="card lp-dor" key={d.titulo}>
                <span className="lp-dor-icone" aria-hidden>{d.icone}</span>
                <h3>{d.titulo}</h3>
                <p className="suave">{d.texto}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ---------- como funciona ---------- */}
      <section className="lp-secao lp-secao-alt" id="como-funciona">
        <div className="lp-largura">
          <h2 className="lp-titulo">Com a Agenda Barbearia, sua semana muda assim</h2>
          <ol className="lp-passos">
            {SEMANA.map((s, i) => (
              <li key={s.titulo}>
                <span className="lp-passo-num">{i + 1}</span>
                <div>
                  <h3>{s.titulo}</h3>
                  <p className="suave">{s.texto}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* ---------- funcionalidades ---------- */}
      <section className="lp-secao" id="funcionalidades">
        <div className="lp-largura">
          <h2 className="lp-titulo">Tudo simples, na palma da mão</h2>
          <p className="lp-intro">Gestão de barbearia não precisa ser complicada.</p>
          <ul className="lp-lista-check lp-colunas">
            {FUNCIONALIDADES.map((f) => <li key={f}>{f}</li>)}
          </ul>
        </div>
      </section>

      {/* ---------- preço ---------- */}
      <section className="lp-secao lp-secao-alt" id="preco">
        <div className="lp-largura">
          <h2 className="lp-titulo">Pronto para organizar sua barbearia?</h2>
          <div className="card lp-preco">
            {diasGratis ? (
              <>
                <small className="suave">Convite especial</small>
                <div className="lp-valor">{diasGratis} dias grátis</div>
                <small className="suave">depois {moeda(PRECO_MENSAL_CENTAVOS)}/mês</small>
              </>
            ) : (
              <>
                <small className="suave">Oferta de boas-vindas</small>
                <div className="lp-valor">{moeda(PRECO_PRIMEIRO_MES_CENTAVOS)}<span>/1º mês</span></div>
                <small className="suave">depois {moeda(PRECO_MENSAL_CENTAVOS)}/mês</small>
              </>
            )}
            <ul className="lp-lista-check">
              {FUNCIONALIDADES.slice(0, 6).map((f) => <li key={f}>{f}</li>)}
            </ul>
            {botaoPrincipal('Garantir minha assinatura', 'btn-bloco lp-btn-grande')}
            <small className="suave lp-centro">Pix, cartão ou boleto · Cancele quando quiser · Sem fidelidade</small>
            {!usuario && <Link className="btn btn-fantasma btn-bloco" to="/entrar">Já tenho conta: entrar</Link>}
          </div>
        </div>
      </section>

      {/* ---------- dúvidas ---------- */}
      <section className="lp-secao">
        <div className="lp-largura lp-estreito">
          <h2 className="lp-titulo">Perguntas frequentes</h2>
          <div className="lp-duvidas">
            {DUVIDAS.map((d, i) => (
              <details key={d.p} open={i === 0}>
                <summary>{d.p}</summary>
                <p className="suave">{d.r}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* ---------- chamada final ---------- */}
      <section className="lp-final">
        <div className="lp-largura lp-estreito lp-centro">
          <div className="lp-marca-icone lp-marca-grande">💈</div>
          <h2>Você já manda bem na tesoura. Está na hora da sua barbearia ser tão boa quanto você.</h2>
          <p>Um horário vazio custa R$ 40, R$ 60, R$ 100. Basta um cliente a mais por mês para o sistema se pagar.</p>
          {botaoPrincipal('Quero começar agora', 'lp-btn-grande')}
          <small>
            {diasGratis
              ? `${diasGratis} dias grátis · depois ${moeda(PRECO_MENSAL_CENTAVOS)}/mês`
              : `${moeda(PRECO_PRIMEIRO_MES_CENTAVOS)} no 1º mês · depois ${moeda(PRECO_MENSAL_CENTAVOS)}/mês`}
          </small>
        </div>
      </section>

      <footer className="lp-rodape">
        <div className="lp-largura linha-entre">
          <small>© {new Date().getFullYear()} Agenda Barbearia</small>
          <Link to={usuario ? '/painel' : '/entrar'}>{usuario ? 'Abrir meu painel' : 'Entrar na plataforma'}</Link>
        </div>
      </footer>
    </div>
  );
}
