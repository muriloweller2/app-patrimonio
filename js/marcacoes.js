// Marcações na página escaneada: marca-texto, retângulo, círculo, seta e texto (cor, espessura, desfazer).
// As marcas ficam em coordenadas da imagem e são "gravadas" na página no fim (desenharMarcas).
// Uso: const marcas = await marcarPagina(canvasDaPagina, marcasAtuais); // null = cancelou
import { icone } from './icones.js';

const FERRAMENTAS = [['marca', 'Marca-texto'], ['ret', 'Retângulo'], ['circ', 'Círculo'], ['seta', 'Seta'], ['texto', 'Texto']];
const CORES = ['#e53935', '#1e63d6', '#111111', '#1f9d55', '#ffd400'];
const ESPESSURAS = [['fina', 'Fina', 0.003], ['media', 'Média', 0.005], ['grossa', 'Grossa', 0.008]];

/** Desenha as marcas num contexto já posicionado na escala da imagem. */
export function desenharMarcas(ctx, marcas) {
  for (const m of marcas) {
    ctx.save();
    ctx.strokeStyle = ctx.fillStyle = m.cor;
    ctx.lineWidth = m.lw;
    ctx.lineCap = ctx.lineJoin = 'round';
    const x = Math.min(m.x1, m.x2), y = Math.min(m.y1, m.y2), w = Math.abs(m.x2 - m.x1), h = Math.abs(m.y2 - m.y1);
    if (m.tipo === 'marca') {
      // Marca-texto: cor transparente "multiplicada" (o texto por baixo continua legível)
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = 0.4;
      ctx.fillRect(x, y, w, h);
    } else if (m.tipo === 'ret') {
      ctx.strokeRect(x, y, w, h);
    } else if (m.tipo === 'circ') {
      ctx.beginPath();
      ctx.ellipse(x + w / 2, y + h / 2, Math.max(1, w / 2), Math.max(1, h / 2), 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (m.tipo === 'seta') {
      const a = Math.atan2(m.y2 - m.y1, m.x2 - m.x1), p = m.lw * 4.5;
      ctx.beginPath(); ctx.moveTo(m.x1, m.y1); ctx.lineTo(m.x2 - Math.cos(a) * p * 0.6, m.y2 - Math.sin(a) * p * 0.6); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(m.x2, m.y2);
      ctx.lineTo(m.x2 - p * Math.cos(a - 0.45), m.y2 - p * Math.sin(a - 0.45));
      ctx.lineTo(m.x2 - p * Math.cos(a + 0.45), m.y2 - p * Math.sin(a + 0.45));
      ctx.closePath(); ctx.fill();
    } else if (m.tipo === 'texto') {
      ctx.font = `700 ${m.tam}px system-ui, Arial, sans-serif`;
      ctx.textBaseline = 'top';
      ctx.lineWidth = m.tam * 0.18;
      ctx.strokeStyle = '#fff';
      m.texto.split('\n').forEach((l, i) => {
        ctx.strokeText(l, m.x1, m.y1 + i * m.tam * 1.2);
        ctx.fillText(l, m.x1, m.y1 + i * m.tam * 1.2);
      });
    }
    ctx.restore();
  }
}

/** Caixa ocupada por um texto (para tocar e arrastar). */
function caixaTexto(ctx, m) {
  ctx.font = `700 ${m.tam}px system-ui, Arial, sans-serif`;
  const linhas = m.texto.split('\n');
  const w = Math.max(...linhas.map((l) => ctx.measureText(l).width));
  return { x: m.x1, y: m.y1, w, h: linhas.length * m.tam * 1.2 };
}

/** Pede o texto numa janelinha. */
function pedirTexto(inicial = '') {
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    d.className = 'folha folha--form';
    d.innerHTML = `<form method="dialog">
      <label class="campo"><span class="rotulo">Texto da marcação</span>
        <textarea rows="2" maxlength="200" style="font:inherit;padding:10px;border-radius:10px">${inicial.replace(/</g, '&lt;')}</textarea></label>
      <div class="linha-botoes" style="margin-top:8px">
        <button type="button" class="botao botao--sec" data-x>Cancelar</button>
        <button type="submit" class="botao">${icone('ok')} Pôr na página</button>
      </div></form>`;
    const ta = d.querySelector('textarea');
    let valor = null;
    d.querySelector('form').onsubmit = () => { valor = ta.value.trim(); };
    d.querySelector('[data-x]').onclick = () => d.close();
    d.addEventListener('close', () => { d.remove(); resolve(valor || null); });
    document.body.append(d);
    d.showModal();
    ta.focus();
  });
}

export function marcarPagina(base, marcasIniciais = []) {
  return new Promise((resolve) => {
    const marcas = marcasIniciais.map((m) => ({ ...m }));
    let ferramenta = localStorage.getItem('marcaFerr') || 'marca';
    // Marca-texto e as outras ferramentas lembram cores separadas (marca-texto começa amarelo; linhas, vermelho)
    const cores = { marca: localStorage.getItem('marcaCorMarca') || '#ffd400', linha: localStorage.getItem('marcaCor') || CORES[0] };
    let esp = localStorage.getItem('marcaEsp') || 'media';
    const corPadrao = (f) => (f === 'marca' ? cores.marca : cores.linha);

    const dlg = document.createElement('dialog');
    dlg.className = 'editor marcacoes';
    dlg.innerHTML = `
      <div class="editor__topo">
        <button type="button" class="botao botao--sec" data-cancelar>Cancelar</button>
        <strong>Marcações</strong>
        <button type="button" class="botao" data-pronto>${icone('ok')} Pronto</button>
      </div>
      <div class="editor__palco"><canvas></canvas></div>
      <div class="editor__painel marcas__painel">
        <div class="marcas__linha">${FERRAMENTAS.map(([id, n]) => `<button type="button" class="chip" data-ferr="${id}">${n}</button>`).join('')}</div>
        <div class="marcas__linha">${CORES.map((c) => `<button type="button" class="marcas__cor" data-cor="${c}" style="--c:${c}" aria-label="Cor"></button>`).join('')}
          <span class="marcas__sep"></span>
          ${ESPESSURAS.map(([id, n]) => `<button type="button" class="chip" data-esp="${id}">${n}</button>`).join('')}</div>
        <div class="marcas__linha">
          <button type="button" class="chip" data-desfazer>↶ Desfazer</button>
          <button type="button" class="chip" data-limpar>${icone('lixeira')} Limpar</button>
          <p class="editor__dica marcas__dica" data-dica></p></div>
      </div>`;
    document.body.append(dlg);
    const $ = (s) => dlg.querySelector(s);
    const tela = $('canvas');
    const ctx = tela.getContext('2d');
    const dpr = () => window.devicePixelRatio || 1;
    let vista = null; // { s, ox, oy } — muda com a pinça
    let atual = null; // marca sendo desenhada
    let movendo = null; // { m, dx, dy } texto sendo arrastado

    const DICAS = {
      marca: 'Arraste sobre a linha que quer destacar. Dois dedos = zoom.',
      ret: 'Arraste para desenhar o retângulo. Dois dedos = zoom.',
      circ: 'Arraste para desenhar o círculo. Dois dedos = zoom.',
      seta: 'Arraste do começo até a ponta da seta. Dois dedos = zoom.',
      texto: 'Toque onde quer o texto. Arraste um texto para mudar de lugar.',
    };
    function mostrarEscolhas() {
      dlg.querySelectorAll('[data-ferr]').forEach((b) => b.classList.toggle('chip--ativo', b.dataset.ferr === ferramenta));
      dlg.querySelectorAll('[data-cor]').forEach((b) => b.classList.toggle('ativo', b.dataset.cor === corPadrao(ferramenta)));
      dlg.querySelectorAll('[data-esp]').forEach((b) => b.classList.toggle('chip--ativo', b.dataset.esp === esp));
      $('[data-dica]').textContent = DICAS[ferramenta];
      $('[data-desfazer]').disabled = $('[data-limpar]').disabled = !marcas.length;
    }
    const lw = () => base.width * ESPESSURAS.find((e) => e[0] === esp)[2];
    const tamTexto = () => base.width * { fina: 0.022, media: 0.03, grossa: 0.042 }[esp];

    function encaixar() {
      const r = tela.getBoundingClientRect();
      tela.width = r.width * dpr(); tela.height = r.height * dpr();
      if (!vista) {
        const m = 12 * dpr();
        const s = Math.min((tela.width - 2 * m) / base.width, (tela.height - 2 * m) / base.height);
        vista = { s, ox: (tela.width - base.width * s) / 2, oy: (tela.height - base.height * s) / 2, min: s };
      }
    }
    function desenhar() {
      encaixar();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, tela.width, tela.height);
      ctx.setTransform(vista.s, 0, 0, vista.s, vista.ox, vista.oy);
      ctx.drawImage(base, 0, 0);
      desenharMarcas(ctx, atual ? [...marcas, atual] : marcas);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    const naImagem = (e) => {
      const r = tela.getBoundingClientRect();
      return { x: ((e.clientX - r.left) * dpr() - vista.ox) / vista.s, y: ((e.clientY - r.top) * dpr() - vista.oy) / vista.s };
    };

    // ── Toques: 1 dedo desenha (ou arrasta texto); 2 dedos = zoom/mover ──
    const dedos = new Map();
    let pinca = null;
    tela.addEventListener('pointerdown', async (e) => {
      tela.setPointerCapture(e.pointerId);
      dedos.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (dedos.size === 2) { atual = null; movendo = null; pinca = null; desenhar(); return; }
      if (dedos.size > 2) return;
      const p = naImagem(e);
      // Tocou num texto? arrasta
      for (let i = marcas.length - 1; i >= 0; i--) {
        const m = marcas[i];
        if (m.tipo !== 'texto') continue;
        const c = caixaTexto(ctx, m), folga = m.tam * 0.3;
        if (p.x >= c.x - folga && p.x <= c.x + c.w + folga && p.y >= c.y - folga && p.y <= c.y + c.h + folga) {
          movendo = { m, dx: p.x - m.x1, dy: p.y - m.y1, x0: e.clientX, y0: e.clientY, mexeu: false };
          return;
        }
      }
      if (ferramenta === 'texto') return; // texto é criado ao soltar (toque simples)
      atual = { tipo: ferramenta, cor: corPadrao(ferramenta), lw: lw(), x1: p.x, y1: p.y, x2: p.x, y2: p.y };
    });
    tela.addEventListener('pointermove', (e) => {
      if (!dedos.has(e.pointerId)) return;
      dedos.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (dedos.size === 2) {
        const [a, b] = [...dedos.values()];
        const r = tela.getBoundingClientRect();
        const mx = ((a.x + b.x) / 2 - r.left) * dpr(), my = ((a.y + b.y) / 2 - r.top) * dpr();
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinca) {
          const s = Math.min(vista.min * 8, Math.max(vista.min, vista.s * d / pinca.d));
          // mantém o ponto entre os dedos no lugar e acompanha o arrasto
          const ix = (pinca.mx - vista.ox) / vista.s, iy = (pinca.my - vista.oy) / vista.s;
          vista.s = s; vista.ox = mx - ix * s; vista.oy = my - iy * s;
          desenhar();
        }
        pinca = { d, mx, my };
        return;
      }
      const p = naImagem(e);
      if (movendo) {
        if (Math.hypot(e.clientX - movendo.x0, e.clientY - movendo.y0) > 6) movendo.mexeu = true;
        if (movendo.mexeu) { movendo.m.x1 = p.x - movendo.dx; movendo.m.y1 = p.y - movendo.dy; desenhar(); }
        return;
      }
      if (atual) { atual.x2 = p.x; atual.y2 = p.y; desenhar(); }
    });
    const soltar = async (e) => {
      if (!dedos.has(e.pointerId)) return;
      dedos.delete(e.pointerId);
      if (dedos.size) { pinca = null; return; }
      if (pinca !== null) pinca = null;
      if (movendo) {
        const m = movendo.m, mexeu = movendo.mexeu;
        movendo = null;
        if (!mexeu) { // toque simples num texto = editar
          const t = await pedirTexto(m.texto);
          if (t) m.texto = t;
        }
        desenhar(); mostrarEscolhas();
        return;
      }
      if (ferramenta === 'texto' && e.type === 'pointerup') {
        const p = naImagem(e);
        const t = await pedirTexto();
        if (t) marcas.push({ tipo: 'texto', cor: corPadrao('texto'), lw: 0, tam: tamTexto(), texto: t, x1: p.x, y1: p.y - tamTexto() / 2 });
        desenhar(); mostrarEscolhas();
        return;
      }
      if (atual) {
        const minimo = 8 / vista.s;
        if (Math.hypot(atual.x2 - atual.x1, atual.y2 - atual.y1) > minimo) {
          // Marca-texto com pouca altura vira faixa da altura de uma linha de texto
          if (atual.tipo === 'marca' && Math.abs(atual.y2 - atual.y1) < base.width * 0.012) {
            const meio = (atual.y1 + atual.y2) / 2, meia = base.width * 0.009;
            atual.y1 = meio - meia; atual.y2 = meio + meia;
          }
          marcas.push(atual);
        }
        atual = null;
        desenhar(); mostrarEscolhas();
      }
    };
    tela.addEventListener('pointerup', soltar);
    tela.addEventListener('pointercancel', (e) => { atual = null; soltar(e); });

    dlg.querySelectorAll('[data-ferr]').forEach((b) => (b.onclick = () => { ferramenta = b.dataset.ferr; localStorage.setItem('marcaFerr', ferramenta); mostrarEscolhas(); }));
    dlg.querySelectorAll('[data-cor]').forEach((b) => (b.onclick = () => {
      if (ferramenta === 'marca') { cores.marca = b.dataset.cor; localStorage.setItem('marcaCorMarca', cores.marca); }
      else { cores.linha = b.dataset.cor; localStorage.setItem('marcaCor', cores.linha); }
      mostrarEscolhas();
    }));
    dlg.querySelectorAll('[data-esp]').forEach((b) => (b.onclick = () => { esp = b.dataset.esp; localStorage.setItem('marcaEsp', esp); mostrarEscolhas(); }));
    $('[data-desfazer]').onclick = () => { marcas.pop(); desenhar(); mostrarEscolhas(); };
    $('[data-limpar]').onclick = () => { if (confirm('Apagar todas as marcações desta página?')) { marcas.length = 0; desenhar(); mostrarEscolhas(); } };

    let fim = false;
    const terminar = (v) => { if (fim) return; fim = true; dlg.close(); dlg.remove(); resolve(v); };
    $('[data-pronto]').onclick = () => terminar(marcas);
    $('[data-cancelar]').onclick = () => terminar(null);
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); terminar(null); });
    window.addEventListener('resize', desenhar);
    dlg.addEventListener('close', () => window.removeEventListener('resize', desenhar));
    dlg.showModal();
    mostrarEscolhas();
    requestAnimationFrame(desenhar);
  });
}
