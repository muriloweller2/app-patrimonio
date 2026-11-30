// Transferir: escolhe o setor de destino, motivo e data, e vai adicionando os bens (digitando ou lendo a plaqueta).
// Cada bem vira uma linha na aba Transferências e muda de Localização na aba Bens.
import { icone } from '../icones.js';
import { db } from '../db.js';
import { lerDados, chaveNum } from '../dados.js';
import { mostrarNumero } from '../numero.js';
import { registrar, recarregarDados, estado } from '../sync.js';
import { locais } from '../cadastros.js';
import { esc, normalizar, toast, botaoX, botoesLimpar } from '../ui.js';
import { escolherBem } from '../componentes.js';
import { lerCodigo, lidoPorTexto } from '../leitor.js';
import { campoDataHtml, ligarCampoData } from '../calendario.js';

export const titulo = 'Transferir';

export async function render(el) {
  const inicial = new URLSearchParams(location.hash.split('?')[1] || '').get('n') || '';
  el.innerHTML = `
    <h2>Transferir</h2>
    <p class="sub">Adicione os bens, escolha o setor de destino e o motivo, na ordem que quiser. <span class="obrig">*</span> obrigatório</p>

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
      <div class="campo" data-campo="destino">
        <label for="destino">Setor de destino <span class="obrig">*</span></label>
        <button type="button" class="entrada seletor" id="destino">
          <span class="seletor__valor" data-vazio="Escolher setor"></span>${icone('busca')}
        </button>
      </div>
      <div class="campo" data-campo="motivo">
        <label for="motivo">Motivo <span class="obrig">*</span></label>
        <textarea class="entrada" id="motivo" rows="2" placeholder="Ex.: remanejamento, reforma do setor"></textarea>
      </div>
      <button class="botao botao--bloco botao--alterar botao--grande" type="submit" id="salvar"></button>
    </form>
  `;

  const $ = (id) => el.querySelector('#' + id);
  const campo = (id) => el.querySelector(`[data-campo="${id}"]`);
  const data = ligarCampoData($('data'));
  botoesLimpar(el, icone); // "x" para apagar o nº e o motivo
  let destino = null;
  const itens = []; // bens adicionados

  const xDestino = botaoX($('destino'), icone, 'limpavel--seletor');
  xDestino.onclick = () => { destino = null; desenhar(); };
  $('destino').onclick = async () => {
    const l = await locais.escolher();
    if (!l) return;
    destino = l.nome;
    campo('destino').classList.remove('invalido');
    desenhar();
  };
  $('motivo').addEventListener('input', () => campo('motivo').classList.remove('invalido'));

  const mesmoSetor = (b) => destino && normalizar(b.localizacao) === normalizar(destino);

  function desenhar() {
    const v = $('destino').querySelector('.seletor__valor');
    v.textContent = destino || '';
    $('destino').classList.toggle('seletor--vazio', !destino);
    xDestino.hidden = !destino;
    $('lista').innerHTML = itens.map((b, i) => `
      <li class="${mesmoSetor(b) ? 'transf--igual' : ''}">
        <div>
          <strong>Nº ${esc(b.patrimonio)} · ${esc(b.descricao)}</strong>
          <small>${esc(b.localizacao || 'Sem setor')} → ${destino ? esc(destino) : '?'}${mesmoSetor(b) ? ' · já está neste setor' : ''}</small>
        </div>
        <button type="button" class="botao botao--sec botao--icone" data-tirar="${i}" aria-label="Tirar da lista">${icone('fechar')}</button>
      </li>`).join('');
    const n = itens.length;
    $('salvar').innerHTML = `${icone('transferir')} ${n ? `Transferir ${n} bem${n > 1 ? 'ns' : ''}` : 'Transferir'}`;
  }

  /** Mostra na caixa abaixo do campo o que é o nº (inteiro ou últimos 4+ dígitos). */
  async function conferir(final = false) {
    return mostrarNumero($('aviso'), await lerDados(), $('numero').value, { final, aoEscolher: (n) => adicionar(n) });
  }
  $('numero').addEventListener('input', () => conferir());

  /** Põe o nº no campo (mostra o "x" e o aviso). */
  function porNoCampo(n) {
    $('numero').value = n;
    $('numero').dispatchEvent(new Event('input'));
  }

  /**
   * Confere o nº e põe na lista. Se não der (desincorporado, não existe, vários com o mesmo final), o aviso fica na tela.
   * manter = deixa o nº no campo depois de adicionar (leitura da plaqueta: mostra o que a câmera viu).
   */
  async function adicionar(numero, manter = false) {
    const n = String(numero || '').trim();
    if (!n) return false;
    porNoCampo(n);
    const { sit } = await conferir(true);
    if (!sit || sit.tipo === 'desincorporado') { navigator.vibrate?.([80, 60, 80]); return false; }
    const b = sit.bem;
    if (itens.some((x) => chaveNum(x.patrimonio) === chaveNum(b.patrimonio))) { toast(`Nº ${b.patrimonio} já está na lista`, 'aviso'); return false; }
    itens.push(b);
    campo('bens').classList.remove('invalido');
    if (!manter) porNoCampo(''); // leitura: o nº e o cartão do bem continuam na tela
    desenhar();
    toast(`${sit.comoAlt ? `Plaqueta antiga → nº ${b.patrimonio}: ` : ''}${b.descricao} adicionado`, mesmoSetor(b) ? 'aviso' : 'ok');
    return true;
  }

  $('add').onclick = async () => { await adicionar($('numero').value); };
  $('numero').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('add').click(); } });
  // Câmera: uma leitura por toque. Se o bem não puder entrar, a câmera NÃO reabre: o aviso fica na tela e é preciso tocar de novo.
  $('ler').onclick = async () => {
    let n;
    try { n = await lerCodigo(`Bens para transferir (${itens.length})`); } catch (e) { return toast(e.message, 'erro'); }
    if (!n) return;
    if (lidoPorTexto()) toast(`Lido pelo número impresso: ${n}. Confira!`, 'aviso');
    await adicionar(n, true);
  };
  // Lupa: busca pelo nome
  $('buscar').onclick = async () => {
    const b = await escolherBem((await lerDados()).bens, 'Adicionar bem à transferência');
    if (b) adicionar(b.patrimonio);
  };
  $('lista').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tirar]');
    if (b) { itens.splice(Number(b.dataset.tirar), 1); desenhar(); }
  });

  $('form').onsubmit = async (e) => {
    e.preventDefault();
    // Nº digitado/lido que ainda não entrou na lista (não tocou no +): entra agora
    const noCampo = $('numero').value.trim();
    if (noCampo) {
      const { sit } = await conferir(true);
      const jaNaLista = sit?.bem && itens.some((x) => chaveNum(x.patrimonio) === chaveNum(sit.bem.patrimonio));
      if (!jaNaLista && !(await adicionar(noCampo, true))) {
        campo('bens').scrollIntoView({ behavior: 'smooth', block: 'center' });
        return toast('Confira o nº no campo: ele não pode ser transferido', 'erro');
      }
    }
    const faltando = [['destino', !destino], ['motivo', !$('motivo').value.trim()], ['bens', !itens.length]]
      .filter(([, f]) => f).map(([id]) => id);
    el.querySelectorAll('.invalido').forEach((c) => c.classList.remove('invalido'));
    if (faltando.length) {
      faltando.forEach((id) => campo(id).classList.add('invalido'));
      campo(faltando[0]).scrollIntoView({ behavior: 'smooth', block: 'center' });
      return toast(faltando[0] === 'bens' ? 'Adicione pelo menos um bem' : 'Preencha os campos obrigatórios', 'erro');
    }
    const iguais = itens.filter(mesmoSetor);
    if (iguais.length) return toast(`Já ${iguais.length > 1 ? 'estão' : 'está'} em ${destino}: ${iguais.map((b) => b.patrimonio).join(', ')}. Tire da lista.`, 'erro');

    $('salvar').disabled = true;
    const motivo = $('motivo').value.trim();
    for (const b of itens) {
      const op = { patrimonio: b.patrimonio, descricao: b.descricao, destino, motivo };
      if (data.paraEnvio()) op.data = data.paraEnvio();
      await registrar('transferir', op);
    }
    await db.gravar('kv', destino, 'ultimaLocalizacao');
    const qtd = itens.length;
    itens.length = 0; // destino, motivo e data continuam (vários bens do mesmo remanejamento)
    porNoCampo('');
    desenhar();
    $('salvar').disabled = false;
    const { pendentes } = await estado();
    toast(`${qtd} bem(ns) transferido(s) para ${destino} ✓ · ${pendentes} aguardando envio`, 'ok');
  };

  desenhar();
  if (inicial) adicionar(inicial);
  recarregarDados();
}
