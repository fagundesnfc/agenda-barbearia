import { describe, expect, it } from 'vitest';
import { normalizarCodigo, rotuloCobranca, situacaoAssinatura } from './assinatura';

const agora = new Date('2026-12-01T12:00:00Z');
const daqui = (dias: number) => new Date(agora.getTime() + dias * 86400000).toISOString();

describe('situação da assinatura', () => {
  it('isenta e sem dados nunca bloqueiam', () => {
    expect(situacaoAssinatura({ status: 'isenta', acesso_ate: 'infinity' }, agora).bloqueada).toBe(false);
    expect(situacaoAssinatura(null, agora).bloqueada).toBe(false);
  });
  it('pendente com prazo: libera e avisa', () => {
    const s = situacaoAssinatura({ status: 'pendente', acesso_ate: daqui(5) }, agora);
    expect(s).toEqual({ bloqueada: false, diasRestantes: 5, avisar: true });
  });
  it('ativa longe do vencimento não avisa; perto avisa', () => {
    expect(situacaoAssinatura({ status: 'ativa', acesso_ate: daqui(20) }, agora).avisar).toBe(false);
    expect(situacaoAssinatura({ status: 'ativa', acesso_ate: daqui(2) }, agora).avisar).toBe(true);
  });
  it('prazo vencido bloqueia', () => {
    expect(situacaoAssinatura({ status: 'atrasada', acesso_ate: daqui(-1) }, agora)).toEqual({
      bloqueada: true, diasRestantes: 0, avisar: false,
    });
  });
});

describe('indicação e cobranças', () => {
  it('normaliza o código', () => {
    expect(normalizarCodigo(' ab-12c3 ')).toBe('AB12C3');
  });
  it('rótulos de cobrança', () => {
    expect(rotuloCobranca('PENDING', false)).toBe('Em aberto');
    expect(rotuloCobranca('PENDING', true)).toBe('Paga');
    expect(rotuloCobranca('XYZ', false)).toBe('XYZ');
  });
});
