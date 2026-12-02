// Fotos (várias) e documentos escaneados do bem: no formulário (Incorporar/Alterar) e na ficha da Pesquisa.
import { icone } from './icones.js';
import { esc, toast } from './ui.js';
import { prepararFoto, links, pendentesDoBem, carregarArquivo, dataUrl, abrirPdf } from './foto.js';
import { tirarFoto } from './camera-foto.js';
import { editarFoto } from './editor-foto.js';
import { escanearDocumento } from './scanner.js';
import { editarDocumento, adicionarPaginas } from './doc-editar.js';

/** Textos mudam por tela (a desincorporação usa "Fotos da baixa" e "Termo de desincorporação"). */
export const anexosHtml = ({ fotos = 'Fotos do bem', docs = 'Documentos', dicaDocs = 'nota fiscal, termo… opcional', botao = 'Escanear documento' } = {}) => `
  <div class="campo">
    <span class="rotulo">${fotos} <small class="dica">opcional · quantas precisar</small></span>
    <div class="galeria" data-fotos></div>
    <p class="sub" data-fotos-nota hidden></p>
  </div>
  <div class="campo" data-campo="docs">
    <span class="rotulo">${docs} <small class="dica">${dicaDocs}</small></span>
    <ul class="docs" data-docs></ul>
    <button type="button" class="botao botao--sec" data-escanear data-rotulo="${botao}">${icone('scanner')} ${botao}</button>
    <p class="sub" data-docs-dica hidden>Para pôr mais uma página num documento, use o <b>+</b> dele.</p>
  </div>`;

const kb = (base64) => `${Math.max(1, Math.round(base64.length * 0.75 / 1024))} KB`;

/**
 * Liga a parte de fotos/documentos do formulário.
 * Itens de foto: { remoto } (já no Drive) ou { base64, mime, url, blob? } (nova).
 * Itens de documento: { remoto } ou { base64, mime, paginas, previa } (novo).
 */
export function ligarAnexos(el, { nomeDoc = 'Documento' } = {}) {
  const $ = (s) => el.querySelector(s);
  let fotos = [];
  let docs = [];
  let mudou = false;
  const exibir = new Map(); // remoto → data URL já baixada

  function desenharFotos() {
    $('[data-fotos]').innerHTML = fotos.map((f, i) => `
      <figure class="galeria__item" data-i="${i}">
        <img alt="Foto ${i + 1}" ${f.url || exibir.get(f.remoto) ? `src="${f.url || exibir.get(f.remoto)}"` : ''}>
        ${f.remoto ? '' : '<em class="galeria__nova">nova</em>'}
        <button type="button" class="galeria__x" data-tirar="${i}" aria-label="Remover foto ${i + 1}">${icone('fechar')}</button>
      </figure>`).join('')
      + `<button type="button" class="galeria__mais" data-mais>${icone('camera')}<span>${fotos.length ? 'Mais uma' : 'Tirar foto'}</span></button>`;
    // Fotos que já estão no Drive: baixa (ou pega a cópia do celular)
    fotos.forEach((f, i) => {
      if (!f.remoto || exibir.has(f.remoto)) return;
      exibir.set(f.remoto, '');
      carregarArquivo(f.remoto).then((u) => { exibir.set(f.remoto, u); const img = el.querySelector(`[data-i="${i}"] img`); if (img) img.src = u; })
        .catch((err) => { exibir.delete(f.remoto); nota(`Foto atual não carregou (${err.message}). Ela continua salva.`); });
    });
  }

  function desenharDocs() {
    const bEsc = $('[data-escanear]');
    if (bEsc) bEsc.innerHTML = `${icone('scanner')} ${docs.length ? 'Escanear outro documento (separado)' : bEsc.dataset.rotulo}`;
    const dDica = $('[data-docs-dica]');
    if (dDica) dDica.hidden = !docs.length;
    $('[data-docs]').innerHTML = docs.map((d, i) => `
      <li>
        <button type="button" class="docs__ver" data-ver="${i}">
          ${d.previa ? `<img src="${d.previa}" alt="">` : `<span class="docs__ico">${icone('documento')}</span>`}
          <span><b>${nomeDoc} ${i + 1}</b><small>${d.remoto ? 'Na planilha (Drive)' : `${d.paginas} página(s) · ${kb(d.base64)} · aguardando envio`}</small></span>
        </button>
        <button type="button" class="botao botao--sec botao--icone" data-pagina-doc="${i}" aria-label="Adicionar página ao documento ${i + 1}" title="Adicionar página">${icone('mais')}</button>
        <button type="button" class="botao botao--sec botao--icone" data-editar-doc="${i}" aria-label="Editar documento ${i + 1}" title="Editar páginas e marcações">${icone('editar')}</button>
        <button type="button" class="botao botao--sec botao--icone" data-tirar-doc="${i}" aria-label="Remover documento ${i + 1}">${icone('lixeira')}</button>
      </li>`).join('');
  }

  function nota(t) { const n = $('[data-fotos-nota]'); n.hidden = !t; n.textContent = t || ''; }

  async function novaFoto(arquivo, indice = -1) {
    if (!arquivo) return;
    try {
      const editado = await editarFoto(arquivo);
      if (!editado) return;
      const f = { ...(await prepararFoto(editado)), blob: editado };
      if (indice >= 0) fotos[indice] = f; else fotos.push(f);
      mudou = true;
      desenharFotos();
    } catch { toast('Não consegui usar essa foto', 'erro'); }
  }

  $('[data-fotos]').addEventListener('click', async (e) => {
    if (e.target.closest('[data-mais]')) return novaFoto(await tirarFoto());
    const x = e.target.closest('[data-tirar]');
    if (x) {
      const i = Number(x.dataset.tirar);
      if (fotos[i].remoto && !confirm('Remover esta foto do bem?')) return;
      fotos.splice(i, 1); mudou = true; desenharFotos();
      return;
    }
    // Tocar na foto = editar (recortar, girar, escrever)
    const item = e.target.closest('[data-i]');
    if (!item) return;
    const i = Number(item.dataset.i), f = fotos[i];
    const fonte = f.blob || (f.url && await (await fetch(f.url)).blob()) || (exibir.get(f.remoto) && await (await fetch(exibir.get(f.remoto))).blob());
    if (!fonte) return toast('A foto ainda está carregando', 'aviso');
    novaFoto(fonte, i);
  });

  $('[data-escanear]').onclick = async () => {
    try {
      const doc = await escanearDocumento();
      if (!doc) return;
      const { tamanho, ...d } = doc;
      docs.push(d); mudou = true; desenharDocs();
      toast(`Documento com ${d.paginas} página(s) adicionado ✓`, 'ok');
    } catch (err) { toast('Scanner: ' + err.message, 'erro'); }
  };
  $('[data-docs]').addEventListener('click', async (e) => {
    const mais = e.target.closest('[data-pagina-doc]');
    if (mais) {
      const i = Number(mais.dataset.paginaDoc);
      try {
        const novo = await adicionarPaginas(docs[i]);
        if (!novo) return;
        docs[i] = novo; mudou = true; desenharDocs();
        toast(`Página adicionada: o documento ${i + 1} agora tem ${novo.paginas} página(s). Salve para enviar.`, 'ok');
      } catch (err) { toast('Não consegui abrir o documento: ' + err.message, 'erro'); }
      return;
    }
    const ed = e.target.closest('[data-editar-doc]');
    if (ed) {
      const i = Number(ed.dataset.editarDoc);
      try {
        const novo = await editarDocumento(docs[i]);
        if (!novo) return;
        docs[i] = novo; mudou = true; desenharDocs();
        toast(`Documento ${i + 1} alterado (${novo.paginas} página(s)). Salve para enviar.`, 'ok');
      } catch (err) { toast('Não consegui abrir o documento: ' + err.message, 'erro'); }
      return;
    }
    const t = e.target.closest('[data-tirar-doc]');
    if (t) {
      const i = Number(t.dataset.tirarDoc);
      if (!confirm(`Remover o documento ${i + 1}?`)) return;
      docs.splice(i, 1); mudou = true; desenharDocs();
      return;
    }
    const v = e.target.closest('[data-ver]');
    if (v) verDoc(docs[Number(v.dataset.ver)]);
  });

  desenharFotos();
  desenharDocs();

  return {
    /** Na alteração: o que já está no Drive + o que ainda espera envio. */
    async carregar(bem) {
      const pend = await pendentesDoBem(bem);
      fotos = [...links(bem.foto).map((remoto) => ({ remoto })), ...pend.fotos.map((f) => ({ ...f, url: dataUrl(f) }))];
      docs = [...links(bem.documentos).map((remoto) => ({ remoto })), ...pend.docs.map((d) => ({ ...d }))];
      mudou = false;
      desenharFotos(); desenharDocs();
    },
    limpar() { fotos = []; docs = []; mudou = false; nota(''); desenharFotos(); desenharDocs(); },
    get mudou() { return mudou; },
    get qtdDocs() { return docs.length; },
    fotosRemotas: () => fotos.filter((f) => f.remoto).map((f) => f.remoto),
    docsRemotos: () => docs.filter((d) => d.remoto).map((d) => d.remoto),
    novasFotos: () => fotos.filter((f) => !f.remoto).map(({ base64, mime }) => ({ base64, mime })),
    novosDocs: () => docs.filter((d) => !d.remoto).map(({ base64, mime, paginas, previa }) => ({ base64, mime, paginas, previa })),
  };
}

/** Abre o documento: o que espera envio abre o PDF do celular; o que já foi, abre no Drive. */
function verDoc(d) {
  if (d.remoto) window.open(d.remoto, '_blank', 'noopener');
  else abrirPdf(d.base64);
}

/** Ficha da Pesquisa: fotos lado a lado (deslizar) e lista de documentos. Só leitura. */
export async function mostrarAnexos(caixaFotos, caixaDocs, bem) {
  const pend = await pendentesDoBem(bem);
  const fotos = [...links(bem.foto).map((remoto) => ({ remoto })), ...pend.fotos.map((f) => ({ url: dataUrl(f) }))];
  const docs = [...links(bem.documentos).map((remoto) => ({ remoto })), ...pend.docs];

  caixaFotos.hidden = !fotos.length;
  caixaFotos.innerHTML = fotos.map((f, i) => `<figure data-i="${i}">${f.url ? `<img src="${f.url}" alt="Foto ${i + 1}">` : '<p class="sub">Carregando…</p>'}</figure>`).join('');
  if (fotos.length > 1) caixaFotos.insertAdjacentHTML('beforeend', `<span class="ficha__conta">${fotos.length} fotos · deslize</span>`);
  // Tocar numa foto abre em tela cheia (com zoom e as outras fotos ao lado)
  caixaFotos.onclick = (e) => {
    const fig = e.target.closest('figure');
    if (!fig) return;
    const urls = [...caixaFotos.querySelectorAll('figure')].map((f) => f.querySelector('img')?.src || '');
    verFotos(urls, Number(fig.dataset.i));
  };
  fotos.forEach((f, i) => {
    if (!f.remoto) return;
    const fig = caixaFotos.querySelector(`[data-i="${i}"]`);
    carregarArquivo(f.remoto)
      .then((u) => { fig.innerHTML = `<img src="${u}" alt="Foto ${i + 1}">`; })
      .catch((err) => { fig.innerHTML = `<p class="sub">Não carregou: ${esc(err.message)}</p><a class="botao botao--sec" href="${esc(f.remoto)}" target="_blank" rel="noopener">Abrir no Drive</a>`; });
  });

  caixaDocs.hidden = false;
  caixaDocs.innerHTML = docs.length ? docs.map((d, i) => `
    <li><button type="button" class="docs__ver" data-ver="${i}">
      ${d.previa ? `<img src="${d.previa}" alt="">` : `<span class="docs__ico">${icone('documento')}</span>`}
      <span><b>Documento ${i + 1}</b><small>${d.remoto ? 'Abrir no Drive' : `${d.paginas} página(s) · aguardando envio`}</small></span>
    </button></li>`).join('') : '<li class="sub">Nenhum documento anexado (nota fiscal, termo…). Para anexar, use Alterar → Escanear documento.</li>';
  caixaDocs.onclick = (e) => { const v = e.target.closest('[data-ver]'); if (v) verDoc(docs[Number(v.dataset.ver)]); };
}

/** Fotos em tela cheia: setas/deslizar troca a foto, tocar alterna entre "caber na tela" e tamanho real (com rolagem). */
export function verFotos(urls, inicio = 0) {
  let i = inicio;
  const dlg = document.createElement('dialog');
  dlg.className = 'visor';
  dlg.innerHTML = `
    <div class="visor__area"><img alt=""></div>
    <button type="button" class="visor__x" data-x aria-label="Fechar">${icone('fechar')}</button>
    ${urls.length > 1 ? `<button type="button" class="visor__seta visor__seta--esq" data-ant aria-label="Anterior">‹</button>
    <button type="button" class="visor__seta visor__seta--dir" data-prox aria-label="Próxima">›</button>` : ''}
    <span class="visor__conta"></span>`;
  const area = dlg.querySelector('.visor__area'), img = dlg.querySelector('img'), conta = dlg.querySelector('.visor__conta');
  const mostrar = () => {
    area.classList.remove('visor__area--real');
    img.src = urls[i];
    conta.textContent = urls.length > 1 ? `${i + 1} de ${urls.length}` : '';
  };
  const ir = (d) => { if (urls.length > 1) { i = (i + d + urls.length) % urls.length; mostrar(); } };
  dlg.querySelector('[data-x]').onclick = () => dlg.close();
  dlg.querySelector('[data-ant]')?.addEventListener('click', () => ir(-1));
  dlg.querySelector('[data-prox]')?.addEventListener('click', () => ir(1));
  img.onclick = () => area.classList.toggle('visor__area--real');
  dlg.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft') ir(-1); if (e.key === 'ArrowRight') ir(1); });
  let x0 = null;
  area.addEventListener('touchstart', (e) => { x0 = e.touches.length === 1 && !area.classList.contains('visor__area--real') ? e.touches[0].clientX : null; }, { passive: true });
  area.addEventListener('touchend', (e) => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0;
    if (Math.abs(dx) > 50) ir(dx < 0 ? 1 : -1);
  });
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  mostrar();
  dlg.showModal();
}
