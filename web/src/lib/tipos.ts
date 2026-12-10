// Tipos das linhas do banco usadas no front.

export type Papel = 'dono' | 'colaborador';
export type StatusAgendamento = 'agendado' | 'confirmado' | 'concluido' | 'cancelado' | 'faltou';

export interface Barbearia {
  id: string;
  slug: string;
  nome: string;
  descricao: string | null;
  telefone: string | null;
  endereco: string | null;
  logo_url: string | null;
  cor_primaria: string;
  timezone: string;
  intervalo_slot_min: number;
  antecedencia_min_minutos: number;
  antecedencia_cancelamento_min: number;
  janela_max_dias: number;
  max_agendamentos_futuros: number;
  ativo: boolean;
  capa_url: string | null;
  instagram: string | null;
  agendamento_online: boolean;
  sinal_tipo: TipoSinal;
  /** percentual: 1–100 · fixo: centavos */
  sinal_valor: number;
  pix_chave: string | null;
  pix_nome: string | null;
  pix_cidade: string | null;
  /** sinal para entrar na fila pelo link (usa a mesma chave Pix) */
  sinal_fila_tipo: TipoSinal;
  sinal_fila_valor: number;
}

export type TipoSinal = 'nenhum' | 'percentual' | 'fixo';
export type ModoAtendimento = 'agenda' | 'fila' | 'ambos';

export const ROTULO_MODO: Record<ModoAtendimento, string> = {
  agenda: 'Só agenda',
  fila: 'Só ordem de chegada',
  ambos: 'Agenda e ordem de chegada',
};

export interface Membro {
  id: string;
  barbearia_id: string;
  user_id: string;
  papel: Papel;
  profissional_id: string | null;
  nome: string | null;
  email: string | null;
  created_at: string;
}

export interface MembroComBarbearia extends Membro {
  barbearias: Barbearia;
}

export interface Profissional {
  id: string;
  barbearia_id: string;
  nome: string;
  foto_url: string | null;
  bio: string | null;
  ativo: boolean;
  ordem: number;
  /** % padrão de comissão (0–100) */
  comissao_percentual: number;
  modo_atendimento: ModoAtendimento;
  /** chave Pix para receber a comissão */
  pix_chave: string | null;
}

export interface Servico {
  id: string;
  barbearia_id: string;
  nome: string;
  descricao: string | null;
  preco_centavos: number;
  duracao_min: number;
  ativo: boolean;
  ordem: number;
  foto_url: string | null;
}

export interface ProfissionalServico {
  barbearia_id: string;
  profissional_id: string;
  servico_id: string;
  preco_centavos: number | null;
  duracao_min: number | null;
  /** % de comissão só deste serviço (null = usa o do profissional) */
  comissao_percentual: number | null;
}

export interface HorarioTrabalho {
  id: string;
  profissional_id: string;
  dia_semana: number;
  inicio: string; // "09:00:00"
  fim: string;
}

export interface Bloqueio {
  id: string;
  barbearia_id: string;
  profissional_id: string | null;
  periodo: string; // tstzrange serializado
  motivo: string | null;
}

export interface Convite {
  id: string;
  barbearia_id: string;
  email: string;
  papel: Papel;
  profissional_id: string | null;
  token: string;
  aceito_em: string | null;
  expira_em: string;
  created_at: string;
}

/** Linha retornada pela RPC agenda_periodo */
export interface ItemAgenda {
  id: string;
  profissional_id: string;
  cliente_id: string;
  cliente_nome: string | null;
  cliente_whatsapp: string | null;
  inicio: string;
  fim: string;
  status: StatusAgendamento;
  origem: 'online' | 'balcao' | 'fila';
  valor_total_centavos: number;
  observacoes: string | null;
  servicos: string | null;
  token_publico: string;
  valor_cobrado_centavos: number | null;
  forma_pagamento: FormaPagamento | null;
  sinal_centavos: number;
  sinal_pago_em: string | null;
  cliente_plano_id: string | null;
  servico_ids: string[];
}

// ---- Fase 2: CRM, caixa e comissões ----

export type FormaPagamento = 'dinheiro' | 'pix' | 'debito' | 'credito' | 'outro' | 'plano';

/** Formas de receber dinheiro (o "plano" só aparece quando o cliente tem um) */
export const FORMAS_PAGAMENTO: Exclude<FormaPagamento, 'plano'>[] = ['pix', 'dinheiro', 'debito', 'credito', 'outro'];

export const ROTULO_FORMA: Record<FormaPagamento, string> = {
  pix: 'Pix',
  dinheiro: 'Dinheiro',
  debito: 'Débito',
  credito: 'Crédito',
  outro: 'Outro',
  plano: 'Plano',
};

export interface Lancamento {
  id: string;
  barbearia_id: string;
  tipo: 'entrada' | 'saida';
  origem: 'manual' | 'atendimento' | 'comissao' | 'plano';
  categoria: string;
  descricao: string | null;
  valor_centavos: number;
  forma_pagamento: FormaPagamento | null;
  data: string; // YYYY-MM-DD
  agendamento_id: string | null;
  profissional_id: string | null;
  created_at: string;
}

export interface Comissao {
  id: string;
  barbearia_id: string;
  agendamento_id: string;
  profissional_id: string;
  data: string; // YYYY-MM-DD
  base_centavos: number;
  valor_centavos: number;
  pagamento_id: string | null;
}

/** Linha retornada pela RPC clientes_resumo */
export interface ClienteResumo {
  id: string;
  nome: string;
  whatsapp: string;
  email: string | null;
  data_nascimento: string | null;
  observacoes: string | null;
  optout_marketing: boolean;
  created_at: string;
  visitas: number;
  faltas: number;
  total_gasto_centavos: number;
  primeira_visita: string | null;
  ultima_visita: string | null;
  proximo_agendamento: string | null;
}

/** Linha retornada pela RPC historico_cliente */
export interface ItemHistorico {
  id: string;
  profissional_id: string;
  inicio: string;
  fim: string;
  status: StatusAgendamento;
  valor_centavos: number;
  forma_pagamento: FormaPagamento | null;
  servicos: string | null;
}

// ---- Página pública ----

export interface ServicoPublico {
  id: string;
  nome: string;
  descricao: string | null;
  foto_url: string | null;
  preco_centavos: number;
  duracao_min: number;
}

export interface FotoPublica {
  url: string;
  legenda: string | null;
}

export interface ProfissionalPublico {
  id: string;
  nome: string;
  foto_url: string | null;
  bio: string | null;
  modo_atendimento: ModoAtendimento;
  nota_media: number | null;
  avaliacoes: number;
  fotos: FotoPublica[];
  servicos: { servico_id: string; preco_centavos: number; duracao_min: number }[];
}

export interface AvaliacaoPublica {
  nota: number;
  comentario: string | null;
  resposta: string | null;
  nome: string;
  profissional: string;
  data: string;
}

export interface PlanoPublico {
  id: string;
  nome: string;
  descricao: string | null;
  tipo: TipoPlano;
  preco_centavos: number;
  usos: number | null;
  validade_dias: number;
  servicos: string[];
}

export interface BarbeariaPublica {
  id: string;
  slug: string;
  nome: string;
  descricao: string | null;
  telefone: string | null;
  endereco: string | null;
  logo_url: string | null;
  cor_primaria: string;
  timezone: string;
  janela_max_dias: number;
  capa_url: string | null;
  instagram: string | null;
  agendamento_online: boolean;
  fila_aberta: boolean;
  sinal: { tipo: Exclude<TipoSinal, 'nenhum'>; valor: number } | null;
  servicos: ServicoPublico[];
  profissionais: ProfissionalPublico[];
  galeria: FotoPublica[];
  avaliacoes: { media: number | null; total: number; ultimas: AvaliacaoPublica[] };
  planos: PlanoPublico[];
}

export interface HorarioLivre {
  profissional_id: string;
  inicio: string;
  duracao_min: number;
  preco_centavos: number;
}

export interface AgendamentoPublico {
  id: string;
  status: StatusAgendamento;
  inicio: string;
  fim: string;
  valor_total_centavos: number;
  cliente_nome: string;
  profissional_id: string;
  profissional_nome: string;
  profissional_foto: string | null;
  servico_ids: string[];
  barbearia: {
    nome: string;
    slug: string;
    endereco: string | null;
    telefone: string | null;
    timezone: string;
    cor_primaria: string;
    logo_url: string | null;
    janela_max_dias: number;
  };
  itens: { nome: string; preco_centavos: number; duracao_min: number; adicional: boolean }[];
  pode_cancelar: boolean;
  pode_reagendar: boolean;
  pode_confirmar: boolean;
  pode_avaliar: boolean;
  avaliacao: { nota: number; comentario: string | null; resposta: string | null } | null;
  antecedencia_cancelamento_min: number;
  /** token do novo agendamento, se o cliente trocou de horário */
  reagendado_para: string | null;
  sinal: {
    valor_centavos: number;
    pago: boolean;
    pix_chave: string | null;
    pix_nome: string | null;
    pix_cidade: string | null;
  } | null;
}

export const ROTULO_STATUS: Record<StatusAgendamento, string> = {
  agendado: 'Agendado',
  confirmado: 'Confirmado',
  concluido: 'Concluído',
  cancelado: 'Cancelado',
  faltou: 'Faltou',
};

// ---- Fila por ordem de chegada ----

export type StatusFila = 'aguardando_sinal' | 'aguardando' | 'chamado' | 'em_atendimento' | 'atendido' | 'saiu';

export interface EntradaFila {
  id: string;
  barbearia_id: string;
  data: string;
  cliente_id: string | null;
  nome: string;
  whatsapp: string | null;
  profissional_id: string | null;
  atendido_por: string | null;
  servico_ids: string[];
  status: StatusFila;
  origem: 'online' | 'balcao';
  token_publico: string;
  agendamento_id: string | null;
  chamado_em: string | null;
  created_at: string;
  sinal_centavos: number;
  sinal_pago_em: string | null;
}

export interface FilaPublica {
  aberta: boolean;
  aguardando: number;
  estimativa_min: number;
  sinal: { tipo: Exclude<TipoSinal, 'nenhum'>; valor: number } | null;
  /** cada barbeiro tem a sua fila (aguardando/estimativa só da fila dele) */
  barbeiros: { id: string; nome: string; foto_url: string | null; aguardando?: number; estimativa_min?: number }[];
}

export interface MinhaVezFila {
  status: StatusFila;
  posicao: number | null;
  a_frente: number;
  estimativa_min: number | null;
  nome: string;
  data: string;
  created_at: string;
  chamado_em: string | null;
  profissional_nome: string | null;
  servicos: string[];
  barbearia: {
    nome: string;
    slug: string;
    endereco: string | null;
    telefone: string | null;
    timezone: string;
    cor_primaria: string;
    logo_url: string | null;
  };
  sinal: {
    valor_centavos: number;
    pago: boolean;
    pix_chave: string | null;
    pix_nome: string | null;
    pix_cidade: string | null;
  } | null;
}

// ---- Lista de espera ----

export type Turno = 'qualquer' | 'manha' | 'tarde' | 'noite';

export const ROTULO_TURNO: Record<Turno, string> = {
  qualquer: 'Qualquer horário',
  manha: 'Manhã',
  tarde: 'Tarde',
  noite: 'Noite',
};

export interface ItemListaEspera {
  id: string;
  cliente_nome: string;
  cliente_whatsapp: string;
  profissional_id: string | null;
  servicos: string | null;
  turno: Turno;
  status: 'aguardando' | 'avisado';
  created_at: string;
}

// ---- Planos (pacotes e assinaturas dos clientes) ----

export type TipoPlano = 'pacote' | 'assinatura';

export interface Plano {
  id: string;
  barbearia_id: string;
  nome: string;
  descricao: string | null;
  tipo: TipoPlano;
  preco_centavos: number;
  /** null = ilimitado */
  usos: number | null;
  validade_dias: number;
  servico_ids: string[];
  ativo: boolean;
  ordem: number;
}

/** Linha de planos_do_cliente */
export interface PlanoDoCliente {
  id: string;
  nome: string;
  tipo: TipoPlano;
  usos_total: number | null;
  usos_feitos: number;
  servico_ids: string[];
  inicio: string;
  fim: string;
  valor_centavos: number;
  status: 'ativo' | 'cancelado';
  created_at: string;
}

/** Linha de planos_vendidos */
export interface PlanoVendido {
  id: string;
  cliente_id: string;
  cliente_nome: string;
  cliente_whatsapp: string;
  nome: string;
  tipo: TipoPlano;
  usos_total: number | null;
  usos_feitos: number;
  inicio: string;
  fim: string;
  valor_centavos: number;
}

// ---- Avaliações e fotos ----

export interface Avaliacao {
  id: string;
  barbearia_id: string;
  agendamento_id: string;
  cliente_id: string;
  profissional_id: string;
  nota: number;
  comentario: string | null;
  publica: boolean;
  resposta: string | null;
  created_at: string;
}

export interface FotoPortfolio {
  id: string;
  barbearia_id: string;
  profissional_id: string | null;
  url: string;
  legenda: string | null;
  ordem: number;
  created_at: string;
}
