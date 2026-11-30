// Processamento do documento escaneado (sem biblioteca): achar a folha, endireitar a perspectiva e realçar.
// Trabalha com objetos { width, height, data } no formato do ImageData (RGBA).

/** Tons de cinza (0–255) */
function cinza({ width: w, height: h, data }) {
  const g = new Float32Array(w * h);
  for (let i = 0, p = 0; i < g.length; i++, p += 4) g[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  return g;
}

/** Desfoque simples (média 5x5 em duas passadas) para tirar o texto e o ruído antes de achar a folha. */
function desfocar(g, w, h, raio = 2) {
  const t = new Float32Array(g.length);
  const o = new Float32Array(g.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0, n = 0;
      for (let k = -raio; k <= raio; k++) { const xx = x + k; if (xx >= 0 && xx < w) { s += g[y * w + xx]; n++; } }
      t[y * w + x] = s / n;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0, n = 0;
      for (let k = -raio; k <= raio; k++) { const yy = y + k; if (yy >= 0 && yy < h) { s += t[yy * w + x]; n++; } }
      o[y * w + x] = s / n;
    }
  }
  return o;
}

/** Limiar de Otsu: separa claro (papel) de escuro (fundo). */
function otsu(g) {
  const hist = new Array(256).fill(0);
  for (const v of g) hist[Math.min(255, v | 0)]++;
  const total = g.length;
  let soma = 0;
  for (let i = 0; i < 256; i++) soma += i * hist[i];
  let somaB = 0, pesoB = 0, melhor = 0, limiar = 128;
  for (let i = 0; i < 256; i++) {
    pesoB += hist[i];
    if (!pesoB) continue;
    const pesoF = total - pesoB;
    if (!pesoF) break;
    somaB += i * hist[i];
    const mB = somaB / pesoB, mF = (soma - somaB) / pesoF;
    const v = pesoB * pesoF * (mB - mF) ** 2;
    if (v > melhor) { melhor = v; limiar = i; }
  }
  return limiar;
}

/**
 * Procura a folha (maior região clara) e devolve os 4 cantos [sup-esq, sup-dir, inf-dir, inf-esq] em pixels da imagem,
 * ou null se não achou com segurança. Use numa cópia pequena (~360 px) da foto.
 */
export function detectarFolha(img) {
  const { width: w, height: h } = img;
  const n = w * h;
  const g = desfocar(cinza(img), w, h);
  const t = otsu(g);
  const claro = new Uint8Array(n);
  for (let i = 0; i < n; i++) claro[i] = g[i] > t ? 1 : 0;

  // Maior região clara ligada (preenchimento por pilha)
  const visto = new Uint8Array(n);
  const pilha = new Int32Array(n);
  let melhor = null;
  for (let ini = 0; ini < n; ini++) {
    if (!claro[ini] || visto[ini]) continue;
    let topo = 0, area = 0;
    pilha[topo++] = ini; visto[ini] = 1;
    // Cantos = pontos extremos de x+y e x−y
    const r = { area: 0, sMin: Infinity, sMax: -Infinity, dMin: Infinity, dMax: -Infinity, tl: 0, br: 0, tr: 0, bl: 0 };
    while (topo) {
      const i = pilha[--topo];
      area++;
      const x = i % w, y = (i / w) | 0;
      const s = x + y, d = x - y;
      if (s < r.sMin) { r.sMin = s; r.tl = i; }
      if (s > r.sMax) { r.sMax = s; r.br = i; }
      if (d > r.dMax) { r.dMax = d; r.tr = i; }
      if (d < r.dMin) { r.dMin = d; r.bl = i; }
      if (x > 0 && claro[i - 1] && !visto[i - 1]) { visto[i - 1] = 1; pilha[topo++] = i - 1; }
      if (x < w - 1 && claro[i + 1] && !visto[i + 1]) { visto[i + 1] = 1; pilha[topo++] = i + 1; }
      if (y > 0 && claro[i - w] && !visto[i - w]) { visto[i - w] = 1; pilha[topo++] = i - w; }
      if (y < h - 1 && claro[i + w] && !visto[i + w]) { visto[i + w] = 1; pilha[topo++] = i + w; }
    }
    r.area = area;
    if (!melhor || area > melhor.area) melhor = r;
  }
  if (!melhor || melhor.area < n * 0.12 || melhor.area > n * 0.97) return null;
  const pt = (i) => ({ x: i % w, y: (i / w) | 0 });
  const cantos = [pt(melhor.tl), pt(melhor.tr), pt(melhor.br), pt(melhor.bl)];
  return areaQuad(cantos) > n * 0.1 && convexo(cantos) ? cantos : null;
}

export function areaQuad(q) {
  let a = 0;
  for (let i = 0; i < 4; i++) { const p = q[i], r = q[(i + 1) % 4]; a += p.x * r.y - r.x * p.y; }
  return Math.abs(a) / 2;
}

export function convexo(q) {
  let sinal = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
    const z = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (!z) continue;
    if (!sinal) sinal = Math.sign(z);
    else if (Math.sign(z) !== sinal) return false;
  }
  return true;
}

/** Retângulo um pouco para dentro da foto (quando não acha a folha). */
export const cantosPadrao = (w, h, m = 0.06) => [
  { x: w * m, y: h * m }, { x: w * (1 - m), y: h * m }, { x: w * (1 - m), y: h * (1 - m) }, { x: w * m, y: h * (1 - m) },
];

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** Coeficientes que levam o quadrado (0..1) para o quadrilátero (transformação projetiva). */
function projecao([p0, p1, p2, p3]) {
  const sx = p0.x - p1.x + p2.x - p3.x, sy = p0.y - p1.y + p2.y - p3.y;
  if (Math.abs(sx) < 1e-9 && Math.abs(sy) < 1e-9) {
    return { a: p1.x - p0.x, b: p2.x - p1.x, c: p0.x, d: p1.y - p0.y, e: p2.y - p1.y, f: p0.y, g: 0, h: 0 };
  }
  const dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, dy1 = p1.y - p2.y, dy2 = p3.y - p2.y;
  const det = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / det;
  const h = (dx1 * sy - sx * dy1) / det;
  return {
    a: p1.x - p0.x + g * p1.x, b: p3.x - p0.x + h * p3.x, c: p0.x,
    d: p1.y - p0.y + g * p1.y, e: p3.y - p0.y + h * p3.y, f: p0.y, g, h,
  };
}

/** Recorta a folha pelos 4 cantos e deixa reta (como vista de cima). Devolve um ImageData novo. */
export function endireitar(src, cantos, ladoMax = 1800, criar = (w, h) => new ImageData(w, h)) {
  const [tl, tr, br, bl] = cantos;
  const W0 = Math.max(dist(tl, tr), dist(bl, br));
  const H0 = Math.max(dist(tl, bl), dist(tr, br));
  const k = Math.min(1, ladoMax / Math.max(W0, H0));
  const W = Math.max(1, Math.round(W0 * k)), H = Math.max(1, Math.round(H0 * k));
  const out = criar(W, H);
  const { a, b, c, d, e, f, g, h } = projecao(cantos);
  const s = src.data, o = out.data, sw = src.width, sh = src.height;
  let p = 0;
  for (let y = 0; y < H; y++) {
    const v = (y + 0.5) / H;
    for (let x = 0; x < W; x++, p += 4) {
      const u = (x + 0.5) / W;
      const den = g * u + h * v + 1;
      let fx = (a * u + b * v + c) / den - 0.5;
      let fy = (d * u + e * v + f) / den - 0.5;
      fx = fx < 0 ? 0 : fx > sw - 1.001 ? sw - 1.001 : fx;
      fy = fy < 0 ? 0 : fy > sh - 1.001 ? sh - 1.001 : fy;
      const x0 = fx | 0, y0 = fy | 0, ax = fx - x0, ay = fy - y0;
      const i00 = (y0 * sw + x0) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4;
      for (let ch = 0; ch < 3; ch++) {
        const top = s[i00 + ch] + (s[i10 + ch] - s[i00 + ch]) * ax;
        const bot = s[i01 + ch] + (s[i11 + ch] - s[i01 + ch]) * ax;
        o[p + ch] = top + (bot - top) * ay;
      }
      o[p + 3] = 255;
    }
  }
  return out;
}

/**
 * Cor do papel em cada região (grade de blocos): média dos pixels mais claros de cada bloco.
 * Serve para deixar o fundo branco mesmo com sombra ou luz desigual.
 */
function fundo({ width: w, height: h, data }) {
  const B = Math.max(8, Math.round(Math.max(w, h) / 40));
  const gw = Math.ceil(w / B), gh = Math.ceil(h / B);
  const grade = new Float32Array(gw * gh * 3);
  for (let by = 0; by < gh; by++) {
    for (let bx = 0; bx < gw; bx++) {
      const x1 = Math.min(w, (bx + 1) * B), y1 = Math.min(h, (by + 1) * B);
      let soma = 0, n = 0;
      for (let y = by * B; y < y1; y++) for (let x = bx * B; x < x1; x++) { const p = (y * w + x) * 4; soma += data[p] + data[p + 1] + data[p + 2]; n++; }
      const media = soma / n;
      let r = 0, g = 0, b = 0, m = 0;
      for (let y = by * B; y < y1; y++) {
        for (let x = bx * B; x < x1; x++) {
          const p = (y * w + x) * 4;
          if (data[p] + data[p + 1] + data[p + 2] >= media) { r += data[p]; g += data[p + 1]; b += data[p + 2]; m++; }
        }
      }
      const q = (by * gw + bx) * 3;
      grade[q] = r / m; grade[q + 1] = g / m; grade[q + 2] = b / m;
    }
  }
  // Suaviza a grade (evita aparecer os blocos)
  const suave = new Float32Array(grade.length);
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      for (let ch = 0; ch < 3; ch++) {
        let s = 0, n = 0;
        for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
          const xx = x + i, yy = y + j;
          if (xx >= 0 && xx < gw && yy >= 0 && yy < gh) { s += grade[(yy * gw + xx) * 3 + ch]; n++; }
        }
        suave[(y * gw + x) * 3 + ch] = s / n;
      }
    }
  }
  return { grade: suave, gw, gh, B };
}

// Curva de realce: fundo vira branco, texto fica mais escuro
const CURVA = new Uint8ClampedArray(1025);
for (let i = 0; i <= 1024; i++) {
  const v = Math.min(1, Math.max(0, (i / 1024 - 0.1) / 0.8));
  CURVA[i] = Math.round(255 * v ** 1.6);
}

/** modo: 'documento' (cores, fundo branco), 'cinza' (tons de cinza, fundo branco) ou 'original'. Devolve um ImageData novo. */
export function realcar(img, modo, criar = (w, h) => new ImageData(w, h)) {
  const { width: w, height: h, data } = img;
  const out = criar(w, h);
  const o = out.data;
  if (modo === 'original') { o.set(data); return out; }
  const { grade, gw, gh, B } = fundo(img);
  for (let y = 0; y < h; y++) {
    // Posição na grade (centro dos blocos) para interpolar a cor do papel
    const gy = Math.min(gh - 1, Math.max(0, (y + 0.5) / B - 0.5));
    const y0 = gy | 0, y1 = Math.min(gh - 1, y0 + 1), ay = gy - y0;
    for (let x = 0; x < w; x++) {
      const gx = Math.min(gw - 1, Math.max(0, (x + 0.5) / B - 0.5));
      const x0 = gx | 0, x1 = Math.min(gw - 1, x0 + 1), ax = gx - x0;
      const p = (y * w + x) * 4;
      const fundoCh = (ch) => {
        const a = grade[(y0 * gw + x0) * 3 + ch], b = grade[(y0 * gw + x1) * 3 + ch];
        const c = grade[(y1 * gw + x0) * 3 + ch], d = grade[(y1 * gw + x1) * 3 + ch];
        const t = a + (b - a) * ax, u = c + (d - c) * ax;
        return Math.max(40, t + (u - t) * ay);
      };
      if (modo === 'cinza') {
        const lum = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
        const bg = 0.299 * fundoCh(0) + 0.587 * fundoCh(1) + 0.114 * fundoCh(2);
        o[p] = o[p + 1] = o[p + 2] = CURVA[Math.min(1024, (lum / bg * 1024) | 0)];
      } else {
        for (let ch = 0; ch < 3; ch++) o[p + ch] = CURVA[Math.min(1024, (data[p + ch] / fundoCh(ch) * 1024) | 0)];
      }
      o[p + 3] = 255;
    }
  }
  return out;
}
