// Grupos, subgrupos, localizações e situações: escolher, criar, editar, excluir.
// Identificação sempre pelo NOME (sem código). Subgrupo fica ligado ao grupo pelo nome do grupo.
import { escolher, formulario } from './componentes.js';
import { registrar, enviarCadastros } from './sync.js';
import { lerDados } from './dados.js';
import { normalizar, toast } from './ui.js';

const mesmo = (a, b) => normalizar(a) === normalizar(b);

/** "12 · Mobiliário" ou só "Mobiliário" quando não tem código */
export const rotuloCod = (x) => (x.codigo ? `${x.codigo} · ${x.nome}` : x.nome);

async function gravar(action, dados, msg) {
  await registrar(action, dados);
  // Vai sozinho para a planilha (sem passar por Pendências). Sem internet: vai quando ela voltar.
  toast(msg + (navigator.onLine ? ' ✓' : ' ✓ · vai para a planilha quando tiver internet'), 'ok');
  enviarCadastros().then((r) => {
    if (r?.recusados) toast('A planilha recusou o cadastro. Veja em Pendências.', 'erro');
  });
}

// Só o nome: o código foi tirado do app a pedido do usuário (cadastro livre)
const camposCodNome = (x = {}) => [{ nome: 'nome', rotulo: 'Nome', valor: x.nome }];

// ── Grupos ──
export async function novoGrupo(nome = '') {
  const v = await formulario({ titulo: 'Novo grupo', campos: camposCodNome({ nome }) });
  if (!v) return null;
  const d = await lerDados();
  if (d.grupos.some((g) => mesmo(g.nome, v.nome))) return toast('Já existe um grupo com esse nome', 'erro'), null;
  await gravar('salvarGrupo', v, 'Grupo cadastrado');
  return v;
}

export async function editarGrupo(g) {
  const d = await lerDados();
  const subs = d.subgrupos.filter((s) => mesmo(s.grupo, g.nome)).length;
  const v = await formulario({ titulo: 'Editar grupo', excluir: true, campos: camposCodNome(g) });
  if (!v) return false;
  if (v.excluir) {
    if (subs) return toast(`Esse grupo tem ${subs} subgrupo(s). Exclua ou mova os subgrupos antes.`, 'erro'), false;
    if (!confirm(`Excluir o grupo "${g.nome}"?`)) return false;
    await gravar('excluirGrupo', { nome: g.nome }, 'Grupo excluído');
    return true;
  }
  if (!mesmo(v.nome, g.nome) && d.grupos.some((x) => mesmo(x.nome, v.nome))) return toast('Já existe um grupo com esse nome', 'erro'), false;
  await gravar('salvarGrupo', { ...v, anterior: [g.nome] }, 'Grupo salvo');
  return true;
}

export async function escolherGrupo() {
  const d = await lerDados();
  return escolher({ titulo: 'Grupo', itens: d.grupos.map((g) => ({ ...g, rotulo: rotuloCod(g) })), criar: novoGrupo, nomeNovo: 'novo grupo' });
}

// ── Subgrupos ──
export async function novoSubgrupo(grupo, nome = '') {
  const v = await formulario({ titulo: 'Novo subgrupo', nota: `Grupo: ${grupo.nome}`, campos: camposCodNome({ nome }) });
  if (!v) return null;
  const d = await lerDados();
  if (d.subgrupos.some((s) => mesmo(s.grupo, grupo.nome) && mesmo(s.nome, v.nome))) {
    return toast('Esse subgrupo já existe neste grupo', 'erro'), null;
  }
  const sub = { grupo: grupo.nome, nome: v.nome };
  await gravar('salvarSubgrupo', sub, 'Subgrupo cadastrado');
  return sub;
}

export async function editarSubgrupo(s) {
  const d = await lerDados();
  const v = await formulario({ titulo: 'Editar subgrupo', excluir: true, nota: `Grupo: ${s.grupo}`, campos: camposCodNome(s) });
  if (!v) return false;
  if (v.excluir) {
    if (!confirm(`Excluir o subgrupo "${s.nome}"?`)) return false;
    await gravar('excluirSubgrupo', { grupo: s.grupo, nome: s.nome }, 'Subgrupo excluído');
    return true;
  }
  if (!mesmo(v.nome, s.nome) && d.subgrupos.some((x) => mesmo(x.grupo, s.grupo) && mesmo(x.nome, v.nome))) {
    return toast('Esse subgrupo já existe neste grupo', 'erro'), false;
  }
  await gravar('salvarSubgrupo', { grupo: s.grupo, ...v, anterior: [s.grupo, s.nome] }, 'Subgrupo salvo');
  return true;
}

export async function escolherSubgrupo(grupo) {
  const d = await lerDados();
  return escolher({
    titulo: `Subgrupo — ${grupo.nome}`,
    itens: d.subgrupos.filter((s) => mesmo(s.grupo, grupo.nome)).map((s) => ({ ...s, rotulo: rotuloCod(s) })),
    criar: (texto) => novoSubgrupo(grupo, texto), nomeNovo: 'novo subgrupo',
  });
}

// Situação do bem: lista fixa
export const SITUACOES = ['ÓTIMO', 'BOM', 'REGULAR', 'RUIM', 'PÉSSIMO'];

// ── Lista só com nome (Localizações) ──
function listaSimples({ lista, sufixo, nome, novoNome, rotulo }) {
  const novo = async (texto = '') => {
    const v = await formulario({ titulo: novoNome, campos: [{ nome: 'nome', rotulo, valor: texto }] });
    if (!v) return null;
    const d = await lerDados();
    if (d[lista].some((x) => mesmo(x, v.nome))) return toast(`Essa ${nome} já existe`, 'erro'), null;
    await gravar('salvar' + sufixo, { nome: v.nome }, 'Cadastrado');
    return { nome: v.nome };
  };
  const editar = async (atual) => {
    const d = await lerDados();
    const v = await formulario({ titulo: `Editar ${nome}`, excluir: true, campos: [{ nome: 'nome', rotulo, valor: atual }] });
    if (!v) return false;
    if (v.excluir) {
      if (!confirm(`Excluir "${atual}"?`)) return false;
      await gravar('excluir' + sufixo, { nome: atual }, 'Excluído');
      return true;
    }
    if (!mesmo(v.nome, atual) && d[lista].some((x) => mesmo(x, v.nome))) return toast(`Essa ${nome} já existe`, 'erro'), false;
    await gravar('salvar' + sufixo, { nome: v.nome, anterior: [atual] }, 'Salvo');
    return true;
  };
  const escolherItem = async () => {
    const d = await lerDados();
    return escolher({ titulo: rotulo, itens: d[lista].map((x) => ({ nome: x, rotulo: x })), criar: novo, nomeNovo: `nova ${nome}` });
  };
  return { novo, editar, escolher: escolherItem };
}

// ── Empresas (retiradas para conserto, manutenção...): nome + CNPJ e telefone opcionais ──
const camposEmpresa = (e = {}) => [
  { nome: 'nome', rotulo: 'Nome da empresa', valor: e.nome },
  { nome: 'cnpj', rotulo: 'CNPJ (opcional)', valor: e.cnpj, opcional: true, modo: 'numeric' },
  { nome: 'telefone', rotulo: 'Telefone (opcional)', valor: e.telefone, opcional: true, modo: 'tel' },
];

export const empresas = {
  async novo(texto = '') {
    const v = await formulario({ titulo: 'Nova empresa', campos: camposEmpresa({ nome: texto }) });
    if (!v) return null;
    const d = await lerDados();
    if (d.empresas.some((x) => mesmo(x.nome, v.nome))) return toast('Essa empresa já existe', 'erro'), null;
    await gravar('salvarEmpresa', v, 'Empresa cadastrada');
    return v;
  },
  async editar(e) {
    const d = await lerDados();
    const v = await formulario({ titulo: 'Editar empresa', excluir: true, campos: camposEmpresa(e) });
    if (!v) return false;
    if (v.excluir) {
      if (!confirm(`Excluir a empresa "${e.nome}"?`)) return false;
      await gravar('excluirEmpresa', { nome: e.nome }, 'Excluída');
      return true;
    }
    if (!mesmo(v.nome, e.nome) && d.empresas.some((x) => mesmo(x.nome, v.nome))) return toast('Essa empresa já existe', 'erro'), false;
    await gravar('salvarEmpresa', { ...v, anterior: [e.nome] }, 'Empresa salva');
    return true;
  },
  async escolher() {
    const d = await lerDados();
    return escolher({
      titulo: 'Empresa', itens: d.empresas.map((e) => ({ ...e, rotulo: e.nome, detalhe: [e.cnpj && `CNPJ ${e.cnpj}`, e.telefone].filter(Boolean).join(' · ') })),
      criar: (t) => empresas.novo(t), nomeNovo: 'nova empresa',
    });
  },
};

export const locais = listaSimples({ lista: 'locais', sufixo: 'Local', nome: 'localização', novoNome: 'Nova localização', rotulo: 'Localização' });
