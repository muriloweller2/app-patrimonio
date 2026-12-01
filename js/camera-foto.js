// Câmera própria para a foto do bem: flash, toque para focar, zoom (botão e pinça), galeria
// e botão "Câmera do celular", que abre o app de câmera do próprio celular (melhor qualidade: HDR, modo noturno).
// Uso: const blob = await tirarFoto(); // null se cancelar
import { icone } from './icones.js';
import { ajustar, fotoCheia, ligarPinca, limitarZoom } from './camera-util.js';

// Lado maior pedido ao sensor (a foto final fica com 2560 px; sobra margem para recorte)
const LADO_SENSOR = 4096;

function escolherArquivo(capturar) {
  return new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'image/*';
    if (capturar) inp.capture = 'environment';
    inp.onchange = () => resolve(inp.files[0] || null);
    inp.addEventListener('cancel', () => resolve(null));
    inp.click();
  });
}

/** Abre direto o app de câmera do celular. */
export const cameraDoCelular = () => escolherArquivo(true);

export async function tirarFoto() {
  // Sem câmera ao vivo (navegador antigo / permissão negada): usa a câmera do sistema
  if (!navigator.mediaDevices?.getUserMedia) return escolherArquivo(true);
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } }, audio: false,
    });
  } catch { return escolherArquivo(true); }

  const trilha = stream.getVideoTracks()[0];
  const cap = trilha.getCapabilities?.() || {};
  const captura = 'ImageCapture' in window ? new ImageCapture(trilha) : null;
  if (cap.focusMode?.includes('continuous')) ajustar(trilha, { focusMode: 'continuous' });
  // Já prepara a resolução máxima (a 1ª foto sai mais rápido)
  captura?.getPhotoCapabilities().catch(() => {});

  const dlg = document.createElement('dialog');
  dlg.className = 'leitor camera';
  dlg.innerHTML = `
    <video playsinline muted autoplay></video>
    <div class="camera__foco" hidden></div>
    <div class="leitor__topo">
      <button type="button" class="leitor__btn" data-fechar aria-label="Fechar">${icone('fechar')}</button>
      <strong>Foto do bem</strong>
      <button type="button" class="leitor__btn" data-luz ${cap.torch ? '' : 'hidden'} aria-label="Flash">${icone('luz')}</button>
    </div>
    <button type="button" class="camera__nativa" data-nativa>${icone('camera')} Câmera do celular <small>melhor qualidade</small></button>
    <div class="leitor__base">
      <button type="button" class="leitor__btn" data-galeria aria-label="Escolher da galeria">${icone('imagem')}</button>
      <button type="button" class="camera__disparo" data-disparo aria-label="Tirar foto"></button>
      <button type="button" class="leitor__btn leitor__zoom" data-zoom ${cap.zoom && cap.zoom.max > 1 ? '' : 'hidden'} aria-label="Zoom">1x</button>
    </div>
    <p class="camera__dica">Toque para focar · dois dedos para zoom</p>`;
  const video = dlg.querySelector('video');
  video.srcObject = stream;
  document.body.appendChild(dlg);

  const btnLuz = dlg.querySelector('[data-luz]');
  const btnZoom = dlg.querySelector('[data-zoom]');
  const marca = dlg.querySelector('.camera__foco');
  let luz = false;
  const niveis = cap.zoom ? [1, 2, 3, 5].filter((z) => z >= cap.zoom.min && z <= cap.zoom.max) : [1];
  let nivel = 1;

  function aplicarZoom(z) {
    if (!cap.zoom) return;
    nivel = limitarZoom(cap, z);
    ajustar(trilha, { zoom: nivel });
    btnZoom.textContent = `${nivel}x`;
  }

  btnLuz.onclick = async () => {
    luz = !luz;
    await ajustar(trilha, { torch: luz });
    btnLuz.classList.toggle('ativo', luz);
  };
  // Botão: vai para o próximo nível acima do atual (depois do maior, volta a 1x)
  btnZoom.onclick = () => aplicarZoom(niveis.find((z) => z > nivel + 0.05) ?? niveis[0]);
  const pincando = ligarPinca(dlg, () => nivel, aplicarZoom);

  // Toque para focar: mostra um quadradinho onde tocou
  video.addEventListener('click', async (e) => {
    if (pincando()) return;
    const r = video.getBoundingClientRect();
    const ponto = { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
    marca.style.left = `${e.clientX}px`;
    marca.style.top = `${e.clientY}px`;
    marca.hidden = false;
    marca.classList.remove('animar'); void marca.offsetWidth; marca.classList.add('animar');
    setTimeout(() => (marca.hidden = true), 1200);
    if (cap.focusMode?.includes('single-shot')) await ajustar(trilha, { focusMode: 'single-shot', pointsOfInterest: [ponto] });
    else await ajustar(trilha, { pointsOfInterest: [ponto] });
    if (cap.focusMode?.includes('continuous')) setTimeout(() => ajustar(trilha, { focusMode: 'continuous' }), 2000);
  });

  return new Promise((resolve) => {
    let fim = false, fotografando = false;
    const parar = () => stream.getTracks().forEach((t) => t.stop());
    function terminar(v) {
      if (fim) return;
      fim = true;
      parar();
      dlg.close();
      dlg.remove();
      resolve(v);
    }

    async function fotografar() {
      if (fotografando) return;
      fotografando = true;
      dlg.classList.add('camera--clique');
      setTimeout(() => dlg.classList.remove('camera--clique'), 180);
      navigator.vibrate?.(40);
      const blob = await fotoCheia(captura, { lado: LADO_SENSOR, flash: luz });
      if (blob) return terminar(blob);
      // Celular não tirou a foto: usa o quadro do vídeo (já pedido em 4K)
      const c = document.createElement('canvas');
      c.width = video.videoWidth; c.height = video.videoHeight;
      c.getContext('2d').drawImage(video, 0, 0);
      c.toBlob((b) => terminar(b), 'image/jpeg', 0.95);
    }

    dlg.querySelector('[data-disparo]').onclick = fotografar;
    dlg.querySelector('[data-galeria]').onclick = async () => {
      const arq = await escolherArquivo(false);
      if (arq) terminar(arq);
    };
    // A câmera do celular precisa da câmera livre: fecha a do app antes
    dlg.querySelector('[data-nativa]').onclick = async () => {
      parar();
      terminar(await escolherArquivo(true));
    };
    dlg.querySelector('[data-fechar]').onclick = () => terminar(null);
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); terminar(null); });
    dlg.showModal();
  });
}
