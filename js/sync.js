// Fila offline: tudo é salvo primeiro no celular e enviado à planilha quando há internet.
import { db } from './db.js';
import { chamar } from './api.js';
import { configurado, redeLiberada } from './config.js';
import { lerDados, gravarDados, aplicarLocal, chaveNum } from './dados.js';

const SCRIPT_ANTIGO = 'O Apps Script publicado é uma versão ANTIGA. Cole o Codigo.gs novo e crie uma Nova versão da implantação.';
const ACOES_DE_BEM = ['incorporar', 'alterar', 'desincorporar', 'transferir', 'retirar', 'retornar'];
let enviando = false;
let ultimoErro = null;
let aguardandoWifi = false;
let cadastroEsperando = false; // cadastro criado durante um envio: manda logo depois

/** Grupo, subgrupo, localização, situação: vão sozinhos para a planilha (não ficam em Pendências). */
export const ehCadastro = (o) => !ACOES_DE_BEM.includes(o.action);

/** Guarda a operação na fila e já aplica na cópia local. Não envia: chame enviar() depois. */
export async function registrar(action, dados) {
  const op = { ...dados, id: crypto.randomUUID(), action, quando: new Date().toISOString(), estado: 'pendente', criado: Date.now() };
  await db.gravar('fila', op);
  if (ACOES_DE_BEM.includes(action)) {
    await db.gravar('historico', {
      id: op.id, action, quando: op.quando,
      patrimonio: op.bem?.patrimonio || op.patrimonio || (op.bens || []).map((b) => b.patrimonio).join(', '),
      descricao: op.bem?.descricao || op.descricao || (op.bens ? `${op.codigo} · ${op.empresa?.nome || ''}` : ''),
    });
  }
  await gravarDados(aplicarLocal(await lerDados(), op));
  avisar();
  return op;
}

/**
 * Alteração de um bem (tela Alterar). `anterior` = nº antes da alteração.
 * `bem.foto`/`bem.documentos` = links do Drive que ficam; `fotos`/`docs` = arquivos novos (a fila guarda até enviar);
 * `data` = dia escolhido no calendário (só quando não é hoje).
 * Se o bem ainda tem operação na fila (incorporação ou alteração não enviada), corrige ela mesma em vez de criar outra:
 * assim os arquivos novos ficam num lugar só e o que foi removido some de verdade.
 */
export async function alterarBem(anterior, bem, fotos = [], docs = [], data) {
  const pend = (await db.todos('fila'))
    .filter((o) => ['incorporar', 'alterar'].includes(o.action) && chaveNum(o.bem?.patrimonio) === chaveNum(anterior))
    .sort((a, b) => a.criado - b.criado).pop();
  const comArquivos = (o) => {
    delete o.foto; // formato antigo (uma foto só)
    if (fotos.length) o.fotos = fotos; else delete o.fotos;
    if (docs.length) o.docs = docs; else delete o.docs;
    return o;
  };
  if (!pend) return registrar('alterar', comArquivos({ anterior, bem, ...(data ? { data } : {}) }));
  const op = comArquivos({ ...pend, bem: { ...pend.bem, ...bem }, estado: 'pendente', erro: null });
  if (pend.action === 'alterar') { if (data) op.data = data; else delete op.data; } // a incorporação mantém a própria data
  await db.gravar('fila', op);
  const h = await db.ler('historico', op.id);
  if (h) await db.gravar('historico', { ...h, patrimonio: bem.patrimonio, descricao: bem.descricao });
  await gravarDados(aplicarLocal(await lerDados(), { action: 'alterar', anterior, bem }));
  avisar();
  return op;
}

/** Envia o que estiver pendente e atualiza a cópia local com a planilha. */
/** Recarrega da planilha e reaplica o que ainda não foi aceito. */
/** Cabeçalho do termo de retirada: imagem guardada no Drive (pasta "Patrimônio - Retiradas"); baixa só quando muda. */
async function atualizarCabecalho(info) {
  const atual = await db.ler('kv', 'cabecalho');
  if (!info) return; // script antigo ou imagem tirada da pasta: mantém a cópia que já está no celular
  if (atual && atual.id === info.id && atual.versao === info.versao) return;
  const r = await chamar('cabecalho');
  if (r.ok && r.cabecalho) {
    const c = r.cabecalho;
    await db.gravar('kv', { id: c.id, versao: c.versao, imagem: `data:${c.mime};base64,${c.base64}` }, 'cabecalho');
  }
}

async function baixarDados() {
  const r = await chamar('dados');
  if (!r.ok) return false;
  const { ok, id, cabecalho, ...dados } = r;
  atualizarCabecalho(cabecalho).catch(() => {});
  await db.gravar('kv', structuredClone(dados), 'base'); // planilha "pura": permite cancelar itens da fila sem internet
  // Só o que ainda espera envio; o que a planilha recusou não conta como cadastrado
  const resto = (await db.todos('fila')).filter((o) => o.estado !== 'erro').sort((a, b) => a.criado - b.criado);
  resto.forEach((op) => aplicarLocal(dados, op));
  await gravarDados(dados);
  return true;
}

/** Busca agora os dados atuais da planilha (ex.: um bem apagado direto na planilha libera o nº na hora). */
let ultimaBaixa = 0;
export async function recarregarDados(minimoMs = 0) {
  if (!redeLiberada() || !configurado() || Date.now() - ultimaBaixa < minimoMs) return false;
  ultimaBaixa = Date.now();
  try {
    const ok = await baixarDados();
    if (ok) avisar();
    return ok;
  } catch { return false; }
}

/**
 * `manual` = botão "Enviar": envia mesmo com a opção de dados móveis desligada.
 * `ids` = só esses itens (os marcados em Pendências); sem ids = todos. Cadastros pendentes sempre vão junto (antes dos bens).
 */
export async function enviar(manual = false, ids = null) {
  if (enviando || !configurado()) return;
  aguardandoWifi = navigator.onLine && !redeLiberada(manual);
  if (!redeLiberada(manual)) return avisar();
  enviando = true;
  let versaoAntiga = false;
  const res = { enviados: 0, recusados: 0 };
  avisar();
  try {
    const fila = (await db.todos('fila')).filter((o) => o.estado !== 'erro' && (!ids || ids.includes(o.id) || ehCadastro(o))).sort((a, b) => a.criado - b.criado);
    for (const pacote of emPacotes(fila)) {
      // A miniatura do documento (previa) só serve no celular: não vai para a planilha
      const ops = pacote.map(({ estado, criado, erro, ...o }) => (o.docs ? { ...o, docs: o.docs.map(({ previa, ...d }) => d) } : o));
      const r = await chamar('lote', { ops });
      if (!r.ok) throw new Error(r.erro);
      if (!r.versao) versaoAntiga = true;
      for (const r1 of r.resultados) {
        const op = pacote.find((o) => o.id === r1.id);
        if (!op) continue;
        if (r1.ok) { await db.apagar('fila', op.id); res.enviados++; }
        else { await db.gravar('fila', { ...op, estado: 'erro', erro: r1.erro }); res.recusados++; }
      }
      avisar(); // a tela de Pendências tira na hora o que já chegou na planilha
    }
    ultimoErro = versaoAntiga ? SCRIPT_ANTIGO : null;
    // Os itens já saíram de Pendências. Agora, sem prender a tela: atualiza o celular e pede para a planilha se arrumar
    enviando = false;
    avisar();
    baixarDados().catch(() => {}).finally(() => { if (res.enviados) chamar('arrumar').catch(() => {}); });
  } catch (err) {
    ultimoErro = err.message;
  } finally {
    enviando = false;
    avisar();
    if (cadastroEsperando) { cadastroEsperando = false; setTimeout(enviarCadastros, 0); }
  }
  return res;
}

export async function estado() {
  const fila = await db.todos('fila');
  return {
    pendentes: fila.filter((o) => o.estado !== 'erro' && !ehCadastro(o)).length,
    erros: fila.filter((o) => o.estado === 'erro').length,
    enviando,
    ultimoErro,
    aguardandoWifi,
  };
}

export async function situacaoDe(id) {
  const op = await db.ler('fila', id);
  if (!op) return { enviado: true };
  return { enviado: false, erro: op.estado === 'erro' ? op.erro : null };
}

/** Cancela itens da fila: não vão mais para a planilha e a mudança some do celular (refaz a cópia local sem eles). */
export async function descartar(...ids) {
  for (const id of ids) {
    await db.apagar('fila', id);
    await db.apagar('historico', id);
  }
  const base = await db.ler('kv', 'base');
  if (base) {
    const dados = structuredClone(base);
    const resto = (await db.todos('fila')).filter((o) => o.estado !== 'erro').sort((a, b) => a.criado - b.criado);
    resto.forEach((op) => aplicarLocal(dados, op));
    await gravarDados(dados);
  }
  avisar();
  recarregarDados(); // com internet, confere com a planilha (sem esperar)
}

export async function tentarDeNovo(id) {
  const op = await db.ler('fila', id);
  if (op) await db.gravar('fila', { ...op, estado: 'pendente', erro: null });
  await enviar(true, [id]);
}

/** Volta todos os itens recusados para a fila e envia (ex.: depois de atualizar o Apps Script). */
export async function tentarTodos() {
  const ids = [];
  for (const op of await db.todos('fila')) {
    if (op.estado === 'erro') { await db.gravar('fila', { ...op, estado: 'pendente', erro: null }); ids.push(op.id); }
  }
  await enviar(true, ids);
}

/** Envia só os itens marcados (os recusados entre eles voltam a tentar). */
export async function enviarMarcados(ids) {
  for (const id of ids) {
    const op = await db.ler('fila', id);
    if (op?.estado === 'erro') await db.gravar('fila', { ...op, estado: 'pendente', erro: null });
  }
  return enviar(true, ids);
}

/** Envia na hora os cadastros (grupo, subgrupo, local, situação) que ainda não chegaram na planilha. Pequenos: ignora "Só no Wi-Fi". */
export async function enviarCadastros() {
  if (!navigator.onLine || !configurado()) return null;
  if (enviando) { cadastroEsperando = true; return null; }
  const ids = (await db.todos('fila')).filter((o) => ehCadastro(o) && o.estado !== 'erro').map((o) => o.id);
  return ids.length ? enviar(true, ids) : null;
}

/** Tamanho (aprox., em caracteres base64) dos arquivos de uma operação. */
const peso = (op) => [...(op.fotos || []), ...(op.docs || []), ...(op.foto ? [op.foto] : [])]
  .reduce((t, a) => t + (a.base64?.length || 0), 0);

/** Divide a fila em pacotes de até ~4 MB de arquivos (fotos e PDFs demoram para subir ao Drive). */
function emPacotes(fila, max = 4e6) {
  const pacotes = [];
  let atual = [], soma = 0;
  for (const op of fila) {
    const p = peso(op);
    if (atual.length && soma + p > max) { pacotes.push(atual); atual = []; soma = 0; }
    atual.push(op);
    soma += p;
  }
  if (atual.length) pacotes.push(atual);
  return pacotes;
}

function avisar() {
  window.dispatchEvent(new Event('sync'));
}

/**
 * O ENVIO DOS BENS É SÓ MANUAL (botão Enviar em Pendências), a pedido do usuário: ele cadastra o setor todo e envia no fim.
 * Cadastros (grupo, subgrupo, local, situação) vão sozinhos: na hora em que são criados ou quando a internet volta.
 * Automático também é BAIXAR a planilha (grupos, locais, bens) para conferir nº repetido: ao abrir, ao voltar a internet/app.
 */
export function iniciarSync() {
  const baixar = () => { enviarCadastros(); recarregarDados(60000); };
  window.addEventListener('online', baixar);
  navigator.connection?.addEventListener?.('change', baixar);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && baixar());
  enviarCadastros().then((r) => r || recarregarDados());
  avisar();
}
