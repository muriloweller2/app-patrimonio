// Retiradas em tabela (versão de computador): fora agora, atrasados, retornados; prazo calculado, termo e registrar retorno.
import { icone } from '../icones.js';
import { lerDados, chaveNum, diasAtraso, deBR } from '../dados.js';
import { recarregarDados } from '../sync.js';
import { esc, normalizar, toast } from '../ui.js';
import { mostrarBem } from './pesquisa.js';
import { registrarRetorno, termoDe, mostrarTermo } from './retiradas.js';
import { tabela, exportarCSV } from '../tabela.js';

export const titulo = 'Retiradas';
export const larga = true;

const f = { q: '', vista: 'fora' };
const ordem = { col: '', desc: false };
const ROTA = '#/retiradas-pc';

function prazo(r) {
  if (r.status !== 'FORA') return { txt: `Retornou ${r.retorno || ''}`.trim(), cls: 'selo--ok', n: 9e6 };
  const atraso = diasAtraso(r);
  if (atraso) return { txt: `Atrasado ${atraso} ${atraso === 1 ? 'dia' : 'dias'}`, cls: 'selo--erro', n: -atraso };
  const p = deBR(r.previsao);
  if (!p) return { txt: 'Sem previsão', cls: 'selo--neutro', n: 8e6 };
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const faltam = Math.round((p - hoje) / 86400000);
  if (faltam === 0) return { txt: 'Vence hoje', cls: 'selo--aviso', n: 0 };
  return { txt: `No prazo (faltam ${faltam} ${faltam === 1 ? 'dia' : 'dias'})`, cls: 'selo--ret', n: faltam };
}

const colunas = [
  { id: 'retirada', titulo: 'Retirada', valor: (r) => r.retirada, classe: 'col-num' },
  { id: 'data', titulo: 'Saída', valor: (r) => r.data, classe: 'col-num' },
  { id: 'patrimonio', titulo: 'Nº', valor: (r) => r.patrimonio, html: (r) => `<b>${esc(r.patrimonio)}</b>` },
  { id: 'descricao', titulo: 'Descrição', valor: (r) => r.descricao, classe: 'col-larga',
    html: (r) => `${esc(r.descricao)}${r.setor ? `<small>${esc(r.setor)}</small>` : ''}` },
  { id: 'setor', titulo: 'Setor', valor: (r) => r.setor, classe: 'so-csv' },
  { id: 'empresa', titulo: 'Empresa', valor: (r) => r.empresa },
  { id: 'motivo', titulo: 'Motivo', valor: (r) => r.motivo },
  { id: 'previsao', titulo: 'Previsão', valor: (r) => r.previsao, classe: 'col-num' },
  { id: 'prazo', titulo: 'Prazo', valor: (r) => prazo(r).txt, chave: (r) => String(prazo(r).n + 1e7),
    html: (r) => { const p = prazo(r); return `<em class="selo ${p.cls}">${esc(p.txt)}</em>${r.pendente ? ' <em class="selo selo--aviso">Aguardando envio</em>' : ''}`
      + (r.obsRetorno ? `<small>${esc(r.obsRetorno)}</small>` : ''); } },
  { id: 'obsRetorno', titulo: 'Obs. do retorno', valor: (r) => r.obsRetorno, classe: 'so-csv' },
  { id: 'acoes', titulo: '', valor: () => '', ordenar: false, classe: 'col-acoes',
    html: (r) => `<button type="button" class="botao botao--sec botao--peq" data-acao="termo" title="Termo da retirada">${icone('documento')} Termo</button>
      ${r.status === 'FORA' ? `<button type="button" class="botao botao--sec botao--peq" data-acao="voltou">${icone('ok')} Voltou</button>` : ''}` },
];
const colunasCSV = colunas.filter((c) => c.id !== 'acoes');

export async function render(el) {
  let d = await lerDados();
  let achados = [];

  const vistas = () => {
    const fora = d.retiradas.filter((r) => r.status === 'FORA');
    return {
      fora: ['Fora agora', fora],
      atrasados: ['Atrasados', fora.filter((r) => diasAtraso(r) > 0)],
      retornados: ['Retornados', d.retiradas.filter((r) => r.status !== 'FORA')],
      todas: ['Todas', d.retiradas],
    };
  };

  function desenhar() {
    const v = vistas();
    el.querySelector('#vistas').innerHTML = Object.entries(v).map(([k, [nome, l]]) =>
      `<button type="button" role="tab" data-vista="${k}" aria-selected="${f.vista === k}" class="${k === 'atrasados' && l.length ? 'tem-atraso' : ''}">${nome}<span>${l.length}</span></button>`).join('');
    const termos = normalizar(f.q).split(/\s+/).filter(Boolean);
    let linhas = v[f.vista][1].filter((r) => {
      if (!termos.length) return true;
      const texto = normalizar([r.retirada, r.patrimonio, r.descricao, r.setor, r.empresa, r.motivo, r.responsavel].join(' '));
      return termos.every((t) => texto.includes(t));
    });
    // Sem coluna escolhida: mais urgentes primeiro (atrasados, vence hoje, no prazo...); retornados pelo retorno mais recente
    if (!ordem.col) {
      linhas = [...linhas].sort((a, b) => prazo(a).n - prazo(b).n
        || String(b.retorno || '').split('/').reverse().join('').localeCompare(String(a.retorno || '').split('/').reverse().join('')));
    }
    achados = tabela(el.querySelector('#tabela'), {
      colunas: colunas.filter((c) => c.classe !== 'so-csv'), linhas, estado: ordem,
      classeLinha: (r) => (r.status !== 'FORA' ? 'linha--ok' : diasAtraso(r) ? 'linha--atraso' : ''),
      vazio: f.vista === 'atrasados' ? 'Nenhum bem atrasado. 👍' : 'Nenhuma retirada aqui.',
      aoClicar: async (r, e) => {
        const acao = e.target.closest('[data-acao]')?.dataset.acao;
        if (acao === 'termo') {
          const t = await termoDe(r.retirada);
          if (!t) return toast('Termo ainda não disponível. Atualize a planilha.', 'aviso');
          if (t.url) window.open(t.url, '_blank', 'noopener');
          else mostrarTermo(r.retirada, t.blob);
          return;
        }
        if (acao === 'voltou') {
          if (await registrarRetorno([r])) { d = await lerDados(); desenhar(); }
          return;
        }
        const bem = d.bens.find((b) => chaveNum(b.patrimonio) === chaveNum(r.patrimonio));
        if (!bem) return toast(`Nº ${r.patrimonio} não está na lista de bens`, 'aviso');
        const dlg = await mostrarBem(bem);
        dlg?.addEventListener('close', async () => { d = await lerDados(); if (el.isConnected) desenhar(); });
      },
    });
    el.querySelector('#conta').textContent = `${linhas.length} ${linhas.length === 1 ? 'bem' : 'bens'} nesta lista`;
  }

  el.innerHTML = `
    <div class="pc-cabeca">
      <div>
        <h2>Retiradas</h2>
        <p class="sub" id="conta"></p>
      </div>
      <div class="pc-cabeca__acoes">
        <button type="button" class="botao botao--sec" id="exportar">${icone('documento')} Exportar Excel</button>
        <a class="botao botao--retirada" href="#/retirar">${icone('mais')} Nova retirada</a>
      </div>
    </div>
    <div class="pc-filtros">
      <div class="segmentos pc-vistas" role="tablist" id="vistas"></div>
      <label class="campo-filtro campo-filtro--busca"><span>Buscar</span>
        <input class="entrada" id="q" type="search" placeholder="Nº, descrição, empresa, código RET…" autocomplete="off" value="${esc(f.q)}">
      </label>
    </div>
    <div id="tabela"></div>`;

  el.querySelector('#vistas').addEventListener('click', (e) => {
    const b = e.target.closest('[data-vista]');
    if (!b) return;
    f.vista = b.dataset.vista;
    ordem.limite = 0;
    desenhar();
  });
  let espera;
  el.querySelector('#q').addEventListener('input', (e) => {
    clearTimeout(espera);
    espera = setTimeout(() => { f.q = e.target.value; ordem.limite = 0; desenhar(); }, 150);
  });
  el.querySelector('#exportar').onclick = () => exportarCSV('Retiradas', colunasCSV, achados);

  desenhar();
  if (await recarregarDados(30000) && el.isConnected && location.hash.split('?')[0] === ROTA) { d = await lerDados(); desenhar(); }
}
