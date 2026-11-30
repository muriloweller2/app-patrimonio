// Conferência do nº digitado ou lido: acha pelo nº inteiro ou pelos últimos dígitos (4 ou mais)
// e mostra na hora se o bem existe, se já foi desincorporado ou se nunca foi incorporado.
import { situacaoNumero, chaveNum } from './dados.js';
import { esc } from './ui.js';
import { icone } from './icones.js';

const digitos = (v) => String(v ?? '').replace(/\D/g, '');
export const MIN_FINAL = 4;

/** Bens (ativos e desincorporados) cujo nº ou nº alternativo termina com os dígitos digitados. */
export function pelosFinais(d, numero, max = 8) {
  const q = digitos(numero);
  if (q.length < MIN_FINAL) return [];
  const tipo = (b) => (b.status === 'DESINCORPORADO' ? 'desincorporado' : 'ativo');
  const out = [];
  const ja = new Set();
  for (const b of d.bens) {
    const pNum = digitos(b.patrimonio).endsWith(q);
    const pAlt = !pNum && b.patrimonioAlt && digitos(b.patrimonioAlt).endsWith(q);
    if (!pNum && !pAlt) continue;
    out.push({ tipo: tipo(b), comoAlt: !!pAlt, bem: b });
    ja.add(chaveNum(b.patrimonio));
  }
  for (const r of d.desincorporados) {
    if (digitos(r.patrimonio).endsWith(q) && !ja.has(chaveNum(r.patrimonio))) out.push({ tipo: 'desincorporado', comoAlt: false, registro: r });
  }
  // ativos primeiro
  return out.sort((a, b) => (a.tipo === b.tipo ? 0 : a.tipo === 'ativo' ? -1 : 1)).slice(0, max);
}

/**
 * Resolve o nº: { sit, lista, exato }.
 * sit = situação única (nº inteiro, ou um só bem com esse final); lista = vários bens com o mesmo final.
 */
export function resolverNumero(d, numero) {
  const exato = situacaoNumero(d, numero);
  if (exato) return { sit: exato, lista: [], exato: true };
  const lista = pelosFinais(d, numero);
  if (lista.length === 1) return { sit: lista[0], lista: [], exato: false };
  return { sit: null, lista, exato: false };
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
  const r = n ? resolverNumero(d, n) : { sit: null, lista: [] };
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
    const como = sit.comoAlt ? `Plaqueta antiga → nº <b>${esc(b.patrimonio)}</b>` : !r.exato ? `Achado pelo final: nº <b>${esc(b.patrimonio)}</b>` : `Nº ${esc(b.patrimonio)}`;
    caixa.innerHTML = `${icone('ok')}<div><small>${como}</small><strong>${esc(b.descricao)}</strong>
      <span>${icone('local')} ${esc(b.localizacao || 'Sem setor')}</span>
      <small>${esc([b.grupo, b.subgrupo, b.marca, b.modelo].filter(Boolean).join(' · '))}</small></div>`;
  } else if (lista.length) {
    caixa.classList.add('aviso-numero--lista');
    caixa.innerHTML = `<p>${lista.length} bens terminam em <b>${esc(digitos(n))}</b>. Toque no certo:</p>
      ${lista.map((s, i) => {
        const b = dadosDe(s), des = s.tipo === 'desincorporado';
        return `<button type="button" class="aviso-numero__op${des ? ' aviso-numero__op--des' : ''}" data-op="${i}">
          <b>Nº ${esc(b.patrimonio)}</b> ${esc(b.descricao || '')}${des ? ' · <em>desincorporado</em>' : b.localizacao ? ` · ${esc(b.localizacao)}` : ''}</button>`;
      }).join('')}`;
    caixa.querySelectorAll('[data-op]').forEach((bt) => {
      bt.onclick = () => aoEscolher?.(dadosDe(lista[Number(bt.dataset.op)]).patrimonio);
    });
  } else {
    if (!final && digitos(n).length < MIN_FINAL) return r; // ainda digitando
    caixa.classList.add('aviso-numero--erro');
    caixa.innerHTML = `${icone('alerta')}<div><strong>Nº ${esc(n)} não existe na planilha</strong>
      <span>Esse bem não foi incorporado. Confira o número ou toque na lupa para buscar pelo nome.</span></div>`;
  }
  caixa.hidden = false;
  return r;
}
