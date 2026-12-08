import { describe, expect, it } from 'vitest';
import { mensagemSuaVez, mensagemVagaAberta, textoEspera, textoPessoas } from './fila';

describe('textoEspera', () => {
  it('arredonda a estimativa para múltiplos de 5', () => {
    expect(textoEspera(0)).toBe('agora');
    expect(textoEspera(null)).toBe('agora');
    expect(textoEspera(2)).toBe('~5 min');
    expect(textoEspera(23)).toBe('~25 min');
    expect(textoEspera(78)).toBe('~1h20');
  });
});

describe('textoPessoas', () => {
  it('fala no singular e no plural', () => {
    expect(textoPessoas(0)).toBe('ninguém');
    expect(textoPessoas(1)).toBe('1 pessoa');
    expect(textoPessoas(4)).toBe('4 pessoas');
  });
});

describe('mensagens prontas', () => {
  it('usam só o primeiro nome', () => {
    expect(mensagemVagaAberta('João da Silva', 'Navalha', 'sexta-feira, 12 de dezembro', 'https://x/b/navalha'))
      .toBe('Oi, João! Abriu um horário na Navalha para sexta-feira, 12 de dezembro. Corre lá para garantir: https://x/b/navalha');
    expect(mensagemSuaVez('  Ana  Souza', 'Navalha', 'Bruno')).toContain('Oi, Ana! Chegou a sua vez na Navalha com Bruno.');
  });
});
