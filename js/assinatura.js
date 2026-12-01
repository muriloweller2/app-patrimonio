// Assinatura com o dedo na tela. Uso: const png = await coletarAssinatura('Responsável pela retirada'); // data URL ou null
import { icone } from './icones.js';
import { esc } from './ui.js';

export function coletarAssinatura(titulo = 'Assinatura', nome = '') {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'assinar';
    dlg.innerHTML = `
      <div class="assinar__topo">
        <button type="button" class="botao botao--sec botao--icone" data-fechar aria-label="Cancelar">${icone('fechar')}</button>
        <strong>${esc(titulo)}</strong>
        <button type="button" class="botao botao--sec" data-limpar>Limpar</button>
      </div>
      <div class="assinar__area">
        <canvas></canvas>
        <span class="assinar__linha"></span>
        <small class="assinar__nome">${esc(nome) || 'Assine com o dedo acima da linha'}</small>
      </div>
      <p class="sub assinar__dica">Dica: vire o celular de lado para ter mais espaço.</p>
      <button type="button" class="botao botao--bloco botao--grande" data-ok disabled>${icone('ok')} Confirmar assinatura</button>`;
    document.body.append(dlg);

    const canvas = dlg.querySelector('canvas');
    const g = canvas.getContext('2d');
    const ok = dlg.querySelector('[data-ok]');
    let tracos = []; // cada traço = lista de pontos {x, y} em px CSS
    let atual = null;

    function medir() {
      const r = canvas.getBoundingClientRect();
      const k = window.devicePixelRatio || 1;
      canvas.width = Math.round(r.width * k);
      canvas.height = Math.round(r.height * k);
      g.setTransform(k, 0, 0, k, 0, 0);
      desenhar();
    }
    function desenhar() {
      g.clearRect(0, 0, canvas.width, canvas.height);
      g.lineWidth = 2.6; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#0b2a6b';
      tracos.forEach((t) => {
        g.beginPath();
        t.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
        if (t.length === 1) g.lineTo(t[0].x + 0.1, t[0].y);
        g.stroke();
      });
      ok.disabled = !tracos.length;
    }
    const ponto = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    canvas.addEventListener('pointerdown', (e) => { canvas.setPointerCapture(e.pointerId); atual = [ponto(e)]; tracos.push(atual); desenhar(); });
    canvas.addEventListener('pointermove', (e) => { if (!atual) return; atual.push(ponto(e)); desenhar(); });
    const fim = () => { atual = null; };
    canvas.addEventListener('pointerup', fim);
    canvas.addEventListener('pointercancel', fim);
    window.addEventListener('resize', medir);

    /** Recorta só a parte assinada, em fundo transparente, numa resolução boa para o PDF. */
    function exportar() {
      const pts = tracos.flat();
      const m = 8;
      const x0 = Math.min(...pts.map((p) => p.x)) - m, y0 = Math.min(...pts.map((p) => p.y)) - m;
      const x1 = Math.max(...pts.map((p) => p.x)) + m, y1 = Math.max(...pts.map((p) => p.y)) + m;
      const k = 3;
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round((x1 - x0) * k)); c.height = Math.max(1, Math.round((y1 - y0) * k));
      const h = c.getContext('2d');
      h.setTransform(k, 0, 0, k, -x0 * k, -y0 * k);
      h.lineWidth = 2.6; h.lineCap = 'round'; h.lineJoin = 'round'; h.strokeStyle = '#0b2a6b';
      tracos.forEach((t) => { h.beginPath(); t.forEach((p, i) => (i ? h.lineTo(p.x, p.y) : h.moveTo(p.x, p.y))); if (t.length === 1) h.lineTo(t[0].x + 0.1, t[0].y); h.stroke(); });
      return c.toDataURL('image/png');
    }

    let resultado = null;
    dlg.querySelector('[data-limpar]').onclick = () => { tracos = []; desenhar(); };
    dlg.querySelector('[data-fechar]').onclick = () => dlg.close();
    ok.onclick = () => { resultado = exportar(); dlg.close(); };
    dlg.addEventListener('close', () => { window.removeEventListener('resize', medir); dlg.remove(); resolve(resultado); });
    dlg.showModal();
    requestAnimationFrame(medir);
  });
}
