// Scanner de documentos (nota fiscal, termo etc.), parecido com o Adobe Scan:
// câmera mostra a folha encontrada → ajuste dos 4 cantos → página reta e realçada → outra página ou concluir → PDF.
// Uso: const doc = await escanearDocumento(); // { base64, mime: 'application/pdf', paginas, previa } ou null
import { icone } from './icones.js';
import { toast } from './ui.js';
import { montarPdf } from './pdf.js';
import { detectarFolha, cantosPadrao, endireitar, realcar, convexo, nitidezDe } from './scanner-imagem.js';
import { fotoCheia } from './camera-util.js';
import { marcarPagina, desenharMarcas } from './marcacoes.js';

const LADO_FOTO = 3600;   // foto usada para recortar (resolução quase cheia da câmera)
const LADO_DETECTAR = 360; // cópia pequena para achar a folha
const LADO_PAGINA = 2480; // página final (≈300 dpi numa A4, igual aos apps de scanner)
const QUALIDADE = 0.88;
const MODOS = [['documento', 'Documento'], ['texto', 'Texto forte'], ['cinza', 'Cinza'], ['original', 'Original']];
const LADO_MINIMO = 2000; // abaixo disso a foto veio pequena (quadro do vídeo) → sugere a câmera do celular

const ajustar = (trilha, c) => trilha.applyConstraints({ advanced: [c] }).catch(() => {});
const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });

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

/** Imagem (foto/arquivo) → canvas de até LADO_FOTO + cantos encontrados (ou padrão). */
/**
 * Cantos vistos no vídeo (o contorno verde que a pessoa viu) levados para a foto.
 * A foto pode ter outro tamanho e mostrar um pouco mais que o vídeo (sensor 4:3 × vídeo 16:9 = vídeo é o miolo da foto).
 */
/** Miniatura cinza de um pedaço da imagem (para comparar a foto com o quadro congelado). */
function miniCinza(fonte, sx, sy, sw, sh, L = 96) {
  const h = Math.max(8, Math.round(L * sh / sw));
  const c = canvas(L, h);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(fonte, sx, sy, sw, sh, 0, 0, L, h);
  const d = ctx.getImageData(0, 0, L, h).data;
  const g = new Float32Array(L * h);
  for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11;
  return g;
}
/** Correlação (−1 a 1): 1 = mesma imagem (aceita brilho/contraste diferentes). */
function correlacao(a, b) {
  const n = Math.min(a.length, b.length);
  let ma = 0, mb = 0;
  for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
  ma /= n; mb /= n;
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; ab += x * y; aa += x * x; bb += y * y; }
  return aa && bb ? ab / Math.sqrt(aa * bb) : 0;
}
/**
 * A foto cheia (takePhoto) chega um pouco depois do quadro congelado e pode ter outro enquadramento.
 * Procura onde o quadro do vídeo cai dentro da foto; devolve o mapeamento só se a imagem bater
 * (se a pessoa mexeu o celular nesse meio-tempo, não bate → usa o quadro congelado).
 */
function alinhar(foto, quadro) {
  const W = foto.width, H = foto.height, vw = quadro.width, vh = quadro.height;
  if ((vw > vh) !== (W > H)) return null;
  const ref = miniCinza(quadro, 0, 0, vw, vh);
  const k = Math.min(W / vw, H / vh);
  const opcoes = [
    { sx: k, sy: k, ox: (W - vw * k) / 2, oy: (H - vh * k) / 2 }, // vídeo = miolo da foto (sensor 4:3)
    { sx: W / vw, sy: H / vh, ox: 0, oy: 0 },                     // mesmo campo, só esticado
  ];
  let melhor = null;
  for (const m of opcoes) {
    const v = correlacao(ref, miniCinza(foto, m.ox, m.oy, vw * m.sx, vh * m.sy));
    if (!melhor || v > melhor.v) melhor = { ...m, v };
  }
  return melhor && melhor.v >= 0.8 ? melhor : null;
}

/**
 * vivo = { quadro, cantos }: o quadro do vídeo congelado no instante do disparo e a folha achada nele
 * (é o contorno verde que a pessoa viu). Ele manda no recorte; a foto cheia só é usada se mostrar a mesma cena.
 */
async function prepararFoto(origem, vivo) {
  let c = null;
  if (origem) {
    const bmp = await createImageBitmap(origem);
    const k = Math.min(1, LADO_FOTO / Math.max(bmp.width, bmp.height));
    c = canvas(Math.round(bmp.width * k), Math.round(bmp.height * k));
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close?.();
  }
  if (vivo?.cantos) {
    const m = c && alinhar(c, vivo.quadro);
    if (!m) return { foto: vivo.quadro, cantos: vivo.cantos, achou: true, doQuadro: !!c };
    const doVideo = vivo.cantos.map((p) => ({ x: m.ox + p.x * m.sx, y: m.oy + p.y * m.sy }));
    // Detecção na foto (mais resolução) só refina se concordar com o contorno visto
    const achados = acharCantos(c, c.width, c.height, { lado: 720 });
    const lado = Math.max(c.width, c.height);
    const perto = achados && achados.every((p, i) => Math.hypot(p.x - doVideo[i].x, p.y - doVideo[i].y) < lado * 0.03);
    return { foto: c, cantos: perto ? achados : doVideo, achou: true };
  }
  if (!c) throw new Error('sem imagem');
  const achados = acharCantos(c);
  return { foto: c, cantos: achados || cantosPadrao(c.width, c.height), achou: !!achados };
}

/** Procura a folha numa cópia pequena e devolve os cantos na escala da imagem original (ou null). */
function acharCantos(fonte, largura = fonte.width, altura = fonte.height, { lado = LADO_DETECTAR, inteira = false } = {}) {
  const k = Math.min(1, lado / Math.max(largura, altura));
  const p = canvas(Math.max(1, Math.round(largura * k)), Math.max(1, Math.round(altura * k)));
  const ctx = p.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(fonte, 0, 0, p.width, p.height);
  const q = detectarFolha(ctx.getImageData(0, 0, p.width, p.height), { inteira });
  return q && q.map((pt) => ({ x: pt.x / k, y: pt.y / k }));
}

const paraBlob = (c, tipo = 'image/jpeg', q = QUALIDADE) => new Promise((ok) => c.toBlob(ok, tipo, q));
const paraBase64 = (blob) => new Promise((ok, falha) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(',')[1]);
  r.onerror = () => falha(r.error);
  r.readAsDataURL(blob);
});

/** Nitidez do centro do quadro do vídeo (cópia pequena): número maior = mais em foco. */
function nitidezQuadro(video, aux) {
  const w = 320, h = Math.max(1, Math.round(320 * video.videoHeight / video.videoWidth));
  aux.width = w; aux.height = h;
  const ctx = aux.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(video, 0, 0, w, h);
  return nitidezDe(ctx.getImageData(Math.round(w * 0.2), Math.round(h * 0.2), Math.round(w * 0.6), Math.round(h * 0.6)));
}

/** opcoes.inicio = páginas que o documento já tem (numeração); opcoes.cru = devolve { lista } em vez do PDF. */
export async function escanearDocumento({ inicio = 0, cru = false } = {}) {
  const paginas = []; // { jpeg, w, h, mini, limpa?, marcas? }
  let stream = null, trilha = null, cap = {}, captura = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } }, audio: false,
    });
    trilha = stream.getVideoTracks()[0];
    cap = trilha.getCapabilities?.() || {};
    captura = 'ImageCapture' in window ? new ImageCapture(trilha) : null;
    if (cap.focusMode?.includes('continuous')) ajustar(trilha, { focusMode: 'continuous' });
  } catch { /* sem câmera ao vivo: só pela galeria/câmera do sistema */ }

  const dlg = document.createElement('dialog');
  dlg.className = 'leitor camera scanner';
  dlg.innerHTML = `
    <video playsinline muted autoplay></video>
    <canvas class="scanner__contorno"></canvas>
    <div class="leitor__topo">
      <button type="button" class="leitor__btn" data-fechar aria-label="Fechar">${icone('fechar')}</button>
      <strong data-titulo></strong>
      <button type="button" class="leitor__btn" data-luz ${cap.torch ? '' : 'hidden'} aria-label="Flash">${icone('luz')}</button>
    </div>
    <button type="button" class="camera__nativa" data-nativa>${icone('camera')} Câmera do celular <small>mais nítida</small></button>
    ${stream ? '<button type="button" class="scanner__auto" data-auto aria-pressed="false">AUTO</button>' : ''}
    <p class="camera__dica" data-dica>${stream ? 'Enquadre a folha inteira, de cima' : 'Câmera ao vivo indisponível: use o botão da galeria'}</p>
    <div class="leitor__base">
      <button type="button" class="leitor__btn" data-galeria aria-label="Escolher da galeria">${icone('imagem')}</button>
      <button type="button" class="camera__disparo" data-disparo aria-label="Fotografar página" ${stream ? '' : 'hidden'}></button>
      <button type="button" class="scanner__pronto" data-concluir hidden aria-label="Concluir documento">
        <img alt=""><b data-conta></b><span>Concluir</span>
      </button>
      <span class="scanner__vago" data-vago></span>
    </div>`;
  const $ = (s) => dlg.querySelector(s);
  const video = $('video');
  if (stream) video.srcObject = stream;
  document.body.appendChild(dlg);

  // ── Contorno da folha ao vivo (a cada ~0,4 s) ──
  const contorno = $('.scanner__contorno');
  let pausado = false;
  const ultimo = { cantos: null };
  function desenharContorno() {
    const ctx = contorno.getContext('2d');
    const r = contorno.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    contorno.width = r.width * dpr; contorno.height = r.height * dpr;
    ctx.clearRect(0, 0, contorno.width, contorno.height);
    if (!ultimo.cantos || !video.videoWidth) return;
    // O vídeo usa object-fit: cover → mesma conta para os cantos
    const k = Math.max(r.width / video.videoWidth, r.height / video.videoHeight);
    const ox = (r.width - video.videoWidth * k) / 2, oy = (r.height - video.videoHeight * k) / 2;
    ctx.beginPath();
    ultimo.cantos.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo']((ox + p.x * k) * dpr, (oy + p.y * k) * dpr));
    ctx.closePath();
    const firme = parada >= 2;
    ctx.fillStyle = firme ? 'rgb(43 179 154 / 35%)' : 'rgb(255 255 255 / 15%)';
    ctx.strokeStyle = firme ? '#2bb39a' : '#ffffff';
    ctx.lineWidth = 3 * dpr;
    ctx.fill(); ctx.stroke();
  }
  // Nitidez dos últimos quadros (fotografa só em foco) e folha parada (disparo automático)
  const aux = canvas(1, 1);
  const nitidez = [];
  let parada = 0, anterior = null, disparar = null, novaPagina = true, tirandoAgora = false;
  let auto = localStorage.getItem('scannerAuto') !== '0'; // ligado por padrão
  const emFoco = () => nitidez.length >= 3 && nitidez.at(-1) >= Math.max(...nitidez) * 0.85;
  const relogio = stream && setInterval(() => {
    if (pausado || !video.videoWidth) return;
    try { ultimo.cantos = acharCantos(video, video.videoWidth, video.videoHeight, { inteira: true }); } catch { ultimo.cantos = null; }
    try { nitidez.push(nitidezQuadro(video, aux)); if (nitidez.length > 8) nitidez.shift(); } catch { /* ignora */ }
    const lado = Math.max(video.videoWidth, video.videoHeight);
    const mexeu = !ultimo.cantos || !anterior || ultimo.cantos.some((p, i) => Math.hypot(p.x - anterior[i].x, p.y - anterior[i].y) > lado * 0.015);
    parada = mexeu ? 0 : parada + 1;
    if (mexeu) novaPagina = true;
    anterior = ultimo.cantos;
    desenharContorno();
    if (!auto || tirandoAgora) return;
    // Automático: folha achada, parada por ~1 s e em foco → fotografa sozinho (depois espera trocar a folha)
    const dica = $('[data-dica]');
    if (!ultimo.cantos) dica.textContent = 'Procurando a folha… enquadre ela inteira, de cima';
    else if (!novaPagina) dica.textContent = 'Página fotografada. Troque a folha para a próxima.';
    else if (parada < 3 || !emFoco()) dica.textContent = 'Folha encontrada · segure parado…';
    else { parada = 0; novaPagina = false; disparar?.(); }
  }, 350);
  /** Espera até ~1,2 s o quadro ficar nítido (foco acertar / mão parar). */
  const esperarFoco = async () => {
    for (let t = 0; t < 8 && !emFoco(); t++) await new Promise((r) => setTimeout(r, 150));
  };
  const btnAuto = $('[data-auto]');
  const mostrarAuto = () => { btnAuto.classList.toggle('ativo', auto); btnAuto.setAttribute('aria-pressed', auto); };
  if (btnAuto) {
    mostrarAuto();
    btnAuto.onclick = () => {
      auto = !auto; localStorage.setItem('scannerAuto', auto ? '1' : '0'); mostrarAuto();
      toast(auto ? 'Automático: segure parado sobre a folha que ele fotografa e recorta sozinho.' : 'Automático desligado: use o botão de foto.');
      if (!auto) $('[data-dica]').textContent = 'Enquadre a folha inteira, de cima';
    };
  }

  const btnLuz = $('[data-luz]');
  let luz = false;
  btnLuz.onclick = async () => { luz = !luz; await ajustar(trilha, { torch: luz }); btnLuz.classList.toggle('ativo', luz); };

  function atualizar() {
    $('[data-titulo]').textContent = `Escanear documento · página ${inicio + paginas.length + 1}`;
    const tem = paginas.length > 0;
    $('[data-concluir]').hidden = !tem;
    $('[data-vago]').hidden = tem;
    if (tem) { $('[data-concluir] img').src = paginas.at(-1).mini; $('[data-conta]').textContent = paginas.length; }
  }

  return new Promise((resolve) => {
    let fim = false;
    function terminar(v) {
      if (fim) return;
      fim = true;
      clearInterval(relogio);
      stream?.getTracks().forEach((t) => t.stop());
      dlg.close(); dlg.remove();
      resolve(v);
    }

    async function concluir() {
      if (!paginas.length) return terminar(null);
      if (cru) return terminar({ lista: paginas });
      $('[data-dica]').textContent = 'Montando o PDF…';
      try {
        const pdf = await montarPdf(paginas);
        terminar({ base64: await paraBase64(pdf), mime: 'application/pdf', paginas: paginas.length, previa: paginas[0].mini, tamanho: pdf.size });
      } catch (err) {
        toast('Não consegui montar o PDF: ' + err.message, 'erro');
      }
    }

    // Foto → ajuste dos cantos → página pronta
    async function usar(origem, daCamera, automatico, vivo) {
      if (!origem && !vivo) return;
      pausado = true;
      try {
        const { foto, cantos, achou, doQuadro } = await prepararFoto(origem, vivo);
        if (doQuadro) toast('O celular mexeu enquanto fotografava: usei a imagem do instante em que você segurou.', 'aviso');
        else if (daCamera && Math.max(foto.width, foto.height) < LADO_MINIMO) {
          toast('O celular entregou uma foto pequena por aqui. Para nota fiscal, use "Câmera do celular" (bem mais nítida).', 'aviso');
        }
        // Pelo automático com a folha achada: pula o ajuste dos cantos e já mostra a página pronta
        const r = await editarPagina(foto, cantos, inicio + paginas.length + 1, automatico && achou, cru ? 'Adicionar ao documento' : 'Concluir');
        if (r?.pagina) paginas.push(r.pagina);
        atualizar();
        if (r?.acao === 'concluir') return concluir();
      } catch (err) {
        toast('Não consegui usar essa foto: ' + err.message, 'erro');
      } finally { pausado = false; }
    }

    let tirando = false;
    disparar = async (e) => {
      if (tirando || pausado) return;
      const automatico = !e; // chamado pelo relógio (sem clique)
      tirando = tirandoAgora = true;
      const dica = $('[data-dica]');
      if (!automatico) { dica.textContent = 'Focando… segure parado'; await esperarFoco(); }
      // Congela ESTE instante: o quadro da tela e a folha achada nele (é isso que vale para o recorte)
      pausado = true;
      const quadro = canvas(video.videoWidth, video.videoHeight);
      quadro.getContext('2d').drawImage(video, 0, 0);
      video.pause();
      let cantosQ = null;
      try { cantosQ = acharCantos(quadro, quadro.width, quadro.height, { lado: 720, inteira: true }); } catch { /* usa o da tela */ }
      if (!cantosQ && ultimo.cantos) cantosQ = ultimo.cantos.map((p) => ({ ...p }));
      if (cantosQ) { ultimo.cantos = cantosQ; desenharContorno(); }
      dica.textContent = 'Fotografando… segure parado';
      let origem = await fotoCheia(captura, { lado: 4096, flash: luz }).catch(() => null);
      dlg.classList.add('camera--clique');
      setTimeout(() => dlg.classList.remove('camera--clique'), 180);
      navigator.vibrate?.(40);
      video.play().catch(() => {});
      dica.textContent = 'Enquadre a folha inteira, de cima';
      tirando = tirandoAgora = false;
      pausado = false;
      if (!origem && !cantosQ) origem = quadro;
      usar(origem, true, automatico, cantosQ && { quadro, cantos: cantosQ });
    };
    $('[data-disparo]').onclick = disparar;
    $('[data-galeria]').onclick = async () => usar(await escolherArquivo());
    $('[data-nativa]').onclick = async () => { pausado = true; const f = await escolherArquivo(true); pausado = false; usar(f); };
    $('[data-concluir]').onclick = concluir;
    const sair = () => {
      if (cru && paginas.length) return terminar({ lista: paginas }); // juntando a um documento: fechar = adicionar o que já tirou
      if (paginas.length && !confirm(`Descartar as ${paginas.length} página(s) escaneadas?`)) return;
      terminar(null);
    };
    $('[data-fechar]').onclick = sair;
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); sair(); });
    atualizar();
    dlg.showModal();
    if (!stream) $('[data-galeria]').click();
  });
}

/**
 * Tela de uma página: 1) arrastar os cantos  2) ver o resultado (realce, girar).
 * Resolve com { acao: 'outra'|'concluir', pagina } ou null (refazer/cancelar).
 */
function editarPagina(foto, cantosIniciais, numero, direto = false, rotuloConcluir = 'Concluir') {
  return new Promise((resolve) => {
    let cantos = cantosIniciais.map((p) => ({ ...p }));
    let etapa = 'cantos';
    let modo = 'documento';
    let giro = 0; // quartos de volta
    let reta = null; // ImageData endireitada (antes do realce)
    let resultado = null; // canvas final
    let marcas = []; // marcações (texto, retângulo…) em coordenadas do resultado

    const dlg = document.createElement('dialog');
    dlg.className = 'editor scanner-editor';
    dlg.innerHTML = `
      <div class="editor__topo">
        <button type="button" class="botao botao--sec" data-refazer>Refazer</button>
        <strong>Página ${numero}</strong>
        <button type="button" class="botao" data-avancar>${icone('ok')} Avançar</button>
      </div>
      <div class="editor__palco"><canvas></canvas></div>
      <div class="editor__painel">
        <div data-painel="cantos">
          <p class="editor__dica">Arraste as bolinhas até os cantos da folha.</p>
          <div class="linha-botoes">
            <button type="button" class="botao botao--sec" data-inteira>Foto inteira</button>
            <button type="button" class="botao botao--sec" data-detectar>${icone('scanner')} Achar folha</button>
          </div>
        </div>
        <div data-painel="resultado" hidden>
          <div class="filtros">${MODOS.map(([id, nome]) => `<button type="button" class="chip ${id === modo ? 'chip--ativo' : ''}" data-modo="${id}">${nome}</button>`).join('')}</div>
          <div class="linha-botoes linha-botoes--3">
            <button type="button" class="botao botao--sec" data-marcar>${icone('editar')} Marcar</button>
            <button type="button" class="botao botao--sec" data-girar>${icone('girar')} Girar</button>
            <button type="button" class="botao botao--sec" data-cantos>${icone('recortar')} Cantos</button>
          </div>
          <div class="linha-botoes">
            <button type="button" class="botao botao--sec" data-outra>${icone('mais')} Outra página</button>
            <button type="button" class="botao botao--incorporar" data-concluir>${icone('ok')} ${rotuloConcluir}</button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(dlg);
    const $ = (s) => dlg.querySelector(s);
    const tela = $('canvas');
    const ctx = tela.getContext('2d');
    const dpr = () => window.devicePixelRatio || 1;
    let vista = { s: 1, ox: 0, oy: 0 };
    let arrastando = -1;
    let dedo = null;

    function encaixar(w, h) {
      const r = tela.getBoundingClientRect();
      tela.width = r.width * dpr(); tela.height = r.height * dpr();
      const m = 24 * dpr();
      const s = Math.min((tela.width - 2 * m) / w, (tela.height - 2 * m) / h);
      vista = { s, ox: (tela.width - w * s) / 2, oy: (tela.height - h * s) / 2 };
    }
    const naTela = (p) => ({ x: vista.ox + p.x * vista.s, y: vista.oy + p.y * vista.s });

    function desenhar() {
      if (etapa === 'resultado') {
        encaixar(resultado.width, resultado.height);
        ctx.clearRect(0, 0, tela.width, tela.height);
        ctx.drawImage(resultado, vista.ox, vista.oy, resultado.width * vista.s, resultado.height * vista.s);
        return;
      }
      encaixar(foto.width, foto.height);
      ctx.clearRect(0, 0, tela.width, tela.height);
      ctx.drawImage(foto, vista.ox, vista.oy, foto.width * vista.s, foto.height * vista.s);
      const q = cantos.map(naTela);
      // Escurece o que fica fora da folha
      ctx.save();
      ctx.beginPath();
      ctx.rect(vista.ox, vista.oy, foto.width * vista.s, foto.height * vista.s);
      q.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](p.x, p.y));
      ctx.closePath();
      ctx.fillStyle = 'rgb(0 0 0 / 50%)';
      ctx.fill('evenodd');
      ctx.restore();
      const ok = convexo(cantos);
      ctx.strokeStyle = ok ? '#2bb39a' : '#d9483b';
      ctx.lineWidth = 3 * dpr();
      ctx.beginPath(); q.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](p.x, p.y)); ctx.closePath(); ctx.stroke();
      q.forEach((p, i) => {
        ctx.beginPath(); ctx.arc(p.x, p.y, (i === arrastando ? 16 : 13) * dpr(), 0, Math.PI * 2);
        ctx.fillStyle = 'rgb(255 255 255 / 85%)'; ctx.fill();
        ctx.lineWidth = 3 * dpr(); ctx.stroke();
      });
      // Lupa: mostra ampliado o canto que está sendo arrastado
      if (arrastando >= 0 && dedo) {
        const R = 64 * dpr(), z = 2.2;
        const p = cantos[arrastando];
        const cx = dedo.x < tela.width / 2 ? tela.width - R - 12 * dpr() : R + 12 * dpr();
        const cy = R + 12 * dpr();
        ctx.save();
        ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.clip();
        ctx.fillStyle = '#000'; ctx.fillRect(cx - R, cy - R, 2 * R, 2 * R);
        const s = vista.s * z;
        ctx.drawImage(foto, cx - p.x * s, cy - p.y * s, foto.width * s, foto.height * s);
        ctx.strokeStyle = '#2bb39a'; ctx.lineWidth = 2 * dpr();
        ctx.beginPath(); ctx.moveTo(cx - 14 * dpr(), cy); ctx.lineTo(cx + 14 * dpr(), cy); ctx.moveTo(cx, cy - 14 * dpr()); ctx.lineTo(cx, cy + 14 * dpr()); ctx.stroke();
        ctx.restore();
        ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.strokeStyle = '#fff'; ctx.lineWidth = 3 * dpr(); ctx.stroke();
      }
    }

    // ── Arrastar os cantos ──
    const ponto = (e) => { const r = tela.getBoundingClientRect(); return { x: (e.clientX - r.left) * dpr(), y: (e.clientY - r.top) * dpr() }; };
    tela.addEventListener('pointerdown', (e) => {
      if (etapa !== 'cantos') return;
      const p = ponto(e);
      let melhor = -1, menor = 48 * dpr();
      cantos.map(naTela).forEach((c, i) => { const d = Math.hypot(c.x - p.x, c.y - p.y); if (d < menor) { menor = d; melhor = i; } });
      if (melhor < 0) return;
      arrastando = melhor; dedo = p;
      tela.setPointerCapture(e.pointerId);
      desenhar();
    });
    tela.addEventListener('pointermove', (e) => {
      if (arrastando < 0) return;
      dedo = ponto(e);
      cantos[arrastando] = {
        x: Math.min(foto.width, Math.max(0, (dedo.x - vista.ox) / vista.s)),
        y: Math.min(foto.height, Math.max(0, (dedo.y - vista.oy) / vista.s)),
      };
      desenhar();
    });
    const soltar = () => { arrastando = -1; dedo = null; desenhar(); };
    tela.addEventListener('pointerup', soltar);
    tela.addEventListener('pointercancel', soltar);

    // ── Resultado: endireitar + realçar + girar ──
    function processar() {
      const src = foto.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, foto.width, foto.height);
      reta = endireitar(src, cantos, LADO_PAGINA);
      aplicarModo();
    }
    function aplicarModo() {
      const img = realcar(reta, modo);
      const base = canvas(img.width, img.height);
      base.getContext('2d').putImageData(img, 0, 0);
      const vira = giro % 2 === 1;
      resultado = canvas(vira ? base.height : base.width, vira ? base.width : base.height);
      const c = resultado.getContext('2d');
      c.translate(resultado.width / 2, resultado.height / 2);
      c.rotate(giro * Math.PI / 2);
      c.drawImage(base, -base.width / 2, -base.height / 2);
      semMarcas = null;
      if (marcas.length) {
        semMarcas = canvas(resultado.width, resultado.height);
        semMarcas.getContext('2d').drawImage(resultado, 0, 0);
        desenharMarcas(c0(), marcas);
      }
    }
    let semMarcas = null; // página sem as marcações (base para editar as marcas)
    const c0 = () => { const c = resultado.getContext('2d'); c.setTransform(1, 0, 0, 1, 0, 0); return c; };
    /** Girar/mudar os cantos muda o tamanho da página: as marcações não servem mais. */
    const podeMudar = () => {
      if (!marcas.length) return true;
      if (!confirm('Isso apaga as marcações desta página. Continuar?')) return false;
      marcas = []; return true;
    };
    async function ocupado(fn) {
      dlg.classList.add('ocupado');
      await new Promise((r) => setTimeout(r, 30)); // deixa a tela mostrar "processando"
      try { fn(); } finally { dlg.classList.remove('ocupado'); }
    }
    function irPara(e) {
      etapa = e;
      $('[data-painel="cantos"]').hidden = e !== 'cantos';
      $('[data-painel="resultado"]').hidden = e !== 'resultado';
      $('[data-avancar]').hidden = e !== 'cantos';
      desenhar();
    }

    $('[data-avancar]').onclick = async () => {
      if (!convexo(cantos)) return toast('Os cantos estão cruzados. Arraste para formar a folha.', 'erro');
      await ocupado(processar);
      irPara('resultado');
    };
    $('[data-inteira]').onclick = () => { cantos = cantosPadrao(foto.width, foto.height, 0); desenhar(); };
    $('[data-detectar]').onclick = () => {
      const q = acharCantos(foto);
      if (!q) return toast('Não achei a folha. Ajuste os cantos com o dedo.', 'aviso');
      cantos = q; desenhar();
    };
    dlg.querySelectorAll('[data-modo]').forEach((b) => (b.onclick = async () => {
      modo = b.dataset.modo;
      dlg.querySelectorAll('[data-modo]').forEach((x) => x.classList.toggle('chip--ativo', x === b));
      await ocupado(aplicarModo); desenhar();
    }));
    $('[data-girar]').onclick = async () => { if (!podeMudar()) return; giro = (giro + 1) % 4; await ocupado(aplicarModo); desenhar(); };
    $('[data-cantos]').onclick = () => { if (podeMudar()) irPara('cantos'); };
    $('[data-marcar]').onclick = async () => {
      const limpa = semMarcas || resultado;
      const novas = await marcarPagina(limpa, marcas);
      if (!novas) return;
      marcas = novas;
      await ocupado(aplicarModo); desenhar();
    };

    let fim = false;
    async function terminar(acao) {
      if (fim) return;
      fim = true;
      let pagina = null;
      if (acao === 'outra' || acao === 'concluir') {
        const jpeg = await paraBlob(resultado);
        const k = 240 / resultado.width;
        const m = canvas(240, Math.round(resultado.height * k));
        m.getContext('2d').drawImage(resultado, 0, 0, m.width, m.height);
        pagina = { jpeg, w: resultado.width, h: resultado.height, mini: m.toDataURL('image/jpeg', 0.6) };
        if (marcas.length && semMarcas) { pagina.limpa = await paraBlob(semMarcas); pagina.marcas = marcas; }
      }
      dlg.close(); dlg.remove();
      resolve(pagina ? { acao, pagina } : null);
    }
    $('[data-outra]').onclick = () => terminar('outra');
    $('[data-concluir]').onclick = () => terminar('concluir');
    $('[data-refazer]').onclick = () => terminar(null);
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); terminar(null); });
    window.addEventListener('resize', desenhar);
    dlg.addEventListener('close', () => window.removeEventListener('resize', desenhar));
    dlg.showModal();
    if (direto) ocupado(processar).then(() => irPara('resultado'));
    else requestAnimationFrame(desenhar);
  });
}
