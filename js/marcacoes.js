// Marcações na página escaneada: marca-texto, retângulo, círculo, seta e texto (cor, espessura, desfazer).
// As marcas ficam em coordenadas da imagem e são "gravadas" na página no fim (desenharMarcas).
// Tocar numa marcação seleciona: bolinhas nos cantos e lados mudam o tamanho (como o recorte da foto), arrastar muda de lugar.
// Zoom: dois dedos ou botões − ⤢ +.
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
      <div class="editor__palco"><canvas></canvas>
        <div class="marcas__zoom">
          <button type="button" data-menos aria-label="Diminuir zoom">−</button>
          <button type="button" data-inteira aria-label="Página inteira">⤢</button>
          <button type="button" data-mais aria-label="Aumentar zoom">+</button>
        </div>
      </div>
      <div class="editor__painel marcas__painel">
        <div class="marcas__linha">${FERRAMENTAS.map(([id, n]) => `<button type="button" class="chip" data-ferr="${id}">${n}</button>`).join('')}</div>
        <div class="marcas__linha">${CORES.map((c) => `<button type="button" class="marcas__cor" data-cor="${c}" style="--c:${c}" aria-label="Cor"></button>`).join('')}
          <span class="marcas__sep"></span>
          ${ESPESSURAS.map(([id, n]) => `<button type="button" class="chip" data-esp="${id}">${n}</button>`).join('')}</div>
        <div class="marcas__linha">
          <button type="button" class="chip" data-desfazer>↶ Desfazer</button>
          <button type="button" class="chip" data-apagar hidden>${icone('fechar')} Apagar esta</button>
          <button type="button" class="chip" data-limpar>${icone('lixeira')} Limpar</button>
          <p class="editor__dica marcas__dica" data-dica></p></div>
      </div>`;
    document.body.append(dlg);
    const $ = (s) => dlg.querySelector(s);
    const tela = $('canvas');
    const ctx = tela.getContext('2d');
    const dpr = () => window.devicePixelRatio || 1;
    let vista = null; // { s, ox, oy, min } — muda com a pinça e os botões de zoom
    let atual = null; // marca sendo desenhada
    let sel = -1; // marca selecionada (mostra as bolinhas)
    let acao = null; // { tipo: 'mover'|'alca'|'pinca', ... } durante o arrasto
    const historico = []; // cópias das marcas antes de cada mudança (Desfazer)
    const guardar = () => { historico.push(JSON.stringify(marcas)); if (historico.length > 60) historico.shift(); };

    const DICAS = {
      marca: 'Arraste sobre a linha para destacar.',
      ret: 'Arraste para desenhar o retângulo.',
      circ: 'Arraste para desenhar o círculo.',
      seta: 'Arraste do começo até a ponta da seta.',
      texto: 'Toque onde quer o texto.',
    };
    function mostrarEscolhas() {
      const m = marcas[sel];
      const ferr = m ? m.tipo : ferramenta;
      dlg.querySelectorAll('[data-ferr]').forEach((b) => b.classList.toggle('chip--ativo', b.dataset.ferr === ferramenta));
      dlg.querySelectorAll('[data-cor]').forEach((b) => b.classList.toggle('ativo', b.dataset.cor === (m ? m.cor : corPadrao(ferr))));
      dlg.querySelectorAll('[data-esp]').forEach((b) => b.classList.toggle('chip--ativo', b.dataset.esp === (m ? m.esp || esp : esp)));
      $('[data-dica]').textContent = m
        ? 'Arraste as bolinhas para mudar o tamanho, ou a forma para mudar de lugar.'
        : `${DICAS[ferramenta]} Toque numa marcação para ajustar. Dois dedos = zoom.`;
      $('[data-desfazer]').disabled = !historico.length;
      $('[data-limpar]').disabled = !marcas.length;
      $('[data-apagar]').hidden = !m;
    }
    const espDe = (id) => ESPESSURAS.find((e) => e[0] === id)[2];
    const lw = (id = esp) => base.width * espDe(id);
    const tamTexto = (id = esp) => base.width * { fina: 0.022, media: 0.03, grossa: 0.042 }[id];

    function encaixar() {
      const r = tela.getBoundingClientRect();
      tela.width = r.width * dpr(); tela.height = r.height * dpr();
      if (!vista) ajustarTela();
    }
    function ajustarTela() {
      const m = 12 * dpr();
      const s = Math.min((tela.width - 2 * m) / base.width, (tela.height - 2 * m) / base.height);
      vista = { s, ox: (tela.width - base.width * s) / 2, oy: (tela.height - base.height * s) / 2, min: s };
    }
    /** Zoom mantendo o ponto (px da tela) parado. */
    function zoom(s, px, py) {
      s = Math.min(vista.min * 10, Math.max(vista.min, s));
      const ix = (px - vista.ox) / vista.s, iy = (py - vista.oy) / vista.s;
      vista.s = s; vista.ox = px - ix * s; vista.oy = py - iy * s;
    }

    // ── Caixa e bolinhas de cada marcação (coordenadas da imagem) ──
    function caixa(m) {
      if (m.tipo === 'texto') return caixaTexto(ctx, m);
      return { x: Math.min(m.x1, m.x2), y: Math.min(m.y1, m.y2), w: Math.abs(m.x2 - m.x1), h: Math.abs(m.y2 - m.y1) };
    }
    /** Bolinhas: seta = as 2 pontas; texto = canto de baixo à direita (tamanho); demais = 4 cantos + meio dos 4 lados. */
    function alcas(m) {
      if (m.tipo === 'seta') return [{ id: 'p1', x: m.x1, y: m.y1 }, { id: 'p2', x: m.x2, y: m.y2 }];
      const c = caixa(m);
      if (m.tipo === 'texto') return [{ id: 'tam', x: c.x + c.w, y: c.y + c.h }];
      const x0 = c.x, x1 = c.x + c.w, y0 = c.y, y1 = c.y + c.h, xm = (x0 + x1) / 2, ym = (y0 + y1) / 2;
      return [
        { id: 'tl', x: x0, y: y0 }, { id: 't', x: xm, y: y0 }, { id: 'tr', x: x1, y: y0 }, { id: 'r', x: x1, y: ym },
        { id: 'br', x: x1, y: y1 }, { id: 'b', x: xm, y: y1 }, { id: 'bl', x: x0, y: y1 }, { id: 'l', x: x0, y: ym },
      ];
    }
    /** Deixa x1/y1 no canto de cima à esquerda (retângulo, círculo, marca-texto). */
    function normalizar(m) {
      if (m.tipo === 'seta' || m.tipo === 'texto') return;
      [m.x1, m.x2] = [Math.min(m.x1, m.x2), Math.max(m.x1, m.x2)];
      [m.y1, m.y2] = [Math.min(m.y1, m.y2), Math.max(m.y1, m.y2)];
    }
    /** Distância do ponto ao segmento (para tocar na seta). */
    function distSeg(p, a, b) {
      const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l));
      return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
    }
    /** Qual marcação está sob o dedo (a de cima primeiro). Retângulo/círculo só pela borda, para dar para desenhar dentro. */
    function marcaEm(p) {
      const tol = 18 * dpr() / vista.s;
      for (let i = marcas.length - 1; i >= 0; i--) {
        const m = marcas[i], c = caixa(m);
        if (m.tipo === 'seta') { if (distSeg(p, { x: m.x1, y: m.y1 }, { x: m.x2, y: m.y2 }) < tol) return i; continue; }
        const dentro = p.x >= c.x - tol && p.x <= c.x + c.w + tol && p.y >= c.y - tol && p.y <= c.y + c.h + tol;
        if (!dentro) continue;
        if (m.tipo === 'texto' || m.tipo === 'marca') return i;
        if (m.tipo === 'ret') {
          const longe = p.x > c.x + tol && p.x < c.x + c.w - tol && p.y > c.y + tol && p.y < c.y + c.h - tol;
          if (!longe) return i;
        }
        if (m.tipo === 'circ') {
          const rx = c.w / 2 || 1, ry = c.h / 2 || 1;
          const d = Math.hypot((p.x - c.x - rx) / rx, (p.y - c.y - ry) / ry);
          if (Math.abs(d - 1) * Math.min(rx, ry) < tol) return i;
        }
      }
      return -1;
    }

    function desenhar() {
      encaixar();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, tela.width, tela.height);
      ctx.setTransform(vista.s, 0, 0, vista.s, vista.ox, vista.oy);
      ctx.drawImage(base, 0, 0);
      desenharMarcas(ctx, atual ? [...marcas, atual] : marcas);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const m = marcas[sel];
      if (!m) return;
      // Seleção: contorno tracejado + bolinhas (tamanho fixo na tela, igual ao recorte da foto)
      const t = (x, y) => ({ x: vista.ox + x * vista.s, y: vista.oy + y * vista.s });
      if (m.tipo !== 'seta') {
        const c = caixa(m), a = t(c.x, c.y);
        ctx.setLineDash([6 * dpr(), 5 * dpr()]);
        ctx.strokeStyle = '#2bb39a'; ctx.lineWidth = 2 * dpr();
        ctx.strokeRect(a.x, a.y, c.w * vista.s, c.h * vista.s);
        ctx.setLineDash([]);
      }
      for (const h of alcas(m)) {
        const q = t(h.x, h.y);
        ctx.beginPath(); ctx.arc(q.x, q.y, 11 * dpr(), 0, Math.PI * 2);
        ctx.fillStyle = '#fff'; ctx.fill();
        ctx.lineWidth = 3 * dpr(); ctx.strokeStyle = '#2bb39a'; ctx.stroke();
      }
    }
    const naTela = (e) => { const r = tela.getBoundingClientRect(); return { x: (e.clientX - r.left) * dpr(), y: (e.clientY - r.top) * dpr() }; };
    const naImagem = (e) => { const q = naTela(e); return { x: (q.x - vista.ox) / vista.s, y: (q.y - vista.oy) / vista.s }; };

    // ── Toques: 1 dedo = desenhar / selecionar / arrastar bolinha ou forma; 2 dedos = zoom e mover a página ──
    const dedos = new Map();
    tela.addEventListener('pointerdown', (e) => {
      tela.setPointerCapture(e.pointerId);
      dedos.set(e.pointerId, naTela(e));
      if (dedos.size === 2) {
        if (acao?.mudou) { historico.pop(); marcas.splice(0, marcas.length, ...JSON.parse(acao.antes)); } // desfaz o arrasto que começou
        if (acao?.tipo === 'novo' && acao.selAntes >= 0) sel = acao.selAntes; // o 1º dedo da pinça não tira a seleção
        atual = null;
        const [a, b] = [...dedos.values()];
        acao = { tipo: 'pinca', d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
        desenhar(); return;
      }
      if (dedos.size > 2) return;
      const p = naImagem(e), q = naTela(e);
      const antes = JSON.stringify(marcas);
      // 1) bolinha da marcação selecionada
      const m = marcas[sel];
      if (m) {
        const h = alcas(m).find((a) => Math.hypot(vista.ox + a.x * vista.s - q.x, vista.oy + a.y * vista.s - q.y) < 24 * dpr());
        if (h) { acao = { tipo: 'alca', id: h.id, antes, inicio: q }; return; }
      }
      // 2) uma marcação (seleciona e permite arrastar)
      const i = marcaEm(p);
      if (i >= 0) {
        const jaEra = i === sel;
        sel = i;
        const mm = marcas[i];
        acao = { tipo: 'mover', antes, p0: p, orig: { x1: mm.x1, y1: mm.y1, x2: mm.x2, y2: mm.y2 }, inicio: q, jaEra };
        desenhar(); mostrarEscolhas(); return;
      }
      // 3) lugar vazio: tira a seleção e começa a desenhar (texto é criado ao soltar)
      const tinha = sel >= 0;
      acao = { tipo: 'novo', inicio: q, tinha, selAntes: sel };
      sel = -1;
      if (ferramenta !== 'texto') atual = { tipo: ferramenta, cor: corPadrao(ferramenta), lw: lw(), esp, x1: p.x, y1: p.y, x2: p.x, y2: p.y };
      desenhar(); mostrarEscolhas();
    });
    tela.addEventListener('pointermove', (e) => {
      if (!dedos.has(e.pointerId) || !acao) return;
      dedos.set(e.pointerId, naTela(e));
      if (acao.tipo === 'pinca') {
        if (dedos.size < 2) return;
        const [a, b] = [...dedos.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        zoom(vista.s * d / acao.d, acao.mx, acao.my);
        vista.ox += mx - acao.mx; vista.oy += my - acao.my; // arrastar com 2 dedos move a página
        Object.assign(acao, { d, mx, my });
        desenhar(); return;
      }
      const q = naTela(e), p = naImagem(e);
      const longe = Math.hypot(q.x - acao.inicio.x, q.y - acao.inicio.y) > 6 * dpr();
      if (acao.tipo === 'novo') { if (atual) { atual.x2 = p.x; atual.y2 = p.y; desenhar(); } return; }
      if (!longe && !acao.mudou) return;
      if (!acao.mudou) { acao.mudou = true; historico.push(acao.antes); }
      const m = marcas[sel];
      if (acao.tipo === 'mover') {
        const dx = p.x - acao.p0.x, dy = p.y - acao.p0.y, o = acao.orig;
        m.x1 = o.x1 + dx; m.y1 = o.y1 + dy;
        if (m.tipo !== 'texto') { m.x2 = o.x2 + dx; m.y2 = o.y2 + dy; }
      } else if (acao.tipo === 'alca') {
        const id = acao.id;
        if (id === 'p1') { m.x1 = p.x; m.y1 = p.y; }
        else if (id === 'p2') { m.x2 = p.x; m.y2 = p.y; }
        else if (id === 'tam') {
          const linhas = m.texto.split('\n').length;
          m.tam = Math.max(base.width * 0.008, (p.y - m.y1) / (linhas * 1.2));
        } else {
          if (id.includes('l')) m.x1 = p.x;
          if (id.includes('r')) m.x2 = p.x;
          if (id.includes('t')) m.y1 = p.y;
          if (id.includes('b')) m.y2 = p.y;
        }
      }
      desenhar();
    });
    const soltar = async (e) => {
      if (!dedos.has(e.pointerId)) return;
      dedos.delete(e.pointerId);
      if (dedos.size) return; // ainda tem dedo na tela (fim da pinça)
      const a = acao;
      acao = null;
      if (!a || a.tipo === 'pinca') { atual = null; desenhar(); return; }
      if (a.tipo === 'alca' || a.tipo === 'mover') {
        const m = marcas[sel];
        if (m) normalizar(m);
        // Toque simples num texto que já estava selecionado = editar o texto
        if (a.tipo === 'mover' && !a.mudou && a.jaEra && m?.tipo === 'texto' && e.type === 'pointerup') {
          const t = await pedirTexto(m.texto);
          if (t && t !== m.texto) { guardar(); m.texto = t; }
        }
        desenhar(); mostrarEscolhas(); return;
      }
      // novo
      if (ferramenta === 'texto') {
        if (a.tinha || e.type !== 'pointerup') { desenhar(); return; } // primeiro toque fora só tira a seleção
        const p = naImagem(e);
        const t = await pedirTexto();
        if (t) {
          guardar();
          marcas.push({ tipo: 'texto', cor: corPadrao('texto'), lw: 0, esp, tam: tamTexto(), texto: t, x1: p.x, y1: p.y - tamTexto() / 2 });
          sel = marcas.length - 1;
        }
        desenhar(); mostrarEscolhas(); return;
      }
      if (atual && Math.hypot(atual.x2 - atual.x1, atual.y2 - atual.y1) > 8 * dpr() / vista.s) {
        // Marca-texto arrastado reto vira faixa da altura de uma linha de texto
        if (atual.tipo === 'marca' && Math.abs(atual.y2 - atual.y1) < base.width * 0.012) {
          const meio = (atual.y1 + atual.y2) / 2, meia = base.width * 0.009;
          atual.y1 = meio - meia; atual.y2 = meio + meia;
        }
        normalizar(atual);
        guardar();
        marcas.push(atual);
        sel = marcas.length - 1; // já fica selecionada, com as bolinhas para ajustar
      }
      atual = null;
      desenhar(); mostrarEscolhas();
    };
    tela.addEventListener('pointerup', soltar);
    tela.addEventListener('pointercancel', soltar);

    // ── Botões ──
    dlg.querySelectorAll('[data-ferr]').forEach((b) => (b.onclick = () => {
      ferramenta = b.dataset.ferr; localStorage.setItem('marcaFerr', ferramenta);
      sel = -1; desenhar(); mostrarEscolhas();
    }));
    dlg.querySelectorAll('[data-cor]').forEach((b) => (b.onclick = () => {
      const m = marcas[sel];
      if (m) { guardar(); m.cor = b.dataset.cor; desenhar(); } // muda a cor da marcação selecionada
      const tipo = m ? m.tipo : ferramenta;
      if (tipo === 'marca') { cores.marca = b.dataset.cor; localStorage.setItem('marcaCorMarca', cores.marca); }
      else { cores.linha = b.dataset.cor; localStorage.setItem('marcaCor', cores.linha); }
      mostrarEscolhas();
    }));
    dlg.querySelectorAll('[data-esp]').forEach((b) => (b.onclick = () => {
      esp = b.dataset.esp; localStorage.setItem('marcaEsp', esp);
      const m = marcas[sel];
      if (m) {
        guardar();
        m.esp = esp;
        if (m.tipo === 'texto') m.tam = tamTexto(esp); else m.lw = lw(esp);
        desenhar();
      }
      mostrarEscolhas();
    }));
    $('[data-apagar]').onclick = () => { if (sel < 0) return; guardar(); marcas.splice(sel, 1); sel = -1; desenhar(); mostrarEscolhas(); };
    $('[data-desfazer]').onclick = () => {
      if (!historico.length) return;
      marcas.splice(0, marcas.length, ...JSON.parse(historico.pop()));
      sel = -1; desenhar(); mostrarEscolhas();
    };
    $('[data-limpar]').onclick = () => {
      if (!confirm('Apagar todas as marcações desta página?')) return;
      guardar(); marcas.length = 0; sel = -1; desenhar(); mostrarEscolhas();
    };
    const meio = () => [tela.width / 2, tela.height / 2];
    $('[data-mais]').onclick = () => { zoom(vista.s * 1.6, ...meio()); desenhar(); };
    $('[data-menos]').onclick = () => { zoom(vista.s / 1.6, ...meio()); desenhar(); };
    $('[data-inteira]').onclick = () => { ajustarTela(); desenhar(); };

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
