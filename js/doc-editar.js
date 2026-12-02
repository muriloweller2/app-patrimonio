// Editar um documento já escaneado (enviado ou esperando envio): remarcar páginas, apagar e adicionar páginas.
// O PDF guarda a página sem marcações + a lista de marcações (pdf.js), então as marcas continuam editáveis.

import { icone } from './icones.js';
import { toast } from './ui.js';
import { montarPdf, lerPdf } from './pdf.js';
import { carregarArquivo } from './foto.js';
import { marcarPagina, desenharMarcas } from './marcacoes.js';
import { escanearDocumento } from './scanner.js';

const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
const paraBlob = (c) => new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.88));
const paraBase64 = (blob) => new Promise((ok, falha) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(',')[1]);
  r.onerror = () => falha(r.error);
  r.readAsDataURL(blob);
});

async function paraCanvas(blob) {
  const bmp = await createImageBitmap(blob);
  const c = canvas(bmp.width, bmp.height);
  c.getContext('2d').drawImage(bmp, 0, 0);
  bmp.close?.();
  return c;
}

function miniDe(c) {
  const m = canvas(240, Math.max(1, Math.round(c.height * 240 / c.width)));
  m.getContext('2d').drawImage(c, 0, 0, m.width, m.height);
  return m.toDataURL('image/jpeg', 0.6);
}

/** Bytes do PDF: o que espera envio está no celular; o enviado vem do Drive. */
async function bytesDo(doc) {
  let b64 = doc.base64;
  if (!b64 && doc.remoto) b64 = String(await carregarArquivo(doc.remoto, false)).split(',')[1];
  if (!b64) throw new Error('documento vazio');
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

const comoDoc = async (paginas) => {
  const pdf = await montarPdf(paginas);
  return { base64: await paraBase64(pdf), mime: 'application/pdf', paginas: paginas.length, previa: paginas[0].mini };
};

/** Botão "+ página" do documento: abre o scanner e junta as fotos no fim do MESMO documento. */
export async function adicionarPaginas(doc) {
  toast('Abrindo o documento…');
  const paginas = lerPdf(await bytesDo(doc));
  const r = await escanearDocumento({ inicio: paginas.length, cru: true });
  if (!r?.lista?.length) return null;
  paginas.push(...r.lista);
  if (!doc.previa) paginas[0].mini = miniDe(await paraCanvas(paginas[0].jpeg));
  else paginas[0].mini = doc.previa;
  return comoDoc(paginas);
}

/** doc = { remoto } ou { base64, ... } → novo doc { base64, mime, paginas, previa } ou null (sem mudança). */
export async function editarDocumento(doc) {
  toast('Abrindo o documento…');
  const paginas = lerPdf(await bytesDo(doc));
  for (const p of paginas) p.mini = miniDe(await paraCanvas(p.jpeg));
  let mudou = false;

  const dlg = document.createElement('dialog');
  dlg.className = 'editor doced';
  dlg.innerHTML = `
    <div class="editor__topo">
      <button type="button" class="botao botao--sec" data-fechar>${icone('fechar')} Cancelar</button>
      <b data-titulo></b>
      <button type="button" class="botao" data-salvar>Salvar</button>
    </div>
    <ul class="doced__lista" data-lista></ul>
    <div class="editor__painel">
      <button type="button" class="botao botao--sec" data-mais>${icone('camera')} Adicionar página (scanner)</button>
    </div>`;
  const $ = (s) => dlg.querySelector(s);
  document.body.appendChild(dlg);

  function desenhar() {
    $('[data-titulo]').textContent = `Documento · ${paginas.length} página(s)`;
    $('[data-lista]').innerHTML = paginas.map((p, i) => `
      <li>
        <img src="${p.mini}" alt="Página ${i + 1}">
        <span><b>Página ${i + 1}</b> ${p.marcas?.length ? `<small>· ${p.marcas.length} marcação(ões)</small>` : ''}</span>
        <div class="doced__acoes">
          <button type="button" class="botao botao--sec" data-marcar="${i}">${icone('editar')} Marcar</button>
          ${i > 0 ? `<button type="button" class="botao botao--sec botao--icone" data-subir="${i}" aria-label="Passar a página ${i + 1} para antes">↑</button>` : ''}
          <button type="button" class="botao botao--sec botao--icone" data-apagar="${i}" aria-label="Apagar a página ${i + 1}">${icone('lixeira')}</button>
        </div>
      </li>`).join('');
  }

  async function marcar(i) {
    const p = paginas[i];
    const limpa = await paraCanvas(p.limpa || p.jpeg); // documento antigo: as marcas antigas ficam na imagem
    const novas = await marcarPagina(limpa, p.marcas || []);
    if (!novas) return;
    const c = canvas(limpa.width, limpa.height);
    const ctx = c.getContext('2d');
    ctx.drawImage(limpa, 0, 0);
    desenharMarcas(ctx, novas);
    if (!p.limpa) p.limpa = p.jpeg;
    p.jpeg = await paraBlob(c);
    p.marcas = novas;
    if (!novas.length) { p.jpeg = p.limpa; p.limpa = null; p.marcas = null; }
    p.mini = miniDe(c);
    mudou = true; desenhar();
  }

  return new Promise((resolve) => {
    let ocupado = false;
    const fim = (v) => { dlg.close(); dlg.remove(); resolve(v); };
    const sair = () => { if (mudou && !confirm('Descartar as mudanças neste documento?')) return; fim(null); };
    $('[data-fechar]').onclick = sair;
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); sair(); });

    $('[data-lista]').onclick = async (e) => {
      if (ocupado) return;
      const b = e.target.closest('button');
      if (!b) return;
      ocupado = true;
      try {
        if (b.dataset.marcar) await marcar(Number(b.dataset.marcar));
        else if (b.dataset.subir) {
          const i = Number(b.dataset.subir);
          [paginas[i - 1], paginas[i]] = [paginas[i], paginas[i - 1]];
          mudou = true; desenhar();
        } else if (b.dataset.apagar) {
          const i = Number(b.dataset.apagar);
          if (paginas.length === 1) toast('É a única página. Para tirar o documento todo, use a lixeira dele no formulário.', 'aviso');
          else if (confirm(`Apagar a página ${i + 1}?`)) { paginas.splice(i, 1); mudou = true; desenhar(); }
        }
      } catch (err) { toast('Erro: ' + err.message, 'erro'); }
      ocupado = false;
    };

    $('[data-mais]').onclick = async () => {
      try {
        const r = await escanearDocumento({ inicio: paginas.length, cru: true });
        if (r?.lista?.length) { paginas.push(...r.lista); mudou = true; desenhar(); }
      } catch (err) { toast('Scanner: ' + err.message, 'erro'); }
    };

    $('[data-salvar]').onclick = async () => {
      if (!mudou) return fim(null);
      const b = $('[data-salvar]');
      b.disabled = true; b.textContent = 'Montando…';
      try {
        fim(await comoDoc(paginas));
      } catch (err) {
        toast('Não consegui montar o PDF: ' + err.message, 'erro');
        b.disabled = false; b.textContent = 'Salvar';
      }
    };

    desenhar();
    dlg.showModal();
  });
}
