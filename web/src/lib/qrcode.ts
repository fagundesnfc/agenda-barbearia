// Gerador de QR Code sem dependências (modo byte, correção de erro "M",
// versões 1 a 10: links e códigos Pix de até ~210 caracteres).
// Baseado na norma ISO/IEC 18004. Devolve a matriz de módulos (true = escuro).

/** Correção "M" por versão: [palavras de correção por bloco, [[blocos, dados por bloco], ...]] */
const BLOCOS_M: [number, [number, number][]][] = [
  [0, []],
  [10, [[1, 16]]],
  [16, [[1, 28]]],
  [26, [[1, 44]]],
  [18, [[2, 32]]],
  [24, [[2, 43]]],
  [16, [[4, 27]]],
  [18, [[4, 31]]],
  [22, [[2, 38], [2, 39]]],
  [22, [[3, 36], [2, 37]]],
  [26, [[4, 43], [1, 44]]],
];

const ALINHAMENTO: number[][] = [
  [], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50],
];

// ---- aritmética no corpo GF(256) com polinômio 0x11d ----
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}
const mult = (a: number, b: number) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

/** Palavras de correção Reed-Solomon de um bloco */
function reedSolomon(dados: number[], grau: number): number[] {
  let gerador = [1];
  for (let i = 0; i < grau; i++) {
    const novo = new Array(gerador.length + 1).fill(0);
    gerador.forEach((c, j) => {
      novo[j] ^= c;
      novo[j + 1] ^= mult(c, EXP[i]);
    });
    gerador = novo;
  }
  const resto = new Array(grau).fill(0);
  for (const d of dados) {
    const fator = d ^ resto.shift()!;
    resto.push(0);
    for (let i = 0; i < grau; i++) resto[i] ^= mult(gerador[i + 1], fator);
  }
  return resto;
}

/** Bits BCH para a informação de formato e de versão */
function bch(valor: number, gerador: number, bitsGerador: number): number {
  let r = valor << (bitsGerador - 1);
  for (let i = 31 - Math.clz32(r); i >= bitsGerador - 1; i--) {
    if ((r >> i) & 1) r ^= gerador << (i - bitsGerador + 1);
  }
  return (valor << (bitsGerador - 1)) | r;
}

const MASCARAS: ((l: number, c: number) => boolean)[] = [
  (l, c) => (l + c) % 2 === 0,
  (l) => l % 2 === 0,
  (_, c) => c % 3 === 0,
  (l, c) => (l + c) % 3 === 0,
  (l, c) => (Math.floor(l / 2) + Math.floor(c / 3)) % 2 === 0,
  (l, c) => ((l * c) % 2) + ((l * c) % 3) === 0,
  (l, c) => (((l * c) % 2) + ((l * c) % 3)) % 2 === 0,
  (l, c) => (((l + c) % 2) + ((l * c) % 3)) % 2 === 0,
];

/** Gera a matriz do QR Code para um texto (UTF-8). */
export function gerarQrCode(texto: string): boolean[][] {
  const bytes = Array.from(new TextEncoder().encode(texto));

  // menor versão em que cabe
  let versao = 1;
  for (; versao <= 10; versao++) {
    const capacidade = BLOCOS_M[versao][1].reduce((t, [n, d]) => t + n * d, 0);
    const bitsContagem = versao < 10 ? 8 : 16;
    if (4 + bitsContagem + bytes.length * 8 <= capacidade * 8) break;
  }
  if (versao > 10) throw new Error('Texto longo demais para o QR Code.');

  const [ecPorBloco, grupos] = BLOCOS_M[versao];
  const capacidade = grupos.reduce((t, [n, d]) => t + n * d, 0);

  // ---- bits de dados ----
  const bits: number[] = [];
  const por = (v: number, n: number) => {
    for (let i = n - 1; i >= 0; i--) bits.push((v >> i) & 1);
  };
  por(0b0100, 4);
  por(bytes.length, versao < 10 ? 8 : 16);
  bytes.forEach((b) => por(b, 8));
  por(0, Math.min(4, capacidade * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const palavras: number[] = [];
  for (let i = 0; i < bits.length; i += 8) palavras.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let p = 0; palavras.length < capacidade; p++) palavras.push(p % 2 ? 0x11 : 0xec);

  // ---- blocos, correção e intercalação ----
  const blocos: number[][] = [];
  let pos = 0;
  for (const [n, d] of grupos) {
    for (let i = 0; i < n; i++) {
      blocos.push(palavras.slice(pos, pos + d));
      pos += d;
    }
  }
  const correcoes = blocos.map((b) => reedSolomon(b, ecPorBloco));
  const final: number[] = [];
  const maior = Math.max(...blocos.map((b) => b.length));
  for (let i = 0; i < maior; i++) blocos.forEach((b) => i < b.length && final.push(b[i]));
  for (let i = 0; i < ecPorBloco; i++) correcoes.forEach((c) => final.push(c[i]));

  // ---- matriz e padrões fixos ----
  const tam = versao * 4 + 17;
  const m: boolean[][] = Array.from({ length: tam }, () => new Array(tam).fill(false));
  const fixo: boolean[][] = Array.from({ length: tam }, () => new Array(tam).fill(false));
  const marcar = (l: number, c: number, v: boolean) => {
    m[l][c] = v;
    fixo[l][c] = true;
  };

  const localizador = (l0: number, c0: number) => {
    for (let l = -1; l <= 7; l++) {
      for (let c = -1; c <= 7; c++) {
        const ll = l0 + l;
        const cc = c0 + c;
        if (ll < 0 || cc < 0 || ll >= tam || cc >= tam) continue;
        const borda = l === 0 || l === 6 || c === 0 || c === 6;
        const miolo = l >= 2 && l <= 4 && c >= 2 && c <= 4;
        marcar(ll, cc, l >= 0 && l <= 6 && c >= 0 && c <= 6 && (borda || miolo));
      }
    }
  };
  localizador(0, 0);
  localizador(0, tam - 7);
  localizador(tam - 7, 0);

  for (let i = 8; i < tam - 8; i++) {
    marcar(6, i, i % 2 === 0);
    marcar(i, 6, i % 2 === 0);
  }

  // padrões de alinhamento (menos os três cantos dos localizadores;
  // os que cruzam a linha de sincronia são desenhados por cima dela)
  const centros = ALINHAMENTO[versao];
  const ultimo = centros.length - 1;
  for (const [i, l] of centros.entries()) {
    for (const [j, c] of centros.entries()) {
      if ((i === 0 && j === 0) || (i === 0 && j === ultimo) || (i === ultimo && j === 0)) continue;
      for (let dl = -2; dl <= 2; dl++) {
        for (let dc = -2; dc <= 2; dc++) {
          marcar(l + dl, c + dc, Math.max(Math.abs(dl), Math.abs(dc)) !== 1);
        }
      }
    }
  }

  // reserva as áreas de formato (preenchidas depois) e o módulo escuro
  for (let i = 0; i < 9; i++) {
    if (!fixo[8][i]) marcar(8, i, false);
    if (!fixo[i][8]) marcar(i, 8, false);
  }
  for (let i = 0; i < 8; i++) {
    marcar(8, tam - 1 - i, false);
    marcar(tam - 1 - i, 8, false);
  }
  marcar(tam - 8, 8, true);

  if (versao >= 7) {
    const v = bch(versao, 0x1f25, 13);
    for (let i = 0; i < 18; i++) {
      const bit = ((v >> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = (i % 3) + tam - 11;
      marcar(a, b, bit);
      marcar(b, a, bit);
    }
  }

  // ---- dados em zigue-zague ----
  const bitsFinais: number[] = [];
  final.forEach((p) => {
    for (let i = 7; i >= 0; i--) bitsFinais.push((p >> i) & 1);
  });
  let k = 0;
  for (let c = tam - 1; c >= 1; c -= 2) {
    if (c === 6) c = 5;
    for (let passo = 0; passo < tam; passo++) {
      const subindo = ((c + 1) & 2) === 0;
      const l = subindo ? tam - 1 - passo : passo;
      for (const cc of [c, c - 1]) {
        if (fixo[l][cc]) continue;
        m[l][cc] = k < bitsFinais.length ? bitsFinais[k] === 1 : false;
        k++;
      }
    }
  }

  // ---- escolhe a máscara com menor penalidade ----
  const comFormato = (mascara: number) => {
    const r = m.map((linha, l) => linha.map((v, c) => (fixo[l][c] ? v : v !== MASCARAS[mascara](l, c))));
    // nível M = 00
    const f = bch((0b00 << 3) | mascara, 0x537, 11) ^ 0x5412;
    const bit = (i: number) => ((f >> i) & 1) === 1;
    // cópia 1, ao redor do localizador de cima à esquerda
    for (let i = 0; i <= 5; i++) r[i][8] = bit(i);
    r[7][8] = bit(6);
    r[8][8] = bit(7);
    r[8][7] = bit(8);
    for (let i = 9; i < 15; i++) r[8][14 - i] = bit(i);
    // cópia 2, dividida entre os outros dois localizadores
    for (let i = 0; i < 8; i++) r[8][tam - 1 - i] = bit(i);
    for (let i = 8; i < 15; i++) r[tam - 15 + i][8] = bit(i);
    r[tam - 8][8] = true;
    return r;
  };

  let melhor = comFormato(0);
  let menor = penalidade(melhor);
  for (let mascara = 1; mascara < 8; mascara++) {
    const r = comFormato(mascara);
    const p = penalidade(r);
    if (p < menor) {
      menor = p;
      melhor = r;
    }
  }
  return melhor;
}

function penalidade(m: boolean[][]): number {
  const n = m.length;
  let p = 0;
  // regras 1 e 3 (sequências e padrões parecidos com localizador), em linhas e colunas
  for (const transpor of [false, true]) {
    for (let a = 0; a < n; a++) {
      let seq = 1;
      const linha: boolean[] = [];
      for (let b = 0; b < n; b++) linha.push(transpor ? m[b][a] : m[a][b]);
      for (let b = 1; b < n; b++) {
        if (linha[b] === linha[b - 1]) {
          seq++;
          if (seq === 5) p += 3;
          else if (seq > 5) p += 1;
        } else seq = 1;
      }
      const s = linha.map((v) => (v ? '1' : '0')).join('');
      for (const padrao of ['10111010000', '00001011101']) {
        for (let i = s.indexOf(padrao); i >= 0; i = s.indexOf(padrao, i + 1)) p += 40;
      }
    }
  }
  // regra 2 (blocos 2x2 da mesma cor)
  for (let l = 0; l < n - 1; l++) {
    for (let c = 0; c < n - 1; c++) {
      const v = m[l][c];
      if (v === m[l][c + 1] && v === m[l + 1][c] && v === m[l + 1][c + 1]) p += 3;
    }
  }
  // regra 4 (equilíbrio de claro e escuro)
  const escuros = m.reduce((t, linha) => t + linha.filter(Boolean).length, 0);
  p += Math.floor(Math.abs((escuros * 100) / (n * n) - 50) / 5) * 10;
  return p;
}

/** Desenho SVG do QR Code (com margem branca de 4 módulos, como pede a norma) */
export function qrCodeSvg(texto: string): string {
  const m = gerarQrCode(texto);
  const n = m.length + 8;
  let caminho = '';
  m.forEach((linha, l) =>
    linha.forEach((v, c) => {
      if (v) caminho += `M${c + 4} ${l + 4}h1v1h-1z`;
    }),
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges"><rect width="${n}" height="${n}" fill="#fff"/><path d="${caminho}" fill="#000"/></svg>`;
}
