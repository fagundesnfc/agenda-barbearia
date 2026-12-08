// Textos da fila e da lista de espera, sem dependências (testáveis).

import { duracao } from './formato';

/** "agora", "~15 min", "~1h 20min" */
export function textoEspera(minutos: number | null | undefined): string {
  if (minutos == null || minutos <= 0) return 'agora';
  // arredonda para múltiplos de 5: estimativa, não promessa
  const arredondado = Math.max(5, Math.round(minutos / 5) * 5);
  return `~${duracao(arredondado)}`;
}

/** "1 pessoa", "3 pessoas", "ninguém" */
export function textoPessoas(n: number): string {
  if (n <= 0) return 'ninguém';
  return n === 1 ? '1 pessoa' : `${n} pessoas`;
}

/** Mensagem pronta para avisar quem está na lista de espera */
export function mensagemVagaAberta(nome: string, barbearia: string, diaPorExtenso: string, link: string): string {
  const primeiro = nome.trim().split(/\s+/)[0] ?? '';
  return `Oi, ${primeiro}! Abriu um horário na ${barbearia} para ${diaPorExtenso}. Corre lá para garantir: ${link}`;
}

/** Mensagem para chamar quem está na fila pelo WhatsApp */
export function mensagemSuaVez(nome: string, barbearia: string, profissional?: string | null): string {
  const primeiro = nome.trim().split(/\s+/)[0] ?? '';
  return `Oi, ${primeiro}! Chegou a sua vez na ${barbearia}${profissional ? ` com ${profissional}` : ''}. Estamos te esperando! 💈`;
}
