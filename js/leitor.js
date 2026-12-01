// Leitor de código de barras ao vivo: abre a câmera, lê sozinho, vibra e devolve o número.
// Uso: const n = await lerCodigo('Nº de Patrimônio'); // null se cancelar
import { icone } from './icones.js';
import { esc } from './ui.js';
import { criarOcr, recorteDaMira } from './ocr.js';
import { ajustar, fotoCheia, ligarPinca, limitarZoom } from './camera-util.js';

// Plaquetas do hospital (nova prata e antiga verde) têm sempre 6 dígitos, ex.: 001733.
// Leituras de outro tamanho são pedaços do código mal lidos e são ignoradas.
const VALIDO = /^\d{6}$/;
// Aceita quando o mesmo número aparece CONFIRMACOES vezes nas últimas JANELA leituras
// e nenhum número diferente apareceu nelas (evita 001733 virar 001713).
const CONFIRMACOES = 3;
const JANELA = 6;
const ZOOM_INICIAL = 2;
// Partes da imagem analisadas: [fração do meio, filtro]. Filtro = cinza + contraste forte,
// ajuda em plaqueta prata com reflexo ou pouca luz.
const REALCE = 'grayscale(1) contrast(1.8)';
const REGIOES_VIDEO = [[1, ''], [0.6, ''], [0.4, ''], [0.6, REALCE], [0.4, REALCE]];
const REGIOES_FOTO = [[1, ''], [0.55, ''], [0.3, '']];
const REGIOES_FOTO_REALCE = [[0.55, REALCE], [0.3, REALCE]];
// Resolução da foto usada na leitura (lado maior): nítida o bastante e ainda rápida
const LADO_FOTO = 4096;
// De quanto em quanto tempo tira uma foto em resolução máxima (bem mais nítida que o vídeo)
const INTERVALO_FOTO = 1200;
// Plano B: depois de ESPERA_OCR ms sem ler o código de barras, tenta ler o número impresso (OCR).
// Sem leitor de código de barras (ex.: iPhone), o OCR começa na hora.
const ESPERA_OCR = 3000;

const PREFERIDOS = ['itf', 'code_39', 'code_128', 'codabar', 'code_93', 'ean_13', 'ean_8', 'upc_a', 'upc_e'];

export const leitorDisponivel = () => !!navigator.mediaDevices?.getUserMedia;

/** true se a última leitura veio do número impresso (OCR), que merece conferência. */
let porTexto = false;
export const lidoPorTexto = () => porTexto;

let detector = null;
async function obterDetector() {
  if (detector) return detector;
  const suportados = await BarcodeDetector.getSupportedFormats();
  const formatos = PREFERIDOS.filter((f) => suportados.includes(f));
  if (!formatos.length) throw new Error('sem formatos');
  detector = new BarcodeDetector({ formats: formatos });
  return detector;
}

/** Desenha no canvas um recorte central (fração f) da fonte, em resolução cheia, com filtro opcional. */
function recorte(canvas, fonte, w, h, [f, filtro]) {
  const cw = Math.round(w * f), ch = Math.round(h * f);
  if (canvas.width !== cw) canvas.width = cw;
  if (canvas.height !== ch) canvas.height = ch;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.filter = filtro || 'none';
  g.drawImage(fonte, (w - cw) / 2, (h - ch) / 2, cw, ch, 0, 0, cw, ch);
  return canvas;
}

async function lerValores(det, imagem) {
  const achados = await det.detect(imagem);
  return achados.map((c) => String(c.rawValue || '').trim()).filter((v) => VALIDO.test(v));
}

/** Câmeras traseiras (principal, grande-angular, macro...). Os nomes só aparecem depois da permissão. */
async function camerasTraseiras() {
  try {
    const todas = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
    const tras = todas.filter((d) => /back|rear|traseira|environment/i.test(d.label));
    return tras.length ? tras : todas;
  } catch { return []; }
}

export async function lerCodigo(titulo = 'Ler código') {
  if (!leitorDisponivel()) throw new Error('Este navegador não permite usar a câmera.');
  const det = 'BarcodeDetector' in window ? await obterDetector().catch(() => null) : null;
  porTexto = false;

  const dlg = document.createElement('dialog');
  dlg.className = 'leitor';
  dlg.innerHTML = `
    <video playsinline muted autoplay></video>
    <div class="leitor__mira"><span></span></div>
    <div class="leitor__topo">
      <strong>${esc(titulo)}</strong>
      <button type="button" class="leitor__btn leitor__zoom" data-lente hidden aria-label="Trocar lente"></button>
      <button type="button" class="leitor__btn" data-fechar aria-label="Fechar">${icone('fechar')}</button>
    </div>
    <div class="leitor__base">
      <button type="button" class="leitor__btn leitor__zoom" data-zoom hidden aria-label="Zoom"></button>
      <p>Aponte para a plaqueta<br><small data-dica>Toque para focar · dois dedos para zoom</small></p>
      <button type="button" class="leitor__btn" data-luz hidden aria-label="Lanterna">${icone('luz')}</button>
    </div>`;
  const video = dlg.querySelector('video');
  const btnZoom = dlg.querySelector('[data-zoom]');
  const btnLuz = dlg.querySelector('[data-luz]');
  const btnLente = dlg.querySelector('[data-lente]');

  let stream = null, trilha = null, cap = {}, captura = null;
  let niveis = [1], nivel = 1, luz = false;

  async function abrir(deviceId) {
    stream?.getTracks().forEach((t) => t.stop());
    const tamanho = { width: { ideal: 2560 }, height: { ideal: 1440 } };
    stream = await navigator.mediaDevices.getUserMedia({
      video: deviceId ? { deviceId: { exact: deviceId }, ...tamanho } : { facingMode: { ideal: 'environment' }, ...tamanho },
      audio: false,
    });
    video.srcObject = stream;
    video.play().catch(() => {});
    trilha = stream.getVideoTracks()[0];
    cap = trilha.getCapabilities?.() || {};
    captura = 'ImageCapture' in window ? new ImageCapture(trilha) : null;

    if (cap.focusMode?.includes('continuous')) ajustar(trilha, { focusMode: 'continuous' });

    btnZoom.hidden = !(cap.zoom && cap.zoom.max > 1);
    if (!btnZoom.hidden) {
      niveis = [1, 2, 3, 5].filter((z) => z >= cap.zoom.min && z <= cap.zoom.max);
      aplicarZoom(Math.min(ZOOM_INICIAL, cap.zoom.max));
    }
    luz = false;
    btnLuz.classList.remove('ativo');
    btnLuz.hidden = !cap.torch;
  }
  function aplicarZoom(z) {
    if (!cap.zoom) return;
    nivel = limitarZoom(cap, z);
    ajustar(trilha, { zoom: nivel });
    btnZoom.textContent = `${nivel}x`;
  }

  try {
    await abrir();
  } catch (e) {
    throw new Error(e.name === 'NotAllowedError' ? 'Permita o uso da câmera para ler o código.' : 'Não consegui abrir a câmera.');
  }
  document.body.appendChild(dlg);

  // Toque para focar no ponto tocado (nem todo celular aceita; se não aceitar, nada acontece)
  const pincando = ligarPinca(dlg, () => nivel, aplicarZoom);
  video.addEventListener('click', async (e) => {
    if (pincando()) return;
    const r = video.getBoundingClientRect();
    const ponto = { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
    if (cap.focusMode?.includes('single-shot')) await ajustar(trilha, { focusMode: 'single-shot', pointsOfInterest: [ponto] });
    else await ajustar(trilha, { pointsOfInterest: [ponto] });
    if (cap.focusMode?.includes('continuous')) setTimeout(() => ajustar(trilha, { focusMode: 'continuous' }), 1500);
  });

  btnZoom.onclick = () => aplicarZoom(niveis.find((z) => z > nivel + 0.05) ?? niveis[0]);
  btnLuz.onclick = async () => {
    luz = !luz;
    await ajustar(trilha, { torch: luz });
    btnLuz.classList.toggle('ativo', luz);
  };

  // Troca de lente (principal, macro, grande-angular...) quando o celular tem mais de uma câmera traseira
  const lentes = await camerasTraseiras();
  if (lentes.length > 1) {
    let iLente = Math.max(0, lentes.findIndex((l) => l.deviceId === trilha.getSettings?.().deviceId));
    const rotular = () => { btnLente.textContent = `L${iLente + 1}`; };
    rotular();
    btnLente.hidden = false;
    btnLente.onclick = async () => {
      const anterior = iLente;
      iLente = (iLente + 1) % lentes.length;
      try { await abrir(lentes[iLente].deviceId); }
      catch { iLente = anterior; await abrir(lentes[iLente].deviceId).catch(() => {}); }
      rotular();
    };
  }

  const quadroVideo = document.createElement('canvas');
  const quadroFoto = document.createElement('canvas');
  const quadroTexto = document.createElement('canvas');
  const mira = dlg.querySelector('.leitor__mira span');
  const dica = dlg.querySelector('[data-dica]');

  return new Promise((resolve) => {
    let ativo = true;
    const leituras = [];
    let vez = 0, fotografando = false, ultimaFoto = 0, falhasFoto = 0;
    const inicio = performance.now();

    // OCR: já começa a carregar (leva alguns segundos), mas só lê depois da espera
    let ocr = null, lendoTexto = false, textoAnterior = null;
    dica.textContent = det ? 'Toque na imagem para focar' : 'Preparando leitura do número…';
    criarOcr().then((o) => {
      if (!ativo) return o.fechar();
      ocr = o;
      if (!det) dica.textContent = 'Deixe o número impresso dentro do quadro';
    }).catch(() => { if (!det) dica.textContent = 'Não consegui preparar a leitura do número.'; });

    async function lerTexto() {
      if (!ocr || lendoTexto || !ativo || video.readyState < 2 || !video.videoWidth) return;
      if (det && performance.now() - inicio < ESPERA_OCR) return;
      lendoTexto = true;
      if (det) dica.textContent = 'Lendo também o número impresso…';
      try {
        const nums = await ocr.ler(recorteDaMira(quadroTexto, video, mira));
        const atual = nums.length === 1 ? nums[0] : null; // dois números diferentes no quadro = não confia
        // Mesmo número em duas leituras seguidas = aceita
        if (atual && atual === textoAnterior) { porTexto = true; aceitar(atual); }
        textoAnterior = atual;
      } catch { /* quadro ruim */ }
      finally { lendoTexto = false; }
    }

    function terminar(valor) {
      if (!ativo) return;
      ativo = false;
      ocr?.fechar();
      stream.getTracks().forEach((t) => t.stop());
      dlg.close();
      dlg.remove();
      resolve(valor);
    }

    function aceitar(valor) {
      if (!ativo) return;
      navigator.vibrate?.(120);
      dlg.classList.add('leitor--ok');
      setTimeout(() => terminar(valor), 200);
    }

    function confirmado(valor) {
      leituras.push(valor);
      if (leituras.length > JANELA) leituras.shift();
      return leituras.filter((v) => v === valor).length >= CONFIRMACOES && leituras.every((v) => v === valor);
    }

    // Foto em resolução máxima: com a plaqueta inteira na tela o código ainda fica nítido
    async function analisarFoto() {
      if (!det || !captura || fotografando || !ativo || performance.now() - ultimaFoto < INTERVALO_FOTO) return;
      fotografando = true;
      try {
        const blob = await fotoCheia(captura, { lado: LADO_FOTO });
        if (!blob) throw new Error('sem foto');
        const img = await createImageBitmap(blob);
        const achados = [];
        for (const r of REGIOES_FOTO) {
          if (!ativo) break;
          achados.push(...await lerValores(det, recorte(quadroFoto, img, img.width, img.height, r)));
        }
        // Nada lido: tenta de novo com cinza + contraste (reflexo, pouca luz)
        if (!achados.length) {
          for (const r of REGIOES_FOTO_REALCE) {
            if (!ativo) break;
            achados.push(...await lerValores(det, recorte(quadroFoto, img, img.width, img.height, r)));
          }
        }
        img.close?.();
        falhasFoto = 0;
        // Dois recortes da mesma foto concordando (e nenhum discordando) = número certo
        if (achados.length >= 2 && achados.every((v) => v === achados[0])) aceitar(achados[0]);
        else achados.forEach((v) => { if (confirmado(v)) aceitar(v); });
      } catch {
        if (++falhasFoto >= 3) captura = null; // celular não aceita foto durante o vídeo: segue só com o vídeo
      } finally {
        fotografando = false;
        ultimaFoto = performance.now();
      }
    }

    async function procurar() {
      if (!ativo) return;
      analisarFoto();
      lerTexto();
      if (det && video.readyState >= 2 && video.videoWidth) {
        try {
          const r = REGIOES_VIDEO[vez++ % REGIOES_VIDEO.length];
          const valor = (await lerValores(det, recorte(quadroVideo, video, video.videoWidth, video.videoHeight, r)))[0];
          if (valor && confirmado(valor)) { aceitar(valor); return; }
        } catch { /* quadro ruim, tenta o próximo */ }
      }
      requestAnimationFrame(procurar);
    }

    dlg.querySelector('[data-fechar]').onclick = () => terminar(null);
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); terminar(null); });
    dlg.showModal();
    procurar();
  });
}
