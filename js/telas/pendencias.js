import { icone } from '../icones.js';
import { db } from '../db.js';
import { enviar, descartar, tentarDeNovo, tentarTodos, estado } from '../sync.js';
import { chaveNum } from '../dados.js';
import { esc, toast } from '../ui.js';
import { configurado, usaDadosMoveis, tipoConexao } from '../config.js';

export const titulo = 'Envios pendentes';

const NOMES = {
  incorporar: 'Incorporação', alterar: 'Alteração', desincorporar: 'Desincorporação', transferir: 'Transferência',
  salvarGrupo: 'Grupo', excluirGrupo: 'Excluir grupo', salvarSubgrupo: 'Subgrupo', excluirSubgrupo: 'Excluir subgrupo',
  salvarLocal: 'Localização', excluirLocal: 'Excluir localização', salvarSituacao: 'Situação', excluirSituacao: 'Excluir situação',
};

const resumo = (op) => {
  if (op.bem) return `Nº ${op.bem.patrimonio} · ${op.bem.descricao || ''}`;
  if (op.destino) return `Nº ${op.patrimonio} · ${op.descricao || ''} → ${op.destino}`;
  if (op.patrimonio) return `Nº ${op.patrimonio} · ${op.descricao || ''}`;
  return [op.grupo, op.nome].filter(Boolean).join(' › ');
};

const numDe = (op) => chaveNum(op.bem?.patrimonio || op.patrimonio || '');
const hora = (iso) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const diaDe = (iso) => { const d = new Date(iso); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); };

/** "Hoje · 30/11/2026", "Ontem · 29/11/2026", "Sexta-feira · 27/11/2026 (há 3 dias)" */
function tituloDia(dia) {
  const dias = Math.round((diaDe(new Date().toISOString()) - dia) / 86400000);
  const data = dia.toLocaleDateString('pt-BR');
  if (dias === 0) return `Hoje · ${data}`;
  if (dias === 1) return `Ontem · ${data}`;
  const semana = dia.toLocaleDateString('pt-BR', { weekday: 'long' });
  return `${semana[0].toUpperCase() + semana.slice(1)} · ${data} (há ${dias} dias)`;
}

/** "2026-11-28" → "28/11/2026" */
const dataBr = (iso) => iso.split('-').reverse().join('/');

export async function render(el) {
  const fila = (await db.todos('fila')).sort((a, b) => a.criado - b.criado);
  const st = await estado();

  // Seções por dia em que foi feito no celular (mais antigo primeiro = o que ficou esquecido aparece em cima)
  const dias = [];
  fila.forEach((op) => {
    const t = diaDe(op.quando).getTime();
    let d = dias.find((x) => x.t === t);
    if (!d) dias.push((d = { t, ops: [] }));
    d.ops.push(op);
  });
  const hoje = diaDe(new Date().toISOString()).getTime();

  el.innerHTML = `
    <h2>Envios pendentes</h2>
    <p class="sub">${fila.length ? `${fila.length} item(ns) ainda não chegaram na planilha. Toque em Cancelar para desfazer um item: ele não vai mais para a planilha.` : 'Tudo enviado para a planilha.'}</p>
    ${!configurado() ? `<div class="aviso">${icone('ferramenta')}<div>Configure a conexão em <a href="#/ajustes">Ajustes</a>.</div></div>` : ''}
    ${st.ultimoErro ? `<div class="aviso">${icone('alerta')}<div>Último envio falhou: ${esc(st.ultimoErro)}</div></div>` : ''}
    ${fila.length ? `<button class="botao botao--bloco" id="enviar" ${st.enviando ? 'disabled' : ''}>${icone('nuvem')} ${st.enviando ? 'Enviando…' : `Enviar ${fila.length - st.erros || ''} para a planilha`}</button>` : `<div class="vazio">${icone('nuvem')}</div>`}
    ${st.erros > 1 ? `<button class="botao botao--sec botao--bloco" id="todos" ${st.enviando ? 'disabled' : ''}>Tentar de novo os ${st.erros} recusados</button>` : ''}
    ${dias.map((d) => `
      <section class="fila-dia${d.t < hoje ? ' fila-dia--antigo' : ''}">
        <h3>${icone('calendario')} ${esc(tituloDia(new Date(d.t)))} <small>${d.ops.length} item(ns)</small></h3>
        ${d.t < hoje ? '<p class="fila-dia__aviso">Feito em outro dia e ainda não enviado.</p>' : ''}
        <ul class="lista lista--fila">
          ${d.ops.map((op) => `
            <li class="${op.estado === 'erro' ? 'com-erro' : ''}">
              <div>
                <strong>${NOMES[op.action] || op.action}</strong>
                <span>${esc(resumo(op))}</span>
                <small>${hora(op.quando)}${op.data ? ` · data no registro: <b>${dataBr(op.data)}</b>` : ''} · ${op.estado === 'erro' ? `<b>Recusado:</b> ${esc(op.erro)}` : 'Aguardando envio'}</small>
              </div>
              <div class="lista__acoes${op.estado === 'erro' ? '' : ' lista__acoes--um'}">
                ${op.estado === 'erro' ? `<button class="botao botao--sec" data-tentar="${op.id}">Tentar de novo</button>` : ''}
                <button class="botao botao--sec botao--cancelar" data-descartar="${op.id}">${icone('lixeira')} Cancelar</button>
              </div>
            </li>`).join('')}
        </ul>
      </section>`).join('')}
  `;

  // Só no Wi-Fi + dados móveis agora = confirma antes (fotos gastam dados)
  const liberado = () => usaDadosMoveis() || tipoConexao() !== 'movel'
    || confirm('Você está nos dados móveis e escolheu "Só no Wi-Fi" em Ajustes. Enviar mesmo assim?');
  el.querySelector('#enviar')?.addEventListener('click', async () => { if (!liberado()) return; await enviar(true); render(el); });
  el.querySelector('#todos')?.addEventListener('click', async () => { if (!liberado()) return; await tentarTodos(); render(el); });
  el.querySelectorAll('[data-tentar]').forEach((b) => (b.onclick = async () => { if (!liberado()) return; await tentarDeNovo(b.dataset.tentar); render(el); }));
  el.querySelectorAll('[data-descartar]').forEach((b) => (b.onclick = async () => {
    const op = fila.find((o) => o.id === b.dataset.descartar);
    if (!op) return;
    // O que veio DEPOIS com o mesmo bem depende deste item (ex.: cancelar a incorporação → a alteração/baixa dele não tem mais bem)
    const n = numDe(op);
    const depois = n && ['incorporar', 'alterar'].includes(op.action)
      ? fila.filter((o) => o.criado > op.criado && numDe(o) === n) : [];
    const nome = `${NOMES[op.action] || op.action} – ${resumo(op)}`;
    const msg = depois.length
      ? `Cancelar "${nome}"?\n\nDepois dele há mais ${depois.length} item(ns) do mesmo bem (${depois.map((o) => NOMES[o.action] || o.action).join(', ')}), que também serão cancelados.\n\nNada disso vai para a planilha.`
      : `Cancelar "${nome}"?\n\nEle não vai mais para a planilha.`;
    if (!confirm(msg)) return;
    await descartar(op.id, ...depois.map((o) => o.id));
    toast(`${1 + depois.length} item(ns) cancelado(s)`, 'ok');
    render(el);
  }));
}
