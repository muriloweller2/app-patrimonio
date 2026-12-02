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
export function detectarFolha(img, { inteira = false } = {}) {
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
    const r = { borda: 0, area: 0, sMin: Infinity, sMax: -Infinity, dMin: Infinity, dMax: -Infinity, tl: 0, br: 0, tr: 0, bl: 0 };
    while (topo) {
      const i = pilha[--topo];
      area++;
      const x = i % w, y = (i / w) | 0;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) r.borda++;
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
  if (!(areaQuad(cantos) > n * 0.1 && convexo(cantos))) return null;
  if (inteira) {
    // Câmera ao vivo: a folha tem de estar inteira (sem encostar na borda, senão é a mesa vazando)
    // e a região clara tem de preencher o quadrilátero (forma de folha, não um borrão qualquer)
    if (melhor.borda > (w + h) * 0.04) return null;
    if (melhor.area < areaQuad(cantos) * 0.72) return null;
  }
  return cantos;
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
  // Foto pequena é ampliada (até 1,6x) para a letra sair com borda lisa depois do realce
  const k = Math.min(1.6, ladoMax / Math.max(W0, H0));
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
 * Cor do papel em cada região (grade de blocos): média dos pixels mais claros de cada bloco,
 * depois o maior valor entre os vizinhos (blocos cheios de texto não "puxam" o papel para cinza) e suavização.
 * Serve para deixar o fundo branco mesmo com sombra ou luz desigual.
 */
function fundo({ width: w, height: h, data }) {
  const B = Math.max(8, Math.round(Math.max(w, h) / 48));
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
  // 1) maior brilho entre os vizinhos  2) média dos vizinhos (evita aparecer os blocos)
  const passo = (orig, maximo) => {
    const out = new Float32Array(orig.length);
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const alvo = (y * gw + x) * 3;
        let melhor = -1, n = 0;
        for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
          const xx = x + i, yy = y + j;
          if (xx < 0 || xx >= gw || yy < 0 || yy >= gh) continue;
          const q = (yy * gw + xx) * 3;
          if (maximo) {
            const lum = orig[q] + orig[q + 1] + orig[q + 2];
            if (lum > melhor) { melhor = lum; out[alvo] = orig[q]; out[alvo + 1] = orig[q + 1]; out[alvo + 2] = orig[q + 2]; }
          } else {
            out[alvo] += orig[q]; out[alvo + 1] += orig[q + 1]; out[alvo + 2] += orig[q + 2]; n++;
          }
        }
        if (!maximo) { out[alvo] /= n; out[alvo + 1] /= n; out[alvo + 2] /= n; }
      }
    }
    return out;
  };
  return { grade: passo(passo(grade, true), false), gw, gh, B };
}

/** Nitidez (máscara de desfoque): realça a borda das letras. Devolve um novo array RGBA. */
function nitidez({ width: w, height: h, data }, forca = 1.2, raio = 2) {
  const tmp = new Float32Array(w * h), borrada = new Float32Array(w * h);
  const out = new Uint8ClampedArray(data.length);
  const jan = 2 * raio + 1;
  for (let ch = 0; ch < 3; ch++) {
    // média móvel na horizontal e depois na vertical
    for (let y = 0; y < h; y++) {
      let s = 0;
      const base = y * w;
      for (let x = -raio; x <= raio; x++) s += data[(base + Math.min(w - 1, Math.max(0, x))) * 4 + ch];
      for (let x = 0; x < w; x++) {
        tmp[base + x] = s / jan;
        s += data[(base + Math.min(w - 1, x + raio + 1)) * 4 + ch] - data[(base + Math.max(0, x - raio)) * 4 + ch];
      }
    }
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let y = -raio; y <= raio; y++) s += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        borrada[y * w + x] = s / jan;
        s += tmp[Math.min(h - 1, y + raio + 1) * w + x] - tmp[Math.max(0, y - raio) * w + x];
      }
    }
    for (let i = 0, p = ch; i < w * h; i++, p += 4) out[p] = data[p] + forca * (data[p] - borrada[i]);
  }
  for (let p = 3; p < out.length; p += 4) out[p] = 255;
  return out;
}

// Curvas de realce (entrada = pixel ÷ cor do papel). Antes o papel começava em 0,88 e a letra fina/clara
// (comum em nota fiscal) sumia no branco; agora só ≥ 0,93 vira branco e o meio-tom escurece mais.
const fazerCurva = (preto, branco, gama) => {
  const c = new Uint8ClampedArray(1025);
  for (let i = 0; i <= 1024; i++) {
    const t = Math.min(1, Math.max(0, (i / 1024 - preto) / (branco - preto)));
    c[i] = Math.round(255 * t ** gama);
  }
  return c;
};
const CURVA = fazerCurva(0.25, 0.93, 2.0);
const CURVA_FORTE = fazerCurva(0.4, 0.88, 2.3); // "Texto forte": letra preta, para nota fiscal apagada

/** Nitidez de uma imagem (variância do Laplaciano em cinza): maior = mais em foco. */
export function nitidezDe({ width: w, height: h, data }) {
  const g = new Float32Array(w * h);
  for (let i = 0, p = 0; i < g.length; i++, p += 4) g[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  let s = 0, s2 = 0, n = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const l = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w];
      s += l; s2 += l * l; n++;
    }
  }
  return n ? s2 / n - (s / n) ** 2 : 0;
}

/** modo: 'documento' (cores, fundo branco), 'texto' (cinza bem contrastado), 'cinza' (tons de cinza, fundo branco) ou 'original'. Devolve um ImageData novo. */
export function realcar(img, modo, criar = (w, h) => new ImageData(w, h)) {
  const { width: w, height: h } = img;
  const out = criar(w, h);
  const o = out.data;
  if (modo === 'original') { o.set(img.data); return out; }
  const { grade, gw, gh, B } = fundo(img);
  const data = nitidez(img, 1.4);
  const papel = new Float32Array(w * 3); // cor do papel na linha atual
  for (let y = 0; y < h; y++) {
    const gy = Math.min(gh - 1, Math.max(0, (y + 0.5) / B - 0.5));
    const y0 = gy | 0, y1 = Math.min(gh - 1, y0 + 1), ay = gy - y0;
    for (let x = 0; x < w; x++) {
      const gx = Math.min(gw - 1, Math.max(0, (x + 0.5) / B - 0.5));
      const x0 = gx | 0, x1 = Math.min(gw - 1, x0 + 1), ax = gx - x0;
      for (let ch = 0; ch < 3; ch++) {
        const a = grade[(y0 * gw + x0) * 3 + ch], b = grade[(y0 * gw + x1) * 3 + ch];
        const c = grade[(y1 * gw + x0) * 3 + ch], d = grade[(y1 * gw + x1) * 3 + ch];
        const t = a + (b - a) * ax, u = c + (d - c) * ax;
        papel[x * 3 + ch] = 1024 / Math.max(40, t + (u - t) * ay);
      }
    }
    for (let x = 0, p = y * w * 4; x < w; x++, p += 4) {
      const q = x * 3;
      if (modo === 'cinza' || modo === 'texto') {
        const r = 0.299 * data[p] * papel[q] + 0.587 * data[p + 1] * papel[q + 1] + 0.114 * data[p + 2] * papel[q + 2];
        o[p] = o[p + 1] = o[p + 2] = (modo === 'texto' ? CURVA_FORTE : CURVA)[r > 1024 ? 1024 : r < 0 ? 0 : r | 0];
      } else {
        for (let ch = 0; ch < 3; ch++) { const r = data[p + ch] * papel[q + ch]; o[p + ch] = CURVA[r > 1024 ? 1024 : r < 0 ? 0 : r | 0]; }
      }
      o[p + 3] = 255;
    }
  }
  return out;
}
