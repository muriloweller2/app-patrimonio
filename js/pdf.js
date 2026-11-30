// Monta um PDF simples: uma imagem JPEG por página (documento escaneado). Sem biblioteca externa.
// A largura da página é a de uma folha A4 (595 pt) e a altura segue a proporção da imagem.

const LARGURA = 595.28;

/** paginas: [{ jpeg: Blob, w, h }] → Blob application/pdf */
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

  const total = 3 + n * 3;
  const xref = tamanho;
  add(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let k = 1; k < total; k++) add(`${String(posicoes[k]).padStart(10, '0')} 00000 n \n`);
  add(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(partes, { type: 'application/pdf' });
}
