// Desincorporar: nº do bem + motivo + fotos e termo assinado. O bem sai da aba Bens e vai para Desincorporações,
// e o Apps Script junta tudo dele numa pasta do Drive ("Patrimônio - Desincorporados / 001733 - DESCRIÇÃO").
import { icone } from '../icones.js';
import { lerDados, situacaoNumero } from '../dados.js';
import { registrar, recarregarDados, estado } from '../sync.js';
import { esc, toast, botoesLimpar } from '../ui.js';
import { escolherBem } from '../componentes.js';
import { lerCodigo, lidoPorTexto } from '../leitor.js';
import { anexosHtml, ligarAnexos } from '../anexos.js';
import { campoDataHtml, ligarCampoData } from '../calendario.js';

export const titulo = 'Desincorporar';

export async function render(el) {
  const inicial = new URLSearchParams(location.hash.split('?')[1] || '').get('n') || '';
  el.innerHTML = `
    <h2>Desincorporar</h2>
    <p class="sub">Digite o nº, leia a plaqueta ou busque pelo nome. O bem sai da aba Bens e fica em Desincorporações, com a pasta dele no Drive. <span class="obrig">*</span> obrigatório</p>

    <form id="form" class="cartao" novalidate autocomplete="off">
      ${campoDataHtml('data')}
      <div class="campo" data-campo="patrimonio">
        <label for="patrimonio">Nº de Patrimônio <span class="obrig">*</span></label>
        <div class="com-botao">
          <input class="entrada entrada--grande" id="patrimonio" inputmode="numeric" enterkeyhint="next">
          <button type="button" class="botao botao--sec botao--icone" data-buscar aria-label="Buscar pelo nome">${icone('busca')}</button>
          <button type="button" class="botao botao--sec botao--icone" data-ler aria-label="Ler código de barras">${icone('codigo')}</button>
        </div>
        <div id="aviso" class="aviso-campo" hidden></div>
        <div id="achado" class="bem-achado" hidden></div>
      </div>
      <div class="campo" data-campo="motivo">
        <label for="motivo">Motivo <span class="obrig">*</span></label>
        <textarea class="entrada" id="motivo" rows="3" placeholder="Ex.: quebrado sem conserto, enviado para descarte"></textarea>
      </div>

      ${anexosHtml({ fotos: 'Fotos da baixa', docs: 'Termo de desincorporação', dicaDocs: 'assinado pelo responsável', botao: 'Escanear termo' })}

      <button class="botao botao--bloco botao--perigo botao--grande" type="submit" id="salvar">${icone('baixa')} Desincorporar</button>
    </form>
  `;

  const $ = (id) => el.querySelector('#' + id);
  botoesLimpar(el, icone);
  const data = ligarCampoData($('data'));
  const anexos = ligarAnexos(el, { nomeDoc: 'Termo' });
  const campo = (id) => el.querySelector(`[data-campo="${id}"]`);
  const valor = (id) => $(id).value.trim();
  let alvo = null; // { tipo, bem } da situação do nº digitado

  /** Mostra o que é o nº digitado: bem ativo (cartão), já desincorporado (erro) ou não encontrado. `final` = mostra "não encontrado" mesmo com nº curto. */
  async function conferir(final = false) {
    const n = valor('patrimonio');
    const aviso = $('aviso'), achado = $('achado');
    alvo = n ? situacaoNumero(await lerDados(), n) : null;
    aviso.hidden = true; achado.hidden = true;
    if (!n) return;
    if (alvo?.tipo === 'desincorporado') {
      const b = alvo.bem || alvo.registro;
      const quando = alvo.registro?.data || b.desincorporadoEm || b.atualizadoEm?.slice(0, 10) || '';
      aviso.className = 'aviso-campo aviso-campo--erro';
      aviso.innerHTML = `${icone('alerta')}<span>Já foi desincorporado${quando ? ` em ${esc(quando)}` : ''}: <b>${esc(b.descricao || '')}</b>${b.motivo ? ` · ${esc(b.motivo)}` : ''}</span>`;
      aviso.hidden = false;
      return;
    }
    if (alvo?.bem) {
      const b = alvo.bem;
      achado.innerHTML = `
        ${alvo.comoAlt ? `<small>Nº alternativo do bem nº <b>${esc(b.patrimonio)}</b></small>` : ''}
        <strong>${esc(b.descricao)}</strong>
        <span>${icone('local')} ${esc(b.localizacao || 'Sem setor')}</span>
        <small>${esc([b.grupo, b.subgrupo, b.marca, b.modelo].filter(Boolean).join(' · '))}</small>`;
      achado.hidden = false;
      return;
    }
    // Não achou: só avisa quando o nº parece completo (6 dígitos), para não piscar enquanto digita
    if (!final && n.replace(/\D/g, '').length < 6) return;
    aviso.className = 'aviso-campo aviso-campo--erro';
    aviso.innerHTML = `${icone('alerta')}<span>Nº ${esc(n)} não encontrado na planilha. Toque na lupa para buscar pelo nome.</span>`;
    aviso.hidden = false;
  }

  $('patrimonio').addEventListener('input', () => { campo('patrimonio').classList.remove('invalido'); conferir(); });
  $('motivo').addEventListener('input', () => campo('motivo').classList.remove('invalido'));
  $('patrimonio').addEventListener('blur', () => conferir(true));
  // Lupa: busca o bem pelo nome (ou setor, marca, modelo)
  el.querySelector('[data-buscar]').onclick = async () => {
    const b = await escolherBem((await lerDados()).bens, 'Qual bem desincorporar?');
    if (!b) return;
    $('patrimonio').value = b.patrimonio;
    $('patrimonio').dispatchEvent(new Event('input'));
  };
  el.querySelector('[data-ler]').onclick = async () => {
    try {
      const n = await lerCodigo('Nº do bem a desincorporar');
      if (!n) return;
      $('patrimonio').value = n;
      $('patrimonio').dispatchEvent(new Event('input'));
      toast(lidoPorTexto() ? `Lido pelo número impresso: ${n}. Confira!` : `Lido: ${n}`, 'ok');
    } catch (e) { toast(e.message, 'erro'); }
  };

  $('form').onsubmit = async (e) => {
    e.preventDefault();
    await conferir(true);
    const faltando = [['patrimonio', !valor('patrimonio')], ['motivo', !valor('motivo')]]
      .filter(([, falta]) => falta).map(([id]) => id);
    el.querySelectorAll('.invalido').forEach((c) => c.classList.remove('invalido'));
    if (faltando.length) {
      faltando.forEach((id) => campo(id).classList.add('invalido'));
      campo(faltando[0]).scrollIntoView({ behavior: 'smooth', block: 'center' });
      return toast('Preencha os campos obrigatórios', 'erro');
    }
    if (alvo?.tipo === 'desincorporado') {
      $('patrimonio').scrollIntoView({ behavior: 'smooth', block: 'center' });
      return toast('Esse bem já foi desincorporado', 'erro');
    }
    const bem = alvo?.bem;
    if (!bem) {
      $('patrimonio').scrollIntoView({ behavior: 'smooth', block: 'center' });
      return toast('Esse nº não está na planilha', 'erro');
    }
    const { patrimonio, descricao } = bem; // leu a plaqueta antiga → usa o nº do bem
    const semTermo = !anexos.qtdDocs ? '\n\nAtenção: nenhum termo foi escaneado.' : '';
    if (!confirm(`Desincorporar o nº ${patrimonio} – ${descricao}?\nEle sai da aba Bens e não pode mais ser alterado nem transferido.${semTermo}`)) return;

    $('salvar').disabled = true;
    const op = { patrimonio, descricao, motivo: valor('motivo') };
    const fotos = anexos.novasFotos(), docs = anexos.novosDocs();
    if (fotos.length) op.fotos = fotos;
    if (docs.length) op.docs = docs;
    if (data.paraEnvio()) op.data = data.paraEnvio();
    await registrar('desincorporar', op);

    // Limpa para o próximo (a data escolhida continua)
    $('form').reset();
    anexos.limpar();
    await conferir();
    $('salvar').disabled = false;
    const { pendentes } = await estado();
    toast(`Nº ${patrimonio} desincorporado ✓ · ${pendentes} aguardando envio em Pendências`, 'ok');
  };

  if (inicial) { $('patrimonio').value = inicial; $('patrimonio').dispatchEvent(new Event('input')); }
  // Traz a planilha atualizada e confere de novo o nº
  recarregarDados().then((ok) => ok && valor('patrimonio') && conferir());
}
