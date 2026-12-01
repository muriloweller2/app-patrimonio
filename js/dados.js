// Cópia local dos dados da planilha (bens, grupos, subgrupos, localizações)
import { db } from './db.js';
import { normalizar } from './ui.js';

const vazio = () => ({ bens: [], grupos: [], subgrupos: [], locais: [], situacoes: [], desincorporados: [], empresas: [], retiradas: [] });

/** "2026-12-01" → "01/12/2026" */
const br = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
/** "01/12/2026" → Date (meia-noite) ou null */
export const deBR = (s) => { const m = String(s || '').match(/^(\d{2})\/(\d{2})\/(\d{4})/); return m ? new Date(+m[3], +m[2] - 1, +m[1]) : null; };

/** Retirada em aberto do bem (está fora do hospital agora) ou null. */
export const foraDoHospital = (d, numero) =>
  (d.retiradas || []).find((r) => r.status === 'FORA' && chaveNum(r.patrimonio) === chaveNum(numero)) || null;

/** Dias de atraso (passou da previsão de retorno e ainda está fora); 0 = no prazo ou sem previsão. */
export function diasAtraso(r) {
  const p = deBR(r.previsao);
  if (r.status !== 'FORA' || !p) return 0;
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  return Math.max(0, Math.round((hoje - p) / 86400000));
}

/** Dias desde a retirada. */
export function diasFora(r) {
  const s = deBR(r.data);
  if (!s) return 0;
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  return Math.max(0, Math.round((hoje - s) / 86400000));
}

/** "001733" e "1733" contam como o mesmo número. */
export const chaveNum = (v) => String(v ?? '').trim().replace(/^0+(?=\d)/, '').toLowerCase();

/**
 * Procura o nº em QUALQUER lugar: nº de patrimônio dos bens, nº alternativo dos bens e desincorporados.
 * Um número só pode pertencer a um bem, seja como nº normal ou como alternativo.
 * Devolve { tipo: 'ativo'|'desincorporado', comoAlt, bem|registro } ou null.
 */
export function situacaoNumero(d, numero) {
  const n = chaveNum(numero);
  if (!n) return null;
  const tipo = (b) => (b.status === 'DESINCORPORADO' ? 'desincorporado' : 'ativo');
  let bem = d.bens.find((b) => chaveNum(b.patrimonio) === n);
  if (bem) return { tipo: tipo(bem), comoAlt: false, bem };
  bem = d.bens.find((b) => chaveNum(b.patrimonioAlt) === n);
  if (bem) return { tipo: tipo(bem), comoAlt: true, bem };
  const reg = d.desincorporados.find((x) => chaveNum(x.patrimonio) === n);
  return reg ? { tipo: 'desincorporado', comoAlt: false, registro: reg } : null;
}

export async function lerDados() {
  const d = { ...vazio(), ...((await db.ler('kv', 'dados')) || {}) };
  Object.keys(vazio()).forEach((k) => (d[k] ||= [])); // planilha antiga pode não mandar alguma lista
  return d;
}

export async function gravarDados(d) {
  ordenar(d);
  await db.gravar('kv', d, 'dados');
}

const igual = (a, b) => normalizar(a) === normalizar(b);
const comparar = (a, b) => String(a).localeCompare(String(b), 'pt-BR', { numeric: true, sensitivity: 'base' });

function ordenar(d) {
  Object.keys(vazio()).forEach((k) => (d[k] ||= []));
  d.grupos.sort((a, b) => comparar(a.nome, b.nome));
  d.subgrupos.sort((a, b) => comparar(a.grupo, b.grupo) || comparar(a.nome, b.nome));
  d.locais.sort(comparar);
  d.situacoes.sort(comparar);
  d.empresas.sort((a, b) => comparar(a.nome, b.nome));
}

/** Insere ou substitui o item cuja chave bate com `anterior` (renomear) ou com a chave do próprio item. */
function upsert(lista, chave, item, anterior) {
  const alvo = anterior || chave(item);
  const i = lista.findIndex((x) => chave(x).every((v, j) => igual(v, alvo[j])));
  if (i >= 0) lista[i] = item;
  else lista.push(item);
}

function remover(lista, chave, alvo) {
  const i = lista.findIndex((x) => chave(x).every((v, j) => igual(v, alvo[j])));
  if (i >= 0) lista.splice(i, 1);
}

const CH_GRUPO = (g) => [g.nome];
const CH_SUB = (s) => [s.grupo, s.nome];
const CH_LOCAL = (l) => [l];
const CH_EMPRESA = (e) => [e.nome];

/** Aplica uma operação na cópia local, para o app já refletir a mudança antes de enviar. */
export function aplicarLocal(d, op) {
  const bem = (p) => d.bens.find((b) => igual(b.patrimonio, p));
  switch (op.action) {
    case 'incorporar':
      d.bens.push({ ...op.bem, status: 'ATIVO' });
      break;
    case 'alterar':
      Object.assign(bem(op.anterior || op.bem.patrimonio) || bem(op.bem.patrimonio) || {}, op.bem); // anterior = trocou o nº
      break;
    case 'desincorporar': {
      const b = bem(op.patrimonio);
      const data = op.data ? op.data.split('-').reverse().join('/') : new Date(op.quando || Date.now()).toLocaleDateString('pt-BR');
      if (b) Object.assign(b, { status: 'DESINCORPORADO', motivo: op.motivo || '', desincorporadoEm: data });
      (d.desincorporados ||= []).push({ patrimonio: op.patrimonio, descricao: op.descricao || b?.descricao || '', motivo: op.motivo || '', data });
      break;
    }
    case 'transferir': {
      const b = bem(op.patrimonio);
      if (b) b.localizacao = op.destino;
      break;
    }
    case 'retirar': {
      const data = op.data ? br(op.data) : new Date(op.quando || Date.now()).toLocaleDateString('pt-BR');
      const resp = [op.responsavel?.nome, op.responsavel?.documento].filter(Boolean).join(' · ');
      (op.bens || []).forEach((b) => (d.retiradas ||= []).unshift({
        patrimonio: b.patrimonio, descricao: b.descricao, marcaModelo: [b.marca, b.modelo].filter(Boolean).join(' / '),
        setor: b.localizacao || '', empresa: op.empresa?.nome || '', motivo: op.motivo, previsao: br(op.previsao),
        status: 'FORA', retorno: '', obsRetorno: '', retirada: op.codigo, responsavel: resp, termo: '', data, pendente: true,
      }));
      break;
    }
    case 'retornar': {
      const r = (d.retiradas || []).find((x) => x.status === 'FORA' && chaveNum(x.patrimonio) === chaveNum(op.patrimonio)
        && (!op.retirada || x.retirada === op.retirada));
      if (r) Object.assign(r, { status: 'RETORNOU', retorno: op.data ? br(op.data) : new Date(op.quando || Date.now()).toLocaleDateString('pt-BR'), obsRetorno: op.obs || '' });
      break;
    }
    case 'salvarEmpresa': upsert(d.empresas, CH_EMPRESA, { nome: op.nome, cnpj: op.cnpj || '', telefone: op.telefone || '' }, op.anterior); break;
    case 'excluirEmpresa': remover(d.empresas, CH_EMPRESA, [op.nome]); break;
    case 'salvarGrupo':
      upsert(d.grupos, CH_GRUPO, { codigo: op.codigo || '', nome: op.nome }, op.anterior);
      if (op.anterior) d.subgrupos.forEach((s) => igual(s.grupo, op.anterior[0]) && (s.grupo = op.nome)); // renomeou
      break;
    case 'excluirGrupo': remover(d.grupos, CH_GRUPO, [op.nome]); break;
    case 'salvarSubgrupo': upsert(d.subgrupos, CH_SUB, { grupo: op.grupo, codigo: op.codigo || '', nome: op.nome }, op.anterior); break;
    case 'excluirSubgrupo': remover(d.subgrupos, CH_SUB, [op.grupo, op.nome]); break;
    case 'salvarLocal': upsert(d.locais, CH_LOCAL, op.nome, op.anterior); break;
    case 'excluirLocal': remover(d.locais, CH_LOCAL, [op.nome]); break;
    case 'salvarSituacao': upsert(d.situacoes, CH_LOCAL, op.nome, op.anterior); break;
    case 'excluirSituacao': remover(d.situacoes, CH_LOCAL, [op.nome]); break;
  }
  return d;
}
