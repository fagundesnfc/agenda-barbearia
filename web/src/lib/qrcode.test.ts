import { describe, expect, it } from 'vitest';
import { gerarQrCode, qrCodeSvg } from './qrcode';

/** Confere o localizador 7x7 (borda escura, anel claro, miolo 3x3 escuro) */
function temLocalizador(m: boolean[][], l0: number, c0: number): boolean {
  for (let l = 0; l < 7; l++) {
    for (let c = 0; c < 7; c++) {
      const borda = l === 0 || l === 6 || c === 0 || c === 6;
      const miolo = l >= 2 && l <= 4 && c >= 2 && c <= 4;
      if (m[l0 + l][c0 + c] !== (borda || miolo)) return false;
    }
  }
  return true;
}

describe('gerarQrCode', () => {
  it('escolhe o menor tamanho que cabe', () => {
    expect(gerarQrCode('oi').length).toBe(21);
    expect(gerarQrCode('https://fagundesnfc.github.io/agenda-barbearia/b/barbearia-teste2/fila').length).toBe(37);
    expect(gerarQrCode('x'.repeat(200)).length).toBe(57);
  });

  it('tem os três localizadores e o módulo escuro fixo', () => {
    for (const texto of ['oi', 'y'.repeat(120)]) {
      const m = gerarQrCode(texto);
      const n = m.length;
      expect(temLocalizador(m, 0, 0)).toBe(true);
      expect(temLocalizador(m, 0, n - 7)).toBe(true);
      expect(temLocalizador(m, n - 7, 0)).toBe(true);
      expect(m[n - 8][8]).toBe(true);
    }
  });

  it('recusa texto longo demais', () => {
    expect(() => gerarQrCode('x'.repeat(300))).toThrow();
  });

  it('gera um SVG com margem branca', () => {
    const svg = qrCodeSvg('oi');
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('viewBox="0 0 29 29"');
  });
});
