// Bens em tabela (versão de computador): filtros, ordenar por coluna, abrir a ficha e exportar para Excel.
import { icone } from '../icones.js';
import { lerDados, chaveNum, foraDoHospital, diasAtraso } from '../dados.js';
import { recarregarDados } from '../sync.js';
import { esc, normalizar } from '../ui.js';
import { SITUACOES } from '../cadastros.js';
import { mostrarBem } from './pesquisa.js';
import { tabela, exportarCSV, selecao } from '../tabela.js';

export const titulo = 'Bens';
export const larga = true;

// Guardado enquanto o app está aberto
const f = { q: '', local: '', grupo: '', subgrupo: '', situacao: '', status: 'ativos' };
const ordem = { col: 'patrimonio', desc: false };

const desinc = (b) => b.status === 'DESINCORPORADO';
const pendente = (b) => !b.cadastradoEm;

function statusDe(d, b) {
  if (desinc(b)) return { txt: 'Desincorporado', cls: 'selo--erro' };
  const ret = foraDoHospital(d, b.patrimonio);
  if (ret) return diasAtraso(ret) ? { txt: `Fora · atrasado ${diasAtraso(ret)}d`, cls: 'selo--erro' } : { txt: 'Fora do hospital', cls: 'selo--ret' };
  if (pendente(b)) return { txt: 'Aguardando envio', cls: 'selo--aviso' };
  return { txt: 'Ativo', cls: 'selo--ok' };
}

const colunas = (d) => [
  { id: 'patrimonio', titulo: 'Nº', valor: (b) => b.patrimonio, classe: 'col-num',
    html: (b) => `<b>${esc(b.patrimonio)}</b>${b.patrimonioAlt ? `<small>alt. ${esc(b.patrimonioAlt)}</small>` : ''}` },
  { id: 'patrimonioAlt', titulo: 'Nº alternativo', valor: (b) => b.patrimonioAlt, classe: 'so-csv' },
  { id: 'descricao', titulo: 'Descrição', valor: (b) => b.descricao, classe: 'col-larga' },
  { id: 'marca', titulo: 'Marca / Modelo', valor: (b) => [b.marca, b.modelo].filter(Boolean).join(' / ') },
  { id: 'serie', titulo: 'Nº de série', valor: (b) => b.serie },
  { id: 'localizacao', titulo: 'Setor', valor: (b) => b.localizacao },
  { id: 'grupo', titulo: 'Grupo / Subgrupo', valor: (b) => b.grupo,
    html: (b) => `${esc(b.grupo)}${b.subgrupo ? `<small>${esc(b.subgrupo)}</small>` : ''}` },
  { id: 'subgrupo', titulo: 'Subgrupo', valor: (b) => b.subgrupo, classe: 'so-csv' },
  { id: 'situacao', titulo: 'Situação', valor: (b) => b.situacao },
  { id: 'cadastradoEm', titulo: 'Cadastro', classe: 'col-num', valor: (b) => String(b.cadastradoEm || '').split(' ')[0] },
  { id: 'status', titulo: 'Status', valor: (b) => statusDe(d, b).txt,
    html: (b) => { const s = statusDe(d, b); return `<em class="selo ${s.cls}">${esc(s.txt)}</em>`; } },
];

export async function render(el) {
  let d = await lerDados();

  function filtrar() {
    const termos = normalizar(f.q).split(/\s+/).filter(Boolean);
    const num = chaveNum(f.q);
    const so = /^\d+$/.test(f.q.trim());
    return d.bens.filter((b) => {
      if (f.status === 'ativos' && desinc(b)) return false;
      if (f.status === 'desinc' && !desinc(b)) return false;
      if (f.status === 'fora' && (desinc(b) || !foraDoHospital(d, b.patrimonio))) return false;
      if (f.status === 'pendentes' && !pendente(b)) return false;
      if (f.local && normalizar(b.localizacao) !== normalizar(f.local)) return false;
      if (f.grupo && normalizar(b.grupo) !== normalizar(f.grupo)) return false;
      if (f.subgrupo && normalizar(b.subgrupo) !== normalizar(f.subgrupo)) return false;
      if (f.situacao && normalizar(b.situacao) !== normalizar(f.situacao)) return false;
      if (!termos.length) return true;
      if (so && (chaveNum(b.patrimonio).includes(num) || chaveNum(b.patrimonioAlt).includes(num))) return true;
      const texto = normalizar([b.patrimonio, b.patrimonioAlt, b.descricao, b.marca, b.modelo, b.serie, b.especificacao, b.localizacao].join(' '));
      return termos.every((t) => texto.includes(t));
    });
  }

  function desenharFiltros() {
    const subs = d.subgrupos.filter((s) => !f.grupo || normalizar(s.grupo) === normalizar(f.grupo)).map((s) => s.nome);
    el.querySelector('#filtros').innerHTML = `
      ${selecao('f-local', 'Setor', d.locais, f.local)}
      ${selecao('f-grupo', 'Grupo', d.grupos.map((g) => g.nome), f.grupo)}
      ${selecao('f-subgrupo', 'Subgrupo', [...new Set(subs)], f.subgrupo)}
      ${selecao('f-situacao', 'Situação', [...new Set([...SITUACOES, ...d.situacoes])], f.situacao)}
      <label class="campo-filtro"><span>Status</span>
        <select class="entrada" id="f-status">
          ${[['ativos', 'Ativos'], ['fora', 'Fora do hospital'], ['pendentes', 'Aguardando envio'], ['desinc', 'Desincorporados'], ['todos', 'Todos']]
            .map(([v, t]) => `<option value="${v}" ${f.status === v ? 'selected' : ''}>${t}</option>`).join('')}
        </select>
      </label>`;
    ['local', 'grupo', 'subgrupo', 'situacao', 'status'].forEach((k) => {
      el.querySelector(`#f-${k}`).onchange = (e) => {
        f[k] = e.target.value;
        if (k === 'grupo') f.subgrupo = '';
        ordem.limite = 0;
        desenharFiltros();
        desenhar();
      };
    });
  }

  let achados = [];
  function desenhar() {
    const cols = colunas(d);
    const linhas = filtrar();
    achados = tabela(el.querySelector('#tabela'), {
      colunas: cols.filter((c) => c.classe !== 'so-csv'),
      linhas,
      estado: ordem,
      classeLinha: (b) => (desinc(b) ? 'linha--desinc' : ''),
      vazio: d.bens.length ? 'Nenhum bem com esses filtros.' : 'Nenhum bem cadastrado ainda.',
      aoClicar: async (b) => {
        const dlg = await mostrarBem(b);
        dlg?.addEventListener('close', async () => { d = await lerDados(); if (el.isConnected) desenhar(); });
      },
    });
    const temFiltro = f.q || f.local || f.grupo || f.subgrupo || f.situacao || f.status !== 'ativos';
    el.querySelector('#conta').textContent = `${linhas.length} ${linhas.length === 1 ? 'bem' : 'bens'}`
      + (temFiltro ? ` (de ${d.bens.length} no total)` : '');
    el.querySelector('#limpar').hidden = !temFiltro;
  }

  el.innerHTML = `
    <div class="pc-cabeca">
      <div>
        <h2>Bens</h2>
        <p class="sub" id="conta"></p>
      </div>
      <div class="pc-cabeca__acoes">
        <button type="button" class="botao botao--sec" id="exportar">${icone('documento')} Exportar Excel</button>
        <a class="botao" href="#/incorporar">${icone('mais')} Incorporar</a>
      </div>
    </div>
    <div class="pc-filtros">
      <label class="campo-filtro campo-filtro--busca"><span>Buscar</span>
        <input class="entrada" id="q" type="search" placeholder="Nº, descrição, marca, modelo, série…" autocomplete="off" value="${esc(f.q)}">
      </label>
      <div id="filtros" class="pc-filtros__lista"></div>
      <button type="button" class="botao botao--sec" id="limpar" hidden>${icone('fechar')} Limpar filtros</button>
    </div>
    <div id="tabela"></div>`;

  let espera;
  el.querySelector('#q').addEventListener('input', (e) => {
    clearTimeout(espera);
    espera = setTimeout(() => { f.q = e.target.value; ordem.limite = 0; desenhar(); }, 150);
  });
  el.querySelector('#limpar').onclick = () => {
    Object.assign(f, { q: '', local: '', grupo: '', subgrupo: '', situacao: '', status: 'ativos' });
    el.querySelector('#q').value = '';
    desenharFiltros();
    desenhar();
  };
  el.querySelector('#exportar').onclick = () => exportarCSV('Bens', colunas(d), achados);

  desenharFiltros();
  desenhar();
  el.querySelector('#q').focus();
  if (await recarregarDados(30000) && el.isConnected && location.hash.split('?')[0] === '#/tabela') { d = await lerDados(); desenharFiltros(); desenhar(); }
}
