// Monta um PDF simples: uma imagem JPEG por página (documento escaneado). Sem biblioteca externa.
// A largura da página é a de uma folha A4 (595 pt) e a altura segue a proporção da imagem.

const LARGURA = 595.28;

/**
 * paginas: [{ jpeg: Blob, w, h, limpa?: Blob, marcas?: [] }] → Blob application/pdf
 * Páginas com marcações levam junto (em objetos que os leitores de PDF ignoram) a imagem sem as marcas
 * e a lista de marcações: assim o app consegue reabrir o documento e editar as marcas depois de enviado.
 */
export async function montarPdf(paginas) {
  const partes = [];
  const posicoes = []; // posição (em bytes) de cada objeto, para a tabela xref
  let tamanho = 0;
  const enc = new TextEncoder();
  const add = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; partes.push(b); tamanho += b.length; };
  const objeto = (n, corpo) => { posicoes[n] = tamanho; add(`${n} 0 obj\n`); corpo(); add('\nendobj\n'); };

  add('%PDF-1.4\n');
  const n = paginas.length;
  // Objetos: 1 = catálogo, 2 = lista de páginas, depois 3 por página (página, imagem, conteúdo)
  const idPagina = (i) => 3 + i * 3;
  objeto(1, () => add('<< /Type /Catalog /Pages 2 0 R >>'));
  objeto(2, () => add(`<< /Type /Pages /Count ${n} /Kids [${paginas.map((_, i) => `${idPagina(i)} 0 R`).join(' ')}] >>`));

  for (let i = 0; i < n; i++) {
    const { jpeg, w, h } = paginas[i];
    const bytes = new Uint8Array(await jpeg.arrayBuffer());
    const W = LARGURA, H = +(LARGURA * h / w).toFixed(2);
    const p = idPagina(i);
    const conteudo = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
    objeto(p, () => add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${p + 1} 0 R >> >> /Contents ${p + 2} 0 R >>`));
    objeto(p + 1, () => {
      add(`<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.length} >>\nstream\n`);
      add(bytes);
      add('\nendstream');
    });
    objeto(p + 2, () => add(`<< /Length ${conteudo.length} >>\nstream\n${conteudo}\nendstream`));
  }

  // Dados do app: imagens limpas + marcações (JSON)
  let prox = 3 + n * 3;
  const dados = { v: 1, paginas: [] };
  for (let i = 0; i < n; i++) {
    const { limpa, marcas, w, h } = paginas[i];
    let obj = null;
    if (limpa && marcas?.length) {
      const bytes = new Uint8Array(await limpa.arrayBuffer());
      obj = prox++;
      objeto(obj, () => {
        add(`<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.length} >>\nstream\n`);
        add(bytes);
        add('\nendstream');
      });
    }
    dados.paginas.push({ limpa: obj, marcas: obj ? marcas : null });
  }
  const json = enc.encode(JSON.stringify(dados));
  objeto(prox++, () => { add(`<< /Type /AppPatrimonio /Length ${json.length} >>\nstream\n`); add(json); add('\nendstream'); });

  const total = prox;
  const xref = tamanho;
  add(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let k = 1; k < total; k++) add(`${String(posicoes[k]).padStart(10, '0')} 00000 n \n`);
  add(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(partes, { type: 'application/pdf' });
}

/**
 * Lê de volta um PDF feito por montarPdf: [{ jpeg, w, h, limpa, marcas }].
 * PDFs antigos (sem os dados do app) voltam só com as imagens (marcações já "pintadas", não editáveis).
 */
export function lerPdf(bytes) {
  const txt = new TextDecoder('latin1').decode(bytes); // 1 caractere = 1 byte
  const objs = new Map();
  const re = /(\d+) 0 obj\n/g;
  let m;
  while ((m = re.exec(txt))) {
    const ini = re.lastIndex;
    const trecho = txt.slice(ini, ini + 800);
    const s = trecho.indexOf('stream\n'), e = trecho.indexOf('endobj');
    if (s >= 0 && (e < 0 || s < e)) {
      const dic = trecho.slice(0, s);
      const len = Number((dic.match(/\/Length (\d+)/) || [])[1]);
      if (!len) continue;
      const d0 = ini + s + 7;
      objs.set(Number(m[1]), { dic, dados: bytes.subarray(d0, d0 + len) });
      re.lastIndex = d0 + len;
    } else objs.set(Number(m[1]), { dic: e >= 0 ? trecho.slice(0, e) : trecho });
  }
  const raiz = [...objs.values()].find((o) => /\/Type \/Pages\b/.test(o.dic));
  const kids = raiz && raiz.dic.match(/\/Kids \[([^\]]*)\]/);
  if (!kids) throw new Error('Esse PDF não foi feito pelo scanner do app.');
  const ids = [...kids[1].matchAll(/(\d+) 0 R/g)].map((x) => Number(x[1]));
  const app = [...objs.values()].find((o) => /\/Type \/AppPatrimonio/.test(o.dic));
  let dados = null;
  try { dados = app && JSON.parse(new TextDecoder().decode(app.dados)); } catch { dados = null; }
  const jpeg = (o) => new Blob([o.dados], { type: 'image/jpeg' });
  return ids.map((id, i) => {
    const pag = objs.get(id);
    const im = pag && objs.get(Number((pag.dic.match(/\/Im0 (\d+) 0 R/) || [])[1]));
    if (!im?.dados || !/DCTDecode/.test(im.dic)) throw new Error('Esse PDF não foi feito pelo scanner do app.');
    const w = Number(im.dic.match(/\/Width (\d+)/)[1]), h = Number(im.dic.match(/\/Height (\d+)/)[1]);
    const extra = dados?.paginas?.[i];
    const limpa = extra?.limpa && objs.get(extra.limpa);
    return { jpeg: jpeg(im), w, h, limpa: limpa?.dados ? jpeg(limpa) : null, marcas: limpa?.dados ? extra.marcas : null };
  });
}
