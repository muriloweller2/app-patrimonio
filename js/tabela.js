// Tabelas da versão de computador: ordenar por coluna, mostrar aos poucos e exportar para Excel (CSV).
import { esc } from './ui.js';

/** "01/12/2026" (ou "01/12/2026 14:05") vira "20261201 14:05" para ordenar; o resto fica como está. */
const chaveOrdem = (v) => {
  const s = String(v ?? '').trim();
  const m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})(.*)$/);
  return m ? m[3] + m[2] + m[1] + m[4] : s;
};

export function ordenarPor(linhas, col, desc) {
  const cmp = (a, b) => {
    const k = col.chave || col.valor;
    const va = chaveOrdem(k(a)), vb = chaveOrdem(k(b));
    if (!va && vb) return 1; // vazios sempre no fim
    if (va && !vb) return -1;
    return va.localeCompare(vb, 'pt-BR', { numeric: true, sensitivity: 'base' });
  };
  return [...linhas].sort((a, b) => (desc ? -cmp(a, b) : cmp(a, b)));
}

/**
 * Desenha a tabela em `caixa`.
 * colunas: [{ id, titulo, valor(linha) → texto, html?(linha) → html da célula, chave?(linha) → para ordenar, classe?, ordenar? }]
 * estado: { col, desc, limite } (guardado pela tela, para manter ao voltar)
 * aoClicar(linha, evento): clique na linha.
 */
export function tabela(caixa, { colunas, linhas, estado, aoClicar, classeLinha = () => '', vazio = 'Nada encontrado.' }) {
  const PASSO = 300;
  estado.limite ||= PASSO;
  const col = colunas.find((c) => c.id === estado.col);
  const ordenadas = col ? ordenarPor(linhas, col, estado.desc) : linhas;
  const visiveis = ordenadas.slice(0, estado.limite);
  const seta = (c) => (c.id === estado.col ? (estado.desc ? ' ▾' : ' ▴') : '');
  caixa.innerHTML = `
    <div class="tabela__rolar">
      <table class="tabela">
        <thead><tr>${colunas.map((c) => `<th scope="col" class="${c.classe || ''}">${c.ordenar === false ? esc(c.titulo)
          : `<button type="button" data-col="${c.id}" aria-sort="${c.id === estado.col ? (estado.desc ? 'descending' : 'ascending') : 'none'}">${esc(c.titulo)}${seta(c)}</button>`}</th>`).join('')}</tr></thead>
        <tbody>${visiveis.map((l, i) => `<tr data-i="${i}" class="${classeLinha(l)}" tabindex="0">${colunas.map((c) =>
          `<td class="${c.classe || ''}">${c.html ? c.html(l) : esc(c.valor(l))}</td>`).join('')}</tr>`).join('')
          || `<tr><td class="tabela__vazio" colspan="${colunas.length}">${esc(vazio)}</td></tr>`}</tbody>
      </table>
    </div>
    ${ordenadas.length > visiveis.length ? `<button type="button" class="botao botao--sec tabela__mais" data-mais>Mostrar mais (${ordenadas.length - visiveis.length} restantes)</button>` : ''}`;

  const redesenhar = () => tabela(caixa, { colunas, linhas, estado, aoClicar, classeLinha, vazio });
  caixa.querySelectorAll('th button[data-col]').forEach((b) => (b.onclick = () => {
    estado.desc = estado.col === b.dataset.col ? !estado.desc : false;
    estado.col = b.dataset.col;
    redesenhar();
  }));
  const mais = caixa.querySelector('[data-mais]');
  if (mais) mais.onclick = () => { estado.limite += PASSO; redesenhar(); };
  const tbody = caixa.querySelector('tbody');
  const abrir = (e) => {
    const tr = e.target.closest('tr[data-i]');
    if (tr) aoClicar(visiveis[Number(tr.dataset.i)], e);
  };
  tbody.addEventListener('click', abrir);
  tbody.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('tr')) abrir(e); });
  return ordenadas;
}

/** Baixa as linhas como CSV que o Excel abre direto (separador ";" e acentos certos). */
export function exportarCSV(nome, colunas, linhas) {
  const cel = (v) => {
    const s = String(v ?? '');
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const texto = [colunas.map((c) => cel(c.titulo)), ...linhas.map((l) => colunas.map((c) => cel(c.valor(l))))]
    .map((r) => r.join(';')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['﻿' + texto], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  const hoje = new Date().toLocaleDateString('pt-BR').split('/').reverse().join('-');
  a.href = url;
  a.download = `${nome} ${hoje}.csv`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** <select> com opção "todos" no começo. */
export const selecao = (id, rotulo, opcoes, atual) => `
  <label class="campo-filtro"><span>${esc(rotulo)}</span>
    <select class="entrada" id="${id}">
      <option value="">Todos</option>
      ${opcoes.map((o) => `<option ${o === atual ? 'selected' : ''}>${esc(o)}</option>`).join('')}
    </select>
  </label>`;
