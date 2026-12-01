import { describe, expect, it } from 'vitest';
import {
  aniversarianteDoMes, diaMes, diasAteAniversario, diasEntre, lerPercentual, limitesDoMes, nomeDoMes,
  percentual, somarMeses, somarPor,
} from './financeiro';

describe('meses', () => {
  it('limites do mês', () => {
    expect(limitesDoMes('2026-12-15')).toEqual(['2026-12-01', '2026-12-31']);
    expect(limitesDoMes('2028-02-10')).toEqual(['2028-02-01', '2028-02-29']);
    expect(limitesDoMes('2027-02-10')).toEqual(['2027-02-01', '2027-02-28']);
  });
  it('soma meses atravessando o ano', () => {
    expect(somarMeses('2026-12-15', 1)).toBe('2027-01-01');
    expect(somarMeses('2026-01-31', -1)).toBe('2025-12-01');
    expect(somarMeses('2026-05-01', 0)).toBe('2026-05-01');
  });
  it('nomes e datas curtas', () => {
    expect(nomeDoMes('2026-03-02')).toBe('Março de 2026');
    expect(diaMes('2026-03-02')).toBe('02/03');
  });
});

describe('somarPor', () => {
  it('agrupa e ordena do maior para o menor', () => {
    const itens = [{ f: 'pix', v: 10 }, { f: 'dinheiro', v: 50 }, { f: 'pix', v: 45 }];
    expect(somarPor(itens, (i) => i.f, (i) => i.v)).toEqual([['pix', 55], ['dinheiro', 50]]);
  });
});

describe('CRM', () => {
  it('dias entre datas', () => {
    expect(diasEntre('2026-11-30', '2026-12-01')).toBe(1);
    expect(diasEntre('2026-12-01', '2026-11-01')).toBe(-30);
  });
  it('aniversariantes', () => {
    expect(aniversarianteDoMes('1990-12-25', '2026-12-01')).toBe(true);
    expect(aniversarianteDoMes('1990-11-25', '2026-12-01')).toBe(false);
    expect(aniversarianteDoMes(null, '2026-12-01')).toBe(false);
    expect(diasAteAniversario('1990-12-25', '2026-12-01')).toBe(24);
    expect(diasAteAniversario('1990-12-01', '2026-12-01')).toBe(0);
    expect(diasAteAniversario('1990-01-02', '2026-12-31')).toBe(2);
    expect(diasAteAniversario('2000-02-29', '2027-02-01')).toBe(27);
  });
});

describe('percentual', () => {
  it('lê e formata', () => {
    expect(lerPercentual('50')).toBe(50);
    expect(lerPercentual('37,5')).toBe(37.5);
    expect(lerPercentual('40%')).toBe(40);
    expect(lerPercentual('101')).toBeNull();
    expect(lerPercentual('abc')).toBeNull();
    expect(lerPercentual('')).toBeNull();
    expect(percentual(37.5)).toBe('37,5%');
    expect(percentual(50)).toBe('50%');
  });
});
