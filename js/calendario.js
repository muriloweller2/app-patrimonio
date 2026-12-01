// Campo de data com calendário em janela. Começa no dia de hoje; permite escolher dias anteriores (nunca futuros).
// Na planilha: data de hoje = grava a hora; data anterior = hora em branco (o Apps Script decide pelo campo `data`).
import { icone } from './icones.js';
import { abrirFolha, topo } from './componentes.js';

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const SEMANA = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

const dois = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${dois(d.getMonth() + 1)}-${dois(d.getDate())}`;
const deIso = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };

/** Hoje no fuso do celular, "aaaa-mm-dd". */
export const hojeISO = () => iso(new Date());

/** "2026-11-27" → "27/11/2026" */
export const dataBR = (s) => (s ? s.split('-').reverse().join('/') : '');

/** Calendário em janela. Resolve com "aaaa-mm-dd" ou null (fechou sem escolher). futuro = só hoje em diante (previsão de retorno). */
export function escolherData(atual = hojeISO(), { futuro = false, titulo = 'Escolher data' } = {}) {
  return new Promise((resolve) => {
    const hoje = hojeISO();
    let mes = deIso(atual); mes.setDate(1);
    let resultado = null;
    const dlg = abrirFolha(`${topo(titulo)}
      <div class="cal">
        <div class="cal__nav">
          <button type="button" class="botao botao--sec botao--icone" data-mes="-1" aria-label="Mês anterior"><span class="cal__volta">${icone('seta')}</span></button>
          <strong data-titulo></strong>
          <button type="button" class="botao botao--sec botao--icone" data-mes="1" aria-label="Próximo mês">${icone('seta')}</button>
        </div>
        <div class="cal__semana">${SEMANA.map((d) => `<span>${d}</span>`).join('')}</div>
        <div class="cal__dias" data-dias></div>
      </div>
      <button type="button" class="botao botao--sec botao--bloco" data-hoje>Hoje</button>`, 'folha--cal');

    function desenhar() {
      dlg.querySelector('[data-titulo]').textContent = `${MESES[mes.getMonth()]} ${mes.getFullYear()}`;
      const ini = new Date(mes); ini.setDate(1 - mes.getDay()); // começa no domingo da 1ª semana
      const casas = [];
      for (let i = 0; i < 42; i++) {
        const d = new Date(ini); d.setDate(ini.getDate() + i);
        const s = iso(d);
        const fora = d.getMonth() !== mes.getMonth();
        if (fora && i >= 35) break; // não mostra uma 6ª linha só com o mês seguinte
        casas.push(`<button type="button" data-d="${s}" class="${[fora && 'fora', s === hoje && 'hoje', s === atual && 'marcado'].filter(Boolean).join(' ')}"
          ${(futuro ? s < hoje : s > hoje) ? 'disabled' : ''}>${d.getDate()}</button>`);
      }
      dlg.querySelector('[data-dias]').innerHTML = casas.join('');
      // Não deixa avançar para meses futuros
      if (futuro) dlg.querySelector('[data-mes="-1"]').disabled = iso(new Date(mes.getFullYear(), mes.getMonth(), 0)) < hoje;
      else dlg.querySelector('[data-mes="1"]').disabled = iso(new Date(mes.getFullYear(), mes.getMonth() + 1, 1)) > hoje;
    }

    dlg.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.mes) { mes = new Date(mes.getFullYear(), mes.getMonth() + Number(b.dataset.mes), 1); desenhar(); }
      else if (b.dataset.d) { resultado = b.dataset.d; dlg.close(); }
      else if (b.hasAttribute('data-hoje')) { resultado = hoje; dlg.close(); }
    });
    dlg.addEventListener('close', () => { dlg.remove(); resolve(resultado); });
    desenhar();
    dlg.showModal();
  });
}

/** HTML do campo "Data" (botão que abre o calendário). */
export const campoDataHtml = (id = 'data') => `
  <div class="campo">
    <label for="${id}">Data</label>
    <button type="button" class="entrada seletor campo-data" id="${id}">
      <span class="seletor__valor"></span><span class="campo-data__ico">${icone('calendario')}</span>
    </button>
  </div>`;

/**
 * Liga o botão do campo de data. Devolve { valor(): 'aaaa-mm-dd', paraEnvio(): data só se não for hoje, voltarHoje() }.
 */
export function ligarCampoData(botao) {
  let valor = hojeISO();
  const mostrar = () => {
    const d = deIso(valor);
    const ehHoje = valor === hojeISO();
    botao.querySelector('.seletor__valor').textContent = ehHoje ? `Hoje, ${dataBR(valor)}` : `${DIAS[d.getDay()]}, ${dataBR(valor)}`;
    botao.classList.toggle('campo-data--passada', !ehHoje); // destaca: não esquecer que não é hoje
  };
  botao.onclick = async () => {
    const d = await escolherData(valor);
    if (d) { valor = d; mostrar(); }
  };
  mostrar();
  return {
    valor: () => valor,
    paraEnvio: () => (valor === hojeISO() ? undefined : valor),
    definir: (v) => { valor = v || hojeISO(); mostrar(); },
  };
}
