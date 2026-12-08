import { describe, expect, it } from 'vitest';
import { crc16, pixCopiaECola, textoPix } from './pix';

describe('crc16', () => {
  it('bate com o valor de referência do CRC-16/CCITT-FALSE', () => {
    expect(crc16('123456789')).toBe('29B1');
  });
});

describe('textoPix', () => {
  it('tira acentos e símbolos e corta no tamanho', () => {
    expect(textoPix('Barbearia São João & Cia', 25)).toBe('Barbearia Sao Joao Cia');
    expect(textoPix('São Paulo', 15)).toBe('Sao Paulo');
    expect(textoPix('Ferraz de Vasconcelos', 15)).toBe('Ferraz de Vasco');
  });
});

describe('pixCopiaECola', () => {
  const codigo = pixCopiaECola({
    chave: 'pix@navalha.com',
    nome: 'Navalha de Ouro',
    cidade: 'São Paulo',
    valorCentavos: 2250,
    identificador: 'AG-1234',
  });

  it('tem os campos do BR Code na ordem certa', () => {
    expect(codigo.startsWith('000201')).toBe(true);
    expect(codigo).toContain('0014br.gov.bcb.pix0115pix@navalha.com');
    expect(codigo).toContain('5204000053039865405' + '22.50');
    expect(codigo).toContain('5802BR5915Navalha de Ouro6009Sao Paulo');
    expect(codigo).toContain('62100506AG1234');
  });

  it('termina com um CRC válido', () => {
    const corpo = codigo.slice(0, -4);
    expect(corpo.endsWith('6304')).toBe(true);
    expect(codigo.slice(-4)).toBe(crc16(corpo));
  });

  it('sem valor e sem identificador usa ***', () => {
    const c = pixCopiaECola({ chave: '+5511987654321', nome: 'Zé', cidade: 'Mogi' });
    expect(c).not.toContain('5405');
    expect(c).toContain('0503***');
  });
});
