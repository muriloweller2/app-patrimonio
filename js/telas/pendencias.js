import { icone } from '../icones.js';
import { db } from '../db.js';
import { enviarMarcados, descartar, tentarDeNovo, tentarTodos, estado, ehCadastro } from '../sync.js';
import { chaveNum } from '../dados.js';
import { esc, toast } from '../ui.js';
import { configurado, usaDadosMoveis, tipoConexao } from '../config.js';

export const titulo = 'Envios pendentes';

const NOMES = {
  incorporar: 'Incorporação', alterar: 'Alteração', desincorporar: 'Desincorporação', transferir: 'Transferência',
  retirar: 'Retirada', retornar: 'Retorno', salvarEmpresa: 'Empresa', excluirEmpresa: 'Excluir empresa',
  salvarGrupo: 'Grupo', excluirGrupo: 'Excluir grupo', salvarSubgrupo: 'Subgrupo', excluirSubgrupo: 'Excluir subgrupo',
  salvarLocal: 'Localização', excluirLocal: 'Excluir localização', salvarSituacao: 'Situação', excluirSituacao: 'Excluir situação',
};

const resumo = (op) => {
  if (op.bens) return `${op.codigo} · ${op.bens.length} bem(ns) → ${op.empresa?.nome || ''}: ${op.bens.map((b) => b.patrimonio).join(', ')}`;
  if (op.bem) return `Nº ${op.bem.patrimonio} · ${op.bem.descricao || ''}`;
  if (op.destino) return `Nº ${op.patrimonio} · ${op.descricao || ''} → ${op.destino}`;
  if (op.patrimonio) return `Nº ${op.patrimonio} · ${op.descricao || ''}`;
  return [op.grupo, op.nome].filter(Boolean).join(' › ');
};

/** Nº(s) do bem do item (a retirada tem vários). Itens que dividem um nº dependem da ordem. */
const numsDe = (op) => (op.bens ? op.bens.map((b) => chaveNum(b.patrimonio)) : [chaveNum(op.bem?.patrimonio || op.patrimonio || '')]).filter(Boolean);
const mesmoBem = (a, b) => a !== b && numsDe(a).some((n) => numsDe(b).includes(n));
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

// Itens que a pessoa DESMARCOU (o resto vem marcado). Fica guardado enquanto o app está aberto.
const desmarcados = new Set();
// Várias atualizações podem chegar juntas (envio em andamento): só a mais nova desenha a tela
let geracao = 0;

export async function render(el) {
  const minha = ++geracao;
  // Cadastros vão sozinhos para a planilha: só aparecem aqui se ela recusar
  const fila = (await db.todos('fila')).filter((o) => !ehCadastro(o) || o.estado === 'erro').sort((a, b) => a.criado - b.criado);
  const st = await estado();
  if (minha !== geracao) return;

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
    ${fila.length ? `
      <div class="fila-topo">
        <label class="marca"><input type="checkbox" id="todosMarcar"> <span>Marcar todos</span></label>
        <button class="botao botao--bloco" id="enviar" ${st.enviando ? 'disabled' : ''}></button>
      </div>` : `<div class="vazio">${icone('nuvem')}</div>`}
    ${st.erros > 1 ? `<button class="botao botao--sec botao--bloco" id="todos" ${st.enviando ? 'disabled' : ''}>Tentar de novo os ${st.erros} recusados</button>` : ''}
    ${dias.map((d) => `
      <section class="fila-dia${d.t < hoje ? ' fila-dia--antigo' : ''}" data-dia="${d.t}">
        <h3><label class="marca"><input type="checkbox" data-marcar-dia="${d.t}" aria-label="Marcar o dia"></label>${icone('calendario')} ${esc(tituloDia(new Date(d.t)))} <small>${d.ops.length} item(ns)</small></h3>
        ${d.t < hoje ? '<p class="fila-dia__aviso">Feito em outro dia e ainda não enviado.</p>' : ''}
        <ul class="lista lista--fila">
          ${d.ops.map((op) => `
            <li class="${op.estado === 'erro' ? 'com-erro' : ''}">
              <label class="fila-item">
                <input type="checkbox" data-marcar="${op.id}" ${desmarcados.has(op.id) ? '' : 'checked'}>
                <div>
                  <strong>${NOMES[op.action] || op.action}</strong>
                  <span>${esc(resumo(op))}</span>
                  <small>${hora(op.quando)}${op.data ? ` · data no registro: <b>${dataBr(op.data)}</b>` : ''} · ${op.estado === 'erro' ? `<b>Recusado:</b> ${esc(op.erro)}` : 'Aguardando envio'}</small>
                </div>
              </label>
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

  // Caixas de seleção: o que estiver marcado é o que vai para a planilha
  const caixas = [...el.querySelectorAll('[data-marcar]')];
  const marcados = () => fila.filter((o) => !desmarcados.has(o.id));
  function atualizar() {
    caixas.forEach((c) => (c.checked = !desmarcados.has(c.dataset.marcar)));
    el.querySelectorAll('[data-marcar-dia]').forEach((c) => {
      const ops = dias.find((d) => String(d.t) === c.dataset.marcarDia).ops;
      const n = ops.filter((o) => !desmarcados.has(o.id)).length;
      c.checked = n === ops.length; c.indeterminate = n > 0 && n < ops.length;
    });
    const n = marcados().length;
    const todos = el.querySelector('#todosMarcar');
    if (todos) { todos.checked = n === fila.length; todos.indeterminate = n > 0 && n < fila.length; }
    const bt = el.querySelector('#enviar');
    if (bt) {
      bt.innerHTML = `${icone('nuvem')} ${st.enviando ? 'Enviando…' : n ? `Enviar ${n === fila.length ? 'todos (' + n + ')' : n + ' marcado' + (n > 1 ? 's' : '')}` : 'Marque o que quer enviar'}`;
      bt.disabled = st.enviando || !n;
    }
  }
  /** Marca/desmarca um item. Itens do mesmo bem dependem da ordem: marcar puxa os anteriores, desmarcar solta os posteriores. */
  function marcar(op, sim, avisar = true) {
    const ligados = fila.filter((o) => mesmoBem(o, op) && (sim ? o.criado < op.criado : o.criado > op.criado));
    const mudou = ligados.filter((o) => desmarcados.has(o.id) === sim);
    [op, ...ligados].forEach((o) => (sim ? desmarcados.delete(o.id) : desmarcados.add(o.id)));
    if (avisar && mudou.length) toast(`${sim ? 'Marcado(s) também' : 'Desmarcado(s) também'} ${mudou.length} item(ns) do mesmo nº ${sim ? 'feito(s) antes' : 'feito(s) depois'}`, 'aviso');
  }
  caixas.forEach((c) => (c.onchange = () => { marcar(fila.find((o) => o.id === c.dataset.marcar), c.checked); atualizar(); }));
  el.querySelectorAll('[data-marcar-dia]').forEach((c) => (c.onchange = () => {
    dias.find((d) => String(d.t) === c.dataset.marcarDia).ops.forEach((o) => marcar(o, c.checked, false));
    atualizar();
  }));
  el.querySelector('#todosMarcar')?.addEventListener('change', (e) => {
    fila.forEach((o) => (e.target.checked ? desmarcados.delete(o.id) : desmarcados.add(o.id)));
    atualizar();
  });
  atualizar();

  el.querySelector('#enviar')?.addEventListener('click', async () => {
    const ids = marcados().map((o) => o.id);
    if (!ids.length || !liberado()) return;
    const r = await enviarMarcados(ids);
    if (r?.enviados) toast(`${r.enviados} item(ns) enviado(s) para a planilha ✓${r.recusados ? ` · ${r.recusados} recusado(s)` : ''}`, r.recusados ? 'aviso' : 'ok');
    else if (r?.recusados) toast(`${r.recusados} item(ns) recusado(s) pela planilha`, 'erro');
    if (el.isConnected) render(el);
  });
  el.querySelector('#todos')?.addEventListener('click', async () => { if (!liberado()) return; await tentarTodos(); render(el); });
  el.querySelectorAll('[data-tentar]').forEach((b) => (b.onclick = async () => { if (!liberado()) return; await tentarDeNovo(b.dataset.tentar); render(el); }));
  el.querySelectorAll('[data-descartar]').forEach((b) => (b.onclick = async () => {
    const op = fila.find((o) => o.id === b.dataset.descartar);
    if (!op) return;
    // O que veio DEPOIS com o mesmo bem depende deste item (ex.: cancelar a incorporação → a alteração/baixa dele não tem mais bem)
    const depois = ['incorporar', 'alterar', 'retirar'].includes(op.action)
      ? fila.filter((o) => o.criado > op.criado && mesmoBem(o, op)) : [];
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
