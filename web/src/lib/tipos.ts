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
}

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
  origem: 'online' | 'balcao';
  valor_total_centavos: number;
  observacoes: string | null;
  servicos: string | null;
  token_publico: string;
  valor_cobrado_centavos: number | null;
  forma_pagamento: FormaPagamento | null;
}

// ---- Fase 2: CRM, caixa e comissões ----

export type FormaPagamento = 'dinheiro' | 'pix' | 'debito' | 'credito' | 'outro';

export const FORMAS_PAGAMENTO: FormaPagamento[] = ['pix', 'dinheiro', 'debito', 'credito', 'outro'];

export const ROTULO_FORMA: Record<FormaPagamento, string> = {
  pix: 'Pix',
  dinheiro: 'Dinheiro',
  debito: 'Débito',
  credito: 'Crédito',
  outro: 'Outro',
};

export interface Lancamento {
  id: string;
  barbearia_id: string;
  tipo: 'entrada' | 'saida';
  origem: 'manual' | 'atendimento' | 'comissao';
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
  preco_centavos: number;
  duracao_min: number;
}

export interface ProfissionalPublico {
  id: string;
  nome: string;
  foto_url: string | null;
  bio: string | null;
  servicos: { servico_id: string; preco_centavos: number; duracao_min: number }[];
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
  servicos: ServicoPublico[];
  profissionais: ProfissionalPublico[];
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
  profissional_nome: string;
  barbearia: {
    nome: string;
    slug: string;
    endereco: string | null;
    telefone: string | null;
    timezone: string;
    cor_primaria: string;
  };
  itens: { nome: string; preco_centavos: number; duracao_min: number; adicional: boolean }[];
  pode_cancelar: boolean;
  pode_confirmar: boolean;
  antecedencia_cancelamento_min: number;
}

export const ROTULO_STATUS: Record<StatusAgendamento, string> = {
  agendado: 'Agendado',
  confirmado: 'Confirmado',
  concluido: 'Concluído',
  cancelado: 'Cancelado',
  faltou: 'Faltou',
};
