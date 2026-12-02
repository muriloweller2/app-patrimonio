// Retiradas: bens fora do hospital (conserto, manutenção...), atrasos, termo e registro do retorno.
import { icone } from '../icones.js';
import { db } from '../db.js';
import { lerDados, chaveNum, situacaoNumero, foraDoHospital, diasAtraso, diasFora } from '../dados.js';
import { registrar, recarregarDados } from '../sync.js';
import { esc, toast } from '../ui.js';
import { abrirFolha, topo, formulario } from '../componentes.js';
import { lerCodigo } from '../leitor.js';

export const titulo = 'Retiradas';

let aba = 'fora';

/** Agrupa as linhas (1 por bem) pela retirada, mais recente primeiro. */
function agrupar(linhas) {
  const grupos = new Map();
  linhas.forEach((r) => {
    if (!grupos.has(r.retirada)) grupos.set(r.retirada, { codigo: r.retirada, bens: [], ...r });
    grupos.get(r.retirada).bens.push(r);
  });
  const chave = (g) => (g.data || '').split('/').reverse().join('') + g.codigo;
  return [...grupos.values()].sort((a, b) => chave(b).localeCompare(chave(a)));
}

/** Termo da retirada: o PDF guardado na fila (ainda não enviado) ou o link do Drive. */
export async function termoDe(codigo) {
  const op = (await db.todos('fila')).find((o) => o.action === 'retirar' && o.codigo === codigo);
  const doc = op?.docs?.[0];
  if (doc) return { blob: new Blob([Uint8Array.from(atob(doc.base64), (c) => c.charCodeAt(0))], { type: 'application/pdf' }) };
  const d = await lerDados();
  const url = d.retiradas.find((r) => r.retirada === codigo && r.termo)?.termo;
  return url ? { url: url.split(/\s+/)[0] } : null;
}

/** Janela do termo: ver o PDF ou compartilhar (WhatsApp, e-mail...). Resolve quando fecha. */
export function mostrarTermo(codigo, blob, novo = false) {
  return new Promise((resolve) => {
    const dlg = abrirFolha(`${topo(novo ? 'Termo pronto' : `Termo ${codigo}`)}
      ${novo ? `<p class="sub">Retirada <b>${esc(codigo)}</b> salva no celular. O termo vai para o Drive quando você enviar em Pendências.</p>` : ''}
      <div class="duas-colunas">
        <button type="button" class="botao botao--sec" data-ver>${icone('documento')} Ver PDF</button>
        <button type="button" class="botao" data-partilhar>${icone('compartilhar')} Enviar</button>
      </div>
      <button type="button" class="botao botao--sec botao--bloco" data-fechar-ok>Concluir</button>`);
    const arquivo = new File([blob], `${codigo}.pdf`, { type: 'application/pdf' });
    dlg.querySelector('[data-ver]').onclick = () => {
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    };
    dlg.querySelector('[data-partilhar]').onclick = async () => {
      if (navigator.canShare?.({ files: [arquivo] })) {
        try { await navigator.share({ files: [arquivo], title: `Termo de retirada ${codigo}` }); } catch { /* cancelou */ }
      } else toast('Este celular não compartilha arquivos daqui. Use "Ver PDF" e compartilhe por lá.', 'aviso');
    };
    dlg.querySelector('[data-fechar-ok]').onclick = () => dlg.close();
    dlg.addEventListener('close', () => { dlg.remove(); resolve(); });
    dlg.showModal();
  });
}

/** Pergunta a observação e registra o retorno de um ou mais bens (linhas da retirada). */
export async function registrarRetorno(linhas) {
  const um = linhas.length === 1;
  const v = await formulario({
    titulo: um ? 'Retorno do bem' : `Retorno de ${linhas.length} bens`,
    nota: um ? `Nº ${linhas[0].patrimonio} · ${linhas[0].descricao} · ${linhas[0].empresa}` : `${linhas[0].retirada} · ${linhas[0].empresa}`,
    campos: [{ nome: 'obs', rotulo: 'Observação (opcional)', valor: '', opcional: true }],
    botao: 'Registrar retorno',
  });
  if (!v) return false;
  for (const r of linhas) {
    await registrar('retornar', { retirada: r.retirada, patrimonio: r.patrimonio, descricao: r.descricao, obs: v.obs || '' });
  }
  toast(um ? `Retorno do nº ${linhas[0].patrimonio} registrado ✓` : `${linhas.length} retornos registrados ✓`, 'ok');
  return true;
}

const plural = (n, s, p) => `${n} ${n === 1 ? s : p}`;

export async function render(el) {
  const d = await lerDados();
  const fora = d.retiradas.filter((r) => r.status === 'FORA');
  const voltaram = d.retiradas.filter((r) => r.status !== 'FORA');
  const atrasados = fora.filter((r) => diasAtraso(r) > 0);
  const lista = agrupar(aba === 'fora' ? fora : voltaram);

  el.innerHTML = `
    <h2>Retiradas</h2>
    <p class="sub">Bens que saíram com empresas para conserto, manutenção, calibração…</p>
    <div class="duas-colunas">
      <a class="botao botao--retirada" href="#/retirar">${icone('mais')} Nova retirada</a>
      <button type="button" class="botao botao--sec" id="ler">${icone('codigo')} Registrar retorno</button>
    </div>
    ${atrasados.length ? `<div class="aviso aviso--erro">${icone('alerta')}<div><b>${plural(atrasados.length, 'bem atrasado', 'bens atrasados')}</b> (passou da previsão de retorno). Cobre a empresa!</div></div>` : ''}
    <div class="segmentos segmentos--2" role="tablist">
      <button type="button" role="tab" data-aba="fora" aria-selected="${aba === 'fora'}">Fora agora<span>${fora.length}</span></button>
      <button type="button" role="tab" data-aba="voltaram" aria-selected="${aba === 'voltaram'}">Retornados<span>${voltaram.length}</span></button>
    </div>
    <div id="lista">${lista.map(cartao).join('') || `<p class="lista__vazio">${aba === 'fora' ? 'Nenhum bem fora do hospital.' : 'Nenhum retorno registrado ainda.'}</p>`}</div>
  `;

  el.querySelectorAll('[data-aba]').forEach((b) => (b.onclick = () => { aba = b.dataset.aba; render(el); }));

  el.querySelector('#lista').addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const g = lista.find((x) => x.codigo === b.dataset.cod);
    if (!g) return;
    if (b.dataset.acao === 'termo') {
      const t = await termoDe(g.codigo);
      if (!t) return toast('Termo ainda não disponível. Atualize a planilha.', 'aviso');
      if (t.url) window.open(t.url, '_blank', 'noopener');
      else mostrarTermo(g.codigo, t.blob);
    } else if (b.dataset.acao === 'voltou') {
      const r = g.bens.find((x) => chaveNum(x.patrimonio) === chaveNum(b.dataset.n));
      if (r && await registrarRetorno([r])) render(el);
    } else if (b.dataset.acao === 'todos') {
      if (await registrarRetorno(g.bens.filter((x) => x.status === 'FORA'))) render(el);
    }
  });

  // Ler a plaqueta do bem que voltou
  el.querySelector('#ler').onclick = async () => {
    let n;
    try { n = await lerCodigo('Bem que retornou'); } catch (err) { return toast(err.message, 'erro'); }
    if (!n) return;
    const dados = await lerDados();
    const sit = situacaoNumero(dados, n);
    const num = sit?.bem?.patrimonio || n;
    const r = foraDoHospital(dados, num);
    if (!r) return toast(`Nº ${num} não está em nenhuma retirada aberta`, 'erro');
    if (await registrarRetorno([r])) render(el);
  };

  if (await recarregarDados(30000) && el.isConnected && location.hash.startsWith('#/retiradas')) render(el);
}

function cartao(g) {
  const atraso = Math.max(...g.bens.map(diasAtraso));
  const abertos = g.bens.filter((r) => r.status === 'FORA');
  const df = diasFora(g);
  return `
    <article class="cartao ret ${atraso ? 'ret--atraso' : ''}">
      <header class="ret__topo">
        <div>
          <strong>${esc(g.empresa)}</strong>
          <small>${esc(g.codigo)} · ${esc(g.motivo)}</small>
        </div>
        ${g.pendente ? '<em class="selo selo--aviso">Aguardando envio</em>' : ''}
      </header>
      <p class="ret__datas">
        Saiu ${esc(g.data)}${abertos.length ? ` · há ${plural(df, 'dia', 'dias')}` : ''}
        ${g.previsao ? ` · previsão ${esc(g.previsao)}` : ' · sem previsão'}
        ${atraso ? `<em class="selo selo--erro">Atrasado ${plural(atraso, 'dia', 'dias')}</em>` : ''}
      </p>
      <ul class="ret__bens">
        ${g.bens.map((r) => `
          <li>
            <div><b>Nº ${esc(r.patrimonio)}</b> · ${esc(r.descricao)}<small>${esc(r.setor || '')}${r.status !== 'FORA' ? ` · voltou ${esc(r.retorno)}${r.obsRetorno ? ` · ${esc(r.obsRetorno)}` : ''}` : ''}</small></div>
            ${r.status === 'FORA' ? `<button type="button" class="botao botao--sec botao--peq" data-acao="voltou" data-cod="${esc(g.codigo)}" data-n="${esc(r.patrimonio)}">${icone('ok')} Voltou</button>` : '<em class="selo selo--ok">Retornou</em>'}
          </li>`).join('')}
      </ul>
      <div class="ret__acoes">
        <button type="button" class="botao botao--sec botao--peq" data-acao="termo" data-cod="${esc(g.codigo)}">${icone('documento')} Termo</button>
        ${abertos.length > 1 ? `<button type="button" class="botao botao--sec botao--peq" data-acao="todos" data-cod="${esc(g.codigo)}">${icone('ok')} Todos voltaram</button>` : ''}
      </div>
    </article>`;
}
