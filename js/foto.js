// Fotos e documentos do bem.
// Na cópia local e na planilha, `bem.foto` e `bem.documentos` são endereços do Drive separados por espaço.
// Arquivos novos ficam na operação da fila (`fotos: [{base64,mime}]`, `docs: [{base64,mime,paginas,previa}]`) até o envio.
import { db } from './db.js';
import { chamar } from './api.js';
import { configurado } from './config.js';
import { chaveNum } from './dados.js';
const LADO_MAX = 2560; // foto final nítida (antes 1280 px deixava borrada)
const QUALIDADE = 0.85;

/** Recebe o arquivo da câmera e devolve { base64, mime, url } (url = prévia na tela). */
export async function prepararFoto(arquivo) {
  const img = await createImageBitmap(arquivo); // já respeita a rotação da câmera
  const escala = Math.min(1, LADO_MAX / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.width * escala);
  canvas.height = Math.round(img.height * escala);
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  img.close?.();
  const url = canvas.toDataURL('image/jpeg', QUALIDADE);
  return { base64: url.split(',')[1], mime: 'image/jpeg', url };
}

/** Endereços (http) dentro do texto da célula. */
export const links = (v) => String(v ?? '').split(/\s+/).filter((x) => /^https?:\/\//.test(x));

export const dataUrl = (f) => `data:${f.mime || 'image/jpeg'};base64,${f.base64}`;

/** Fotos e documentos do bem que ainda esperam envio (na fila). */
export async function pendentesDoBem(b) {
  const n = chaveNum(b.patrimonio);
  const fila = await db.todos('fila');
  const op = fila
    .filter((o) => ['incorporar', 'alterar'].includes(o.action) && chaveNum(o.bem?.patrimonio) === n)
    .sort((x, y) => x.criado - y.criado).pop();
  // Desincorporação ainda não enviada: fotos e termo da baixa também aparecem
  const baixa = fila.find((o) => o.action === 'desincorporar' && chaveNum(o.patrimonio) === n);
  return {
    fotos: [...(op ? op.fotos || (op.foto ? [op.foto] : []) : []), ...(baixa?.fotos || [])],
    docs: [...(op?.docs || []), ...(baixa?.docs || [])],
  };
}

/**
 * Baixa um arquivo do Drive pelo Apps Script e devolve como data URL.
 * Fotos ficam guardadas no celular (kv `foto:<url>`); documentos não (são maiores).
 * Lança erro se não deu para baixar (sem internet etc.).
 */
export async function carregarArquivo(url, guardar = true) {
  const chave = 'foto:' + url;
  if (guardar) {
    const guardada = await db.ler('kv', chave);
    if (guardada) return guardada;
  }
  if (!navigator.onLine || !configurado()) throw new Error('Sem internet para baixar.');
  const r = await chamar('foto', { url });
  if (!r.ok) throw new Error(/desconhecida/i.test(r.erro || '') ? 'Atualize o Apps Script para ver aqui.' : r.erro);
  const d = dataUrl(r);
  if (guardar) await db.gravar('kv', d, chave);
  return d;
}

/** Abre um PDF (data URL ou base64) numa nova aba. */
export function abrirPdf(base64) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  window.open(url, '_blank');
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
