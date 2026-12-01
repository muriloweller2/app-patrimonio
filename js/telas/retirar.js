// Nova retirada: bens que saem do hospital com uma empresa (conserto, manutenção, calibração...).
// Um termo (PDF) para todos os bens da retirada, assinado na tela; na planilha, 1 linha por bem na aba Retiradas.
import { icone } from '../icones.js';
import { db } from '../db.js';
import { lerDados, chaveNum, foraDoHospital } from '../dados.js';
import { mostrarNumero } from '../numero.js';
import { registrar, recarregarDados } from '../sync.js';
import { empresas } from '../cadastros.js';
import { esc, toast, botaoX, botoesLimpar } from '../ui.js';
import { escolherBem } from '../componentes.js';
import { lerCodigo, lidoPorTexto } from '../leitor.js';
import { campoDataHtml, ligarCampoData, escolherData, hojeISO, dataBR } from '../calendario.js';
import { anexosHtml, ligarAnexos } from '../anexos.js';
import { coletarAssinatura } from '../assinatura.js';
import { gerarTermo } from '../termo.js';
import { mostrarTermo } from './retiradas.js';

export const titulo = 'Nova retirada';

const TIPOS = ['Conserto', 'Manutenção', 'Manutenção preventiva', 'Calibração', 'Outro'];
const PRAZOS = [7, 15, 30];

/** Código da retirada: RET-aammdd-N (N = sequência do dia neste celular). */
async function proximoCodigo(dataIso) {
  const dia = dataIso.slice(2).replace(/-/g, '');
  const seq = (await db.ler('kv', 'seqRet')) || {};
  const n = seq.dia === dia ? seq.n + 1 : 1;
  await db.gravar('kv', { dia, n }, 'seqRet');
  return `RET-${dia}-${n}`;
}

const somarDias = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export async function render(el) {
  const inicial = new URLSearchParams(location.hash.split('?')[1] || '').get('n') || '';
  el.innerHTML = `
    <a class="voltar" href="#/retiradas">${icone('voltar')} Retiradas</a>
    <h2>Nova retirada</h2>
    <p class="sub">Bens que saem com uma empresa. Gera o termo para assinar. <span class="obrig">*</span> obrigatório</p>

    <form id="form" class="cartao" novalidate autocomplete="off">
      ${campoDataHtml('data')}
      <div class="campo" data-campo="bens">
        <label for="numero">Bens <span class="obrig">*</span> <small class="dica">nº, plaqueta ou lupa (nome)</small></label>
        <div class="com-botao">
          <input class="entrada entrada--grande" id="numero" inputmode="numeric" enterkeyhint="done" placeholder="Nº de patrimônio">
          <button type="button" class="botao botao--sec botao--icone" id="add" aria-label="Adicionar">${icone('mais')}</button>
          <button type="button" class="botao botao--sec botao--icone" id="buscar" aria-label="Buscar pelo nome">${icone('busca')}</button>
          <button type="button" class="botao botao--sec botao--icone" id="ler" aria-label="Ler código de barras">${icone('codigo')}</button>
        </div>
        <div id="aviso" class="aviso-numero" hidden></div>
        <ul class="transf" id="lista"></ul>
      </div>
      <div class="campo" data-campo="empresa">
        <label for="empresa">Empresa (destino) <span class="obrig">*</span></label>
        <button type="button" class="entrada seletor" id="empresa">
          <span class="seletor__valor" data-vazio="Escolher empresa"></span>${icone('busca')}
        </button>
      </div>
      <div class="campo" data-campo="tipo">
        <span class="rotulo">Motivo <span class="obrig">*</span></span>
        <div class="opcoes-chip" id="tipos">${TIPOS.map((t) => `<button type="button" class="chip" data-tipo="${t}">${t}</button>`).join('')}</div>
        <textarea class="entrada" id="detalhe" rows="2" placeholder="Detalhes (ex.: tela não liga). Obrigatório em Outro."></textarea>
      </div>
      <div class="campo">
        <span class="rotulo">Previsão de retorno <small class="dica">avisa quando atrasar</small></span>
        <div class="opcoes-chip" id="prazos">
          ${PRAZOS.map((n) => `<button type="button" class="chip" data-prazo="${n}">${n} dias</button>`).join('')}
          <button type="button" class="chip" data-prazo="data">${icone('calendario')} Data</button>
          <button type="button" class="chip" data-prazo="">Sem previsão</button>
        </div>
        <small id="previsao-txt" class="sub"></small>
      </div>
      ${anexosHtml({ fotos: 'Fotos na saída', docs: '' })}
      <div class="campo" data-campo="resp">
        <label for="resp">Quem está retirando <span class="obrig">*</span></label>
        <input class="entrada" id="resp" placeholder="Nome do técnico / responsável" autocapitalize="words">
        <input class="entrada" id="doc" placeholder="RG ou CPF (opcional)" inputmode="numeric">
      </div>
      <div class="campo">
        <span class="rotulo">Assinatura de quem retira <small class="dica">ou assine no papel depois</small></span>
        <div class="assinatura-previa" id="ass-previa" hidden><img alt="Assinatura"></div>
        <button type="button" class="botao botao--sec" id="assinar">${icone('assinatura')} Assinar na tela</button>
      </div>
      <div class="campo">
        <label for="resp-pat">Responsável pelo patrimônio <small class="dica">você · o nome fica lembrado</small></label>
        <input class="entrada" id="resp-pat" placeholder="Seu nome" autocapitalize="words">
        <div class="assinatura-previa" id="ass-pat-previa" hidden><img alt="Sua assinatura"></div>
        <button type="button" class="botao botao--sec" id="assinar-pat">${icone('assinatura')} Sua assinatura</button>
      </div>
      <button class="botao botao--bloco botao--retirada botao--grande" type="submit" id="salvar">${icone('documento')} Gerar termo e salvar</button>
    </form>
  `;

  const $ = (id) => el.querySelector('#' + id);
  const campo = (id) => el.querySelector(`[data-campo="${id}"]`);
  el.querySelector('[data-campo="docs"]').hidden = true; // na retirada, o documento é o termo gerado
  const data = ligarCampoData($('data'));
  const anexos = ligarAnexos(el);
  botoesLimpar(el, icone);
  let empresa = null, tipo = '', previsao = '', assinatura = null, assPat = null;
  db.ler('kv', 'respPatrimonio').then((n) => { if (n && !$('resp-pat').value) $('resp-pat').value = n; });
  $('resp-pat').addEventListener('change', () => db.gravar('kv', $('resp-pat').value.trim(), 'respPatrimonio'));
  const itens = [];

  // ── Empresa ──
  const xEmp = botaoX($('empresa'), icone, 'limpavel--seletor');
  xEmp.onclick = () => { empresa = null; desenhar(); };
  $('empresa').onclick = async () => {
    const e = await empresas.escolher();
    if (!e) return;
    empresa = { nome: e.nome, cnpj: e.cnpj || '', telefone: e.telefone || '' };
    campo('empresa').classList.remove('invalido');
    desenhar();
  };

  // ── Motivo ──
  $('tipos').onclick = (e) => {
    const b = e.target.closest('[data-tipo]');
    if (!b) return;
    tipo = tipo === b.dataset.tipo ? '' : b.dataset.tipo;
    campo('tipo').classList.remove('invalido');
    desenhar();
  };

  // ── Previsão ──
  $('prazos').onclick = async (e) => {
    const b = e.target.closest('[data-prazo]');
    if (!b) return;
    const p = b.dataset.prazo;
    if (p === 'data') {
      const d = await escolherData(previsao || hojeISO(), { futuro: true, titulo: 'Previsão de retorno' });
      if (d) previsao = d;
    } else previsao = p ? somarDias(Number(p)) : '';
    desenhar();
  };

  // ── Assinatura ──
  $('assinar').onclick = async () => {
    const nome = $('resp').value.trim();
    const png = await coletarAssinatura('Responsável pela retirada', nome);
    if (png) assinatura = png;
    desenhar();
  };

  $('assinar-pat').onclick = async () => {
    const png = await coletarAssinatura('Responsável pelo patrimônio', $('resp-pat').value.trim());
    if (png) assPat = png;
    desenhar();
  };

  function desenhar() {
    $('empresa').querySelector('.seletor__valor').textContent = empresa ? empresa.nome : '';
    $('empresa').classList.toggle('seletor--vazio', !empresa);
    xEmp.hidden = !empresa;
    $('tipos').querySelectorAll('[data-tipo]').forEach((b) => b.classList.toggle('chip--ativo', b.dataset.tipo === tipo));
    const dias = previsao ? Math.round((new Date(previsao + 'T00:00') - new Date(hojeISO() + 'T00:00')) / 86400000) : null;
    $('prazos').querySelectorAll('[data-prazo]').forEach((b) => {
      const p = b.dataset.prazo;
      b.classList.toggle('chip--ativo', p === '' ? !previsao : p === 'data' ? !!previsao && !PRAZOS.includes(dias) : dias === Number(p));
    });
    $('previsao-txt').textContent = previsao ? `Volta até ${dataBR(previsao)} (${dias === 0 ? 'hoje' : `${dias} dia${dias > 1 ? 's' : ''}`})` : 'Sem previsão de retorno';
    $('ass-previa').hidden = !assinatura;
    if (assinatura) $('ass-previa').querySelector('img').src = assinatura;
    $('assinar').innerHTML = `${icone('assinatura')} ${assinatura ? 'Refazer assinatura' : 'Assinar na tela'}`;
    $('ass-pat-previa').hidden = !assPat;
    if (assPat) $('ass-pat-previa').querySelector('img').src = assPat;
    $('assinar-pat').innerHTML = `${icone('assinatura')} ${assPat ? 'Refazer sua assinatura' : 'Sua assinatura'}`;
    $('lista').innerHTML = itens.map((b, i) => `
      <li>
        <div>
          <strong>Nº ${esc(b.patrimonio)} · ${esc(b.descricao)}</strong>
          <small>${esc([b.localizacao || 'Sem setor', b.marca, b.modelo, b.serie && `série ${b.serie}`].filter(Boolean).join(' · '))}</small>
        </div>
        <button type="button" class="botao botao--sec botao--icone" data-tirar="${i}" aria-label="Tirar da lista">${icone('fechar')}</button>
      </li>`).join('');
  }

  // ── Bens (mesmo jeito da tela Transferir) ──
  async function conferir(final = false) {
    return mostrarNumero($('aviso'), await lerDados(), $('numero').value, { final, aoEscolher: (n) => adicionar(n) });
  }
  $('numero').addEventListener('input', () => conferir());
  const porNoCampo = (n) => { $('numero').value = n; $('numero').dispatchEvent(new Event('input')); };

  async function adicionar(numero, manter = false) {
    const n = String(numero || '').trim();
    if (!n) return false;
    porNoCampo(n);
    const { sit } = await conferir(true);
    if (!sit || sit.tipo === 'desincorporado') { navigator.vibrate?.([80, 60, 80]); return false; }
    const b = sit.bem;
    const fora = foraDoHospital(await lerDados(), b.patrimonio);
    if (fora) { navigator.vibrate?.([80, 60, 80]); toast(`Nº ${b.patrimonio} já está fora do hospital (${fora.retirada} · ${fora.empresa})`, 'erro'); return false; }
    if (itens.some((x) => chaveNum(x.patrimonio) === chaveNum(b.patrimonio))) { toast(`Nº ${b.patrimonio} já está na lista`, 'aviso'); return false; }
    itens.push(b);
    campo('bens').classList.remove('invalido');
    if (!manter) porNoCampo('');
    desenhar();
    toast(`${sit.comoAlt ? `Plaqueta antiga → nº ${b.patrimonio}: ` : ''}${b.descricao} adicionado`, 'ok');
    return true;
  }
  $('add').onclick = () => adicionar($('numero').value);
  $('numero').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('add').click(); } });
  $('ler').onclick = async () => {
    let n;
    try { n = await lerCodigo(`Bens da retirada (${itens.length})`); } catch (e) { return toast(e.message, 'erro'); }
    if (!n) return;
    if (lidoPorTexto()) toast(`Lido pelo número impresso: ${n}. Confira!`, 'aviso');
    await adicionar(n, true);
  };
  $('buscar').onclick = async () => {
    const b = await escolherBem((await lerDados()).bens, 'Adicionar bem à retirada');
    if (b) adicionar(b.patrimonio);
  };
  $('lista').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tirar]');
    if (b) { itens.splice(Number(b.dataset.tirar), 1); desenhar(); }
  });
  $('resp').addEventListener('input', () => campo('resp').classList.remove('invalido'));

  // ── Salvar ──
  $('form').onsubmit = async (e) => {
    e.preventDefault();
    const noCampo = $('numero').value.trim();
    if (noCampo) {
      const { sit } = await conferir(true);
      const jaNaLista = sit?.bem && itens.some((x) => chaveNum(x.patrimonio) === chaveNum(sit.bem.patrimonio));
      if (!jaNaLista && !(await adicionar(noCampo, true))) {
        campo('bens').scrollIntoView({ behavior: 'smooth', block: 'center' });
        return toast('Confira o nº no campo: ele não pode ser retirado', 'erro');
      }
    }
    const detalhe = $('detalhe').value.trim();
    const faltando = [['bens', !itens.length], ['empresa', !empresa], ['tipo', !tipo || (tipo === 'Outro' && !detalhe)], ['resp', !$('resp').value.trim()]]
      .filter(([, f]) => f).map(([id]) => id);
    el.querySelectorAll('.invalido').forEach((c) => c.classList.remove('invalido'));
    if (faltando.length) {
      faltando.forEach((id) => campo(id).classList.add('invalido'));
      campo(faltando[0]).scrollIntoView({ behavior: 'smooth', block: 'center' });
      return toast(faltando[0] === 'bens' ? 'Adicione pelo menos um bem' : faltando[0] === 'tipo' && tipo === 'Outro' ? 'Em "Outro", escreva o motivo nos detalhes' : 'Preencha os campos obrigatórios', 'erro');
    }
    const faltaAss = [!assinatura && 'de quem retira', !assPat && 'sua'].filter(Boolean);
    if (faltaAss.length && !confirm(`Sem assinatura ${faltaAss.join(' e ')} na tela. O termo sai com a linha em branco para assinar no papel. Continuar?`)) return;

    $('salvar').disabled = true;
    $('salvar').textContent = 'Gerando termo…';
    try {
      const codigo = await proximoCodigo(data.valor());
      const responsavel = { nome: $('resp').value.trim(), documento: $('doc').value.trim() };
      const bens = itens.map((b) => ({ patrimonio: b.patrimonio, descricao: b.descricao, marca: b.marca || '', modelo: b.modelo || '', serie: b.serie || '', localizacao: b.localizacao || '' }));
      const nomePat = $('resp-pat').value.trim();
      if (nomePat) await db.gravar('kv', nomePat, 'respPatrimonio');
      const pdf = await gerarTermo({ codigo, data: dataBR(data.valor()), tipo, detalhe, previsao: dataBR(previsao), empresa, responsavel, assinatura,
        patrimonio: { nome: nomePat, assinatura: assPat }, bens });
      if (pdf.semCabecalho) toast('Termo sem o cabeçalho: coloque a imagem "cabecalho" na pasta "Patrimônio - Retiradas" do Drive', 'aviso');
      const op = {
        codigo, empresa, motivo: detalhe ? `${tipo}: ${detalhe}` : tipo, previsao, responsavel, bens,
        fotos: anexos.novasFotos(), docs: [{ base64: pdf.base64, mime: pdf.mime, paginas: pdf.paginas, previa: pdf.previa }],
      };
      if (data.paraEnvio()) op.data = data.paraEnvio();
      await registrar('retirar', op);
      toast(`Retirada ${codigo} salva ✓ · envie em Pendências`, 'ok');
      await mostrarTermo(codigo, pdf.blob, true);
      location.hash = '#/retiradas';
    } catch (err) {
      toast('Não consegui gerar o termo: ' + err.message, 'erro');
    } finally {
      $('salvar').disabled = false;
      $('salvar').innerHTML = `${icone('documento')} Gerar termo e salvar`;
    }
  };

  desenhar();
  if (inicial) adicionar(inicial);
  recarregarDados();
}
