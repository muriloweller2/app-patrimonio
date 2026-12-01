import { icone } from '../icones.js';
import { lerConfig, salvarConfig, tipoConexao } from '../config.js';
import { chamar } from '../api.js';
import { recarregarDados } from '../sync.js';
import { esc, toast, botoesLimpar } from '../ui.js';
import { lerConfigTermo, salvarConfigTermo, gerarTermo } from '../termo.js';
import { coletarAssinatura } from '../assinatura.js';
import { mostrarTermo } from './retiradas.js';

export const titulo = 'Ajustes';
export const VERSAO_APP = 'v43 (01/12)'; // subir junto com o CACHE do sw.js

export function render(el) {
  const cfg = lerConfig();

  el.innerHTML = `
    <h2>Ajustes</h2>
    <p class="sub">Conexão com a planilha. Fica salva só neste celular.</p>

    <form class="cartao" id="form-cfg" autocomplete="off">
      <div class="campo">
        <label for="url">URL do Web App</label>
        <input class="entrada" id="url" type="url" inputmode="url" placeholder="https://script.google.com/macros/s/.../exec" value="${esc(cfg.url)}" required>
        <small>Apps Script → Implantar → URL que termina em /exec</small>
      </div>

      <div class="campo">
        <label for="token">Token</label>
        <div class="com-botao">
          <input class="entrada" id="token" type="password" value="${esc(cfg.token)}" required>
          <button class="botao botao--sec botao--icone" type="button" id="ver" aria-label="Mostrar token">${icone('olho')}</button>
        </div>
        <small>Planilha → menu Patrimônio → Mostrar token do app</small>
      </div>

      <div class="linha-botoes">
        <button class="botao botao--sec" type="button" id="testar">Testar</button>
        <button class="botao" type="submit">Salvar</button>
      </div>
      <div id="resultado" aria-live="polite"></div>
    </form>

    <div class="cartao">
      <div class="campo">
        <span class="rotulo">Enviar usando dados móveis?</span>
        <div class="segmentado" role="radiogroup">
          <label><input type="radio" name="dados" value="sim" ${cfg.dadosMoveis !== false ? 'checked' : ''}><span>Sim</span></label>
          <label><input type="radio" name="dados" value="nao" ${cfg.dadosMoveis === false ? 'checked' : ''}><span>Só no Wi-Fi</span></label>
        </div>
        <small>${{ wifi: 'Agora: conectado no Wi-Fi.', movel: 'Agora: usando dados móveis.', desconhecida: 'Este celular não informa se é Wi-Fi ou dados móveis; nesse caso o app sempre envia.' }[tipoConexao()]}
        O envio dos bens é sempre pelo botão Enviar em Pendências (grupos, subgrupos, localizações e situações vão sozinhos). Com "Só no Wi-Fi", o app pede confirmação antes de enviar pelos dados móveis e não baixa a planilha sozinho fora do Wi-Fi.</small>
      </div>
    </div>
    <div class="cartao" id="termo">
      <p class="secao" style="margin-top:0">Termo de retirada</p>
      <div class="campo">
        <span class="rotulo">Cabeçalho (logos, endereço, CNPJ) <small class="dica">imagem</small></span>
        <div class="termo-cab" id="cab-previa" hidden><img alt="Cabeçalho do termo"></div>
        <div class="linha-botoes">
          <button type="button" class="botao botao--sec" id="cab-escolher">${icone('imagem')} Escolher imagem</button>
          <button type="button" class="botao botao--sec" id="cab-tirar" hidden>${icone('lixeira')} Remover</button>
        </div>
      </div>
      <div class="campo">
        <label for="inst">Nome da instituição <small class="dica">vai no texto do termo</small></label>
        <input class="entrada" id="inst" placeholder="Ex.: Irmandade Santa Casa de …">
      </div>
      <div class="campo">
        <label for="resp-pat">Seu nome <small class="dica">responsável pelo patrimônio</small></label>
        <input class="entrada" id="resp-pat" autocapitalize="words">
      </div>
      <div class="campo">
        <span class="rotulo">Sua assinatura <small class="dica">opcional · entra em todo termo</small></span>
        <div class="assinatura-previa" id="ass-previa" hidden><img alt="Sua assinatura"></div>
        <div class="linha-botoes">
          <button type="button" class="botao botao--sec" id="ass-fazer">${icone('assinatura')} Assinar</button>
          <button type="button" class="botao botao--sec" id="ass-tirar" hidden>${icone('lixeira')} Apagar</button>
        </div>
      </div>
      <button type="button" class="botao botao--sec botao--bloco" id="exemplo">${icone('documento')} Ver termo de exemplo</button>
      <small>Fica salvo só neste celular.</small>
    </div>
    <p class="sub" style="text-align:center">Versão do app: ${VERSAO_APP}</p>
  `;

  const $ = (id) => el.querySelector('#' + id);
  botoesLimpar(el, icone);
  const lerCampos = () => ({ url: $('url').value.trim(), token: $('token').value.trim() });

  el.querySelectorAll('input[name="dados"]').forEach((r) => (r.onchange = () => {
    salvarConfig({ ...lerConfig(), dadosMoveis: r.value === 'sim' });
    toast(r.value === 'sim' ? 'Pode usar os dados móveis' : 'Só no Wi-Fi (pede confirmação nos dados móveis)', 'ok');
    recarregarDados();
  }));

  ligarTermo($);

  $('ver').onclick = () => {
    const t = $('token');
    t.type = t.type === 'password' ? 'text' : 'password';
  };

  $('form-cfg').onsubmit = (e) => {
    e.preventDefault();
    const novo = lerCampos();
    if (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(novo.url)) {
      toast('A URL deve começar com https://script.google.com e terminar em /exec', 'erro');
      return;
    }
    if (!salvarConfig({ ...lerConfig(), ...novo })) return toast('Não foi possível salvar neste navegador', 'erro');
    toast('Salvo!', 'ok');
    recarregarDados(); // baixa grupos, subgrupos, localizações e bens da planilha
  };

  $('testar').onclick = async () => {
    const btn = $('testar');
    const res = $('resultado');
    btn.disabled = true;
    btn.textContent = 'Testando…';
    res.className = '';
    res.textContent = '';
    try {
      const campos = lerCampos();
      const r = await chamar('ping', {}, campos);
      // Conectou: já salva, para os envios usarem a mesma URL/token que foi testada
      if (r.ok) { salvarConfig({ ...lerConfig(), ...campos }); recarregarDados(); }
      res.className = 'resultado ' + (r.ok ? 'ok' : 'erro');
      res.textContent = r.ok ? `Conectado à planilha "${r.planilha}". ` + (r.versao ? `Script atualizado (${r.versao}). Salvo.` : "⚠ Script ANTIGO: atualize o Apps Script (Nova versão).") : `Erro: ${r.erro}`;
    } catch (err) {
      res.className = 'resultado erro';
      res.textContent = err.message;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Testar';
    }
  };
}

/** Ajustes do termo de retirada: cabeçalho, instituição, seu nome e sua assinatura (salvos no celular). */
async function ligarTermo($) {
  let cfg = await lerConfigTermo();
  const salvar = async (mudanca, msg) => { cfg = { ...cfg, ...mudanca }; await salvarConfigTermo(cfg); mostrar(); if (msg) toast(msg, 'ok'); };
  function mostrar() {
    $('cab-previa').hidden = !cfg.cabecalho; $('cab-tirar').hidden = !cfg.cabecalho;
    if (cfg.cabecalho) $('cab-previa').querySelector('img').src = cfg.cabecalho;
    $('ass-previa').hidden = !cfg.assinatura; $('ass-tirar').hidden = !cfg.assinatura;
    if (cfg.assinatura) $('ass-previa').querySelector('img').src = cfg.assinatura;
    $('ass-fazer').innerHTML = `${icone('assinatura')} ${cfg.assinatura ? 'Refazer' : 'Assinar'}`;
  }
  $('inst').value = cfg.instituicao || '';
  $('resp-pat').value = cfg.responsavel || '';
  $('inst').onchange = () => salvar({ instituicao: $('inst').value.trim() }, 'Salvo');
  $('resp-pat').onchange = () => salvar({ responsavel: $('resp-pat').value.trim() }, 'Salvo');

  $('cab-escolher').onclick = () => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*';
    inp.onchange = async () => {
      const arq = inp.files[0];
      if (!arq) return;
      // Guarda numa largura boa para impressão (até 1600 px), em JPEG
      const img = await createImageBitmap(arq);
      const k = Math.min(1, 1600 / img.width);
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      salvar({ cabecalho: c.toDataURL('image/jpeg', 0.9) }, 'Cabeçalho salvo');
    };
    inp.click();
  };
  $('cab-tirar').onclick = () => confirm('Remover o cabeçalho do termo?') && salvar({ cabecalho: '' }, 'Removido');
  $('ass-fazer').onclick = async () => {
    const png = await coletarAssinatura('Sua assinatura', $('resp-pat').value.trim());
    if (png) salvar({ assinatura: png }, 'Assinatura salva');
  };
  $('ass-tirar').onclick = () => confirm('Apagar sua assinatura?') && salvar({ assinatura: '' }, 'Apagada');
  $('exemplo').onclick = async () => {
    const pdf = await gerarTermo({
      codigo: 'RET-EXEMPLO', data: new Date().toLocaleDateString('pt-BR'), tipo: 'Conserto', detalhe: 'não liga',
      previsao: '', empresa: { nome: 'Empresa de Exemplo Ltda', cnpj: '00.000.000/0001-00', telefone: '(00) 0000-0000' },
      responsavel: { nome: 'Nome do técnico', documento: '00.000.000-0' }, assinatura: null,
      bens: [{ descricao: 'TELEVISÃO LED', marca: 'PHILCO', modelo: '', serie: '', localizacao: 'UTI', patrimonio: '003833' }],
    });
    mostrarTermo('RET-EXEMPLO', pdf.blob);
  };
  mostrar();
}
