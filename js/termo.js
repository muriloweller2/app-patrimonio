// Termo de retirada de patrimônio em PDF, gerado no próprio celular (funciona sem internet).
// Modelo do hospital: cabeçalho (imagem configurada em Ajustes), título, texto, tabela dos bens, dados da retirada e assinaturas.
import { db } from './db.js';
import { montarPdf } from './pdf.js';

// Página A4 a 150 dpi
const W = 1240, H = 1754, MARGEM = 120, LARG = W - 2 * MARGEM;
const TOPO = 100, LIMITE = H - 130; // abaixo do LIMITE fica só o rodapé
const FONTE = 'Arial, Helvetica, sans-serif';
const COLUNAS = [['DESCRIÇÃO', 320, 'descricao'], ['MARCA/MODELO', 210, 'marcaModelo'], ['Nº SÉRIE', 160, 'serie'], ['SETOR', 160, 'setor'], ['PATRIMÔNIO', 150, 'patrimonio']];

/** Configuração do termo (Ajustes): { cabecalho: dataURL, instituicao, responsavel, assinatura: dataURL } */
export const lerConfigTermo = async () => (await db.ler('kv', 'termo')) || {};
export const salvarConfigTermo = (cfg) => db.gravar('kv', cfg, 'termo');

const carregarImagem = (src) => new Promise((ok) => {
  if (!src) return ok(null);
  const img = new Image();
  img.onload = () => ok(img);
  img.onerror = () => ok(null);
  img.src = src;
});

/** Quebra o texto em linhas que cabem na largura. */
function quebrar(g, texto, largura) {
  const linhas = [];
  String(texto ?? '').split('\n').forEach((par) => {
    let atual = '';
    par.split(/\s+/).filter(Boolean).forEach((p) => {
      const teste = atual ? `${atual} ${p}` : p;
      if (g.measureText(teste).width <= largura || !atual) atual = teste;
      else { linhas.push(atual); atual = p; }
    });
    linhas.push(atual);
  });
  return linhas;
}

/** Finalidade no meio da frase: "para conserto", "para manutenção preventiva"... */
function finalidade(tipo, detalhe) {
  const t = String(tipo || '').toLowerCase();
  if (!t || t === 'outro') return detalhe ? `para o seguinte fim: ${detalhe}` : 'para realização de serviços';
  return `para ${t}`;
}

/**
 * dados = { codigo, data ('dd/mm/aaaa'), tipo, detalhe, previsao ('dd/mm/aaaa' ou ''), empresa {nome,cnpj,telefone},
 *           responsavel {nome, documento}, assinatura (dataURL ou null), bens: [{descricao, marca, modelo, serie, localizacao, patrimonio}] }
 * Devolve { blob, base64, mime, paginas, previa }.
 */
export async function gerarTermo(dados) {
  const cfg = await lerConfigTermo();
  const [cab, assRet, assPat] = await Promise.all([carregarImagem(cfg.cabecalho), carregarImagem(dados.assinatura), carregarImagem(cfg.assinatura)]);
  const varios = dados.bens.length > 1;
  const inst = (cfg.instituicao || '').trim();

  const paginas = [];
  let g, y;
  function novaPagina() {
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#000'; g.textBaseline = 'top';
    paginas.push(c);
    y = TOPO;
  }
  const precisa = (h) => { if (y + h > LIMITE) novaPagina(); };
  const fonte = (px, negrito = false) => { g.font = `${negrito ? 'bold ' : ''}${px}px ${FONTE}`; };

  /** junto = altura que precisa caber logo depois (para não separar o texto final das assinaturas). */
  function paragrafo(texto, px = 26, entre = 40, junto = 0) {
    fonte(px);
    const linhas = quebrar(g, texto, LARG);
    precisa(linhas.length * entre + junto);
    linhas.forEach((l) => { precisa(entre); fonte(px); g.fillText(l, MARGEM, y); y += entre; });
  }
  function rotuloValor(rotulo, valor) {
    fonte(26, true);
    const w = g.measureText(rotulo + ' ').width;
    const linhas = (() => { fonte(26); return quebrar(g, valor, LARG - w); })();
    precisa(40 * linhas.length);
    fonte(26, true); g.fillText(rotulo, MARGEM, y);
    fonte(26); linhas.forEach((l, i) => { g.fillText(l, MARGEM + w, y); y += 40; });
  }

  novaPagina();
  // ── Cabeçalho ──
  if (cab) {
    const k = Math.min(1000 / cab.width, 210 / cab.height);
    const cw = cab.width * k, ch = cab.height * k;
    g.drawImage(cab, (W - cw) / 2, 60, cw, ch);
    y = 60 + ch + 70;
  } else {
    if (inst) { fonte(30, true); g.textAlign = 'center'; g.fillText(inst.toUpperCase(), W / 2, 70); g.textAlign = 'left'; }
    y = 170;
  }
  fonte(38, true); g.textAlign = 'center';
  g.fillText('TERMO DE RETIRADA DE PATRIMÔNIO', W / 2, y); y += 52;
  fonte(22); g.fillStyle = '#555'; g.fillText(`Nº ${dados.codigo}`, W / 2, y); g.fillStyle = '#000';
  g.textAlign = 'left'; y += 70;

  // ── Texto de abertura (singular/plural) ──
  const local = inst ? `das dependências da ${inst}` : 'das dependências desta instituição';
  paragrafo(`Para fins de ciência e controle patrimonial, informamos que ${varios ? 'os equipamentos abaixo identificados foram retirados' : 'o equipamento abaixo identificado foi retirado'} ${local} ${finalidade(dados.tipo, dados.detalhe)}, encontrando-se temporariamente fora da instituição.`);
  y += 30;

  // ── Tabela dos bens ──
  const linhaTabela = (valores, negrito, fundo) => {
    fonte(21, negrito);
    const celulas = valores.map((v, i) => quebrar(g, v || '—', COLUNAS[i][1] - 20));
    const alt = Math.max(...celulas.map((c) => c.length)) * 28 + 24;
    precisa(alt);
    let x = MARGEM;
    celulas.forEach((linhas, i) => {
      const w = COLUNAS[i][1];
      if (fundo) { g.fillStyle = fundo; g.fillRect(x, y, w, alt); g.fillStyle = '#000'; }
      g.lineWidth = 2; g.strokeStyle = '#000'; g.strokeRect(x, y, w, alt);
      g.textAlign = negrito || i > 0 ? 'center' : 'left';
      const topo = y + (alt - linhas.length * 28) / 2;
      linhas.forEach((l, j) => g.fillText(l, g.textAlign === 'center' ? x + w / 2 : x + 10, topo + j * 28));
      x += w;
    });
    g.textAlign = 'left';
    y += alt;
    return alt;
  };
  const cabecalhoTabela = () => linhaTabela(COLUNAS.map((c) => c[0]), true, '#e9e9e9');
  cabecalhoTabela();
  dados.bens.forEach((b) => {
    const valores = [b.descricao, [b.marca, b.modelo].filter(Boolean).join(' / '), b.serie, b.localizacao, b.patrimonio];
    fonte(21);
    const alt = Math.max(...valores.map((v, i) => quebrar(g, v || '—', COLUNAS[i][1] - 20).length)) * 28 + 24;
    if (y + alt > LIMITE) { novaPagina(); cabecalhoTabela(); } // tabela continua na outra página com o cabeçalho
    linhaTabela(valores, false);
  });
  y += 50;

  // ── Dados da retirada ──
  const e = dados.empresa || {};
  rotuloValor('Motivo:', [dados.tipo, dados.detalhe].filter(Boolean).join(' – '));
  rotuloValor('Destino (empresa):', [e.nome, e.cnpj && `CNPJ ${e.cnpj}`, e.telefone && `Tel. ${e.telefone}`].filter(Boolean).join(' · '));
  rotuloValor('Data da retirada:', dados.data);
  rotuloValor('Previsão de retorno:', dados.previsao || 'não informada');
  y += 30;
  paragrafo(`O presente comunicado tem como objetivo registrar a saída ${varios ? 'dos equipamentos' : 'do equipamento'} e manter a instituição ciente de sua localização externa durante o período necessário para a realização dos serviços.`, 26, 40, 240);

  // ── Assinaturas (lado a lado) ──
  precisa(240); // linha de assinatura + nome + documento
  y += 120;
  const blocoAss = (x0, img, titulo, nome, doc) => {
    const w = 460, cx = x0 + w / 2;
    if (img) {
      const k = Math.min(420 / img.width, 130 / img.height);
      g.drawImage(img, cx - (img.width * k) / 2, y - 8 - img.height * k, img.width * k, img.height * k);
    }
    g.lineWidth = 2; g.beginPath(); g.moveTo(x0, y); g.lineTo(x0 + w, y); g.stroke();
    g.textAlign = 'center';
    fonte(21, true); g.fillText(titulo, cx, y + 14);
    fonte(21); if (nome) g.fillText(nome, cx, y + 46);
    fonte(19); if (doc) g.fillText(doc, cx, y + 76);
    g.textAlign = 'left';
  };
  const r = dados.responsavel || {};
  blocoAss(MARGEM, assRet, 'RESPONSÁVEL PELA RETIRADA', r.nome, r.documento ? `Documento: ${r.documento}` : '');
  blocoAss(W - MARGEM - 460, assPat, 'RESPONSÁVEL PELO PATRIMÔNIO', cfg.responsavel || '', '');
  y += 110;

  // ── Rodapé em todas as páginas ──
  const agora = new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  paginas.forEach((c, i) => {
    const h = c.getContext('2d');
    h.font = `17px ${FONTE}`; h.fillStyle = '#777'; h.textAlign = 'center'; h.textBaseline = 'top';
    h.fillText(`${dados.codigo} · gerado em ${agora} · página ${i + 1} de ${paginas.length}`, W / 2, H - 70);
  });

  const jpeg = (c) => new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.9));
  const blob = await montarPdf(await Promise.all(paginas.map(async (c) => ({ jpeg: await jpeg(c), w: W, h: H }))));
  const mini = document.createElement('canvas');
  mini.width = 180; mini.height = Math.round(180 * H / W);
  mini.getContext('2d').drawImage(paginas[0], 0, 0, mini.width, mini.height);
  const base64 = await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1]); fr.readAsDataURL(blob); });
  return { blob, base64, mime: 'application/pdf', paginas: paginas.length, previa: mini.toDataURL('image/jpeg', 0.6) };
}
