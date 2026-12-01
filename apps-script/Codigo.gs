const VERSAO_SCRIPT = '2026-12-01h';
/**
 * App Patrimônio — backend (Google Apps Script vinculado à planilha)
 *
 * Instalação: veja apps-script/INSTALACAO.md
 * Toda requisição precisa do token salvo nas Propriedades do script (gerado por configurarPlanilha).
 */

const ABAS = {
  BENS: 'Bens',
  INC: 'Incorporações',
  ALT: 'Alterações',
  DES: 'Desincorporações',
  TRANSF: 'Transferências',
  RET: 'Retiradas',
  CONSULTA: 'Consulta',
  SETOR: 'Por Setor',
  GRUPOS: 'Grupos',
  SUBGRUPOS: 'Subgrupos',
  LOCAIS: 'Localizações',
  SITUACOES: 'Situações',
  EMPRESAS: 'Empresas',
};

// Campos do bem, na ordem do Wareline: [chave usada pelo app, cabeçalho na planilha]
const CAMPOS = [
  ['patrimonio', 'Nº Patrimônio'],
  ['patrimonioAlt', 'Nº Patrimônio Alt.'],
  ['grupo', 'Grupo'],
  ['subgrupo', 'Subgrupo'],
  ['descricao', 'Descrição'],
  ['marca', 'Marca'],
  ['modelo', 'Modelo'],
  ['serie', 'Nº Série'],
  ['especificacao', 'Especificação'],
  ['situacao', 'Situação'],
  ['doacao', 'Doação'],
  ['localizacao', 'Localização'],
  ['foto', 'Foto'],
  ['documentos', 'Documentos'],
];
const ROTULOS = CAMPOS.map(c => c[1]);
const SITUACOES = ['ÓTIMO', 'BOM', 'REGULAR', 'RUIM', 'PÉSSIMO'];
const LANCADO = 'Lançado no Wareline';
// Desincorporações: depois dos campos do bem, o motivo, as fotos e o termo da baixa e a pasta do bem no Drive
const EXTRAS_DES = ['Motivo', 'Fotos da baixa', 'Termo', 'Pasta'];

const CABECALHOS = {
  [ABAS.BENS]: [...ROTULOS, 'Status', 'Cadastrado em', 'Atualizado em'],
  // Registros: Nº de patrimônio primeiro, Data por último (sem hora). ID = coluna técnica (oculta) que evita duplicar
  [ABAS.INC]: [...ROTULOS, LANCADO, 'ID', 'Data'],
  [ABAS.ALT]: ['Nº Patrimônio', 'Descrição', 'Campo', 'Valor anterior', 'Novo valor', LANCADO, 'ID', 'Data'],
  [ABAS.DES]: [...ROTULOS, ...EXTRAS_DES, LANCADO, 'ID', 'Data'],
  [ABAS.TRANSF]: ['Nº Patrimônio', 'Descrição', 'Setor de origem', 'Setor de destino', 'Motivo', LANCADO, 'ID', 'Data'],
  // Retiradas: 1 linha por bem; os bens da mesma retirada têm o mesmo código e o mesmo termo. Data = dia da retirada.
  // Prazo = fórmula (muda sozinha a cada dia) com cores: verde no prazo, amarelo vence hoje, vermelho atrasado. Sem "Lançado".
  [ABAS.RET]: ['Nº Patrimônio', 'Descrição', 'Marca/Modelo', 'Setor', 'Empresa', 'Motivo', 'Previsão de retorno', 'Prazo', 'Status',
    'Data do retorno', 'Obs. do retorno', 'Retirada', 'Responsável', 'Termo', 'Fotos', 'Pasta', 'ID', 'Data'],
  [ABAS.EMPRESAS]: ['Nome', 'CNPJ', 'Telefone'],
  [ABAS.GRUPOS]: ['Nome'],
  [ABAS.SUBGRUPOS]: ['Grupo', 'Nome'],
  [ABAS.LOCAIS]: ['Nome'],
  [ABAS.SITUACOES]: ['Nome'],
};

// ───────────────────────── Entrada HTTP ─────────────────────────

function doGet(e) {
  try {
    return responder(processar((e && e.parameter) || {}));
  } catch (err) {
    return responder({ ok: false, erro: 'Erro no script: ' + err.message });
  }
}

function doPost(e) {
  let req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return responder({ ok: false, erro: 'Requisição inválida (JSON).' });
  }
  try {
    return responder(processar(req));
  } catch (err) {
    // Nunca devolve página de erro HTML: o app sempre recebe JSON e mantém os itens na fila
    return responder({ ok: false, erro: 'Erro no script: ' + err.message });
  }
}

function responder(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function processar(req) {
  const token = PropertiesService.getScriptProperties().getProperty('TOKEN');
  if (!token || req.token !== token) return { ok: false, erro: 'Token inválido.' };

  // Foto só lê o Drive: não precisa esperar a vez na planilha
  if (req.action === 'foto' || req.action === 'historico' || req.action === 'cabecalho') return executarSeguro(req);

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, erro: 'Planilha ocupada. O app tenta de novo sozinho.', versao: VERSAO_SCRIPT };
  try {
    migrarPlanilha();
    migrarFotos();
    migrarDocumentos(); // antes de migrarDesincorporados, que reescreve a aba Bens
    migrarBaixas();
    migrarDesincorporados();
    migrarDesPorSetor();
    migrarSemHora();
    migrarBusca();
    migrarRetiradas();
    migrarRetiradas2();
    migrarRetiradas3();
    migrarRetiradas4();
    migrarRetiradas5();
    migrarProtecao();
    if (req.action === 'arrumar') { arrumarPendente(); return { ok: true, versao: VERSAO_SCRIPT }; }
    const ops = req.action === 'lote' ? (req.ops || []) : [req];
    const resultados = ops.map(executarSeguro);
    // Se mexeu em bens, só ANOTA que precisa arrumar (ordenar Bens, abas Consulta/Por Setor, larguras):
    // assim a resposta volta na hora e o app tira o item de Pendências. O app pede 'arrumar' logo depois.
    if (ops.some(o => ['incorporar', 'alterar', 'desincorporar', 'transferir', 'retirar', 'retornar'].includes(o.action))) {
      const props = PropertiesService.getScriptProperties();
      const des = props.getProperty('ARRUMAR') === 'des' || ops.some(o => o.action === 'desincorporar');
      props.setProperty('ARRUMAR', des ? 'des' : 'bens');
    }
    return req.action === 'lote' ? { ok: true, versao: VERSAO_SCRIPT, resultados } : resultados[0];
  } finally {
    lock.releaseLock();
  }
}

/** Ordena a aba Bens, atualiza Consulta e Por Setor e acerta larguras (se algum envio anotou que precisa). */
function arrumarPendente() {
  const props = PropertiesService.getScriptProperties();
  const pend = props.getProperty('ARRUMAR');
  if (!pend) return;
  try {
    organizarBens(planilha());
    if (pend === 'des') organizarDesincorporados(planilha());
    atualizarVisoes(planilha());
    ordenarRetiradas(aba(ABAS.RET));
    [ABAS.INC, ABAS.ALT, ABAS.DES, ABAS.TRANSF, ABAS.RET].forEach(n => ajustarLarguras(aba(n)));
    MAIS_RECENTE_EM_CIMA.forEach(n => aplicarBusca(aba(n))); // linha nova aparece mesmo fora da busca
  } catch (err) { /* tenta de novo no próximo envio */ return; }
  props.deleteProperty('ARRUMAR');
}

function executarSeguro(op) {
  try {
    return Object.assign({ ok: true, id: op.id || null }, executar(op));
  } catch (err) {
    return { ok: false, id: op.id || null, erro: err.message };
  }
}

function executar(op) {
  switch (op.action) {
    case 'ping': return { msg: 'Conectado', planilha: planilha().getName(), versao: VERSAO_SCRIPT };
    case 'dados': return lerDados();
    case 'incorporar': return incorporar(op);
    case 'alterar': return alterar(op);
    case 'foto': return lerFoto(op.url);
    case 'historico': return { itens: historicoDe(planilha(), chaveNum(op.patrimonio)) };
    case 'desincorporar': return desincorporar(op);
    case 'transferir': return transferir(op);
    case 'retirar': return retirar(op);
    case 'retornar': return retornar(op);
    case 'cabecalho': return lerCabecalho();
    case 'salvarEmpresa': return salvarAux(ABAS.EMPRESAS, 1, [op.nome, op.cnpj, op.telefone], op.anterior);
    case 'excluirEmpresa': return excluirAux(ABAS.EMPRESAS, [op.nome]);
    case 'salvarGrupo': return salvarGrupo(op);
    case 'excluirGrupo': return excluirAux(ABAS.GRUPOS, [op.nome]);
    case 'salvarSubgrupo': return salvarAux(ABAS.SUBGRUPOS, 2, [op.grupo, op.nome], op.anterior);
    case 'excluirSubgrupo': return excluirAux(ABAS.SUBGRUPOS, [op.grupo, op.nome]);
    case 'salvarLocal': return salvarAux(ABAS.LOCAIS, 1, [op.nome], op.anterior);
    case 'excluirLocal': return excluirAux(ABAS.LOCAIS, [op.nome]);
    case 'salvarSituacao': return salvarAux(ABAS.SITUACOES, 1, [op.nome], op.anterior);
    case 'excluirSituacao': return excluirAux(ABAS.SITUACOES, [op.nome]);
    default: throw new Error('Ação desconhecida: ' + op.action);
  }
}

// ───────────────────────── Operações com bens ─────────────────────────

function incorporar(op) {
  const b = normalizarBem(op.bem);
  if (!b.patrimonio) throw new Error('Informe o nº de patrimônio.');
  if (!b.descricao) throw new Error('Informe a descrição do bem.');
  if (jaProcessado(ABAS.INC, op.id)) return { msg: 'Já enviado antes', duplicado: true };
  conferirNovo(b.patrimonio);
  if (b.patrimonioAlt) conferirAlternativo(b.patrimonioAlt, b.patrimonio);

  b.foto = salvarArquivos(novasFotos(op), b.patrimonio, 'foto').join(' ');
  b.documentos = salvarArquivos(op.docs, b.patrimonio, 'doc').join(' ');
  const m = momento(op.quando, op.data);
  const valores = CAMPOS.map(c => b[c[0]] || '');

  const shB = aba(ABAS.BENS);
  shB.appendRow([...valores, 'ATIVO', m.dataHora, ''].map(fixo));
  mascarar(shB.getRange(shB.getLastRow(), 1, 1, CAMPOS.length), (i, j) => rotuloColuna(ROTULOS[j]));
  registrar(ABAS.INC, [...valores, false, op.id || '', m.data]);
  return { msg: 'Incorporado', foto: b.foto, documentos: b.documentos };
}

function alterar(op) {
  const novo = normalizarBem(op.bem);
  if (!novo.patrimonio) throw new Error('Informe o nº de patrimônio.');
  if (jaProcessado(ABAS.ALT, op.id)) return { msg: 'Já enviado antes', duplicado: true };
  // `anterior` = nº antes da alteração (permite trocar o próprio nº de patrimônio)
  const antigo = texto(op.anterior) || novo.patrimonio;
  const linha = acharLinhaBem(antigo);
  if (!linha) throw new Error('Patrimônio ' + antigo + ' não encontrado em Bens.');
  if (novo.patrimonio !== antigo) conferirLivre(novo.patrimonio, linha, 'Nº ');
  if (novo.patrimonioAlt) {
    if (novo.patrimonioAlt === novo.patrimonio) throw new Error('O nº alternativo não pode ser igual ao nº de patrimônio.');
    conferirLivre(novo.patrimonioAlt, linha, 'Nº alternativo ');
  }

  const sh = aba(ABAS.BENS);
  const atual = valoresDoBem(sh, linha);
  const iFoto = CAMPOS.findIndex(c => c[0] === 'foto');
  const iDocs = CAMPOS.findIndex(c => c[0] === 'documentos');
  // Fotos/documentos: o app manda os links que ficam (bem.foto / bem.documentos) e os arquivos novos (fotos / docs)
  if (op.fotos && op.fotos.length) {
    const base = 'foto' in novo ? links(novo.foto) : links(atual[iFoto]);
    novo.foto = base.concat(salvarArquivos(op.fotos, novo.patrimonio, 'foto')).join(' ');
  } else if (op.foto) {
    novo.foto = salvarArquivos([op.foto], novo.patrimonio, 'foto')[0]; // app antigo: troca a foto única
  }
  if (op.docs && op.docs.length) {
    const base = 'documentos' in novo ? links(novo.documentos) : links(atual[iDocs]);
    novo.documentos = base.concat(salvarArquivos(op.docs, novo.patrimonio, 'doc')).join(' ');
  }
  const m = momento(op.quando, op.data);
  const descricao = novo.descricao || atual[CAMPOS.findIndex(c => c[0] === 'descricao')];
  let mudancas = 0;

  CAMPOS.forEach(([chave, rotulo], i) => {
    if (!(chave in novo)) return;
    const antes = String(atual[i] || '');
    const depois = String(novo[chave] || '');
    if (antes === depois) return;
    if (COLS_LINK[rotulo] && depois) sh.getRange(linha, i + 1).setRichTextValue(textoLinks(depois, COLS_LINK[rotulo]));
    else sh.getRange(linha, i + 1).setValue(fixo(depois));
    registrar(ABAS.ALT, [novo.patrimonio, descricao, rotulo, antes, depois, false, op.id || '', m.data]);
    // Mudou o setor pela tela Alterar: também fica registrado em Transferências
    if (chave === 'localizacao') {
      registrar(ABAS.TRANSF, [novo.patrimonio, descricao, antes, depois, texto(op.motivo) || 'Alterado na tela Alterar', false, op.id || '', m.data]);
    }
    mudancas++;
  });

  if (mudancas) sh.getRange(linha, CABECALHOS[ABAS.BENS].length).setValue(m.dataHora);
  return { msg: mudancas ? mudancas + ' campo(s) alterado(s)' : 'Nada mudou', mudancas };
}

/** Na alteração: o número não pode pertencer a OUTRO bem (a própria linha pode). */
function conferirLivre(numero, linhaPropria, rotulo) {
  const linha = acharLinhaBem(numero);
  if (linha && linha !== linhaPropria) throw new Error(rotulo + numero + ' já é o nº de patrimônio de outro bem.');
  if (acharDesincorporado(numero)) throw new Error(rotulo + numero + ' já foi usado num bem desincorporado.');
  const dono = acharPorAlternativo(numero);
  if (dono && dono.linha !== linhaPropria) throw new Error(rotulo + numero + ' já é o nº alternativo do bem ' + dono.patrimonio + ' (' + dono.descricao + ').');
}

function desincorporar(op) {
  const patrimonio = texto(op.patrimonio);
  if (!patrimonio) throw new Error('Informe o nº de patrimônio.');
  const motivo = texto(op.motivo);
  if (!motivo) throw new Error('Informe o motivo da desincorporação.');
  if (jaProcessado(ABAS.DES, op.id)) return { msg: 'Já enviado antes', duplicado: true };

  const m = momento(op.quando, op.data);
  const iDesc = CAMPOS.findIndex(c => c[0] === 'descricao');
  const des = acharDesincorporado(patrimonio);
  if (des) throw new Error('Patrimônio ' + patrimonio + ' já foi desincorporado em ' + des.data + '.');
  const linha = acharLinhaBem(patrimonio);
  const sh = aba(ABAS.BENS);
  // Bem da aba Bens: leva todas as informações; bem antigo (só do Wareline): nº e descrição
  const valores = linha ? valoresDoBem(sh, linha) : CAMPOS.map(c => (c[0] === 'patrimonio' ? patrimonio : ''));
  if (!valores[iDesc]) valores[iDesc] = texto(op.descricao);
  if (!valores[iDesc]) throw new Error('Informe a descrição do bem.');

  // Pasta do bem no Drive ("001733 - CADEIRA DE RODAS"): fotos e documentos da incorporação + fotos e termo da baixa
  const pasta = pastaDoBem(patrimonio, valores[iDesc]);
  const iFoto = CAMPOS.findIndex(c => c[0] === 'foto');
  const iDocs = CAMPOS.findIndex(c => c[0] === 'documentos');
  links(valores[iFoto]).concat(links(valores[iDocs])).forEach(u => moverParaPasta(u, pasta));
  const fotos = salvarArquivos(op.fotos, patrimonio, 'foto', pasta, '_BAIXA_').join(' ');
  const termo = salvarArquivos(op.docs, patrimonio, 'doc', pasta, '_TERMO_').join(' ');

  registrar(ABAS.DES, [...valores, motivo, fotos, termo, pasta.getUrl(), false, op.id || '', m.data]);
  if (linha) sh.deleteRow(linha); // sai da aba Bens (a aba é reorganizada no fim do envio)
  return { msg: 'Desincorporado', pasta: pasta.getUrl() };
}

/** Pasta do bem dentro de "Patrimônio - Desincorporados" (reaproveita se já existir). */
function pastaDoBem(patrimonio, descricao) {
  const nome = (patrimonio + ' - ' + descricao).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  const mae = pastaDe('des');
  const ja = mae.getFoldersByName(nome);
  return ja.hasNext() ? ja.next() : mae.createFolder(nome);
}

/** Move um arquivo do app para a pasta (o link continua o mesmo). Arquivo que não existe mais é ignorado. */
function moverParaPasta(url, pasta) {
  const id = idDoLink(url);
  if (!id) return;
  try { DriveApp.getFileById(id).moveTo(pasta); } catch (err) { /* apagado ou sem acesso: segue */ }
}

function idDoLink(url) {
  const m = String(url || '').match(/\/d\/([-\w]{20,})/) || String(url || '').match(/[?&]id=([-\w]{20,})/);
  return m ? m[1] : '';
}

/** Transferência de setor: muda a Localização em Bens e registra em Transferências. */
function transferir(op) {
  const patrimonio = texto(op.patrimonio);
  const destino = texto(op.destino);
  if (!patrimonio) throw new Error('Informe o nº de patrimônio.');
  if (!destino) throw new Error('Informe o setor de destino.');
  if (jaProcessado(ABAS.TRANSF, op.id)) return { msg: 'Já enviado antes', duplicado: true };
  const linha = acharLinhaBem(patrimonio);
  if (!linha) {
    const des = acharDesincorporado(patrimonio);
    if (des) throw new Error('Patrimônio ' + patrimonio + ' foi desincorporado em ' + des.data + '. Não pode ser transferido.');
    throw new Error('Patrimônio ' + patrimonio + ' não encontrado em Bens.');
  }
  const sh = aba(ABAS.BENS);
  const cab = CABECALHOS[ABAS.BENS];
  const col = (c) => cab.indexOf(c) + 1;
  const origem = sh.getRange(linha, col('Localização')).getDisplayValue();
  const descricao = sh.getRange(linha, col('Descrição')).getDisplayValue();
  if (origem.trim().toLowerCase() === destino.toLowerCase()) throw new Error('Patrimônio ' + patrimonio + ' já está em ' + origem + '.');
  const m = momento(op.quando, op.data);
  sh.getRange(linha, col('Localização')).setValue(fixo(destino));
  sh.getRange(linha, col('Atualizado em')).setValue(m.dataHora);
  registrar(ABAS.TRANSF, [patrimonio, descricao, origem, destino, texto(op.motivo), false, op.id || '', m.data]);
  return { msg: 'Transferido para ' + destino };
}

// ───────────────────────── Retiradas (conserto, manutenção, calibração... fora do hospital) ─────────────────────────

/** Linhas da aba Retiradas (com a linha da planilha), já em texto. */
function linhasRetiradasCruas() {
  const sh = aba(ABAS.RET);
  if (sh.getLastRow() < 3) return [];
  const cab = CABECALHOS[ABAS.RET], c = (rot) => cab.indexOf(rot);
  return sh.getRange(3, 1, sh.getLastRow() - 2, cab.length).getDisplayValues()
    .map((r, i) => ({ linha: 3 + i, r: r, num: texto(r[0]), status: texto(r[c('Status')]), codigo: texto(r[c('Retirada')]) }))
    .filter(x => x.num && x.codigo);
}

/** Para o app: [{patrimonio, descricao, empresa, motivo, previsao, status, retorno, retirada, termo, data, ...}] */
function linhasRetiradas() {
  const sh = aba(ABAS.RET);
  const cab = CABECALHOS[ABAS.RET], c = (rot) => cab.indexOf(rot);
  const cruas = linhasRetiradasCruas();
  if (!cruas.length) return [];
  // Links do termo, lidos de uma vez (a célula mostra "TERMO" com link)
  const rich = sh.getRange(3, c('Termo') + 1, sh.getLastRow() - 2, 1).getRichTextValues();
  return cruas.map(x => {
    const r = x.r;
    return {
      patrimonio: r[0], descricao: r[c('Descrição')], marcaModelo: r[c('Marca/Modelo')], setor: r[c('Setor')],
      empresa: r[c('Empresa')], motivo: r[c('Motivo')], previsao: r[c('Previsão de retorno')], status: x.status,
      retorno: r[c('Data do retorno')], obsRetorno: r[c('Obs. do retorno')], retirada: x.codigo,
      responsavel: r[c('Responsável')], termo: urlsDoRich(rich[x.linha - 3][0], r[c('Termo')]), data: r[c('Data')],
    };
  });
}

/** Bem que está fora do hospital agora: devolve o código da retirada ou ''. */
function retiradaAberta(patrimonio) {
  const k = chaveNum(patrimonio);
  const aberta = linhasRetiradasCruas().find(x => chaveNum(x.num) === k && x.status === 'FORA');
  return aberta ? aberta.codigo : '';
}

/**
 * Retirada: vários bens no mesmo termo. op = { id, quando, data?, codigo, empresa{nome,cnpj,telefone}, motivo,
 * previsao ('aaaa-mm-dd' ou ''), responsavel{nome,documento}, bens:[{patrimonio,descricao,marca,modelo,localizacao}], fotos?, docs? (termo) }
 */
function retirar(op) {
  const bens = op.bens || [];
  const empresa = texto(op.empresa && op.empresa.nome);
  if (!bens.length) throw new Error('Nenhum bem na retirada.');
  if (!empresa) throw new Error('Informe a empresa.');
  if (!texto(op.motivo)) throw new Error('Informe o motivo da retirada.');
  if (jaProcessado(ABAS.RET, op.id)) return { msg: 'Já enviado antes', duplicado: true };
  bens.forEach(b => {
    const n = texto(b.patrimonio);
    if (!acharLinhaBem(n)) {
      const des = acharDesincorporado(n);
      throw new Error('Patrimônio ' + n + (des ? ' foi desincorporado em ' + des.data + '.' : ' não encontrado em Bens.'));
    }
    const aberta = retiradaAberta(n);
    if (aberta) throw new Error('Patrimônio ' + n + ' já está fora do hospital (retirada ' + aberta + ').');
  });
  const m = momento(op.quando, op.data);
  const codigo = texto(op.codigo) || ('RET-' + Utilities.formatDate(new Date(), 'GMT', 'yyMMdd-HHmmss'));
  const pasta = pastaRetirada(codigo, empresa, m.data);
  const termo = salvarNaPasta(op.docs, pasta, codigo + ' - Termo').join(' ');
  const fotos = salvarNaPasta(op.fotos, pasta, codigo + ' - Foto da saída').join(' ');
  const previsao = /^\d{4}-\d{2}-\d{2}$/.test(op.previsao || '') ? momento(null, op.previsao).data : '';
  const resp = op.responsavel || {};
  const responsavel = [texto(resp.nome), texto(resp.documento)].filter(String).join(' · ');
  const cab = CABECALHOS[ABAS.RET];
  const sh = aba(ABAS.RET);
  bens.slice().reverse().forEach(b => { // invertido: com o mais recente em cima, o 1º bem fica no alto
    const marcaModelo = [texto(b.marca), texto(b.modelo)].filter(String).join(' / ');
    const r = registrar(ABAS.RET, [texto(b.patrimonio), texto(b.descricao), marcaModelo, texto(b.localizacao), empresa, texto(op.motivo),
      previsao, '', 'FORA', '', '', codigo, responsavel, termo, fotos, pasta.getUrl(), op.id || '', m.data]);
    sh.getRange(r, cab.indexOf('Prazo') + 1).setFormula(formulaPrazo(r));
    sh.getRange(r, cab.indexOf('Previsão de retorno') + 1).setNumberFormat('dd/mm/yyyy');
    sh.getRange(r, cab.indexOf('Data do retorno') + 1).setNumberFormat('dd/mm/yyyy');
  });
  return { msg: 'Retirada ' + codigo + ' registrada', termo: termo };
}

/** Retorno de um bem: op = { id, quando, data?, retirada (código), patrimonio, obs } */
function retornar(op) {
  const k = chaveNum(op.patrimonio);
  const codigo = texto(op.retirada);
  const linhas = linhasRetiradasCruas().filter(x => chaveNum(x.num) === k && (!codigo || x.codigo === codigo));
  if (!linhas.length) throw new Error('Retirada ' + codigo + ' do patrimônio ' + texto(op.patrimonio) + ' não encontrada.');
  const aberta = linhas.find(x => x.status === 'FORA');
  if (!aberta) return { msg: 'Já tinha retornado', duplicado: true };
  const cab = CABECALHOS[ABAS.RET], col = (rot) => cab.indexOf(rot) + 1;
  const sh = aba(ABAS.RET);
  sh.getRange(aberta.linha, col('Status')).setValue('RETORNOU');
  sh.getRange(aberta.linha, col('Data do retorno')).setValue(momento(op.quando, op.data).data).setNumberFormat('dd/mm/yyyy');
  sh.getRange(aberta.linha, col('Obs. do retorno')).setValue(fixo(texto(op.obs)));
  return { msg: 'Retorno registrado' };
}

/** Uma vez: cria as abas Retiradas (busca, mais recente em cima, cores) e Empresas (oculta). */
function migrarRetiradas() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('MIGRACAO_RET') === 'feito') return;
  const ss = planilha();
  aba(ABAS.EMPRESAS);
  const sh = aba(ABAS.RET);
  prepararBusca(sh);
  const cab = CABECALHOS[ABAS.RET];
  coresRetiradas(sh);
  sh.hideColumns(cab.indexOf('ID') + 1);
  ajustarLarguras(sh);
  esconderCadastros(ss);
  props.setProperty('MIGRACAO_RET', 'feito');
}

/** Fórmula do Prazo da linha (endereços normais tipo G5; o Sheets ajusta sozinho quando linhas entram em cima). */
function formulaPrazo(linha) {
  const cab = CABECALHOS[ABAS.RET];
  const P = colLetra(cab.indexOf('Previsão de retorno')) + linha;
  const S = colLetra(cab.indexOf('Status')) + linha;
  const R = colLetra(cab.indexOf('Data do retorno')) + linha;
  return comSeparador('=IF(' + S + '="RETORNOU",IF(OR(' + P + '="",' + R + '=""),"RETORNOU",IF(' + R + '>' + P + ',"RETORNOU COM ATRASO","RETORNOU NO PRAZO")),' +
    'IF(' + P + '="","SEM PREVISÃO",IF(' + P + '<TODAY(),"ATRASADO "&(TODAY()-' + P + ')&IF(TODAY()-' + P + '=1," DIA"," DIAS"),' +
    'IF(' + P + '=TODAY(),"VENCE HOJE","NO PRAZO (faltam "&(' + P + '-TODAY())&IF(' + P + '-TODAY()=1," dia)"," dias)")))))');
}

/**
 * Planilha em português (Brasil) só aceita ";" entre as partes da fórmula; em inglês, ",".
 * Testa uma vez numa célula vazia e guarda a resposta. (Os textos das fórmulas daqui não têm vírgula.)
 */
function separadorFormula() {
  const props = PropertiesService.getScriptProperties();
  let sep = props.getProperty('SEPARADOR');
  if (sep) return sep;
  const sh = aba(ABAS.RET);
  const cel = sh.getRange(2, CABECALHOS[ABAS.RET].indexOf('Previsão de retorno') + 1); // vazia na linha do "Buscar:"
  cel.setFormula('=IF(1=1,1,0)');
  SpreadsheetApp.flush();
  sep = cel.getDisplayValue() === '1' ? ',' : ';';
  cel.clearContent();
  props.setProperty('SEPARADOR', sep);
  return sep;
}

function comSeparador(f) {
  return separadorFormula() === ',' ? f : f.replace(/,/g, ';');
}

/** Uma vez: regrava Prazo e cores com o separador certo (antes saía "erro na análise da fórmula"). */
function migrarRetiradas5() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('MIGRACAO_RET5') === 'feito') return;
  props.deleteProperty('MIGRACAO_RET3');
  migrarRetiradas3();
  coresRetiradas(aba(ABAS.RET));
  props.setProperty('MIGRACAO_RET5', 'feito');
}

/** Uma vez: regrava o Prazo (a versão 2026-12-01b gravava em formato R1C1, que dava ERROR). */
function migrarRetiradas3() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('MIGRACAO_RET3') === 'feito') return;
  const sh = aba(ABAS.RET);
  const cab = CABECALHOS[ABAS.RET];
  const ult = sh.getLastRow();
  if (ult >= 3) {
    const n = ult - 2;
    const vals = sh.getRange(3, 1, n, cab.length).getDisplayValues();
    const iCod = cab.indexOf('Retirada');
    const formulas = vals.map((r, i) => [texto(r[0]) && texto(r[iCod]) ? formulaPrazo(3 + i) : '']);
    sh.getRange(3, cab.indexOf('Prazo') + 1, n, 1).setFormulas(formulas);
  }
  props.setProperty('MIGRACAO_RET3', 'feito');
}

/** Caixinha "Mostrar retornados" na linha 2 da aba Retiradas (coluna Status; o rótulo fica na coluna Prazo). */
function celRetornados() {
  return colLetra(CABECALHOS[ABAS.RET].indexOf('Status')) + '2';
}

/**
 * Caixinha "Mostrar retornados": mostra/esconde e força a tela a redesenhar (sem isso as linhas só apareciam depois de rolar).
 * Marcada: leva a seleção até o 1º retornado, que fica embaixo da lista.
 */
function alternarRetornados(sh) {
  aplicarBusca(sh);
  SpreadsheetApp.flush();
  const caixa = sh.getRange(celRetornados());
  if (caixa.getValue() === true && sh.getLastRow() >= 3) {
    const iSt = CABECALHOS[ABAS.RET].indexOf('Status');
    const st = sh.getRange(3, iSt + 1, sh.getLastRow() - 2, 1).getDisplayValues();
    const k = st.findIndex(r => texto(r[0]) === 'RETORNOU');
    if (k >= 0) { sh.getRange(3 + k, 1).activate(); SpreadsheetApp.flush(); return; }
  }
  sh.getRange('A3').activate(); // volta ao topo e redesenha
  SpreadsheetApp.flush();
  caixa.activate();
}

/** Recria a caixinha "Mostrar retornados" se ela sumiu (apagada sem querer). `forcar` = recria sempre. */
function garantirCaixaRetornados(sh, forcar) {
  const cab = CABECALHOS[ABAS.RET];
  const caixa = sh.getRange(celRetornados());
  const regra = caixa.getDataValidation();
  const ok = regra && regra.getCriteriaType() === SpreadsheetApp.DataValidationCriteria.CHECKBOX;
  if (ok && !forcar) return;
  sh.getRange(2, cab.indexOf('Prazo') + 1).setValue('Mostrar retornados →').setFontWeight('bold')
    .setHorizontalAlignment('right').setFontColor('#1e5e2e');
  caixa.clearContent().insertCheckboxes().setValue(false).setBackground('#e6f4ea');
}

// ── Proteção contra apagar sem querer: cabeçalhos, rótulos e telas geradas pelo script ──
// "Só aviso": ao mexer, o Sheets pergunta "Tem certeza?" (dá para confirmar). O script não é afetado.
const PROTECAO = 'App Patrimônio: protegido contra edição sem querer';

/** Células onde se digita/escolhe (ficam livres). */
function celulasLivres(nome) {
  if (nome === ABAS.RET) return ['B2', celRetornados()];
  if (nome === ABAS.BENS || nome === ABAS.DES) return ['B2', 'D2'];
  if (CELULA_BUSCA[nome]) return [CELULA_BUSCA[nome]];
  if (nome === ABAS.CONSULTA || nome === ABAS.SETOR) return ['B1'];
  return [];
}

function protegerControles(ss) {
  ss = ss || planilha();
  const abas = [ABAS.BENS, ABAS.INC, ABAS.ALT, ABAS.DES, ABAS.TRANSF, ABAS.RET, ABAS.CONSULTA, ABAS.SETOR];
  abas.forEach(nome => {
    const sh = ss.getSheetByName(nome);
    if (!sh) return;
    sh.getProtections(SpreadsheetApp.ProtectionType.RANGE).forEach(p => { if (p.getDescription() === PROTECAO) p.remove(); });
    sh.getProtections(SpreadsheetApp.ProtectionType.SHEET).forEach(p => { if (p.getDescription() === PROTECAO) p.remove(); });
    const livres = celulasLivres(nome);
    const geradas = nome === ABAS.CONSULTA || nome === ABAS.SETOR;
    if (geradas) {
      // Aba inteira é preenchida pelo script: protege tudo, menos a célula de escolha (B1)
      const p = sh.protect().setDescription(PROTECAO).setWarningOnly(true);
      p.setUnprotectedRanges(livres.map(a => sh.getRange(a)));
      return;
    }
    const L = sh.getMaxColumns();
    const proteger = (r) => r.protect().setDescription(PROTECAO).setWarningOnly(true);
    proteger(sh.getRange(1, 1, 1, L)); // cabeçalho
    if (!['Buscar:', 'Ordenar por:'].includes(sh.getRange('A2').getDisplayValue())) return;
    // Linha 2: protege por trechos, pulando as células livres
    const livresCol = livres.map(a => sh.getRange(a).getColumn()).sort((a, b) => a - b);
    let ini = 1;
    livresCol.concat([L + 1]).forEach(c => {
      if (c > ini) proteger(sh.getRange(2, ini, 1, c - ini));
      ini = c + 1;
    });
  });
}

function protegerControlesMenu() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(ABAS.RET);
  if (sh) garantirCaixaRetornados(sh);
  protegerControles(ss);
  SpreadsheetApp.getUi().alert('Pronto: cabeçalhos, rótulos e as abas Consulta/Por Setor estão protegidos. ' +
    'Se mexer neles, o Sheets pede confirmação. As caixas de busca e a caixinha "Mostrar retornados" continuam livres.');
}

/** Uma vez: recria a caixinha e liga a proteção. */
function migrarProtecao() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('MIGRACAO_PROTECAO') === 'feito') return;
  garantirCaixaRetornados(aba(ABAS.RET));
  protegerControles(planilha());
  props.setProperty('MIGRACAO_PROTECAO', 'feito');
}

/** Retiradas: quem está FORA em cima (mais recente primeiro); quem RETORNOU embaixo (retorno mais recente primeiro). */
function ordenarRetiradas(sh) {
  if (!sh || sh.getLastRow() < 4) return;
  const cab = CABECALHOS[ABAS.RET];
  const n = sh.getLastRow() - 2, L = cab.length;
  const vals = sh.getRange(3, 1, n, L).getDisplayValues();
  const iSt = cab.indexOf('Status'), iRet = cab.indexOf('Data do retorno'), iCod = cab.indexOf('Retirada');
  const chaves = vals.map((r, i) => {
    if (!texto(r[0]) || !texto(r[iCod])) return [3e15 + i]; // linha vazia: fim
    if (texto(r[iSt]) !== 'RETORNOU') return [i]; // já estão do mais recente para o mais antigo
    return [1e15 + (99999999 - Number(chaveData(r[iRet]) || 0)) * 1e4 + i];
  });
  if (chaves.every((k, i) => i === 0 || k[0] >= chaves[i - 1][0])) return; // já está em ordem
  sh.insertColumnAfter(sh.getMaxColumns());
  const apoio = sh.getMaxColumns();
  sh.getRange(3, apoio, n, 1).setValues(chaves);
  sh.getRange(3, 1, n, apoio).sort({ column: apoio, ascending: true });
  sh.deleteColumn(apoio);
  // A fórmula do Prazo é regravada: cada linha aponta para ela mesma depois de ordenar
  const v2 = sh.getRange(3, 1, n, L).getDisplayValues();
  sh.getRange(3, cab.indexOf('Prazo') + 1, n, 1)
    .setFormulas(v2.map((r, i) => [texto(r[0]) && texto(r[iCod]) ? formulaPrazo(3 + i) : '']));
}

/** Uma vez: caixinha "Mostrar retornados", cores novas e retornados no fim (escondidos). */
function migrarRetiradas4() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('MIGRACAO_RET4') === 'feito') return;
  const sh = aba(ABAS.RET);
  const cab = CABECALHOS[ABAS.RET];
  garantirCaixaRetornados(sh, true);
  coresRetiradas(sh);
  ordenarRetiradas(sh);
  aplicarBusca(sh);
  props.setProperty('MIGRACAO_RET4', 'feito');
}

/** Cores da aba Retiradas: célula Prazo com cor forte + linha inteira clarinha. */
function coresRetiradas(sh) {
  const cab = CABECALHOS[ABAS.RET];
  const L = (rot) => colLetra(cab.indexOf(rot));
  const linhas = Math.max(sh.getMaxRows() - 2, 1);
  const todas = sh.getRange(3, 1, linhas, cab.length);
  const prazo = sh.getRange(3, cab.indexOf('Prazo') + 1, linhas, 1);
  const st = '$' + L('Status') + '3', prev = '$' + L('Previsão de retorno') + '3';
  const atrasado = '=AND(' + st + '="FORA",' + prev + '<>"",' + prev + '<TODAY())';
  const hoje = '=AND(' + st + '="FORA",' + prev + '<>"",' + prev + '=TODAY())';
  const noPrazo = '=AND(' + st + '="FORA",' + prev + '<>"",' + prev + '>TODAY())';
  const semPrev = '=AND(' + st + '="FORA",' + prev + '="")';
  const voltou = '=' + st + '="RETORNOU"';
  const regra = (f, r) => SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied(comSeparador(f)).setRanges([r]);
  sh.setConditionalFormatRules([
    // Vale a primeira regra que bate: primeiro a célula Prazo (cor forte), depois a linha toda (cor clara)
    regra(atrasado, prazo).setBackground('#c62828').setFontColor('#ffffff').setBold(true).build(),
    regra(hoje, prazo).setBackground('#f9c400').setFontColor('#000000').setBold(true).build(),
    regra(noPrazo, prazo).setBackground('#2e7d32').setFontColor('#ffffff').setBold(true).build(),
    regra(semPrev, prazo).setBackground('#ef8a00').setFontColor('#ffffff').setBold(true).build(),
    regra(voltou, prazo).setBackground('#b7dfc0').setFontColor('#1e5e2e').setBold(true).build(),
    regra(atrasado, todas).setBackground('#fde2e2').build(),
    regra(hoje, todas).setBackground('#fff7d1').build(),
    regra(semPrev, todas).setBackground('#fff0dc').build(),
    regra(voltou, todas).setBackground('#e6f4ea').build(), // retornou: verde clarinho (no prazo fica só a célula verde forte)
  ]);
  prazo.setHorizontalAlignment('center');
}

/** Uma vez: aba Retiradas sem "Lançado no Wareline", com Prazo (cores) e Pasta; arquivos antigos vão para a pasta organizada. */
function migrarRetiradas2() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('MIGRACAO_RET2') === 'feito') return;
  const sh = aba(ABAS.RET);
  const cab = CABECALHOS[ABAS.RET];
  const atual = () => sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
  if (atual().indexOf(LANCADO) >= 0) sh.deleteColumn(atual().indexOf(LANCADO) + 1);
  if (atual().indexOf('Prazo') < 0) sh.insertColumnAfter(atual().indexOf('Previsão de retorno') + 1);
  if (atual().indexOf('Pasta') < 0) sh.insertColumnBefore(atual().indexOf('ID') + 1);
  sh.getRange(1, 1, 1, cab.length).setValues([cab]).setFontWeight('bold').setBackground('#1f4e5f').setFontColor('#ffffff');
  const c = (rot) => cab.indexOf(rot) + 1;
  const ult = sh.getLastRow();
  if (ult >= 3) {
    const n = ult - 2;
    const vals = sh.getRange(3, 1, n, cab.length).getValues();
    const termos = sh.getRange(3, c('Termo'), n, 1).getRichTextValues();
    const fotos = sh.getRange(3, c('Fotos'), n, 1).getRichTextValues();
    const pastas = {};
    vals.forEach((r, i) => {
      const cod = texto(r[c('Retirada') - 1]);
      if (!texto(r[0]) || !cod) return;
      sh.getRange(3 + i, c('Prazo')).setFormula(formulaPrazo(3 + i));
      if (!pastas[cod]) {
        const d = r[c('Data') - 1];
        const serie = d instanceof Date ? (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(1899, 11, 30)) / 86400000 : momento().data;
        pastas[cod] = pastaRetirada(cod, texto(r[c('Empresa') - 1]), serie);
        urlsDoRich(termos[i][0], '').split(' ').concat(urlsDoRich(fotos[i][0], '').split(' '))
          .filter(String).forEach(u => moverParaPasta(u, pastas[cod]));
      }
      sh.getRange(3 + i, c('Pasta')).setRichTextValue(textoLinks(pastas[cod].getUrl(), 'PASTA'));
    });
  }
  coresRetiradas(sh);
  ajustarLarguras(sh);
  props.setProperty('MIGRACAO_RET2', 'feito');
}

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

/** Subpasta com esse nome (reaproveita se já existir). */
function subpasta(mae, nome) {
  nome = nome.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  const ja = mae.getFoldersByName(nome);
  return ja.hasNext() ? ja.next() : mae.createFolder(nome);
}

/** Patrimônio - Retiradas / 2026 / 12 - Dezembro / 01-12-2026 · RET-261201-1 · EMPRESA */
function pastaRetirada(codigo, empresa, serieData) {
  const d = new Date(Math.round((serieData - 25569) * 86400000));
  const ano = d.getUTCFullYear(), mes = d.getUTCMonth(), dia = d.getUTCDate();
  const dois = (x) => ('0' + x).slice(-2);
  const pMes = subpasta(subpasta(pastaDe('ret'), String(ano)), dois(mes + 1) + ' - ' + MESES[mes]);
  return subpasta(pMes, dois(dia) + '-' + dois(mes + 1) + '-' + ano + ' · ' + codigo + (empresa ? ' · ' + empresa : ''));
}

/** Salva com nomes legíveis: "RET-... - Termo.pdf", "RET-... - Foto da saída 2.jpg". */
function salvarNaPasta(lista, pasta, base) {
  if (!lista || !lista.length) return [];
  return lista.map((a, i) => {
    const ext = /pdf/.test(a.mime || '') ? '.pdf' : '.jpg';
    const nome = base + (lista.length > 1 ? ' ' + (i + 1) : '') + ext;
    const blob = Utilities.newBlob(Utilities.base64Decode(a.base64), a.mime || 'image/jpeg', nome);
    return pasta.createFile(blob).getUrl();
  });
}

/** Imagem do cabeçalho do termo: arquivo de imagem com "cabecalho" no nome, solto na pasta "Patrimônio - Retiradas". */
function arquivoCabecalho() {
  const it = pastaDe('ret').getFiles();
  let achado = null;
  while (it.hasNext()) {
    const f = it.next();
    const nome = f.getName().normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    if (/cabecalho/.test(nome) && /^image\//.test(f.getMimeType()) && (!achado || f.getLastUpdated() > achado.getLastUpdated())) achado = f;
  }
  return achado;
}

/** Só o id e a data do arquivo: o app baixa a imagem de novo apenas quando ela muda. */
function infoCabecalho() {
  try {
    const f = arquivoCabecalho();
    return f ? { id: f.getId(), versao: f.getLastUpdated().getTime() } : null;
  } catch (err) { return null; }
}

function lerCabecalho() {
  const f = arquivoCabecalho();
  if (!f) return { cabecalho: null };
  const blob = f.getBlob();
  return { cabecalho: { id: f.getId(), versao: f.getLastUpdated().getTime(), mime: blob.getContentType(), base64: Utilities.base64Encode(blob.getBytes()) } };
}

function lerDados() {
  const linhas = (nome) => {
    const sh = aba(nome);
    return sh.getLastRow() < 2 ? [] : sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getDisplayValues();
  };
  const cabBens = CABECALHOS[ABAS.BENS];
  const iDesc = CAMPOS.findIndex(c => c[0] === 'descricao');
  const ativos = linhasBens(planilha()).map(r => {
    const o = {};
    CAMPOS.forEach(([chave], i) => (o[chave] = r[i]));
    o.status = r[cabBens.indexOf('Status')];
    o.cadastradoEm = r[cabBens.indexOf('Cadastrado em')];
    o.atualizadoEm = r[cabBens.indexOf('Atualizado em')];
    return o;
  });
  // Desincorporados (com todas as informações) também aparecem na Pesquisa do app
  const des = linhasDes(aba(ABAS.DES));
  const cabDes = CABECALHOS[ABAS.DES];
  const jaTem = new Set(ativos.map(b => chaveNum(b.patrimonio)));
  const iDesData = cabDes.indexOf('Data');
  const baixados = des.filter(r => r[0] && !jaTem.has(chaveNum(r[0]))).map(r => {
    const o = {};
    CAMPOS.forEach(([chave], i) => (o[chave] = r[i]));
    o.status = 'DESINCORPORADO';
    o.atualizadoEm = r[iDesData];
    o.desincorporadoEm = r[iDesData];
    o.motivo = r[cabDes.indexOf('Motivo')] || '';
    o.fotosBaixa = r[cabDes.indexOf('Fotos da baixa')] || '';
    o.termo = r[cabDes.indexOf('Termo')] || '';
    o.pasta = r[cabDes.indexOf('Pasta')] || '';
    return o;
  });
  return {
    bens: ativos.concat(baixados),
    grupos: linhas(ABAS.GRUPOS).map(r => ({ nome: r[0] })),
    subgrupos: linhas(ABAS.SUBGRUPOS).map(r => ({ grupo: r[0], nome: r[1] })),
    locais: linhas(ABAS.LOCAIS).map(r => r[0]),
    situacoes: linhas(ABAS.SITUACOES).map(r => r[0]),
    desincorporados: des.map(r => ({ data: r[iDesData], patrimonio: r[0], descricao: r[iDesc], motivo: r[cabDes.indexOf('Motivo')] || '' })),
    empresas: linhas(ABAS.EMPRESAS).map(r => ({ nome: r[0], cnpj: r[1], telefone: r[2] })),
    retiradas: linhasRetiradas(),
    cabecalho: infoCabecalho(),
  };
}

/** Recusa incorporar nº que já existe em Bens ou que já foi desincorporado. */
function conferirNovo(patrimonio) {
  const linha = acharLinhaBem(patrimonio);
  if (linha) {
    const cab = CABECALHOS[ABAS.BENS];
    const r = aba(ABAS.BENS).getRange(linha, 1, 1, cab.length).getDisplayValues()[0];
    const col = (c) => r[cab.indexOf(c)];
    if (col('Status') === 'DESINCORPORADO') {
      throw new Error('Patrimônio ' + patrimonio + ' foi desincorporado em ' + col('Atualizado em').slice(0, 10) + '. Não pode ser incorporado de novo.');
    }
    throw new Error('Patrimônio ' + patrimonio + ' já está incorporado: ' + col('Descrição') + ' – ' + col('Localização') + '.');
  }
  const des = acharDesincorporado(patrimonio);
  if (des) throw new Error('Patrimônio ' + patrimonio + ' foi desincorporado em ' + des.data + '. Não pode ser incorporado de novo.');
  const dono = acharPorAlternativo(patrimonio);
  if (dono) throw new Error('Nº ' + patrimonio + ' já é o nº alternativo do bem ' + dono.patrimonio + ' (' + dono.descricao + ').');
}

/** Um número só pode pertencer a um bem: o nº alternativo não pode existir como nº normal nem como alternativo de outro bem. */
function conferirAlternativo(alt, patrimonio) {
  if (texto(alt) === texto(patrimonio)) throw new Error('O nº alternativo não pode ser igual ao nº de patrimônio.');
  const linha = acharLinhaBem(alt);
  if (linha) throw new Error('Nº alternativo ' + alt + ' já é o nº de patrimônio de outro bem.');
  if (acharDesincorporado(alt)) throw new Error('Nº alternativo ' + alt + ' já foi usado num bem desincorporado.');
  const dono = acharPorAlternativo(alt);
  if (dono) throw new Error('Nº alternativo ' + alt + ' já pertence ao bem ' + dono.patrimonio + ' (' + dono.descricao + ').');
}

function acharPorAlternativo(numero) {
  const sh = aba(ABAS.BENS);
  if (sh.getLastRow() < 2) return null;
  const cab = CABECALHOS[ABAS.BENS];
  const col = cab.indexOf('Nº Patrimônio Alt.') + 1;
  const achado = sh.getRange(2, col, sh.getLastRow() - 1, 1).createTextFinder(numero).matchEntireCell(true).findNext();
  if (!achado) return null;
  const r = sh.getRange(achado.getRow(), 1, 1, cab.length).getDisplayValues()[0];
  return { linha: achado.getRow(), patrimonio: r[0], descricao: r[cab.indexOf('Descrição')] };
}

function acharDesincorporado(patrimonio) {
  const sh = aba(ABAS.DES);
  if (sh.getLastRow() < 2) return null;
  // Colunas A e B = nº de patrimônio e nº alternativo do bem desincorporado
  const achado = sh.getRange(2, 1, sh.getLastRow() - 1, 2).createTextFinder(patrimonio).matchEntireCell(true).findNext();
  return achado ? { data: sh.getRange(achado.getRow(), CABECALHOS[ABAS.DES].indexOf('Data') + 1).getDisplayValue() } : null;
}

// ───────────────────────── Cadastros auxiliares ─────────────────────────

/** Insere ou atualiza uma linha identificada pelas primeiras `nChave` colunas (obrigatórias; as demais são opcionais). */
function salvarAux(nome, nChave, valores, anterior) {
  valores = valores.map(texto);
  if (valores.slice(0, nChave).some(v => !v)) throw new Error('Preencha o nome.');
  const chaveNova = valores.slice(0, nChave);
  let linhaAntiga = anterior ? acharLinhaAux(nome, anterior) : 0;
  const linhaExistente = acharLinhaAux(nome, chaveNova);
  // Renomear: se o nome antigo não existe mais e o novo já existe, é reenvio de algo que já deu certo
  if (anterior && !linhaAntiga && linhaExistente) linhaAntiga = linhaExistente;
  if (linhaExistente && linhaExistente !== linhaAntiga && anterior) throw new Error('Já existe um cadastro com esse nome.');

  const sh = aba(nome);
  const linha = linhaAntiga || linhaExistente;
  if (linha) sh.getRange(linha, 1, 1, valores.length).setValues([valores.map(fixo)]);
  else sh.appendRow(valores.map(fixo));
  sh.getRange(2, 1, Math.max(sh.getLastRow() - 1, 1), sh.getLastColumn()).sort(Array.from({ length: nChave }, (_, i) => i + 1));
  return { msg: 'Salvo' };
}

function excluirAux(nome, chave) {
  const linha = acharLinhaAux(nome, chave);
  if (!linha) return { msg: 'Já não existia' }; // reenvio ou apagado direto na planilha: nada a fazer
  aba(nome).deleteRow(linha);
  return { msg: 'Excluído' };
}

function acharLinhaAux(nome, chave) {
  const sh = aba(nome);
  if (sh.getLastRow() < 2) return 0;
  const dados = sh.getRange(2, 1, sh.getLastRow() - 1, chave.length).getDisplayValues();
  const alvo = chave.map(v => texto(v).toLowerCase());
  const i = dados.findIndex(r => r.every((v, j) => v.trim().toLowerCase() === alvo[j]));
  return i < 0 ? 0 : i + 2;
}

// ───────────────────────── Utilidades ─────────────────────────

function planilha() {
  const id = PropertiesService.getScriptProperties().getProperty('PLANILHA_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
}

/** Devolve a aba; se faltar (ou estiver vazia com cabeçalho antigo), cria/acerta sozinha. */
function aba(nome) {
  const ss = planilha();
  let sh = ss.getSheetByName(nome);
  const cab = CABECALHOS[nome];
  if (!sh) {
    if (!cab) throw new Error('Aba "' + nome + '" não existe. Rode configurarPlanilha.');
    sh = ss.insertSheet(nome);
    if (ABAS_CADASTRO.includes(nome)) sh.hideSheet();
  }
  if (cab && sh.getLastRow() <= 1) {
    const atual = sh.getRange(1, 1, 1, cab.length).getDisplayValues()[0];
    if (atual.join('|') !== cab.join('|')) {
      sh.getRange(1, 1, 1, cab.length).setValues([cab]).setFontWeight('bold').setBackground('#1f4e5f').setFontColor('#ffffff');
      sh.setFrozenRows(1);
    }
  }
  return sh;
}

/** Grava texto exatamente como digitado: o apóstrofo (invisível) impede o Sheets de tirar zeros (001733 → 1733) ou virar data. */
function fixo(v) {
  return typeof v === 'string' && v !== '' ? "'" + v : v;
}

function texto(v) {
  return v === undefined || v === null ? '' : String(v).trim();
}

function normalizarBem(bem) {
  const b = {};
  Object.keys(bem || {}).forEach(k => {
    if (k === 'doacao') b[k] = bem[k] === true || bem[k] === 'Sim' ? 'Sim' : 'Não';
    else b[k] = texto(bem[k]);
  });
  return b;
}

function acharLinhaBem(patrimonio) {
  const sh = aba(ABAS.BENS);
  if (sh.getLastRow() < 2) return 0;
  const achado = sh.getRange(2, 1, sh.getLastRow() - 1, 1)
    .createTextFinder(patrimonio).matchEntireCell(true).findNext();
  return achado ? achado.getRow() : 0;
}

/** Evita duplicar quando o app reenvia uma operação da fila offline. */
function jaProcessado(nome, id) {
  if (!id) return false;
  const sh = aba(nome);
  if (sh.getLastRow() < 2) return false;
  const col = CABECALHOS[nome].indexOf('ID') + 1;
  return !!sh.getRange(2, col, sh.getLastRow() - 1, 1).createTextFinder(id).matchEntireCell(true).findNext();
}

/** Acrescenta um registro (Incorporações/Alterações/Desincorporações) com data formatada e checkbox. */
function registrar(nome, linha) {
  const sh = aba(nome);
  const cab = CABECALHOS[nome];
  let r;
  if (MAIS_RECENTE_EM_CIMA.includes(nome)) {
    // Mais recente em cima (linha 3, logo abaixo do "Buscar:"); data escolhida no passado entra no lugar dela
    const iData = cab.indexOf('Data'), ult = sh.getLastRow();
    // A data chega como número de série do Sheets (momento().data): converte para "aaaammdd" para comparar
    const v = linha[iData];
    const chave = typeof v === 'number' ? Utilities.formatDate(new Date(Math.round((v - 25569) * 86400000)), 'GMT', 'yyyyMMdd') : chaveData(v);
    const datas = ult >= 3 ? sh.getRange(3, iData + 1, ult - 2, 1).getDisplayValues().map(x => chaveData(x[0])) : [];
    let k = datas.findIndex(d => d <= chave);
    if (k < 0) k = datas.length;
    r = 3 + k;
    if (r <= ult) sh.insertRowBefore(r);
    else if (sh.getMaxRows() < r) sh.insertRowsAfter(sh.getMaxRows(), r - sh.getMaxRows());
    sh.getRange(r, 1, 1, sh.getMaxColumns()).clear().clearDataValidations(); // não herda o amarelo do "Buscar:"
    sh.getRange(r, 1, 1, linha.length).setValues([linha.map(fixo)]);
  } else {
    sh.appendRow(linha.map(fixo));
    r = sh.getLastRow();
  }
  sh.getRange(r, cab.indexOf('Data') + 1).setNumberFormat('dd/mm/yyyy');
  if (cab.includes(LANCADO)) sh.getRange(r, cab.indexOf(LANCADO) + 1).insertCheckboxes();
  // Em Alterações, o rótulo do link vem da coluna Campo (Foto ou Documentos)
  const rotuloDe = nome === ABAS.ALT ? () => rotuloColuna(linha[cab.indexOf('Campo')]) : (i, j) => rotuloColuna(cab[j]);
  mascarar(sh.getRange(r, 1, 1, linha.length), rotuloDe);
  return r;
}

// ── Fotos e documentos: a célula mostra "FOTO 1 · FOTO 2" (ou "DOCUMENTO") e cada palavra é um link ──
// No app e no script, o valor é a lista de endereços separados por espaço.
const EH_FOTO = /^https:\/\/drive\.google\.com\//;
const COLS_LINK = { 'Foto': 'FOTO', 'Documentos': 'DOCUMENTO', 'Fotos da baixa': 'FOTO', 'Termo': 'TERMO', 'Pasta': 'PASTA', 'Fotos': 'FOTO' };
const rotuloColuna = (c) => COLS_LINK[c] || 'FOTO';

/** Endereços do Drive dentro de um texto (separados por espaço). */
function links(v) {
  return String(v || '').split(/\s+/).map(x => x.replace(/^'/, '')).filter(x => EH_FOTO.test(x));
}

/** Texto com um link por arquivo: "FOTO" (um só) ou "FOTO 1 · FOTO 2 · FOTO 3". */
function textoLinks(valor, rotulo) {
  const urls = links(valor);
  const rt = SpreadsheetApp.newRichTextValue();
  if (!urls.length) return rt.setText(String(valor || '').replace(/^'/, '')).build();
  const partes = urls.map((u, i) => (urls.length === 1 ? rotulo : rotulo + ' ' + (i + 1)));
  rt.setText(partes.join(' · '));
  let pos = 0;
  partes.forEach((p, i) => { rt.setLinkUrl(pos, pos + p.length, urls[i]); pos += p.length + 3; });
  return rt.build();
}

/** Troca os endereços do Drive no intervalo pelos links com rótulo. rotuloDe(i, j) diz se é FOTO ou DOCUMENTO. */
function mascarar(range, rotuloDe) {
  const v = range.getDisplayValues();
  v.forEach((linha, i) => linha.forEach((x, j) => {
    if (!EH_FOTO.test(x)) return;
    range.getCell(i + 1, j + 1).setRichTextValue(textoLinks(x, rotuloDe ? rotuloDe(i, j) : 'FOTO'));
  }));
}

/** Endereços guardados num valor rico: todos os links (separados por espaço) ou o próprio texto. */
function urlsDoRich(rt, txt) {
  const us = [];
  if (rt) rt.getRuns().forEach(run => { const u = run.getLinkUrl(); if (u && us.indexOf(u) < 0) us.push(u); });
  return us.length ? us.join(' ') : txt;
}

function urlDaCelula(cel) {
  return urlsDoRich(cel.getRichTextValue(), cel.getDisplayValue());
}

/** Linhas de Bens com os endereços reais (e não o texto "FOTO"). */
function linhasBens(ss) {
  const sh = ss.getSheetByName(ABAS.BENS);
  const iStatus = CABECALHOS[ABAS.BENS].indexOf('Status');
  // Só as linhas de bem (pula títulos de setor, linhas em branco e a linha "Ordenar por")
  return linhasComFoto(sh).filter(r => texto(r[0]) && texto(r[iStatus]));
}

/** Todas as linhas (da 2ª em diante) com os endereços reais nas colunas Foto e Documentos. */
function linhasComFoto(sh) {
  if (!sh || sh.getLastRow() < 2) return [];
  const n = sh.getLastRow() - 1;
  const r = sh.getRange(2, 1, n, sh.getLastColumn()).getDisplayValues();
  const cab = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
  Object.keys(COLS_LINK).forEach(nome => {
    const col = cab.indexOf(nome);
    if (col < 0) return;
    sh.getRange(2, col + 1, n, 1).getRichTextValues().forEach((x, i) => (r[i][col] = urlsDoRich(x[0], r[i][col])));
  });
  return r;
}

/** Os campos de um bem (linha da aba Bens), com os endereços reais das fotos e documentos. */
function valoresDoBem(sh, linha) {
  const v = sh.getRange(linha, 1, 1, CAMPOS.length).getDisplayValues()[0];
  CAMPOS.forEach((c, i) => { if (COLS_LINK[c[1]]) v[i] = urlDaCelula(sh.getRange(linha, i + 1)); });
  return v;
}

// ───────────────────────── Aba Bens organizada por setor ─────────────────────────

const ORDENS_BENS = {
  'Descrição': ['descricao', 'grupo', 'subgrupo'],
  'Grupo': ['grupo', 'subgrupo', 'descricao'],
  'Subgrupo': ['subgrupo', 'descricao'],
};
const COR_SETOR = '#fff2cc';

const COR_DESINCORPORADO = '#fdecea'; // vermelho bem claro: linha inteira do bem desincorporado

/** Reescreve a aba Bens agrupada por setor (bens ativos). */
function organizarBens(ss) {
  ss = ss || planilha();
  const sh = ss.getSheetByName(ABAS.BENS);
  if (!sh) return;
  const cab = CABECALHOS[ABAS.BENS];
  const iStatus = cab.indexOf('Status');
  const bens = linhasBens(ss).filter(r => r[iStatus] !== 'DESINCORPORADO').map(r => r.slice(0, cab.length));
  organizarPorSetor(sh, cab, bens, { base: 0, dica: '← como ordenar os bens dentro de cada setor' });
}

/** Linhas de Desincorporações que são registros de bem (pula "Ordenar por", títulos de setor e linhas em branco). */
function linhasDes(sh) {
  const iDesc = CABECALHOS[ABAS.DES].indexOf('Descrição'); // título de setor só tem a coluna A
  return linhasComFoto(sh).filter(r => texto(r[0]) && texto(r[iDesc]) && r[0] !== 'Ordenar por:');
}

/** Reescreve a aba Desincorporações do mesmo jeito que Bens, com a linha de cada bem em vermelho claro. */
function organizarDesincorporados(ss) {
  ss = ss || planilha();
  const sh = ss.getSheetByName(ABAS.DES);
  if (!sh) return;
  const cab = CABECALHOS[ABAS.DES];
  const iData = cab.indexOf('Data'), iLanc = cab.indexOf(LANCADO);
  const regs = linhasDes(sh).map(r => r.slice(0, cab.length));
  organizarPorSetor(sh, cab, regs, {
    base: 0, // os campos do bem começam na coluna A
    dica: '← como ordenar os bens desincorporados dentro de cada setor',
    corBem: COR_DESINCORPORADO,
    colData: iData,
    colCheck: iLanc,
    converter: (r) => r.map((v, j) => (j === iData ? dataDeTexto(v) : j === iLanc ? /^(TRUE|VERDADEIRO)$/i.test(v) : fixo(v))),
  });
}

/** "30/11/2026" → data do Sheets (número de série); outro texto fica como está. */
function dataDeTexto(v) {
  const m = String(v || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return fixo(v);
  return (Date.UTC(+m[3], +m[2] - 1, +m[1]) - Date.UTC(1899, 11, 30)) / 86400000;
}

const colLetra = (i) => (i >= 26 ? String.fromCharCode(64 + Math.floor(i / 26)) : '') + String.fromCharCode(65 + (i % 26));

/**
 * Reescreve a aba agrupada por setor: setores em ordem alfabética, cada um com título amarelo, seus bens,
 * uma linha amarela no fim e uma linha em branco entre setores. Dentro do setor, ordena pelo "Ordenar por" (B2).
 * Lê os dados da própria aba, então mudanças feitas à mão nas linhas dos bens são mantidas.
 * o.base = coluna (0 = A) do Nº de Patrimônio; o.corBem = fundo das linhas de bem;
 * o.colData / o.colCheck = coluna de data e de caixinha (Lançado no Wareline); o.converter = como regravar cada linha.
 */
function organizarPorSetor(sh, cab, dados, o) {
  const L = cab.length;
  const campo = (k) => o.base + CAMPOS.findIndex(c => c[0] === k);
  const iLocal = campo('localizacao');

  // Linha 2: escolha da ordem
  let ordem = texto(sh.getRange('B2').getDisplayValue());
  if (!ORDENS_BENS[ordem]) ordem = 'Descrição';
  const chaves = ORDENS_BENS[ordem].map(campo);
  const cmp = (a, b) => String(a).localeCompare(String(b), 'pt-BR', { sensitivity: 'base', numeric: true });

  // Agrupa por setor (sem diferenciar maiúsculas); "SEM SETOR" fica por último
  const grupos = {};
  dados.forEach(r => {
    const k = texto(r[iLocal]).toUpperCase() || '~SEM SETOR';
    (grupos[k] = grupos[k] || []).push(r);
  });
  const setores = Object.keys(grupos).sort(cmp);
  const converter = o.converter || ((r) => r.map(fixo));

  const vazio = () => new Array(L).fill('');
  const linhas = [vazio()]; // linha 3 em branco
  const titulos = [], amarelas = [], deBem = [];
  setores.forEach(k => {
    const t = vazio(); t[0] = k === '~SEM SETOR' ? 'SEM SETOR' : k;
    titulos.push(3 + linhas.length); linhas.push(t);
    grupos[k].sort((a, b) => {
      for (const c of chaves) { const d = cmp(a[c], b[c]); if (d) return d; }
      return cmp(a[o.base], b[o.base]);
    }).forEach(r => { deBem.push(3 + linhas.length); linhas.push(converter(r)); });
    amarelas.push(3 + linhas.length); linhas.push(vazio());
    linhas.push(vazio());
  });

  const busca = sh.getRange(CELULA_BUSCA[sh.getName()] || 'D2').getDisplayValue(); // mantém o que estava digitado
  // Limpa da linha 2 para baixo (cores, caixinhas e listas antigas) e escreve tudo de uma vez
  const fim = Math.max(sh.getLastRow(), 3);
  sh.showRows(1, sh.getMaxRows()); // a busca é refeita no fim
  sh.getRange(2, 1, fim - 1, sh.getMaxColumns()).clear().clearDataValidations();
  const precisa = 2 + linhas.length;
  if (sh.getMaxRows() < precisa) sh.insertRowsAfter(sh.getMaxRows(), precisa - sh.getMaxRows());
  sh.getRange(3, 1, linhas.length, L).setValues(linhas);

  const a1 = (r) => 'A' + r + ':' + colLetra(L - 1) + r;
  if (titulos.length) sh.getRangeList(titulos.map(a1)).setBackground(COR_SETOR).setFontWeight('bold');
  if (amarelas.length) sh.getRangeList(amarelas.map(a1)).setBackground(COR_SETOR);
  if (o.corBem && deBem.length) sh.getRangeList(deBem.map(a1)).setBackground(o.corBem);
  if (o.colData >= 0) sh.getRange(3, o.colData + 1, linhas.length, 1).setNumberFormat('dd/mm/yyyy');
  if (o.colCheck >= 0 && deBem.length) {
    // insertCheckboxes desmarca tudo: depois regrava o que estava marcado
    sh.getRangeList(deBem.map(r => colLetra(o.colCheck) + r)).insertCheckboxes();
    sh.getRange(3, o.colCheck + 1, linhas.length, 1).setValues(linhas.map(r => [r[o.colCheck]]));
  }

  // Fotos, documentos, termo e pasta como links ("FOTO 1 · FOTO 2"), uma chamada por coluna
  Object.keys(COLS_LINK).forEach(nome => {
    const col = cab.indexOf(nome);
    if (col < 0) return;
    sh.getRange(3, col + 1, linhas.length, 1).setRichTextValues(linhas.map(r => [textoLinks(r[col], COLS_LINK[nome])]));
  });

  // Linha 2: "Ordenar por" com lista
  sh.getRange('A2').setValue('Ordenar por:').setFontWeight('bold');
  sh.getRange('B2').setValue(ordem).setFontWeight('bold').setBackground('#fff3c4')
    .setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(Object.keys(ORDENS_BENS), true).setAllowInvalid(false).build());
  sh.getRange('C2').setValue('Buscar:').setFontWeight('bold').setHorizontalAlignment('right');
  estiloBusca(sh.getRange('D2')).setValue(busca);
  sh.setFrozenRows(2);

  if (cab.indexOf('ID') >= 0) sh.hideColumns(cab.indexOf('ID') + 1);
  ajustarLarguras(sh); // o nome do setor (coluna A) passa por cima das colunas vizinhas
  aplicarBusca(sh);
}

function organizarBensMenu() {
  organizarBens(SpreadsheetApp.getActiveSpreadsheet());
  organizarDesincorporados(SpreadsheetApp.getActiveSpreadsheet());
}

/**
 * Desincorporações passam a guardar todas as informações do bem, e o bem sai da aba Bens.
 * Converte a aba antiga (Data, Hora, Nº, Descrição, Lançado, ID) e tira de Bens os já desincorporados. Roda uma vez.
 */
function migrarDesincorporados() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('MIGRACAO_DES') === 'feito') return;
  const ss = planilha();
  const sh = ss.getSheetByName(ABAS.DES);
  const novo = CABECALHOS[ABAS.DES];
  if (sh) {
    const atual = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getDisplayValues()[0];
    if (atual.join('|') === ['Data', 'Hora', 'Nº Patrimônio', 'Descrição', LANCADO, 'ID'].join('|')) {
      const iDesc = ROTULOS.indexOf('Descrição');                    // posição da descrição entre os campos
      sh.insertColumnsAfter(3, iDesc - 1);                           // campos entre o nº e a descrição
      sh.insertColumnsAfter(3 + iDesc, ROTULOS.length - iDesc - 1);  // campos depois da descrição
      sh.insertColumnsAfter(2 + ROTULOS.length, EXTRAS_DES.length);    // motivo, fotos, termo, pasta
    }
    sh.getRange(1, 1, 1, novo.length).setValues([novo]).setFontWeight('bold').setBackground('#1f4e5f').setFontColor('#ffffff');
  }
  // Bens marcados DESINCORPORADO: completa a linha em Desincorporações e tira de Bens
  const bensSh = ss.getSheetByName(ABAS.BENS);
  const iStatus = CABECALHOS[ABAS.BENS].indexOf('Status');
  if (bensSh && sh && bensSh.getLastRow() > 1) {
    const vals = linhasComFoto(bensSh); // linha i = linha i + 2 da aba
    const desNums = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 1).getDisplayValues().map(r => chaveNum(r[0])) : [];
    for (let i = vals.length - 1; i >= 0; i--) {
      const r = vals[i];
      if (r[iStatus] !== 'DESINCORPORADO') continue;
      const campos = r.slice(0, CAMPOS.length);
      const j = desNums.indexOf(chaveNum(r[0]));
      if (j >= 0) {
        sh.getRange(j + 2, 1, 1, campos.length).setValues([campos.map(fixo)]);
        mascarar(sh.getRange(j + 2, 1, 1, campos.length), (i, k) => rotuloColuna(ROTULOS[k]));
      } else {
        const m = momento();
        registrar(ABAS.DES, [...campos, ...EXTRAS_DES.map(() => ''), false, '', m.data]);
      }
      bensSh.deleteRow(i + 2);
    }
  }
  props.setProperty('MIGRACAO_DES', 'feito');
  organizarBens(ss);
}

/** Data/hora da operação no fuso da planilha. Usa o horário em que foi feita no celular (mesmo se enviada depois). */
/** `data` (aaaa-mm-dd, opcional) = dia escolhido no app. */
function momento(quando, data) {
  const d = quando ? new Date(quando) : new Date();
  const tz = planilha().getSpreadsheetTimeZone();
  const hoje = Utilities.formatDate(d, tz, 'yyyy-MM-dd');
  const outroDia = /^\d{4}-\d{2}-\d{2}$/.test(data || '') && data !== hoje ? data : '';
  const [y, mo, dia] = (outroDia || hoje).split('-').map(Number);
  const dd = ('0' + dia).slice(-2) + '/' + ('0' + mo).slice(-2) + '/' + y;
  return {
    data: (Date.UTC(y, mo - 1, dia) - Date.UTC(1899, 11, 30)) / 86400000, // número de série de data do Sheets
    dataHora: dd, // Cadastrado em / Atualizado em: só a data (a hora não é usada)
  };
}

/** Fotos do app antigo vinham em `foto`; as novas vêm na lista `fotos`. */
function novasFotos(op) {
  return op.fotos || (op.foto ? [op.foto] : []);
}

const PASTAS = {
  foto: ['PASTA_FOTOS_ID', 'Patrimônio - Fotos'],
  doc: ['PASTA_DOCS_ID', 'Patrimônio - Documentos'],
  des: ['PASTA_DES_ID', 'Patrimônio - Desincorporados'],
  ret: ['PASTA_RET_ID', 'Patrimônio - Retiradas'],
};

function pastaDe(tipo) {
  const [prop, nome] = PASTAS[tipo];
  const props = PropertiesService.getScriptProperties();
  try {
    return DriveApp.getFolderById(props.getProperty(prop));
  } catch (err) {
    const pasta = DriveApp.createFolder(nome);
    props.setProperty(prop, pasta.getId());
    return pasta;
  }
}

/**
 * Salva fotos (JPEG) ou documentos (PDF) no Drive e devolve os endereços, na mesma ordem.
 * `pasta`/`marca` opcionais: desincorporação salva na pasta do bem com nome NUM_BAIXA_... ou NUM_TERMO_...
 */
function salvarArquivos(lista, patrimonio, tipo, pasta, marca) {
  if (!lista || !lista.length) return [];
  pasta = pasta || pastaDe(tipo);
  const quando = Utilities.formatDate(new Date(), 'GMT', 'yyyyMMdd-HHmmss');
  return lista.map((a, i) => {
    const ext = /pdf/.test(a.mime || '') ? '.pdf' : '.jpg';
    const nome = patrimonio + (marca || (tipo === 'doc' ? '_DOC_' : '_')) + quando + '_' + (i + 1) + ext;
    const blob = Utilities.newBlob(Utilities.base64Decode(a.base64), a.mime || 'image/jpeg', nome);
    return pasta.createFile(blob).getUrl();
  });
}

/** Devolve a foto do bem (só arquivos da pasta do app) para o app mostrar na ficha. */
function lerFoto(url) {
  const id = idDoLink(url);
  if (!id) throw new Error('Link de foto inválido.');
  const arq = DriveApp.getFileById(id);
  const props = PropertiesService.getScriptProperties();
  const pastas = [props.getProperty('PASTA_FOTOS_ID'), props.getProperty('PASTA_DOCS_ID')];
  const desId = props.getProperty('PASTA_DES_ID');
  let daPasta = false;
  const pais = arq.getParents();
  while (pais.hasNext()) {
    const pai = pais.next();
    if (pastas.indexOf(pai.getId()) >= 0) daPasta = true;
    // pasta de um bem desincorporado ("Patrimônio - Desincorporados / 001733 - ...")
    const avos = pai.getParents();
    while (avos.hasNext()) if (avos.next().getId() === desId) daPasta = true;
  }
  if (!daPasta) throw new Error('Esse arquivo não está nas pastas do app.');
  const b = arq.getBlob();
  return { base64: Utilities.base64Encode(b.getBytes()), mime: b.getContentType() || 'image/jpeg' };
}

/**
 * Colunas o mais estreitas possível, para caber mais na tela: a largura vem do conteúdo (não do cabeçalho,
 * que quebra em linhas), com limites. Texto longo (descrição, especificação) para em 220 px e os links ficam estreitos.
 * Ignora a linha "Ordenar por" e os títulos de setor (só a coluna A preenchida: passam por cima das vizinhas).
 */
function ajustarLarguras(sh, linhaCab) {
  if (!sh || sh.getLastColumn() < 1) return;
  linhaCab = linhaCab || 1;
  const n = sh.getLastColumn();
  const cab = sh.getRange(linhaCab, 1, 1, n).getDisplayValues()[0];
  const ultima = sh.getLastRow();
  const dados = ultima > linhaCab ? sh.getRange(linhaCab + 1, 1, ultima - linhaCab, n).getDisplayValues()
    .filter(r => r[0] !== 'Ordenar por:' && r[0] !== 'Buscar:' && r.slice(1).some(v => v !== '')) : [];
  const px = (t) => Math.ceil(String(t).length * 7.2) + 12;
  cab.forEach((c, i) => {
    if (sh.isColumnHiddenByUser(i + 1)) return;
    const palavra = Math.max(...String(c).split(/\s+/).map(p => p.length), 4); // cabeçalho quebra só entre palavras
    let w = px('x'.repeat(palavra));
    dados.forEach(r => { w = Math.max(w, px(r[i])); });
    if (c === LANCADO) w = 70;
    const max = COLS_LINK[c] ? 90 : /Descri|Especifica|Detalhe|Valor|Motivo/.test(c) ? 220 : 150;
    sh.setColumnWidth(i + 1, Math.min(Math.max(w, 45), max));
    sh.getRange(1, i + 1, sh.getMaxRows(), 1).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
  });
  sh.getRange(linhaCab, 1, 1, n).setWrap(true).setVerticalAlignment('middle'); // cabeçalho em 2-3 linhas
  // Linha do "Ordenar por"/"Buscar:": as dicas passam por cima das colunas vizinhas (não cortam)
  if (linhaCab === 1 && ['Ordenar por:', 'Buscar:'].includes(sh.getRange('A2').getDisplayValue())) {
    sh.getRange(2, 1, 1, sh.getMaxColumns()).setWrapStrategy(SpreadsheetApp.WrapStrategy.OVERFLOW);
  }
}

/**
 * Tira a coluna Hora e passa a Data para o fim (Incorporações, Alterações, Desincorporações, Transferências);
 * em Bens, "Cadastrado em"/"Atualizado em" ficam só com a data. Esconde a coluna ID. Roda uma vez.
 */
function migrarSemHora() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('MIGRACAO_SEM_HORA2') === 'feito') return; // 2ª tentativa: a 1ª (moveColumns) falhava
  const ss = planilha();
  const ehData = (v) => /^\d{2}\/\d{2}\/\d{4}/.test(texto(v));
  const ehHora = (v) => /^\d{1,2}:\d{2}/.test(texto(v));
  [ABAS.INC, ABAS.ALT, ABAS.DES, ABAS.TRANSF].forEach(nome => {
    const sh = ss.getSheetByName(nome);
    if (!sh || sh.getLastColumn() < 2) return;
    const novo = CABECALHOS[nome];
    const cab = () => sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0].map(texto);
    // Olha os DADOS (não só o cabeçalho): linhas no formato antigo têm data na coluna A e hora na B
    const ab = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 2).getDisplayValues() : [];
    const dataEmA = ab.some(r => ehData(r[0]));
    const horaEmB = ab.some(r => ehHora(r[1]));
    const ordem = nome === ABAS.DES ? texto(sh.getRange('B2').getDisplayValue()) : ''; // "Ordenar por" escolhido
    let iHora = cab().indexOf('Hora');
    if (iHora < 0 && dataEmA && horaEmB) iHora = 1;
    if (iHora >= 0) sh.deleteColumn(iHora + 1);
    const iData = dataEmA ? 0 : cab().indexOf('Data');
    const fim = novo.length; // a Data vai para a última coluna
    if (iData >= 0 && iData !== fim - 1) {
      // Nova coluna no fim, copia a Data (com formato) e apaga a antiga
      sh.insertColumnAfter(fim); // sem a Hora, a aba antiga tem exatamente `fim` colunas
      sh.getRange(1, iData + 1, sh.getMaxRows(), 1).copyTo(sh.getRange(1, fim + 1, sh.getMaxRows(), 1));
      sh.deleteColumn(iData + 1);
    }
    sh.getRange(1, 1, 1, novo.length).setValues([novo]).setFontWeight('bold').setBackground('#1f4e5f').setFontColor('#ffffff');
    if (ORDENS_BENS[ordem]) sh.getRange('B2').setValue(ordem);
    sh.hideColumns(novo.indexOf('ID') + 1);
  });
  const bens = ss.getSheetByName(ABAS.BENS);
  if (bens && bens.getLastRow() > 1) {
    const cab = CABECALHOS[ABAS.BENS];
    ['Cadastrado em', 'Atualizado em'].forEach(c => {
      const r = bens.getRange(2, cab.indexOf(c) + 1, bens.getLastRow() - 1, 1);
      r.setValues(r.getDisplayValues().map(([v]) => [fixo(String(v).replace(/^(\d{2}\/\d{2}\/\d{4}).*$/, '$1'))]));
    });
  }
  organizarBens(ss);
  organizarDesincorporados(ss);
  [ABAS.INC, ABAS.ALT, ABAS.TRANSF].forEach(n => ajustarLarguras(ss.getSheetByName(n)));
  const cons = ss.getSheetByName(ABAS.CONSULTA);
  if (cons) larguraConsulta(cons);
  atualizarVisoes(ss);
  props.setProperty('MIGRACAO_SEM_HORA2', 'feito');
}

/** Ajustes em planilhas já em uso. Roda uma vez sozinho (no próximo envio do app). */
function migrarPlanilha() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('MIGRACAO') === 'sem-codigos') return;
  const ss = planilha();
  // Tira as colunas de código (não são usadas)
  [ABAS.BENS, ABAS.INC, ABAS.GRUPOS, ABAS.SUBGRUPOS].forEach(nome => {
    const sh = ss.getSheetByName(nome);
    if (!sh || sh.getLastColumn() < 1) return;
    const cab = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
    for (let i = cab.length - 1; i >= 0; i--) {
      if (['Cód. Grupo', 'Cód. Subgrupo', 'Código'].includes(cab[i])) sh.deleteColumn(i + 1);
    }
  });
  // Situações fixas do app
  const sit = ss.getSheetByName(ABAS.SITUACOES);
  if (sit) {
    if (sit.getLastRow() > 1) sit.getRange(2, 1, sit.getLastRow() - 1, sit.getLastColumn()).clearContent();
    sit.getRange(2, 1, SITUACOES.length, 1).setValues(SITUACOES.map(s => [s]));
  }
  [ABAS.BENS, ABAS.INC, ABAS.ALT, ABAS.DES, ABAS.GRUPOS, ABAS.SUBGRUPOS, ABAS.LOCAIS].forEach(n => ajustarLarguras(ss.getSheetByName(n)));
  props.setProperty('MIGRACAO', 'sem-codigos');
}

/** Fotos já gravadas como endereço viram "FOTO" com link. Roda uma vez. */
function migrarFotos() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('MIGRACAO_FOTO') === 'feito') return;
  const ss = planilha();
  [ABAS.BENS, ABAS.INC, ABAS.ALT].forEach(nome => {
    const sh = ss.getSheetByName(nome);
    if (sh && sh.getLastRow() > 1) mascarar(sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()));
  });
  props.setProperty('MIGRACAO_FOTO', 'feito');
}

/** Coluna "Documentos" logo depois de "Foto" em Bens, Incorporações e Desincorporações. Roda uma vez. */
function migrarDocumentos() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('MIGRACAO_DOCS') === 'feito') return;
  const ss = planilha();
  [ABAS.BENS, ABAS.INC, ABAS.DES].forEach(nome => {
    const sh = ss.getSheetByName(nome);
    if (!sh || sh.getLastColumn() < 1) return;
    const cab = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
    const iFoto = cab.indexOf('Foto');
    if (iFoto < 0 || cab.indexOf('Documentos') >= 0) return;
    sh.insertColumnAfter(iFoto + 1);
    sh.getRange(2, iFoto + 2, Math.max(sh.getMaxRows() - 1, 1), 1).clearDataValidations().clearFormat();
    sh.getRange(1, iFoto + 2).setValue('Documentos').setFontWeight('bold').setBackground('#1f4e5f').setFontColor('#ffffff');
  });
  props.setProperty('MIGRACAO_DOCS', 'feito');
}

/** Desincorporações: colunas Motivo, Fotos da baixa, Termo e Pasta antes de "Lançado no Wareline". Roda uma vez. */
function migrarBaixas() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('MIGRACAO_BAIXA') === 'feito') return;
  const sh = planilha().getSheetByName(ABAS.DES);
  if (sh && sh.getLastColumn() > 0) {
    const cab = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
    const iDocs = cab.indexOf('Documentos');
    // Só no formato com todos os campos do bem (o formato antigo de 6 colunas é convertido por migrarDesincorporados)
    if (iDocs >= 0 && cab.indexOf('Motivo') < 0) {
      sh.insertColumnsAfter(iDocs + 1, EXTRAS_DES.length);
      sh.getRange(2, iDocs + 2, Math.max(sh.getMaxRows() - 1, 1), EXTRAS_DES.length).clearDataValidations().clearFormat();
      sh.getRange(1, iDocs + 2, 1, EXTRAS_DES.length).setValues([EXTRAS_DES])
        .setFontWeight('bold').setBackground('#1f4e5f').setFontColor('#ffffff');
    }
  }
  props.setProperty('MIGRACAO_BAIXA', 'feito');
}

/** Primeira organização da aba Desincorporações por setor. Roda uma vez. */
function migrarDesPorSetor() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('MIGRACAO_DES_SETOR') === 'feito') return;
  organizarDesincorporados(planilha());
  props.setProperty('MIGRACAO_DES_SETOR', 'feito');
}

// ───────────────────────── Configuração (rodar uma vez) ─────────────────────────

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Patrimônio')
    .addItem('Buscar bem (painel em tempo real)', 'abrirPainelBusca')
    .addSeparator()
    .addItem('Configurar planilha', 'configurarPlanilha')
    .addItem('Atualizar Consulta e Por Setor', 'atualizarVisoesMenu')
    .addItem('Organizar Bens e Desincorporações por setor', 'organizarBensMenu')
    .addItem('Mostrar abas de cadastro', 'mostrarCadastros')
    .addItem('Esconder abas de cadastro', 'esconderCadastrosMenu')
    .addItem('Proteger cabeçalhos e controles', 'protegerControlesMenu')
    .addItem('Mostrar token do app', 'mostrarToken')
    .addToUi();
}

function configurarPlanilha() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const props = PropertiesService.getScriptProperties();
  props.setProperty('PLANILHA_ID', ss.getId());
  migrarPlanilha(); // antes de gravar os cabeçalhos novos
  migrarFotos();
  migrarDocumentos();
  migrarBaixas();
  migrarDesincorporados();
  migrarDesPorSetor();
  migrarSemHora();
  migrarBusca();
  migrarRetiradas();

  Object.keys(CABECALHOS).forEach(nome => {
    const cab = CABECALHOS[nome];
    const sh = ss.getSheetByName(nome) || ss.insertSheet(nome);
    sh.getRange(1, 1, 1, cab.length).setValues([cab])
      .setFontWeight('bold').setBackground('#1f4e5f').setFontColor('#ffffff');
    if (!CELULA_BUSCA[nome]) sh.setFrozenRows(1); // essas duas têm a linha "Ordenar por" (2 fixas)
    // Textos que não podem virar número (zeros à esquerda): nº patrimônio e códigos
    const colsTexto = cab.map((c, i) => (/^(Nº|Cód|Código|ID)/.test(c) ? i + 1 : 0)).filter(Boolean);
    colsTexto.forEach(c => sh.getRange(2, c, sh.getMaxRows() - 1, 1).setNumberFormat('@'));
    if (cab.indexOf('Data') >= 0) sh.getRange(2, cab.indexOf('Data') + 1, sh.getMaxRows() - 1, 1).setNumberFormat('dd/mm/yyyy');
    if (cab.indexOf('ID') >= 0) sh.hideColumns(cab.indexOf('ID') + 1);
  });
  MAIS_RECENTE_EM_CIMA.forEach(n => prepararBusca(ss.getSheetByName(n)));
  Object.keys(CABECALHOS).forEach(nome => ajustarLarguras(ss.getSheetByName(nome)));

  configurarConsulta(ss);
  configurarPorSetor(ss);

  // Remove a aba antiga "Por Dia" e a aba padrão vazia
  const antiga = ss.getSheetByName('Por Dia');
  if (antiga) ss.deleteSheet(antiga);
  ['Página1', 'Sheet1', 'Planilha1'].forEach(n => {
    const sh = ss.getSheetByName(n);
    if (sh && sh.getLastRow() === 0) ss.deleteSheet(sh);
  });

  // Ordem das abas; cadastros ficam ocultos (são mexidos pelo app)
  const ordem = [ABAS.CONSULTA, ABAS.SETOR, ABAS.BENS, ABAS.INC, ABAS.DES, ABAS.TRANSF, ABAS.RET, ABAS.ALT];
  const ocultas = ABAS_CADASTRO;
  [...ordem, ...ocultas].forEach((nome, i) => {
    const sh = ss.getSheetByName(nome);
    sh.showSheet(); ss.setActiveSheet(sh); ss.moveActiveSheet(i + 1);
  });
  ss.setActiveSheet(ss.getSheetByName(ABAS.CONSULTA));
  ocultas.forEach(nome => ss.getSheetByName(nome).hideSheet());
  atualizarVisoes(ss);

  if (!props.getProperty('TOKEN')) props.setProperty('TOKEN', Utilities.getUuid().replace(/-/g, ''));
  const msg = 'Planilha configurada!\n\nToken do app (guarde, vai na tela de Configurações do app):\n' + props.getProperty('TOKEN');
  Logger.log(msg);
  try { SpreadsheetApp.getUi().alert(msg); } catch (err) { /* rodado pelo editor: veja o Registro de execução */ }
}

// ───────────────────────── Abas de consulta (preenchidas pelo script) ─────────────────────────

const COR_TITULO = '#1f4e5f';
const ACAO_COR = { 'Incorporação': '#d9f2e3', 'Alteração': '#fff0c2', 'Desincorporação': '#fbd9d6', 'Transferência': '#dbe8fb',
  'Retirada': '#ffe0c2', 'Retorno': '#e3dcf5' };

/** "001733" e "1733" contam como o mesmo número. */
const chaveNum = (v) => texto(v).replace(/^0+(?=\d)/, '').toLowerCase();

function linhasDe(ss, nome) {
  const sh = ss.getSheetByName(nome);
  return !sh || sh.getLastRow() < 2 ? [] : sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getDisplayValues();
}

function cabecalhoEntrada(sh, rotulo, dica) {
  sh.getRange('A1').setValue(rotulo).setFontWeight('bold');
  sh.getRange('B1').setBackground('#fff3c4').setFontWeight('bold').setFontSize(12)
    .setBorder(true, true, true, true, false, false, '#c9a400', SpreadsheetApp.BorderStyle.SOLID);
  sh.getRange('C1').setValue(dica).setFontColor('#888888');
  sh.setFrozenRows(1);
}

function configurarConsulta(ss) {
  const sh = ss.getSheetByName(ABAS.CONSULTA) || ss.insertSheet(ABAS.CONSULTA);
  cabecalhoEntrada(sh, 'Nº Patrimônio:', '← digite o nº (completo ou parte dele), o nº da plaqueta antiga ou parte da descrição e tecle Enter');
  sh.getRange('B1').setNumberFormat('@');
  larguraConsulta(sh);
}

/** Consulta: A = rótulo/movimento, B = valor/detalhe (texto longo quebra a linha), C = data/nº alt., D = setor. */
function larguraConsulta(sh) {
  [130, 300, 95, 150, 90].forEach((w, i) => sh.setColumnWidth(i + 1, w));
}

function configurarPorSetor(ss) {
  const sh = ss.getSheetByName(ABAS.SETOR) || ss.insertSheet(ABAS.SETOR);
  cabecalhoEntrada(sh, 'Setor:', '← escolha o setor na lista');
  const locais = ss.getSheetByName(ABAS.LOCAIS).getRange('A2:A');
  sh.getRange('B1').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInRange(locais, true).setAllowInvalid(false).build());
  sh.setColumnWidth(2, 180);
}

/** Gatilho simples: ao digitar na célula B1 de Consulta ou Por Setor, preenche a aba. */
function onEdit(e) {
  if (!e) return;
  const nome = e.range.getSheet().getName();
  if (nome === ABAS.BENS && e.range.getA1Notation() === 'B2') return organizarBens(e.source);
  if (nome === ABAS.DES && e.range.getA1Notation() === 'B2') return organizarDesincorporados(e.source);
  if (CELULA_BUSCA[nome] === e.range.getA1Notation()) return aplicarBusca(e.range.getSheet());
  if (nome === ABAS.RET && e.range.getA1Notation() === celRetornados()) return alternarRetornados(e.range.getSheet());
  if (e.range.getA1Notation() !== 'B1') return;
  if (nome === ABAS.CONSULTA) preencherConsulta(e.source);
  if (nome === ABAS.SETOR) preencherPorSetor(e.source);
}

function atualizarVisoes(ss) {
  preencherConsulta(ss);
  preencherPorSetor(ss);
}

function atualizarVisoesMenu() {
  atualizarVisoes(SpreadsheetApp.getActiveSpreadsheet());
}

function mostrarCadastros() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ABAS_CADASTRO.forEach(n => { const sh = ss.getSheetByName(n); if (sh) sh.showSheet(); });
}

const ABAS_CADASTRO = [ABAS.GRUPOS, ABAS.SUBGRUPOS, ABAS.LOCAIS, ABAS.SITUACOES, ABAS.EMPRESAS];

function esconderCadastrosMenu() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  // Não dá para esconder a aba que está aberta: vai para a Consulta antes
  if (ABAS_CADASTRO.includes(ss.getActiveSheet().getName())) ss.setActiveSheet(ss.getSheetByName(ABAS.CONSULTA) || ss.getSheets()[0]);
  esconderCadastros(ss);
}

/** Grupos, Subgrupos, Localizações e Situações: o app mexe nelas, não precisam ficar à vista. */
function esconderCadastros(ss) {
  ABAS_CADASTRO.forEach(n => {
    const sh = ss.getSheetByName(n);
    try { if (sh) sh.hideSheet(); } catch (err) { /* aba aberta na tela de alguém: fica para a próxima */ }
  });
}

// ───────────────────────── Busca nas abas (Bens, Desincorporações, Incorporações, Alterações, Transferências) ─────────────────────────

/** Onde se digita a busca em cada aba. Em Bens/Desincorporações a linha 2 também tem o "Ordenar por". */
const CELULA_BUSCA = { [ABAS.BENS]: 'D2', [ABAS.DES]: 'D2', [ABAS.INC]: 'B2', [ABAS.ALT]: 'B2', [ABAS.TRANSF]: 'B2', [ABAS.RET]: 'B2' };
/** Abas de registro: o mais recente fica em cima (logo abaixo da busca). */
const MAIS_RECENTE_EM_CIMA = [ABAS.INC, ABAS.ALT, ABAS.TRANSF, ABAS.RET];

const semAcento = (v) => texto(v).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
/** "30/11/2026" → "20261130" (dá para comparar como texto); outro valor → "". */
const chaveData = (v) => { const m = texto(v).replace(/^'/, '').match(/^(\d{2})\/(\d{2})\/(\d{4})/); return m ? m[3] + m[2] + m[1] : ''; };

function estiloBusca(r) {
  return r.setBackground('#fff3c4').setFontWeight('bold').setNumberFormat('@')
    .setBorder(true, true, true, true, false, false, '#c9a400', SpreadsheetApp.BorderStyle.SOLID);
}

/** Incorporações/Alterações/Transferências: linha 2 = "Buscar:" + caixa amarela (insere a linha se ainda não existe). */
function prepararBusca(sh) {
  if (!sh) return;
  if (sh.getRange('A2').getDisplayValue() !== 'Buscar:') {
    sh.insertRowAfter(1);
    sh.getRange(2, 1, 1, sh.getMaxColumns()).clear().clearDataValidations();
  }
  sh.getRange('A2').setValue('Buscar:').setFontWeight('bold');
  estiloBusca(sh.getRange('B2'));
  sh.setFrozenRows(2);
  aplicarBusca(sh);
}

/** Põe o mais recente em cima (pela coluna Data; no mesmo dia, o lançado por último primeiro). */
function ordenarRecentes(sh) {
  if (!sh || sh.getLastRow() < 4) return;
  const iData = CABECALHOS[sh.getName()].indexOf('Data');
  const n = sh.getLastRow() - 2, L = sh.getLastColumn();
  const datas = sh.getRange(3, iData + 1, n, 1).getDisplayValues();
  sh.insertColumnAfter(L); // coluna de apoio só para ordenar
  sh.getRange(3, L + 1, n, 1).setValues(datas.map((d, i) => [Number(chaveData(d[0]) || 0) * 1e6 + i]));
  sh.getRange(3, 1, n, L + 1).sort({ column: L + 1, ascending: false });
  sh.deleteColumn(L + 1);
}

/**
 * Mostra só as linhas cujo Nº (ou Nº alternativo) contém o que foi digitado, ou cuja Descrição contém o texto
 * (sem diferenciar maiúsculas e acentos). Em Bens/Desincorporações, o título do setor dos achados continua visível.
 * Busca vazia = mostra tudo. Ao lado da caixa aparece quantos foram encontrados.
 */
function aplicarBusca(sh) {
  if (!sh) return;
  const nome = sh.getName(), cel = CELULA_BUSCA[nome];
  if (!cel) return;
  const rDica = sh.getRange(cel).offset(0, 1);
  const busca = semAcento(sh.getRange(cel).getDisplayValue());
  const ult = sh.getLastRow();
  if (ult >= 3) sh.showRows(3, ult - 2);
  if (nome === ABAS.RET) garantirCaixaRetornados(sh);
  // Retiradas: os que já retornaram ficam escondidos, a não ser que a caixinha "Mostrar retornados" esteja marcada.
  // Com algo digitado na busca, aparecem todos os que batem (inclusive retornados): busca = histórico do bem.
  const esconderRet = nome === ABAS.RET && !busca && sh.getRange(celRetornados()).getValue() !== true;
  if (!busca) rDica.setValue('← digite o nº ou parte da descrição e tecle Enter').setFontColor('#888888').setFontWeight('normal');
  if ((!busca && !esconderRet) || ult < 3) return;
  const cab = CABECALHOS[nome], n = ult - 2;
  const iSt = cab.indexOf('Status');
  const iNum = cab.indexOf('Nº Patrimônio'), iAlt = cab.indexOf('Nº Patrimônio Alt.'), iDesc = cab.indexOf('Descrição');
  const num = chaveNum(busca);
  const vals = sh.getRange(3, 1, n, cab.length).getDisplayValues();
  const ver = new Array(n).fill(false);
  let titulo = -1, achados = 0;
  vals.forEach((r, i) => {
    const desc = texto(r[iDesc]);
    if (!desc) { if (texto(r[0])) titulo = i; return; } // título de setor (só a coluna A) ou linha vazia
    if (esconderRet && texto(r[iSt]) === 'RETORNOU') return;
    const ok = !busca || chaveNum(r[iNum]).includes(num) || (iAlt >= 0 && texto(r[iAlt]) !== '' && chaveNum(r[iAlt]).includes(num))
      || semAcento(desc).includes(busca);
    if (!ok) return;
    ver[i] = true; achados++;
    if (titulo >= 0) ver[titulo] = true;
  });
  // Esconde de uma vez cada trecho seguido de linhas que não batem
  let ini = -1;
  for (let i = 0; i <= n; i++) {
    if (i < n && !ver[i]) { if (ini < 0) ini = i; }
    else if (ini >= 0) { sh.hideRows(3 + ini, i - ini); ini = -1; }
  }
  if (busca) rDica.setValue(achados ? achados + ' encontrado(s) · apague a busca para ver tudo' : 'Nada encontrado · apague a busca para ver tudo')
    .setFontColor(achados ? '#1f4e5f' : '#c62828').setFontWeight('bold');
}

/** Uma vez: linha de busca nas abas, mais recente em cima e abas de cadastro escondidas. */
function migrarBusca() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('MIGRACAO_BUSCA') === 'feito') return;
  const ss = planilha();
  MAIS_RECENTE_EM_CIMA.forEach(n => {
    const sh = ss.getSheetByName(n);
    if (!sh) return;
    prepararBusca(sh);
    ordenarRecentes(sh);
  });
  organizarBens(ss);
  organizarDesincorporados(ss);
  esconderCadastros(ss);
  props.setProperty('MIGRACAO_BUSCA', 'feito');
}

function limparAbaixo(sh) {
  const n = Math.max(sh.getMaxRows() - 2, 1);
  sh.getRange(3, 1, n, sh.getMaxColumns()).clear().clearDataValidations();
}

/** Escreve um bloco: título (linha colorida), cabeçalho opcional e linhas. Devolve a próxima linha livre. */
function escreverBloco(sh, linha, titulo, cab, linhas, largura) {
  sh.getRange(linha, 1, 1, largura).setBackground(COR_TITULO).setFontColor('#ffffff').setFontWeight('bold');
  sh.getRange(linha, 1).setValue(titulo);
  linha++;
  if (cab) {
    sh.getRange(linha, 1, 1, largura).setValues([cab]).setFontWeight('bold').setBackground('#eeeeee');
    linha++;
  }
  if (linhas.length) {
    sh.getRange(linha, 1, linhas.length, largura).setNumberFormat('@').setValues(linhas);
    mascarar(sh.getRange(linha, 1, linhas.length, largura),
      cab ? (i, j) => rotuloColuna(cab[j]) : (i) => rotuloColuna(linhas[i][0]));
    linha += linhas.length;
  }
  return linha + 1;
}

/** Tudo que aconteceu com o bem (nº já em chaveNum), em ordem de data: [[data, '', movimento, detalhe], ...]. Usado na Consulta e no app. */
const contarArquivos = (v) => (v ? v.split('·').length : 0); // "FOTO 1 · FOTO 2" = 2
/** Abas de movimento: [aba, nome do movimento, texto do detalhe]. Usado na Consulta, no app e no painel de busca. */
const MOVIMENTOS = [
  [ABAS.INC, 'Incorporação', (r, c) => r[c('Descrição')] + ' – ' + r[c('Localização')]],
  [ABAS.ALT, 'Alteração', (r, c) => {
    const campo = r[c('Campo')], a = r[c('Valor anterior')], d = r[c('Novo valor')];
    return COLS_LINK[campo] ? campo + ': ' + contarArquivos(a) + ' → ' + contarArquivos(d) + ' arquivo(s)' : campo + ': ' + (a || '(vazio)') + ' → ' + (d || '(vazio)');
  }],
  [ABAS.DES, 'Desincorporação', (r, c) => r[c('Descrição')] + (r[c('Motivo')] ? ' · Motivo: ' + r[c('Motivo')] : '')],
  [ABAS.TRANSF, 'Transferência', (r, c) => r[c('Setor de origem')] + ' → ' + r[c('Setor de destino')] + (r[c('Motivo')] ? ' · Motivo: ' + r[c('Motivo')] : '')],
  [ABAS.RET, 'Retirada', (r, c) => r[c('Empresa')] + ' · ' + r[c('Motivo')] + ' · ' + r[c('Retirada')]
    + (r[c('Previsão de retorno')] ? ' · previsão ' + r[c('Previsão de retorno')] : '')],
  // 4º item = coluna da data (o retorno usa a "Data do retorno"; linha sem essa data não conta)
  [ABAS.RET, 'Retorno', (r, c) => r[c('Empresa')] + ' · ' + r[c('Retirada')] + (r[c('Obs. do retorno')] ? ' · ' + r[c('Obs. do retorno')] : ''), 'Data do retorno'],
];

function historicoDe(ss, num) {
  const mesmo = (v) => chaveNum(v) === num;
  const hist = [];
  const de = (nome, mov, detalhe, colData) => {
    const cab = CABECALHOS[nome];
    const c = (rot) => cab.indexOf(rot);
    const iData = c(colData || 'Data');
    const linhas = linhasDe(ss, nome);
    if (MAIS_RECENTE_EM_CIMA.includes(nome)) linhas.reverse(); // mesmo dia: o mais antigo primeiro
    linhas.filter(r => mesmo(r[c('Nº Patrimônio')]) && texto(r[c('Descrição')]) && texto(r[iData]))
      .forEach(r => hist.push([r[iData], '', mov, detalhe(r, c)])); // a hora não é mais gravada
  };
  MOVIMENTOS.forEach(([nome, mov, detalhe, colData]) => de(nome, mov, detalhe, colData));
  const ordem = (r) => r[0].split('/').reverse().join('');
  hist.sort((a, b) => ordem(a).localeCompare(ordem(b))); // mesmo dia: fica na ordem das abas
  return hist;
}

function preencherConsulta(ss) {
  const sh = ss.getSheetByName(ABAS.CONSULTA);
  if (!sh) return;
  limparAbaixo(sh);
  const busca = chaveNum(sh.getRange('B1').getDisplayValue());
  if (!busca) return;

  const cab = CABECALHOS[ABAS.BENS];
  const iAlt = cab.indexOf('Nº Patrimônio Alt.');
  const bens = linhasBens(ss);
  let bem = bens.find(r => chaveNum(r[0]) === busca || (r[iAlt] && chaveNum(r[iAlt]) === busca));

  // Sem número exato: procura parte do número (1733 acha 001733, 017331...) ou parte da descrição
  if (!bem) {
    const iDesc = cab.indexOf('Descrição');
    const soNumero = /^\d+$/.test(busca);
    const achados = bens.filter(r => chaveNum(r[0]).includes(busca) || (r[iAlt] && chaveNum(r[iAlt]).includes(busca))
      || (!soNumero && r[iDesc].toLowerCase().includes(busca)));
    if (achados.length === 1) bem = achados[0];
    else if (achados.length > 1) {
      const cols = ['Nº Patrimônio', 'Descrição', 'Nº Patrimônio Alt.', 'Localização', 'Status'].map(c => cab.indexOf(c));
      sh.getRange(3, 1).setValue(achados.length + ' bens encontrados. Digite o nº completo em B1 para ver o histórico de um deles.')
        .setFontColor('#888888');
      escreverBloco(sh, 4, 'RESULTADOS DA BUSCA', ['Nº Patrimônio', 'Descrição', 'Nº Alt.', 'Setor', 'Status'],
        achados.slice(0, 200).map(r => cols.map(i => r[i])), 5);
      return;
    }
  }
  const num = bem ? chaveNum(bem[0]) : busca;
  const hist = historicoDe(ss, num);

  let linha = 3;
  if (bem) {
    const fichas = cab.map((c, i) => [c, bem[i], '', '']).filter(r => r[1]);
    const ini = linha + 1;
    linha = escreverBloco(sh, linha, 'SITUAÇÃO ATUAL', null, fichas, 4);
    sh.getRange(ini, 1, fichas.length, 1).setFontWeight('bold');
    const iSt = fichas.findIndex(r => r[0] === 'Status');
    if (iSt >= 0) {
      sh.getRange(ini + iSt, 2).setFontWeight('bold')
        .setFontColor(fichas[iSt][1] === 'DESINCORPORADO' ? '#c0392b' : '#1e8449');
    }
  } else {
    linha = escreverBloco(sh, linha, 'SITUAÇÃO ATUAL', null,
      [[hist.length ? 'Não está na aba Bens (bem antigo do Wareline)' : 'Nenhum registro com esse número', '', '', '']], 4);
  }
  const ini = linha + 2;
  escreverBloco(sh, linha, 'HISTÓRICO', ['Movimento', 'Detalhe', 'Data'],
    hist.length ? hist.map(r => [r[2], r[3], r[0]]) : [['Nenhum movimento', '', '—']], 3);
  hist.forEach((r, i) => sh.getRange(ini + i, 1, 1, 3).setBackground(ACAO_COR[r[2]] || null));
  sh.getRange(3, 2, Math.max(sh.getMaxRows() - 2, 1), 1).setWrap(true);
  larguraConsulta(sh);
}

function preencherPorSetor(ss) {
  const sh = ss.getSheetByName(ABAS.SETOR);
  if (!sh) return;
  limparAbaixo(sh);
  sh.getRange('D1').clearContent();
  const setor = texto(sh.getRange('B1').getDisplayValue()).toLowerCase();
  if (!setor) return;

  const cab = CABECALHOS[ABAS.BENS];
  const cols = ['Nº Patrimônio', 'Nº Patrimônio Alt.', 'Descrição', 'Grupo', 'Subgrupo', 'Marca', 'Modelo', 'Nº Série', 'Situação', 'Foto', 'Documentos'];
  const idx = cols.map(c => cab.indexOf(c));
  const iLocal = cab.indexOf('Localização');
  const iStatus = cab.indexOf('Status');
  const bens = linhasBens(ss)
    .filter(r => r[iLocal].trim().toLowerCase() === setor && r[iStatus] !== 'DESINCORPORADO')
    .map(r => idx.map(i => r[i]))
    .sort((a, b) => a[2].localeCompare(b[2], 'pt-BR'));

  sh.getRange('D1').setValue(bens.length + ' bem(ns) ativo(s)').setFontWeight('bold');
  const vazio = [cols.map((c, i) => (i ? '' : 'Nenhum bem ativo neste setor'))];
  escreverBloco(sh, 3, 'BENS DO SETOR', cols, bens.length ? bens : vazio, cols.length);
  ajustarLarguras(sh, 4);
  if (sh.getColumnWidth(2) < 160) sh.setColumnWidth(2, 160); // B1 = setor escolhido
}

function mostrarToken() {
  SpreadsheetApp.getUi().alert('Token do app:\n' + PropertiesService.getScriptProperties().getProperty('TOKEN'));
}

/** Salva o grupo; se foi renomeado, atualiza o nome do grupo nos subgrupos dele. */
function salvarGrupo(op) {
  const r = salvarAux(ABAS.GRUPOS, 1, [op.nome], op.anterior);
  const antigo = op.anterior && texto(op.anterior[0]);
  if (antigo && antigo.toLowerCase() !== texto(op.nome).toLowerCase()) {
    const sh = aba(ABAS.SUBGRUPOS);
    if (sh.getLastRow() > 1) {
      const col = sh.getRange(2, 1, sh.getLastRow() - 1, 1);
      col.setValues(col.getDisplayValues().map(([g]) => [g.trim().toLowerCase() === antigo.toLowerCase() ? texto(op.nome) : g]));
    }
  }
  return r;
}


// ───────────────────────── Painel de busca em tempo real (barra lateral, só no navegador do computador) ─────────────────────────

function abrirPainelBusca() {
  SpreadsheetApp.getUi().showSidebar(HtmlService.createHtmlOutput(PAINEL_HTML).setTitle('Buscar bem'));
}

/** Tudo que o painel precisa, de uma vez (a busca acontece no painel, sem voltar à planilha a cada letra). */
function dadosPainel() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const bens = [];
  const pegar = (nome, status) => {
    const sh = ss.getSheetByName(nome);
    if (!sh || sh.getLastRow() < 3) return;
    const cab = CABECALHOS[nome], c = (rot) => cab.indexOf(rot);
    sh.getRange(1, 1, sh.getLastRow(), cab.length).getDisplayValues().forEach((r, i) => {
      if (i < 2 || !texto(r[0]) || !texto(r[c('Descrição')]) || r[0] === 'Ordenar por:') return; // títulos de setor não têm descrição
      if (!status && !texto(r[c('Status')])) return;
      bens.push({ n: texto(r[0]), alt: texto(r[c('Nº Patrimônio Alt.')]), d: texto(r[c('Descrição')]),
        s: texto(r[c('Localização')]), st: status || texto(r[c('Status')]), aba: nome, l: i + 1 });
    });
  };
  pegar(ABAS.BENS);
  pegar(ABAS.DES, 'DESINCORPORADO');

  const mov = {};
  MOVIMENTOS.forEach(([nome, nomeMov, detalhe, colData]) => {
    const sh = ss.getSheetByName(nome);
    if (!sh || sh.getLastRow() < 2) return;
    const cab = CABECALHOS[nome], c = (rot) => cab.indexOf(rot), iData = c(colData || 'Data');
    sh.getRange(2, 1, sh.getLastRow() - 1, cab.length).getDisplayValues().forEach((r, i) => {
      const k = chaveNum(r[c('Nº Patrimônio')]);
      if (!k || !texto(r[c('Descrição')]) || !texto(r[iData]) || r[0] === 'Buscar:' || r[0] === 'Ordenar por:') return;
      (mov[k] = mov[k] || []).push({ dt: texto(r[iData]), o: chaveData(r[iData]), m: nomeMov, x: detalhe(r, c), aba: nome, l: i + 2 });
    });
  });
  // Mais recente primeiro (no mesmo dia vale a ordem da aba, que já tem o mais novo em cima)
  Object.keys(mov).forEach(k => mov[k].sort((a, b) => b.o.localeCompare(a.o)));
  return { bens, mov };
}

/** Painel → planilha: abre a aba e seleciona a linha (se a busca da aba escondia a linha, limpa a busca). */
function irPara(nome, linha, num) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(nome);
  if (!sh) return;
  // A planilha pode ter mudado desde que o painel carregou: confere o nº e, se não bater, procura
  if (chaveNum(sh.getRange(linha, 1).getDisplayValue()) !== chaveNum(num)) {
    const achou = sh.getRange('A:A').createTextFinder(texto(num)).matchEntireCell(true).findNext();
    if (!achou) return;
    linha = achou.getRow();
  }
  if (sh.isRowHiddenByUser(linha) && CELULA_BUSCA[nome]) {
    sh.getRange(CELULA_BUSCA[nome]).setValue('');
    aplicarBusca(sh);
  }
  sh.activate();
  sh.setActiveRange(sh.getRange(linha, 1, 1, sh.getLastColumn()));
}

const PAINEL_HTML = String.raw`<!DOCTYPE html>
<html><head><base target="_top"><meta charset="utf-8">
<style>
  body { font-family: Arial, sans-serif; font-size: 13px; margin: 0; padding: 0 10px 10px; color: #222; }
  .topo { position: sticky; top: 0; background: #fff; padding: 10px 0 6px; z-index: 1; }
  #q { width: 100%; box-sizing: border-box; font-size: 15px; padding: 8px; border: 2px solid #c9a400; background: #fff3c4; border-radius: 4px; outline: none; }
  .info { color: #777; font-size: 11px; margin-top: 5px; display: flex; justify-content: space-between; }
  .info a { color: #1f4e5f; cursor: pointer; text-decoration: underline; }
  .bem { border: 1px solid #ddd; border-radius: 4px; margin: 6px 0; padding: 7px; cursor: pointer; }
  .bem:hover { border-color: #1f4e5f; }
  .bem.des { background: #fdecea; }
  .n { font-weight: bold; color: #1f4e5f; }
  .st { font-size: 11px; color: #666; margin-top: 2px; }
  .hist { margin: 7px 0 0; padding: 0; list-style: none; border-top: 1px dashed #bbb; }
  .hist li { padding: 5px 0; border-bottom: 1px solid #eee; }
  .hist b { color: #1f4e5f; }
  .ir { float: right; font-size: 11px; color: #1f4e5f; text-decoration: underline; cursor: pointer; margin-left: 6px; }
  .dica { color: #888; margin-top: 12px; line-height: 1.5; }
  .tipos { display: flex; flex-wrap: wrap; gap: 4px 10px; margin-top: 7px; font-size: 12px; }
  .tipos label { display: flex; align-items: center; gap: 3px; cursor: pointer; white-space: nowrap; }
  .tipos label.todos { font-weight: bold; width: 100%; }
  .tipos input { margin: 0; }
</style></head>
<body>
  <div class="topo">
    <input id="q" placeholder="Nº, plaqueta antiga ou descrição" autocomplete="off" autofocus>
    <div class="tipos" id="tipos">
      <label class="todos"><input type="checkbox" id="todos" checked> TODOS</label>
      <label><input type="checkbox" data-tipo="Incorporação" checked> INCORPORAÇÃO</label>
      <label><input type="checkbox" data-tipo="Desincorporação" checked> DESINCORPORAÇÃO</label>
      <label><input type="checkbox" data-tipo="Alteração" checked> ALTERAÇÃO</label>
      <label><input type="checkbox" data-tipo="Transferência" checked> TRANSFERÊNCIA</label>
      <label><input type="checkbox" data-tipo="Retirada" checked> RETIRADA</label>
      <label><input type="checkbox" data-tipo="Retorno" checked> RETORNO</label>
    </div>
    <div class="info"><span id="cont">Carregando…</span><a id="atu">Atualizar</a></div>
  </div>
  <div id="res"></div>
<script>
  var D = null, lista = [], aberto = {}, t;
  var $ = function (id) { return document.getElementById(id); };
  var caixas = [].slice.call(document.querySelectorAll('[data-tipo]'));
  /** Tipos marcados; null = TODOS (mostra todos os bens, mesmo sem movimento). */
  function tiposMarcados() {
    var m = caixas.filter(function (c) { return c.checked; }).map(function (c) { return c.getAttribute('data-tipo'); });
    return m.length === caixas.length ? null : m;
  }
  function movsDe(b) {
    var h = D.mov[b._n] || [], tipos = tiposMarcados();
    return tipos ? h.filter(function (m) { return tipos.indexOf(m.m) >= 0; }) : h;
  }
  // Guarda a escolha para a próxima vez que abrir o painel
  try { var salvo = JSON.parse(localStorage.getItem('tiposPainel') || 'null'); if (salvo) caixas.forEach(function (c) { c.checked = salvo.indexOf(c.getAttribute('data-tipo')) >= 0; }); } catch (e) {}
  function acertarTodos() {
    var n = caixas.filter(function (c) { return c.checked; }).length;
    $('todos').checked = n === caixas.length;
    $('todos').indeterminate = n > 0 && n < caixas.length;
    try { localStorage.setItem('tiposPainel', JSON.stringify(caixas.filter(function (c) { return c.checked; }).map(function (c) { return c.getAttribute('data-tipo'); }))); } catch (e) {}
  }
  $('todos').addEventListener('change', function () { caixas.forEach(function (c) { c.checked = $('todos').checked; }); acertarTodos(); filtrar(); });
  caixas.forEach(function (c) { c.addEventListener('change', function () { acertarTodos(); filtrar(); }); });
  acertarTodos();
  function semAcento(v) { return String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim(); }
  function chaveNum(v) { return String(v || '').trim().replace(/^0+(?=\d)/, '').toLowerCase(); }
  function esc(v) { return String(v || '').replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  function carregar() {
    $('cont').textContent = 'Carregando…';
    google.script.run.withSuccessHandler(function (d) {
      D = d;
      D.bens.forEach(function (b) { b._n = chaveNum(b.n); b._a = chaveNum(b.alt); b._d = semAcento(b.d); });
      filtrar();
      $('q').focus();
    }).withFailureHandler(function (e) { $('cont').textContent = 'Erro: ' + e.message; }).dadosPainel();
  }

  function filtrar() {
    if (!D) return;
    var q = semAcento($('q').value), n = chaveNum(q);
    if (!q) {
      lista = [];
      $('res').innerHTML = '<div class="dica">Digite o nº (ou parte dele), o nº da plaqueta antiga ou parte da descrição. A lista vai filtrando enquanto você digita.<br><br>Toque num bem para ver o histórico (o mais recente primeiro).</div>';
      $('cont').textContent = D.bens.length + ' bens na planilha';
      return;
    }
    var exato = function (b) { return b._n === n || (b._a && b._a === n) ? 0 : 1; };
    var tipos = tiposMarcados();
    if (tipos && !tipos.length) {
      lista = [];
      $('res').innerHTML = '<div class="dica">Marque pelo menos um tipo de movimento (ou TODOS).</div>';
      $('cont').textContent = '';
      return;
    }
    lista = D.bens.filter(function (b) { return b._n.indexOf(n) >= 0 || (b._a && b._a.indexOf(n) >= 0) || b._d.indexOf(q) >= 0; })
      .filter(function (b) { return !tipos || movsDe(b).length; }) // só os bens que têm o movimento marcado
      .sort(function (x, y) { return exato(x) - exato(y); });
    $('cont').textContent = lista.length ? lista.length + ' encontrado(s)' + (lista.length > 50 ? ' · mostrando 50' : '')
      : tipos ? 'Nenhum bem com ' + tipos.join(', ').toLowerCase() + ' para essa busca' : 'Nada encontrado';
    var um = lista.length === 1;
    $('res').innerHTML = lista.slice(0, 50).map(function (b, i) {
      var h = movsDe(b);
      var abre = um || !!tipos || aberto[b.aba + b.l]; // filtrando por tipo: já mostra os movimentos
      return '<div class="bem' + (b.st === 'DESINCORPORADO' ? ' des' : '') + '" data-i="' + i + '">' +
        '<span class="ir" data-aba="' + esc(b.aba) + '" data-l="' + b.l + '" data-n="' + esc(b.n) + '">ir para a linha</span>' +
        '<div class="n">Nº ' + esc(b.n) + (b.alt ? ' <span class="st">(plaqueta antiga ' + esc(b.alt) + ')</span>' : '') + '</div>' +
        '<div>' + esc(b.d) + '</div>' +
        '<div class="st">' + esc(b.s || 'Sem setor') + ' · ' + esc(b.st) + ' · ' + h.length + ' movimento(s) ' + (abre ? '▲' : '▼') + '</div>' +
        (abre ? '<ul class="hist">' + (h.length ? h.map(function (m) {
          return '<li><span class="ir" data-aba="' + esc(m.aba) + '" data-l="' + m.l + '" data-n="' + esc(b.n) + '">ver</span>' +
            '<b>' + esc(m.m) + '</b> · ' + esc(m.dt) + '<br>' + esc(m.x) + '</li>';
        }).join('') : '<li>' + (tipos ? 'Sem movimentos desse tipo' : 'Sem movimentos registrados') + '</li>') + '</ul>' : '') +
        '</div>';
    }).join('');
  }

  $('res').addEventListener('click', function (e) {
    var ir = e.target.closest('.ir');
    if (ir) { google.script.run.irPara(ir.getAttribute('data-aba'), Number(ir.getAttribute('data-l')), ir.getAttribute('data-n')); return; }
    var c = e.target.closest('.bem');
    if (!c || lista.length === 1 || tiposMarcados()) return;
    var b = lista[Number(c.getAttribute('data-i'))];
    aberto[b.aba + b.l] = !aberto[b.aba + b.l];
    filtrar();
  });
  $('q').addEventListener('input', function () { clearTimeout(t); t = setTimeout(filtrar, 100); });
  $('atu').onclick = carregar;
  carregar();
</script>
</body></html>`;
