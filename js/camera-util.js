// Peças comuns das câmeras do app (foto do bem e leitor de plaquetas).

/** Ajusta a câmera (zoom, lanterna, foco). Se o celular não aceitar, não faz nada. */
export const ajustar = (trilha, c) => trilha.applyConstraints({ advanced: [c] }).catch(() => {});

/**
 * Foto na resolução máxima do sensor (limitada a `lado` px no lado maior, para não travar o celular).
 * Tenta primeiro com o flash do jeito pedido; se o celular recusar, tenta sem essa opção e depois sem nada.
 * Guarda qual tentativa funcionou para as próximas fotos serem rápidas.
 * Devolve Blob ou null (celular não tira foto durante o vídeo).
 */
export async function fotoCheia(captura, { lado = 4096, flash = false } = {}) {
  if (!captura) return null;
  if (!captura._opcoes) {
    const tamanho = {};
    let modos = [];
    try {
      const pc = await captura.getPhotoCapabilities();
      const w = pc.imageWidth?.max, h = pc.imageHeight?.max;
      if (w && h) {
        const k = Math.min(1, lado / Math.max(w, h));
        tamanho.imageWidth = Math.round(w * k);
        tamanho.imageHeight = Math.round(h * k);
      }
      modos = pc.fillLightMode || [];
    } catch { /* sem informações: usa o padrão */ }
    captura._tamanho = tamanho;
    captura._modos = modos;
    captura._opcoes = true;
  }
  const t = captura._tamanho, modos = captura._modos;
  const luz = flash ? (modos.includes('flash') ? 'flash' : null) : (modos.includes('off') ? 'off' : null);
  const tentativas = [
    luz ? { ...t, fillLightMode: luz } : null,
    Object.keys(t).length ? { ...t } : null,
    undefined,
  ].filter((o) => o !== null);
  const inicio = captura._certa ?? 0;
  for (let i = Math.min(inicio, tentativas.length - 1); i < tentativas.length; i++) {
    try {
      const blob = await captura.takePhoto(tentativas[i]);
      captura._certa = i;
      return blob;
    } catch { /* tenta a próxima */ }
  }
  return null;
}

/**
 * Zoom com dois dedos (pinça) sobre `el`.
 * obter() = zoom atual; aplicar(z) recebe o novo zoom (já sem passar de 1 quadro por vez).
 * Devolve uma função que diz se a pinça acabou de acontecer (para não tratar como toque de foco).
 */
export function ligarPinca(el, obter, aplicar) {
  const dedos = new Map();
  let dist0 = 0, z0 = 1, pendente = null, ultimaPinca = 0;
  const distancia = () => {
    const [a, b] = [...dedos.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  el.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    dedos.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (dedos.size === 2) { dist0 = distancia(); z0 = obter(); }
  });
  el.addEventListener('pointermove', (e) => {
    if (!dedos.has(e.pointerId)) return;
    dedos.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (dedos.size !== 2 || !dist0) return;
    ultimaPinca = performance.now();
    const novo = z0 * distancia() / dist0;
    if (pendente === null) requestAnimationFrame(() => { aplicar(pendente); pendente = null; });
    pendente = novo;
  });
  const soltar = (e) => { dedos.delete(e.pointerId); if (dedos.size < 2) dist0 = 0; };
  ['pointerup', 'pointercancel', 'pointerleave'].forEach((t) => el.addEventListener(t, soltar));
  return () => dedos.size >= 2 || performance.now() - ultimaPinca < 400;
}

/** Limita o zoom ao que a câmera aceita, com 1 casa decimal. */
export const limitarZoom = (cap, z) => Math.round(Math.min(cap.zoom.max, Math.max(cap.zoom.min, z)) * 10) / 10;
