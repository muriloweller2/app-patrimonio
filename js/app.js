// Ponto de entrada: rotas (#/...), navegação inferior, status de rede/envio e service worker
import { icone } from './icones.js';
import { iniciarSync, estado } from './sync.js';
import * as inicio from './telas/inicio.js';
import * as ajustes from './telas/ajustes.js';
import * as incorporar from './telas/incorporar.js';
import * as cadastros from './telas/cadastros.js';
import * as pendencias from './telas/pendencias.js';
import * as pesquisa from './telas/pesquisa.js';
import * as desincorporar from './telas/desincorporar.js';
import * as transferir from './telas/transferir.js';
import * as retiradas from './telas/retiradas.js';
import * as retirar from './telas/retirar.js';
import * as tabelaBens from './telas/tabela-bens.js';
import * as tabelaRetiradas from './telas/tabela-retiradas.js';

const ROTAS = {
  '': inicio,
  incorporar,
  pesquisa,
  alterar: incorporar.alterarTela,
  bens: pesquisa, // atalho antigo
  desincorporar,
  transferir,
  retiradas,
  retirar,
  tabela: tabelaBens,
  'retiradas-pc': tabelaRetiradas,
  cadastros,
  pendencias,
  ajustes,
};

// Celular: 4 abas embaixo. Computador (tela larga): menu lateral com mais itens.
// [rota, ícone, nome, onde: 'cel' | 'pc' | (ambos)]
const ABAS = [
  ['', 'inicio', 'Início'],
  ['pesquisa', 'busca', 'Pesquisa', 'cel'],
  ['tabela', 'lista', 'Bens', 'pc'],
  ['retiradas-pc', 'retirada', 'Retiradas', 'pc'],
  ['incorporar', 'mais', 'Incorporar', 'pc'],
  ['pendencias', 'nuvem', 'Pendências', 'pc'],
  ['cadastros', 'camadas', 'Cadastros'],
  ['ajustes', 'ajustes', 'Ajustes'],
];

const tela = document.getElementById('tela');
const nav = document.getElementById('abas');
let rotaAtual = null;

nav.innerHTML = ABAS.map(([rota, ico, nome, onde]) =>
  `<a href="#/${rota}" data-rota="${rota}" class="${onde ? `so-${onde}` : ''}">${icone(ico)}${nome}</a>`).join('');

function navegar() {
  const rota = location.hash.replace(/^#\/?/, '').split('?')[0];
  rotaAtual = rota;
  const t = ROTAS[rota] || inicio;
  document.title = t.titulo === 'Patrimônio' ? 'Patrimônio' : `${t.titulo} · Patrimônio`;
  nav.querySelectorAll('a').forEach((a) => {
    if (a.dataset.rota === rota) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  document.body.classList.toggle('larga', !!t.larga);
  t.render(tela);
  window.scrollTo(0, 0);
  tela.focus({ preventScroll: true });
}

// Selo no topo: online/offline + itens aguardando envio
async function atualizarStatus() {
  const el = document.getElementById('rede');
  const s = await estado();
  const on = navigator.onLine;
  let txt = on ? 'Online' : 'Offline';
  let classe = on ? '' : 'off';
  if (s.erros) { txt = `${s.erros} com erro`; classe = 'erro'; }
  else if (s.enviando) { txt = 'Enviando…'; classe = 'envio'; }
  else if (s.pendentes) { txt = `${s.pendentes} p/ enviar`; classe = 'off'; }
  el.textContent = txt;
  el.className = `rede ${classe}`;
  el.href = '#/pendencias';
  // Tela de pendências se atualiza sozinha (também durante o envio: o que já chegou na planilha sai na hora)
  if (rotaAtual === 'pendencias') pendencias.render(tela);
}

window.addEventListener('hashchange', navegar);
window.addEventListener('online', atualizarStatus);
window.addEventListener('offline', atualizarStatus);
window.addEventListener('sync', atualizarStatus);

navegar();
atualizarStatus();
iniciarSync();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
