# App Patrimônio — Controle patrimonial hospitalar (mobile)

App de uso pessoal do responsável pelo patrimônio de um hospital. Objetivo: ir aos setores com o
celular, conferir e cadastrar bens, e mandar tudo organizado para uma planilha Google Sheets que
facilita o lançamento no sistema oficial (Wareline, desktop e fechado — **sem integração direta**).

## Regras de trabalho
- Responder sempre em **português do Brasil**.
- Construir **por etapas**; o usuário define e aprova cada uma. Não adiantar etapas sem pedir.
- Diagnosticar antes de mudar. Nunca dizer que algo foi testado se não foi.
- **Custo zero**: só serviços gratuitos. Não introduzir nada pago nem com risco de cobrança.
- Economizar tokens: respostas objetivas, avisar o usuário quando for bom usar /compact ou /clear.
- **Ao terminar cada mudança: commit + push e copiar `apps-script/Codigo.gs` para a área de transferência, sem perguntar** (pedido do usuário, 2026-11-30).
- Layout bonito, limpo e intuitivo, pensado para uso com **uma mão, em pé, no celular**.

## Arquitetura (decidida em 2026-11-26)
| Parte | Tecnologia | Motivo |
|---|---|---|
| App | PWA em HTML/CSS/JS puro (ES modules, sem build) | Instala na tela inicial, funciona offline, fácil de manter |
| Hospedagem | GitHub Pages (repo público) | Grátis, HTTPS (necessário para câmera e PWA) |
| Backend | Google Apps Script (Web App) vinculado à planilha | Grátis, escreve direto no Sheets e no Drive |
| Banco de dados | A própria planilha Google Sheets | Uso de 1 pessoa; a planilha já é o produto final |
| Offline | IndexedDB (fila de envio + cache dos bens) | Internet instável em alguns setores |
| Código de barras | `BarcodeDetector` nativo, com fallback ZXing (local, sem CDN) | Plaquetas têm número + código de barras (leitura ainda não confirmada) |
| Fotos | Opcionais; comprimidas no celular, salvas numa pasta do Drive, link na planilha | 15 GB grátis |

Conta Google: **conta institucional do hospital criada pelo usuário** (dona da planilha, do script e do Drive).

### Segurança (repo é público)
- **Nunca** colocar no código a URL do Web App nem o token. Ficam salvos só no celular (tela de Configurações).
- O Apps Script valida um token secreto em toda requisição.
- POST com `Content-Type: text/plain` para evitar preflight CORS do Apps Script.

## Campos do bem (definidos em 2026-11-26, a partir da tela "Bens de Patrimônio Imobilizado" do Wareline)
Ordem igual à do Wareline, para facilitar o lançamento:
Nº de Patrimônio, Nº de Patrimônio (alternativo), Grupo (cód + nome), Subgrupo (cód + nome),
Descrição do Bem, Marca, Modelo, Nº de Série, Especificação (cor, dimensões etc.),
Situação (valores pendentes), Incorporado por doação (sim/não), Localização, Foto (opcional).
- Fora do app: Tipo, Estado de Conservação, aquisição/NF, valores/depreciação, responsável, moeda, rateio, filial, operador.
- **Desincorporação**: só Nº de Patrimônio + Descrição (data automática). Se o bem existe em Bens, vira status DESINCORPORADO.
- Grupos/subgrupos/localizações: o usuário cadastra aos poucos pelo app (não há como exportar do Wareline).
- Data/hora de cadastro e alteração: automáticas.

## Cadastros auxiliares (gerenciados no próprio app)
- **Grupos**: código + nome.
- **Subgrupos**: código + nome, ligados a um grupo (a lista filtra pelo grupo escolhido).
- **Localizações**: **só o nome** (sem código, sem centro de custo). Seleção com **campo de busca**, nada de rolar listas longas.
## Planilha (implementada em `apps-script/Codigo.gs`, função `configurarPlanilha`)
- **Um arquivo só** (decidido 2026-11-26; arquivos separados e aba por setor foram descartados: conferência lenta/frágil e mudança de setor = mover linha).
- **Consulta**: digita nº, parte do nº (1733 acha 001733; vários = lista de resultados) ou parte da descrição em B1 → situação atual + histórico (incorporação/alterações/desincorporação).
- **Por Setor**: escolhe o setor em B1 (lista das Localizações) → bens ativos do setor.
  Ambas preenchidas pelo script (gatilho simples `onEdit` + `atualizarVisoes` após cada envio que mexe em bens), **sem fórmulas**
  (a aba antiga "Por Dia" com VSTACK dava erro de análise e foi removida; visão por data vai para o app na etapa 8).
- Abas Grupos/Subgrupos/Localizações/Situações ficam **ocultas** (menu Patrimônio → Mostrar abas de cadastro).
- **Bens**: estado atual, 1 linha por nº de patrimônio (Status ATIVO/DESINCORPORADO).
- **Incorporações**, **Alterações** (1 linha por campo alterado, com valor anterior/novo), **Desincorporações**:
  registros com Data, Hora, checkbox "Lançado no Wareline" e ID da operação (evita duplicar reenvios da fila offline).
- **Grupos**, **Subgrupos**, **Localizações**: cadastros auxiliares.
- Data/hora = momento em que foi feito no celular (`quando`), não o do envio.

## API do Apps Script
POST (text/plain, JSON) `{token, action, ...}` ou `{token, action:'lote', ops:[...]}`. GET aceita o mesmo via query (usado no ping).
Ações: `ping`, `dados`, `incorporar {id,quando,data?,bem,fotos?,docs?}`, `alterar {id,quando,data?,anterior,bem,fotos?,docs?}`, `desincorporar {id,quando,data?,patrimonio,descricao,motivo,fotos?,docs?}`, `transferir {id,quando,data?,patrimonio,destino,motivo}`,
`salvarGrupo/excluirGrupo`, `salvarSubgrupo/excluirSubgrupo`, `salvarLocal/excluirLocal` (salvar aceita `anterior` = chave antiga para renomear).
`fotos = [{base64, mime}]` → pasta "Patrimônio - Fotos"; `docs = [{base64, mime:'application/pdf', paginas}]` → pasta "Patrimônio - Documentos".
`bem.foto`/`bem.documentos` = links do Drive separados por espaço (na alteração: os que ficam; os novos são somados). `foto` única (app antigo) ainda é aceita.
`data` = aaaa-mm-dd escolhido no calendário, só quando não é hoje → planilha grava essa data e **Hora em branco**.

## Etapas
1. Campos e planilha (definir campos iguais ao Wareline) + Apps Script + teste de conexão
2. Esqueleto do app (PWA, design system, tela de configurações)
3. Incorporação + fila offline
4. Leitura do código de barras
5. Fotos
6. Busca, alteração e transferência de setor
7. Desincorporação
8. Visões por data e conferência para lançar no Wareline

## Estado atual
- Etapa 0 concluída: arquitetura definida.
- Etapa 1 concluída (2026-11-26): planilha configurada e ping OK na conta do hospital.
  Dica de suporte: autorização em branco = várias contas Google no Chrome → usar janela anônima.
- Etapa 2 (base do app): feita em `index.html`, `css/`, `js/` (app.js = rotas por hash; telas em `js/telas/`), `sw.js`, `manifest.webmanifest`, `icons/`.
  Tela de Ajustes (URL + token + Testar) pronta; demais telas são "em breve". Visual em `DESIGN.md`.
  **Ao adicionar arquivo JS/CSS, incluir na lista do `sw.js` e subir o número de `CACHE`.**
  Publicado: repo github.com/muriloweller2/app-patrimonio (público, branch main, usuário usa GitHub Desktop)
  → https://muriloweller2.github.io/app-patrimonio/  Usuário publica com GitHub Desktop (commit + push).
- Etapa 3 (2026-11-26): fila offline (`js/db.js`, `js/sync.js`, `js/dados.js` = cache local + `aplicarLocal`),
  janelas `js/componentes.js` (escolher com busca / formulario), `js/cadastros.js`, telas incorporar/cadastros/pendencias.
  Decisões: **Situação, Grupo, Subgrupo e Localização são listas fixas cadastradas SÓ na aba Cadastros** (na Incorporar apenas se escolhe).
  Grupo/Subgrupo: **só nome** (campo código tirado do app em 2026-11-26 a pedido do usuário); identificação pelo nome; subgrupo liga ao grupo pelo nome (renomear grupo propaga).
  Abas: Grupos [Nome], Subgrupos [Grupo, Nome], Situações [Nome] (colunas de código removidas em 2026-11-27).
  Obrigatórios na incorporação: nº patrimônio, descrição, grupo, subgrupo, localização. Após salvar mantém só a localização.
  Fila: envia em lote ao abrir, ao voltar internet/app e a cada 1 min se houver pendente; erros da planilha ficam em #/pendencias.
  Só verificado com node (sintaxe/imports) — **aguardando teste real do usuário**.
- Etapa 4 (2026-11-26): `js/leitor.js` = leitor ao vivo (BarcodeDetector, sem tirar foto, exige 2 leituras iguais, vibra, lanterna se houver).
  Botão de leitura no Nº de Patrimônio (plaqueta nova prata, ISC) e no Nº alternativo (plaqueta antiga verde "Santa Casa", não pode ser retirada).
  Ambas com 6 dígitos e zeros à esquerda (ex.: 001733, 000909). Sem fallback ZXing por enquanto (iPhone não lê). Testado OK pelo usuário.
  Ajuste (2026-11-26): leu 001713 em vez de 001733 → agora só aceita **6 dígitos** (`VALIDO`), exige **4 leituras iguais seguidas**
  (`CONFIRMACOES`), câmera 1920x1080 e foco contínuo. Zeros sumiam na planilha → Codigo.gs grava todo texto com apóstrofo (`fixo`).
  Ajuste 2 (2026-11-26, lento/foco/distância): zoom inicial 2x + botão 1x/2x/3x, toque para focar (pointsOfInterest),
  recorte central no canvas, leitura a cada quadro (requestAnimationFrame), aceita 3 iguais sem divergência nas últimas 6,
  mira maior (plaqueta inteira). Ajuste 3: rodízio de regiões (imagem toda, recorte 60% e 40% em resolução cheia), câmera 2560x1440. Ajuste 4: foto automática em resolução máxima (ImageCapture.takePhoto) a cada 1,2 s analisada em recortes (2 recortes iguais = aceita), botão L1/L2 troca lente traseira (macro), mira menor. OCR do número impresso: aprovado em 2026-11-27 (ver abaixo).
- Etapa 5 (2026-11-26): `js/foto.js` diminui a foto (1280px, JPEG 0.72) → vai na op `incorporar` como `foto {base64,mime}`
  e fica na fila offline. `sync.js` envia em pacotes de até 4 fotos; timeout da API 45 s. Apps Script não mudou
  (salvarFoto já existia: pasta "Patrimônio - Fotos" no Drive, link na coluna Foto). **Aguardando teste real.**
- Reorganização (2026-11-26): abas Consulta e Por Setor; nº repetido conferido em Bens **e** Desincorporações
  (backend `conferirNovo`/`acharDesincorporado`; app `situacaoNumero` em dados.js avisa ao digitar, compara sem zeros à esquerda;
  `dados` agora traz `desincorporados`). Teste real revelou que o Apps Script publicado era o da etapa 1:
  **toda mudança em Codigo.gs exige o usuário colar o código e criar Nova versão da implantação.**
- Correção de envio (2026-11-27): cadastros recusados em Pendências. Causa provável: Apps Script publicado = etapa 1
  (salvarGrupo esperava `codigo` como chave → "Preencha o nome."; sem `salvarSituacao`) e/ou Testar não salvava a URL testada.
  Codigo.gs `2026-11-27`: sempre responde JSON (try/catch), tryLock, `lote` devolve `versao` (app avisa script antigo),
  `aba()` cria/acerta aba de cadastro faltando, renomear/excluir repetidos não dão erro. App: botão "Tentar de novo os N recusados",
  opção em Ajustes "Enviar usando dados móveis?" (`redeLiberada` em config.js, via `navigator.connection.type`; iPhone não informa → sempre envia;
  "Enviar agora" ignora a opção). OCR feito (2026-11-27): `js/ocr.js` + `vendor/tesseract/` (tesseract.js 5.1.1, core lstm simd/não-simd, eng best_int ~7 MB no 1º uso; SW guarda em cache próprio `patrimonio-vendor-1`, cache-first). No leitor: começa a carregar ao abrir, lê o recorte da mira após 3 s sem código de barras (na hora se não há BarcodeDetector → iPhone passa a funcionar), só dígitos, aceita 6 dígitos iguais em 2 leituras seguidas; toast pede para conferir. **Aguardando teste real.**
- Nº único (2026-11-27, script `2026-11-27b`): um número só pertence a um bem, como nº normal OU alternativo.
  App `situacaoNumero(d, numero)` procura em patrimonio, patrimonioAlt e desincorporados (devolve `comoAlt`); os dois campos avisam em vermelho e bloqueiam salvar; alt igual ao nº normal também bloqueia.
  Backend: `conferirNovo` olha a coluna Alt; `conferirAlternativo` confere o alt do bem novo.
- Lista do usuário (2026-11-27):
  1. **Envio só manual**: salvar bem/cadastro só põe na fila (Pendências); envia ao tocar "Enviar N para a planilha".
     Automático só BAIXA a planilha (`recarregarDados`). Selo do topo: amarelo = aguardando, vermelho = erro.
     "Só no Wi-Fi" agora = pedir confirmação ao enviar pelos dados móveis + não baixar sozinho fora do Wi-Fi.
  2. **Pesquisa** (`js/telas/pesquisa.js`, aba no lugar de "Bens"): texto livre (todas as palavras; nº parcial acha normal e alt),
     filtros Setor/Grupo/Subgrupo/Situação (chips; tocar no ativo limpa), Ativos/Desincorporados/Todos, câmera abre a ficha direto.
     Ficha em janela (só leitura; botão Alterar entra na etapa 6). Itens sem `cadastradoEm` = "Aguardando envio".
  3. **Foto**: `js/camera-foto.js` (câmera própria: lanterna como flash, toque p/ focar, zoom por botão e pinça, galeria)
     → `js/editor-foto.js` (recorte com cantos e proporções Livre/1:1/4:3/3:4, girar 90°, textos arrastáveis com 6 cores e tamanho) → `prepararFoto`.
  Testado em Chrome headless (editor, pesquisa e filtros com dados de exemplo); câmera só no celular — **aguardando teste real**.
- Etapa 6 parte 1 — Alterar (2026-11-27, script `2026-11-27c`): ficha da Pesquisa mostra a **foto** no alto (tocar amplia) e botão **Alterar**
  → rota `#/alterar?n=NUM` = formulário da Incorporar em modo edição (`alterarTela` em incorporar.js), todos os campos, inclusive o nº.
  Salvar só põe na fila (`alterarBem` em sync.js): se a incorporação ainda está na fila, corrige ela mesma; senão op `alterar {anterior, bem, foto?}`.
  Backend: `alterar` acha a linha por `anterior`, `conferirLivre` (nº/alt não podem ser de OUTRO bem), registra cada campo em Alterações.
  Foto: ação `foto {url}` devolve base64 (só arquivos da pasta do app, sem tornar a foto pública); app guarda cópia em kv `foto:<url>` (`fotoDoBem` em foto.js).
  Testado em Chrome headless (ficha+foto da fila, edição de pendente, troca de nº, aviso de alt duplicado). Foto do Drive e envio real: **aguardando teste**.

- 2026-11-27 (Codigo.gs `2026-11-27d`, SW v27): **colunas de código removidas** (Cód. Grupo/Cód. Subgrupo em Bens e Incorporações,
  Código em Grupos/Subgrupos). `migrarPlanilha()` apaga essas colunas sozinha no 1º envio após a Nova versão (flag `MIGRACAO=sem-codigos`
  nas Propriedades) e também roda no início de `configurarPlanilha`. `ajustarLarguras(sh, linhaCab)`: autoResize + limites
  (Foto 110 px cortado, Descrição/Especificação/valores 320, demais 240), roda após envios de bens e no Por Setor.
  **Situação = lista fixa** ÓTIMO/BOM/REGULAR/RUIM/PÉSSIMO (`SITUACOES` em js/cadastros.js), botões no formulário (tocar de novo desmarca);
  cadastro de Situações saiu do app (aba da planilha recebe as 5 na migração).
- 2026-11-27 (Codigo.gs `2026-11-27e`): célula da foto mostra **"FOTO" com link** (rich text; `mascararFotos`), em Bens, Incorporações,
  Alterações, Consulta e Por Setor. Leitura do endereço pelo link: `linhasBens`/`urlDaCelula` (lerDados, alterar, Consulta, Por Setor).
  `migrarFotos()` mascara as fotos antigas uma vez (flag `MIGRACAO_FOTO=feito`).
- 2026-11-27 (Codigo.gs `2026-11-27f`): **aba Bens agrupada por setor** (`organizarBens`): linha 2 = "Ordenar por" (B2: Descrição/Grupo/Subgrupo,
  onEdit reorganiza), setores A→Z com título amarelo, bens, linha amarela e linha em branco. Reescrita após cada envio de bens
  (lê a própria aba, então edição manual nas linhas de bem é mantida). `linhasBens` pula linhas que não são bem (sem Status).
  **Desincorporação tira a linha de Bens** e grava todos os campos em Desincorporações ([Data, Hora, ...ROTULOS, Lançado, ID]);
  `lerDados` devolve esses como bens DESINCORPORADO para a Pesquisa. `migrarDesincorporados()` (flag `MIGRACAO_DES`) converte a aba antiga.
  Testado com simulação do Sheets em Node (scratchpad mock.js/teste_bens.js), não na planilha real.

- 2026-11-30 (Codigo.gs `2026-11-30`, SW v28) — pedidos do usuário:
  1. **"+ Cadastrar" no topo das listas** de Grupo/Subgrupo/Localização (`escolher` com `criar`): cadastra sem sair do formulário; texto da busca vira o nome.
  2. **Campo Data** (`js/calendario.js`): botão no topo do formulário Incorporar/Alterar, calendário em janela (sem dias futuros), destaque amarelo quando não é hoje;
     após salvar a data escolhida continua. Desincorporar/Transferir ainda não existem no app → usar `campoDataHtml/ligarCampoData` quando forem feitas.
  3. **Várias fotos** (`js/anexos.js`, grade 3 colunas, tocar = editar, x = remover): planilha = **uma célula "FOTO 1 · FOTO 2 · FOTO 3"**, cada palavra um link
     (`textoLinks`/`urlsDoRich`/`mascarar(range, rotuloDe)` no Codigo.gs). Ficha da Pesquisa: fotos lado a lado (deslizar).
  4. **Scanner de documentos** (`js/scanner.js` telas, `js/scanner-imagem.js` achar folha (Otsu + maior região clara) / endireitar (perspectiva) / realçar (fundo branco),
     `js/pdf.js` PDF com JPEGs sem biblioteca): contorno ao vivo, ajuste dos 4 cantos com lupa, modos Documento/Cinza/Original, girar, várias páginas → 1 PDF.
     Vários documentos por bem; coluna nova **Documentos** depois de Foto em Bens/Incorporações/Desincorporações (`migrarDocumentos`, flag `MIGRACAO_DOCS`),
     célula "DOCUMENTO" ou "DOCUMENTO 1 · DOCUMENTO 2". Abrir: pendente = PDF do celular; enviado = link do Drive.
  Fila: `alterarBem(anterior, bem, fotos, docs, data)` junta numa operação pendente do mesmo bem; pacotes de envio por tamanho (~4 MB); timeout da API 90 s.
  Testes: Node (detecção da folha erro ≤ 4 px, endireitar/realçar ~0,3 s no PC, PDF com estrutura válida, sintaxe e imports). **Telas não testadas no navegador**
  (o servidor local foi bloqueado e o Chrome headless não roda módulos abertos do disco). **Aguardando teste real.**

- 2026-11-30b (Codigo.gs `2026-11-30b`, SW v29) — pedidos do usuário:
  1. **Scanner ilegível** (claro demais + borrado). Causa provável: `takePhoto({fillLightMode:'off'})` recusado em muitos celulares → caía no quadro do vídeo 1080p.
     Agora `fotoCheia()` pede a resolução máxima do sensor (getPhotoCapabilities), LADO_FOTO 3600, página 2480 px (~300 dpi), JPEG 0.8;
     `realcar` novo: nitidez (máscara de desfoque) + fundo com máximo dos vizinhos + curva que escurece a tinta (papel ≥ 0,88 = branco).
     Testado em Node com a certidão do usuário "piorada" (scratchpad cmp.png): bem mais escuro e nítido que o antigo. **No celular: aguardando teste.**
  2. **Desincorporar** (`js/telas/desincorporar.js`, `#/desincorporar?n=`): data, nº (leitor; mostra o bem, bloqueia se já desincorporado,
     pede descrição se não está na planilha), **Motivo (texto livre, obrigatório)**, fotos da baixa, termo escaneado. Planilha: Desincorporações ganha
     `Motivo, Fotos da baixa, Termo, Pasta` antes de Lançado (`EXTRAS_DES`, `migrarBaixas` flag `MIGRACAO_BAIXA`). Drive: pasta
     "Patrimônio - Desincorporados / NUM - DESCRIÇÃO" com fotos/documentos da incorporação **movidos** (link não muda) + fotos `_BAIXA_` e termo `_TERMO_`.
     `acharDesincorporado` também olha o nº alternativo. Bem desincorporado não pode ser alterado (tela Alterar bloqueia) nem transferido.
  3. **Transferir** (`js/telas/transferir.js`, `#/transferir?n=`): **vários bens de uma vez** (destino + motivo obrigatório + data; nº digitado ou câmera que reabre
     após cada leitura). Aba nova **Transferências** [Data, Hora, Nº, Descrição, Setor de origem, Setor de destino, Motivo, Lançado, ID].
     Mudar a Localização pela tela Alterar também grava uma linha em Transferências (motivo "Alterado na tela Alterar"). Consulta mostra transferências no histórico.
  Início: Incorporar / Alterar (→ Pesquisa) / Transferir / Desincorporar; ficha da Pesquisa: Alterar + Transferir + Desincorporar; desincorporado mostra motivo e "Abrir pasta no Drive".
  Testes: só sintaxe/imports (node) e tempo do scanner (~1 s no PC para 2480 px). **Telas e Apps Script não testados de verdade. Aguardando teste real.**
- 2026-11-30c (Codigo.gs `2026-11-30c`, SW v30): Desincorporar pedia Descrição sempre → bug de CSS (`.campo {display:grid}` vencia o `hidden`); corrigido
  (`.campo[hidden], .bem-achado[hidden]`). **Aba Desincorporações organizada por setor** igual a Bens (`organizarPorSetor` genérico usado por
  `organizarBens` e `organizarDesincorporados`; "Ordenar por" em B2 com onEdit; linha inteira do bem em vermelho claro `#fdecea`; data volta como data
  e caixinha Lançado é mantida). `linhasDes` pula títulos/linha 2. `migrarDesPorSetor` organiza uma vez. Testado com simulação do Sheets em Node (scratchpad org.cjs).
- 2026-11-30d (SW v31, só app): Transferir relia a mesma plaqueta sem parar ("já está na lista") porque a câmera reabria sozinha → agora 1 leitura por toque.
  Desincorporar: **sem campo Descrição** (aparecia enquanto digitava nº incompleto); bem precisa estar na planilha; "não encontrado" só com 6 dígitos/ao sair do campo;
  **lupa = buscar bem pelo nome** (`escolherBem` em componentes.js; também em Transferir). `escolher` agora busca todas as palavras em qualquer ordem.
  Pesquisa: **deslizar a linha para a esquerda (ou segurar ~0,5 s)** mostra Alterar / Transferir / Baixa (`ligarDeslize` em pesquisa.js; só bens ativos).
  Só sintaxe/imports verificados. **Aguardando teste real.**
- 2026-11-30e (Codigo.gs `2026-11-30d`, SW v32): deslizar na Pesquisa agora tem **dois lados**: esquerda = Alterar/Transferir/Baixa; **direita = Foto rápida /
  Enviar (compartilhar) / Histórico**. Foto rápida: câmera → editor → `alterarBem` somando às fotos (pendentes continuam). Enviar: janela com texto da ficha
  + até 4 fotos (cache do celular ou Drive) → `navigator.share` (toque no botão garante o gesto exigido) ou copiar texto. Histórico: ação nova `historico`
  no Apps Script (`historicoDe`, extraída da Consulta; sem lock) + pendentes da fila; sem internet mostra só os pendentes.
  Só sintaxe/imports verificados. **Aguardando teste real.**
- 2026-11-30f (SW v33, só app): `js/numero.js` = conferência do nº **ao digitar e ao ler** (Transferir e Desincorporar): acha pelo nº inteiro ou pelos
  **últimos 4+ dígitos** (1 resultado = usa; vários = lista para tocar), avisa fixo na tela "já foi desincorporado em…" ou "não existe na planilha (não foi incorporado)".
  Transferir: leitura de bem que não pode entrar deixa o nº e o aviso no campo; câmera não reabre. Ajustes mostra "Versão do app" (`VERSAO_APP`, subir junto com CACHE).
  Testado em Node só a lógica (`resolverNumero`). **Aguardando teste real.**
- 2026-11-30g (SW v34, só app): sugestões do nº ao digitar (`resolverNumero(d, n, final)`): **começa com 0** = nº completo → nada até o 3º dígito, depois lista
  os que COMEÇAM assim, acha de vez com 6 dígitos; **começa com 1–9** = já no 1º dígito lista os que começam assim (sem zeros), com 4+ acha exato (1733=001733)
  ou os que TERMINAM assim. Lista mostra até 6 + total. Transferir: "x" no nº e no motivo (`botoesLimpar`); nº lido pela câmera fica no campo com o cartão do bem.
- 2026-11-30h (SW v35, só app): Transferir na ordem **Data → Bens → Destino → Motivo**; ao tocar Transferir, o nº que está no campo (digitado sem tocar +)
  entra na lista sozinho (ou bloqueia com aviso se não pode); campo limpo após transferir.
- 2026-11-30i (SW v36, só app): **Pendências separadas por dia** em que foi feito (Hoje / Ontem / dia da semana + "há N dias", mais antigo em cima, em laranja)
  e botão **Cancelar em cada item** (`descartar(...ids)`): cancelar incorporação/alteração também cancela os itens seguintes do mesmo bem (com confirmação).
  `baixarDados` guarda a planilha pura em kv `base` → cancelar refaz a cópia local sem internet (base + fila restante). Só sintaxe verificada. **Aguardando teste real.**

- 2026-11-30j: Pendências com caixas de seleção (todos/dia/item; marcar puxa itens anteriores do mesmo nº, desmarcar solta os posteriores); envia só os marcados (enviarMarcados/enviar(manual, ids)). Tentar de novo envia só o item. SW v37.

- 2026-11-30k: Pendências atualiza em tempo real durante o envio (app.js renderiza mesmo com enviando=true; render com contador de geração evita tela velha). enviar() retorna {enviados, recusados} e Pendências mostra toast. v38.
- 2026-11-30l: Cadastros (grupo, subgrupo, local, situação) vão sozinhos para a planilha: enviarCadastros() ao criar, ao abrir o app, ao voltar internet/tela (ignora Só no Wi-Fi). Não aparecem em Pendências nem no selo, só se recusados. enviar(ids) sempre inclui cadastros pendentes. v39.
- 2026-11-30m: Envio rápido: o lote só grava e responde; organizar Bens/Consulta/Por Setor/larguras virou ação "arrumar" (propriedade ARRUMAR), que o app chama depois de baixar a planilha, sem prender a tela. enviar() libera a tela antes de baixarDados. Script 2026-11-30e, app v40.
- 2026-11-30n: Incorporar: Localização logo após Subgrupo. v41.
- 2026-11-30o: Planilha sem coluna Hora; registros (Inc/Alt/Des/Transf) com Nº primeiro e Data por último (…, Lançado, ID oculto, Data). Cadastrado/Atualizado em só data. historicoDe por nome de coluna (devolve hora ''). ajustarLarguras calcula pelo conteúdo (cabeçalho quebra), limites 150/220/90. Consulta: histórico Movimento|Detalhe|Data. Migração única migrarSemHora (MIGRACAO_SEM_HORA). Script 2026-11-30f.

- 2026-11-30p: migrarSemHora refeita (flag MIGRACAO_SEM_HORA2): moveColumns falhava; agora insere coluna no fim + copyTo + deleteColumn. Detecta formato antigo pelos dados (data em A, hora em B). configurarPlanilha não congela 1 linha em Bens/Desincorporações.

- 2026-11-30q: script 2026-11-30h. Busca nas abas: Bens/Desinc. em D2 (C2 "Buscar:"), Inc/Alt/Transf ganharam linha 2 "Buscar:" + B2; onEdit -> aplicarBusca esconde linhas (nº, nº alt. ou descrição sem acento; título do setor fica). Inc/Alt/Transf agora com o mais recente em cima: registrar insere na linha 3 (ou na posição da data), migração ordenarRecentes (flag MIGRACAO_BUSCA). historicoDe inverte essas abas para manter a ordem antiga. Menu "Esconder abas de cadastro"; migração esconde as 4 abas.

- 2026-11-30r: script 2026-11-30i. Painel lateral "Buscar bem" (menu Patrimônio): PAINEL_HTML (String.raw) dentro do Codigo.gs; dadosPainel() carrega bens (Bens+Desinc.) e movimentos uma vez, filtro no navegador a cada letra; irPara() seleciona a linha (limpa a busca da aba se a linha estava escondida). MOVIMENTOS = lista compartilhada com historicoDe. A busca com Enter nas abas continua.

- 2026-11-30s: script 2026-11-30j. Painel: caixas TODOS / INCORPORAÇÃO / DESINCORPORAÇÃO / ALTERAÇÃO / TRANSFERÊNCIA. Com tipo marcado, só aparecem bens que têm aquele movimento e o histórico já vem aberto só com esses; escolha guardada em localStorage.
- 2026-12-01 (SW v42, só app): **qualidade das fotos e do leitor**. `js/camera-util.js` (ajustar, `fotoCheia` = takePhoto na resolução máx. limitada a 4096 px,
  tenta fillLightMode off/flash → sem ele → sem opções e lembra a que funcionou; `ligarPinca` = zoom com dois dedos no dialog inteiro; `limitarZoom`).
  Foto do bem: vídeo 4K, botão **"Câmera do celular"** (input capture = app de câmera nativo, HDR/noturno), flash real quando suportado, zoom 1/2/3/5x + pinça.
  `foto.js` 2560 px JPEG 0.85 (antes 1280/0.72 = causa principal das fotos ruins); editor trabalha em 3200 px.
  Leitor: pinça, zoom até 5x, foto cheia sem o `fillLightMode:'off'` que muitos celulares recusavam, recortes extras com cinza+contraste (reflexo/pouca luz).
  Só sintaxe verificada. **Aguardando teste real.**
- 2026-12-01b (Codigo.gs `2026-12-01`, SW v43): **Retiradas** (empresas levam bens para conserto/manutenção/preventiva/calibração).
  App: `#/retiradas` (`js/telas/retiradas.js`: Fora agora/Retornados agrupados por código, atraso em vermelho, botão Voltou / Todos voltaram, ler plaqueta → retorno, Termo = PDF da fila ou link do Drive, `mostrarTermo` ver/compartilhar)
  e `#/retirar` (`js/telas/retirar.js`: data, vários bens (bloqueia desincorporado e quem já está fora), empresa (cadastro **Empresas**: nome, CNPJ, telefone; aba nova em Cadastros),
  motivo em chips + detalhe, previsão 7/15/30 dias/data futura (`escolherData(..., {futuro})`), fotos da saída, quem retira (nome obrig., documento), assinatura na tela (`js/assinatura.js`)).
  **Termo gerado no celular** (`js/termo.js`, canvas A4 150 dpi → JPEG → `montarPdf`; 1 termo por retirada, tabela Descrição/Marca-Modelo/Série/Setor/Patrimônio, quebra de página repete cabeçalho da tabela, texto singular/plural, assinaturas lado a lado).
  Config do termo em Ajustes (kv `termo`: cabeçalho imagem, nome da instituição, nome e assinatura do responsável pelo patrimônio) — **cabeçalho NÃO fica no repo público**; usuário escolhe a imagem no celular.
  Código RET-aammdd-N (kv `seqRet`). Ops `retirar {codigo, empresa, motivo, previsao, responsavel, bens[], fotos, docs[termo]}` e `retornar {retirada, patrimonio, obs}`; dados locais `retiradas`/`empresas`, `foraDoHospital`, `diasAtraso`.
  Pendências liga itens pelo(s) nº(s) (`numsDe`/`mesmoBem`; retirada tem vários). Pesquisa: selo "Fora do hospital", ficha com Registrar retorno / Retirada; Início: atalho + aviso de atrasados.
  Planilha: aba **Retiradas** (1 linha por bem, mais recente em cima, busca B2, cores condicionais: atrasado vermelho / fora laranja / retornou verde), aba **Empresas** oculta, pasta Drive "Patrimônio - Retiradas",
  Retirada/Retorno no histórico (MOVIMENTOS com 4º item = coluna da data), Consulta e painel (caixas RETIRADA/RETORNO). `migrarRetiradas` (flag MIGRACAO_RET). Corrigido: `registrar` comparava data-número com texto (linha nova ia para o fim).
  Testado no Chrome headless: termo 1 e 25 bens, telas, fluxo retirar → termo → retorno → Pendências. **Apps Script não testado na planilha real.**
- 2026-12-01c (Codigo.gs `2026-12-01b`, SW v44) — pedidos do usuário sobre Retiradas:
  **Cabeçalho do termo vem do Drive**: imagem com "cabecalho" no nome solta na pasta "Patrimônio - Retiradas" (`arquivoCabecalho`); `dados` traz `cabecalho {id, versao}`,
  o app baixa com a ação `cabecalho` só quando muda e guarda em kv `cabecalho` (`atualizarCabecalho` em sync.js). **Seção Termo saiu de Ajustes** (kv `termo` não é mais usado).
  Nova retirada: campo **Responsável pelo patrimônio** (nome lembrado em kv `respPatrimonio`) + **assinatura dele na tela** (a cada termo). Texto do termo: "desta instituição".
  Drive organizado: `Patrimônio - Retiradas / 2026 / 12 - Dezembro / 01-12-2026 · RET-... · EMPRESA` com "RET-... - Termo.pdf" e "RET-... - Foto da saída N.jpg" (`pastaRetirada`, `salvarNaPasta`).
  Aba Retiradas: **sem "Lançado no Wareline"**, coluna **Prazo** (fórmula `FORMULA_PRAZO`: NO PRAZO (faltam N dias) / VENCE HOJE / ATRASADO N DIAS / SEM PREVISÃO / RETORNOU…)
  com cores (`coresRetiradas`: célula forte verde/amarelo/vermelho/laranja/cinza + linha clara), coluna **Pasta**. `migrarRetiradas2` (flag `MIGRACAO_RET2`) converte a aba e move arquivos antigos.
  `registrar` só põe caixinha se a aba tem LANCADO. Só sintaxe verificada. **Aguardando teste real.**
- 2026-12-01d (Codigo.gs `2026-12-01c`): Prazo dava ERROR (setFormulaR1C1 com `RC[-1]` não funciona no Sheets) → `formulaPrazo(linha)` em A1; `migrarRetiradas3` (flag `MIGRACAO_RET3`) regrava as linhas existentes.
  Confirmado: termo puxa Descrição, Marca/Modelo, Nº série e Setor (Localização) do cadastro do bem.
- 2026-12-01e (Codigo.gs `2026-12-01d`): aba Retiradas — **retornados embaixo** (`ordenarRetiradas` no `arrumar`: FORA em cima por data, RETORNOU embaixo pelo retorno; regrava as fórmulas do Prazo),
  **verde claro** na linha do retornado (célula Prazo verde médio; FORA no prazo só a célula verde forte), **caixinha "Mostrar retornados"** na linha 2 (coluna Status, `celRetornados`;
  desmarcada = `aplicarBusca` esconde os RETORNOU; onEdit). `migrarRetiradas4` (flag `MIGRACAO_RET4`).
- 2026-12-01f (Codigo.gs `2026-12-01e`): caixinha "Mostrar retornados" não redesenhava as linhas (só ao rolar) → `alternarRetornados`: aplicarBusca + flush + seleciona o 1º retornado (ou volta ao topo).
- 2026-12-01g (Codigo.gs `2026-12-01f`): Prazo "erro na análise da fórmula" = planilha em pt-BR exige ";" → `separadorFormula()` testa `=IF(1=1,1,0)` em G2 uma vez (prop `SEPARADOR`),
  `comSeparador` usado no Prazo e nas regras de cor. `migrarRetiradas5` (flag `MIGRACAO_RET5`) regrava Prazo + cores. **Qualquer fórmula nova gravada pelo script deve passar por `comSeparador`.**
- 2026-12-01h (Codigo.gs `2026-12-01g`): busca na aba Retiradas acha também os retornados (a caixinha só vale sem busca).
- 2026-12-01i (Codigo.gs `2026-12-01h`): caixinha "Mostrar retornados" sumiu (causa não confirmada; usuário acha que pode ter apagado) →
  `garantirCaixaRetornados` recria sozinha (chamada em aplicarBusca da aba Retiradas). **Proteção "só aviso"** (`protegerControles`, descrição `PROTECAO`):
  linha 1 de Bens/Inc/Alt/Des/Transf/Ret + linha 2 menos as células livres (`celulasLivres`: B2/D2, busca, caixinha) + abas Consulta/Por Setor inteiras menos B1.
  Menu "Proteger cabeçalhos e controles"; `migrarProtecao` (flag `MIGRACAO_PROTECAO`). Script não é afetado pela proteção só-aviso.
- 2026-12-02 (Codigo.gs `2026-12-02`): proteção "só aviso" agora cobre **a aba inteira** (cabeçalho, rótulos e linhas de dados) em Bens/Inc/Alt/Des/Transf/Ret/Consulta/Por Setor,
  menos `celulasLivres`. Editar/apagar à mão pede confirmação; app e script gravam normalmente. `migrarProtecao` usa flag `MIGRACAO_PROTECAO2`.
- 2026-12-02b (SW v45) — **versão de computador, parte 1** (etapa 8 começa): tela ≥1000px = menu lateral (`.abas` vira coluna; itens `so-pc`/`so-cel` em `ABAS` do app.js),
  telas com `export const larga = true` usam largura total (`body.larga`). `js/tabela.js` = tabela genérica (ordenar por coluna com `chave`/`valor`, datas dd/mm/aaaa, mostrar +300, `exportarCSV` com ";" e BOM p/ Excel).
  `#/tabela` (tabela-bens.js): busca + selects Setor/Grupo/Subgrupo/Situação/Status (ativos/fora/aguardando/desinc/todos), clique abre `mostrarBem` (agora exportado e devolve o dialog).
  `#/retiradas-pc` (tabela-retiradas.js): vistas Fora/Atrasados/Retornados/Todas, Prazo calculado no app, botões Termo/Voltou por linha. Colunas `so-csv` só vão no Excel.
  Celular não muda. Testado no Chrome headless (1400px e 400px). Próximo: visão por data e conferência do Wareline (precisa de ação nova no script).
- 2026-12-02c (SW v46, só app): ficha — foto cortada (grid encolhia a área; `grid-auto-rows: max-content`), tocar abre **visor em tela cheia** (`verFotos` em anexos.js: setas/deslizar/teclado, toque = tamanho real); seção **Documentos** sempre visível ("Nenhum documento anexado").
- 2026-12-02d (SW v47, só app) — **scanner Etapa A** (amostra do usuário: DANFE borrada, página só 1511 px = foto pequena do navegador):
  botão **"Câmera do celular"** no scanner (input capture), disparo espera o quadro em foco (`nitidezDe` = variância do Laplaciano, `esperarFoco`),
  botão **AUTO** (folha parada ~1 s + em foco → fotografa; localStorage `scannerAuto`), vídeo 4K, `fotoCheia` de camera-util (4096 px), aviso se foto < 2000 px,
  curva nova (branco ≥ 0,93, letra fina não some), modo **Texto forte**, página pequena ampliada até 1,6x, JPEG 0.88. Só sintaxe + realce testado em Node. **Aguardando teste real.**
  Próximo (Etapa B, aprovada em ideia): marcações na página escaneada (texto, retângulo, círculo, seta, marca-texto; cor/espessura; desfazer; gravado no PDF).
- 2026-12-02e (SW v48, só app) — usuário aprovou Etapa A (PDFs bem melhores). **AUTO ligado por padrão**: contorno branco = procurando, verde = firme;
  folha parada ~1 s + em foco → fotografa sozinho e, se achou a folha na foto, **pula o ajuste dos cantos** (`editarPagina(..., direto)`); depois espera a folha mudar (`novaPagina`).
  **Etapa B — marcações** (`js/marcacoes.js`, botão **Marcar** no resultado): marca-texto (multiply, faixa de 1 linha se arrastar reto), retângulo, círculo, seta, texto
  (toque cria, arrastar move, toque edita), 5 cores (marca-texto e linhas lembram cores separadas), Fina/Média/Grossa, desfazer, limpar, pinça = zoom.
  Marcas em coordenadas do resultado, regravadas após trocar modo (`semMarcas`); girar/cantos apagam as marcas (com confirmação). Só sintaxe verificada. **Aguardando teste real.**
- 2026-12-02f (SW v49): AUTO recortava parte errada do documento (detecção refeita na foto cheia ≠ contorno visto no vídeo). Agora `disparar` guarda os cantos do vídeo
  no instante da foto (`vivo`) e `cantosDoVideo` leva para a foto (foto pode ser maior que o vídeo: vídeo = miolo centralizado); detecção na foto só vale se concordar (< 4%).
- 2026-12-02g (SW v50): **Marcações não funcionavam**: `.editor__painel > div {display:grid}` empilhava todos os botões e o palco (canvas) ficava com altura 0 → nada para desenhar.
  Painel novo com `.marcas__linha` (flex com quebra). Testado no Chrome headless com toque simulado (CDP): marca-texto, círculo, seta e texto aparecem e "Pronto" devolve as marcas.
  Integração com a página do scanner (gravar no PDF) não testada no navegador.
- 2026-12-02h (SW v51): marcações com **seleção e bolinhas** (como o recorte da foto): tocar numa marcação seleciona (retângulo/círculo pela borda, seta pela linha,
  marca-texto/texto pela área); 8 bolinhas (cantos + meio dos lados) mudam o tamanho, seta = 2 pontas, texto = bolinha de tamanho; arrastar move; nova forma já fica selecionada.
  Cor/espessura mudam a selecionada; "Apagar esta"; Desfazer por histórico (desfaz também mover/redimensionar). Zoom: pinça (move a página com 2 dedos) + botões − ⤢ +.
  Testado no Chrome headless com toque simulado (desenhar, puxar bolinha, mover, pinça, botões).
- 2026-12-02i (SW v52): AUTO do scanner recortava errado (takePhoto chega depois e a pessoa já mexeu). Agora no disparo o **quadro do vídeo é congelado**
  (video.pause + canvas) e a folha é achada nele (720 px); a foto cheia só é usada se `alinhar()` confirmar que mostra a mesma cena (correlação ≥ 0,8 de miniaturas
  cinza, testando vídeo = miolo 4:3 ou esticado); senão usa o quadro congelado (toast avisa). Vibração/clique só depois da foto pronta; no AUTO não espera foco de novo.
  `detectarFolha(img, {inteira:true})` ao vivo: rejeita região que encosta na borda (mesa vazando) e que não preenche ≥72% do quadrilátero → contorno verde só com a folha inteira.
  Testado: detecção rígida em imagem sintética (Node). NÃO testado no celular nem o alinhamento foto×quadro.
- 2026-12-02j (SW v53): **editar documento depois de escaneado/enviado** (Alterar → lápis no documento) — `js/doc-editar.js`: baixa o PDF (Drive via ação `foto`,
  ou base64 pendente), `lerPdf()` (pdf.js) devolve as páginas; lista com Marcar / ↑ (subir) / apagar página + "Adicionar página (scanner)"
  (`escanearDocumento({inicio, cru:true})` devolve `{lista}` de páginas). Salvar remonta o PDF e substitui o doc na lista (o antigo sai de `documentos`; o arquivo antigo fica no Drive).
  `montarPdf` agora grava, em objetos que os leitores ignoram, a imagem sem marcas + JSON das marcações (`/Type /AppPatrimonio`) → marcas continuam editáveis.
  PDFs antigos abrem (marcas já pintadas, só dá para marcar por cima). Sem mudança no Apps Script.
  Testado: ida e volta do PDF no Node + pypdf strict; tela no Chrome headless (marcar página, subir, salvar, reler). Não testado no celular nem com PDF vindo do Drive.
- 2026-12-02k (SW v54): adicionar página ao documento não funcionava na prática: no modo `cru` o X da câmera perguntava "Descartar?" e jogava fora as fotos.
  Agora no modo cru fechar a câmera = adicionar o que já tirou; botão do resultado vira "Adicionar ao documento". Formulário: cada documento tem **+** (adicionarPaginas:
  scanner direto e junta no fim do mesmo PDF), lápis (editar) e lixeira; o botão de baixo vira "Escanear outro documento (separado)" quando já há documento.
  Testado no Chrome headless com câmera falsa: foto → Avançar → Outra página → X = documento com 2 páginas.
