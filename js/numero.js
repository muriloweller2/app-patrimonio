// Conferência do nº digitado ou lido: acha pelo nº inteiro ou pelos últimos dígitos (4 ou mais)
// e mostra na hora se o bem existe, se já foi desincorporado ou se nunca foi incorporado.
import { situacaoNumero, chaveNum } from './dados.js';
import { esc } from './ui.js';
import { icone } from './icones.js';

const digitos = (v) => String(v ?? '').replace(/\D/g, '');
export const MIN_FINAL = 4;

const MAX_LISTA = 6;
const tipoDe = (b) => (b.status === 'DESINCORPORADO' ? 'desincorporado' : 'ativo');

/** Bens (ativos e desincorporados) cujo nº ou nº alternativo passa no teste `bate(dígitos do nº)`. Ativos primeiro. */
function procurar(d, bate) {
  const out = [];
  const ja = new Set();
  for (const b of d.bens) {
    const pNum = bate(digitos(b.patrimonio));
    const pAlt = !pNum && !!b.patrimonioAlt && bate(digitos(b.patrimonioAlt));
    if (!pNum && !pAlt) continue;
    out.push({ tipo: tipoDe(b), comoAlt: pAlt, bem: b });
    ja.add(chaveNum(b.patrimonio));
  }
  for (const r of d.desincorporados) {
    if (bate(digitos(r.patrimonio)) && !ja.has(chaveNum(r.patrimonio))) out.push({ tipo: 'desincorporado', comoAlt: false, registro: r });
  }
  return out.sort((a, b) => (a.tipo === b.tipo ? 0 : a.tipo === 'ativo' ? -1 : 1));
}

/**
 * Resolve o nº enquanto se digita: { sit, lista, total, exato, como }.
 * - Começa com 0 = nº completo de 6 dígitos sendo digitado: nada até o 3º dígito; depois mostra os nºs que COMEÇAM assim;
 *   só "acha" de vez com 6 dígitos (ou quando sobra um só).
 * - Começa com 1–9 = últimos dígitos do nº: já no 1º dígito mostra os nºs (sem os zeros da frente) que começam assim;
 *   com 4+ dígitos acha o nº exato (1733 = 001733) ou, se não houver, os que TERMINAM assim.
 * `final` = terminou de digitar (saiu do campo, leu a plaqueta, tocou +): usa o nº como está.
 */
export function resolverNumero(d, numero, final = false) {
  const q = digitos(numero);
  const vazio = { sit: null, lista: [], total: 0, exato: false, como: '' };
  if (!q) return vazio;
  const exato = situacaoNumero(d, numero);
  const comZero = q[0] === '0';
  if (exato && (final || (comZero ? q.length >= 6 : q.length >= MIN_FINAL))) return { ...vazio, sit: exato, exato: true };

  let lista = [], como = '';
  if (comZero) {
    if (q.length < 3 && !final) return vazio;
    lista = procurar(d, (x) => x.padStart(6, '0').startsWith(q)); como = 'começam com';
  } else if (q.length < MIN_FINAL && !final) {
    lista = procurar(d, (x) => x.replace(/^0+/, '').startsWith(q)); como = 'começam com';
  } else {
    lista = procurar(d, (x) => x.endsWith(q)); como = 'terminam em';
  }
  if (lista.length === 1) return { ...vazio, sit: lista[0], como };
  return { ...vazio, lista: lista.slice(0, MAX_LISTA), total: lista.length, como };
}

const dadosDe = (s) => s.bem || s.registro || {};
const quandoDes = (s) => s.registro?.data || s.bem?.desincorporadoEm || s.bem?.atualizadoEm?.slice(0, 10) || '';

/**
 * Desenha o resultado na caixa (div.aviso-numero). `final` = o usuário terminou de digitar (sai do campo / leu / enviou):
 * aí avisa "não existe" mesmo com poucos dígitos.
 * Toques nas sugestões chamam aoEscolher(nº completo).
 */
export function mostrarNumero(caixa, d, numero, { final = false, aoEscolher } = {}) {
  const n = String(numero || '').trim();
  const r = resolverNumero(d, n, final);
  caixa.hidden = true;
  caixa.className = 'aviso-numero';
  caixa.innerHTML = '';
  if (!n) return r;

  const { sit, lista } = r;
  if (sit?.tipo === 'desincorporado') {
    const b = dadosDe(sit), q = quandoDes(sit);
    caixa.classList.add('aviso-numero--erro');
    caixa.innerHTML = `${icone('alerta')}<div><strong>Nº ${esc(b.patrimonio)} já foi desincorporado${q ? ` em ${esc(q)}` : ''}</strong>
      <span>${esc(b.descricao || '')}${b.motivo ? ` · ${esc(b.motivo)}` : ''}</span></div>`;
  } else if (sit) {
    const b = sit.bem;
    caixa.classList.add('aviso-numero--ok');
    const como = sit.comoAlt ? `Plaqueta antiga → nº <b>${esc(b.patrimonio)}</b>` : !r.exato ? `Único que ${r.como} ${esc(digitos(n))}: nº <b>${esc(b.patrimonio)}</b>` : `Nº ${esc(b.patrimonio)}`;
    caixa.innerHTML = `${icone('ok')}<div><small>${como}</small><strong>${esc(b.descricao)}</strong>
      <span>${icone('local')} ${esc(b.localizacao || 'Sem setor')}</span>
      <small>${esc([b.grupo, b.subgrupo, b.marca, b.modelo].filter(Boolean).join(' · '))}</small></div>`;
  } else if (lista.length) {
    caixa.classList.add('aviso-numero--lista');
    caixa.innerHTML = `<p>${r.total} bens ${r.como} <b>${esc(digitos(n))}</b>.${r.total > lista.length ? ` Mostrando ${lista.length}: continue digitando ou toque no certo.` : ' Toque no certo:'}</p>
      ${lista.map((s, i) => {
        const b = dadosDe(s), des = s.tipo === 'desincorporado';
        return `<button type="button" class="aviso-numero__op${des ? ' aviso-numero__op--des' : ''}" data-op="${i}">
          <b>Nº ${esc(b.patrimonio)}</b> ${esc(b.descricao || '')}${des ? ' · <em>desincorporado</em>' : b.localizacao ? ` · ${esc(b.localizacao)}` : ''}</button>`;
      }).join('')}`;
    caixa.querySelectorAll('[data-op]').forEach((bt) => {
      bt.onclick = () => aoEscolher?.(dadosDe(lista[Number(bt.dataset.op)]).patrimonio);
    });
  } else {
    const q = digitos(n);
    if (!final && (q[0] === '0' ? q.length < 6 : q.length < MIN_FINAL)) return r; // ainda digitando
    caixa.classList.add('aviso-numero--erro');
    caixa.innerHTML = `${icone('alerta')}<div><strong>Nº ${esc(n)} não existe na planilha</strong>
      <span>Esse bem não foi incorporado. Confira o número ou toque na lupa para buscar pelo nome.</span></div>`;
  }
  caixa.hidden = false;
  return r;
}
