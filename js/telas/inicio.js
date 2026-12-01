import { icone } from '../icones.js';
import { configurado } from '../config.js';
import { db } from '../db.js';
import { lerDados, diasAtraso } from '../dados.js';
import { ehHoje } from '../ui.js';

export const titulo = 'Patrimônio';

const acao = (rota, ico, cor, nome, desc) => `
  <a class="acao" href="#/${rota}" style="--c: var(${cor})">
    <span class="acao__ico">${icone(ico)}</span>
    <span class="acao__txt"><strong>${nome}</strong><small>${desc}</small></span>
    ${icone('seta')}
  </a>`;

export async function render(el) {
  const hoje = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
  const doDia = (await db.todos('historico')).filter((h) => ehHoje(h.quando));
  const conta = (a) => doDia.filter((h) => h.action === a).length;
  const d = await lerDados();
  const fora = d.retiradas.filter((r) => r.status === 'FORA');
  const atrasados = fora.filter((r) => diasAtraso(r) > 0).length;

  el.innerHTML = `
    ${configurado() ? '' : `
      <div class="aviso">${icone('ferramenta')}
        <div>A conexão com a planilha ainda não foi configurada. <a href="#/ajustes">Configurar agora</a></div>
      </div>`}

    ${atrasados ? `<a class="aviso aviso--erro" href="#/retiradas">${icone('alerta')}<div><b>${atrasados} bem(ns) com retorno atrasado.</b> Toque para ver as retiradas.</div></a>` : ''}

    <h2>Olá!</h2>
    <p class="sub">${hoje.charAt(0).toUpperCase() + hoje.slice(1)}</p>

    <div class="acoes">
      ${acao('incorporar', 'mais', '--cor-incorporar', 'Incorporar', 'Cadastrar um bem novo')}
      ${acao('pesquisa', 'editar', '--cor-alterar', 'Alterar', 'Buscar um bem e mudar os dados')}
      ${acao('transferir', 'transferir', '--cor-transferir', 'Transferir', 'Mudar um ou vários bens de setor')}
      ${acao('desincorporar', 'baixa', '--cor-desincorporar', 'Desincorporar', 'Baixa do bem, com motivo e termo')}
      ${acao('retiradas', 'retirada', '--cor-retirada', 'Retiradas', fora.length ? `${fora.length} fora do hospital${atrasados ? ` · ${atrasados} atrasado(s)` : ''}` : 'Conserto, manutenção, calibração')}
    </div>

    <p class="secao">Cadastros</p>
    <div class="atalhos">
      <a href="#/cadastros?aba=grupos">${icone('camadas')}<span>Grupos</span><small>${d.grupos.length}</small></a>
      <a href="#/cadastros?aba=subgrupos">${icone('lista')}<span>Subgrupos</span><small>${d.subgrupos.length}</small></a>
      <a href="#/cadastros?aba=locais">${icone('local')}<span>Locais</span><small>${d.locais.length}</small></a>
    </div>

    <p class="secao">Hoje, neste celular</p>
    <div class="resumo resumo--4">
      <div class="cartao"><b>${conta('incorporar')}</b><span>Incorporados</span></div>
      <div class="cartao"><b>${conta('alterar')}</b><span>Alterados</span></div>
      <div class="cartao"><b>${conta('transferir')}</b><span>Transferidos</span></div>
      <div class="cartao"><b>${conta('desincorporar')}</b><span>Desincorp.</span></div>
    </div>

    <p class="secao">Total na planilha</p>
    <div class="resumo" id="totais">${totais(d)}</div>
  `;

  // Atualiza os totais quando o app recarrega os dados da planilha
  const caixa = el.querySelector('#totais');
  const recarregar = async () => {
    if (!caixa.isConnected) return window.removeEventListener('sync', recarregar);
    caixa.innerHTML = totais(await lerDados());
  };
  window.addEventListener('sync', recarregar);
}

function totais(d) {
  const ativos = d.bens.filter((b) => b.status !== 'DESINCORPORADO').length;
  const desinc = (d.desincorporados || []).length;
  return `
    <div class="cartao"><b>${ativos}</b><span>Bens ativos</span></div>
    <div class="cartao"><b>${desinc}</b><span>Desincorp.</span></div>
    <div class="cartao"><b>${ativos + desinc}</b><span>Total</span></div>`;
}
