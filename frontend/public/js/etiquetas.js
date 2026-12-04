// public/js/etiquetas.js — Etiquetas dos fornecedores (nome e cor livres, como as do WhatsApp Business):
// chips coloridos na lista, no detalhe e na busca; filtro por etiqueta; seletor (formulário, conferência da importação e
// janela "Etiquetas do fornecedor"); gerenciador (criar, renomear, trocar a cor e excluir).
// Carregado antes do app.js: usa ESTADO, $, html, ICONES, esc, apiGet… só quando as funções são chamadas.
// Regras: var e funções nomeadas; esc() em todo dado antes de innerHTML; eventos por data-acao (nada de onclick em string).
'use strict';

var PALETA_ETQ = [
  ['#ef4444', 'Vermelho'], ['#f97316', 'Laranja'], ['#f59e0b', 'Âmbar'], ['#eab308', 'Amarelo'], ['#84cc16', 'Verde-limão'],
  ['#22c55e', 'Verde'], ['#10b981', 'Esmeralda'], ['#14b8a6', 'Verde-água'], ['#06b6d4', 'Ciano'], ['#0ea5e9', 'Azul-céu'],
  ['#3b82f6', 'Azul'], ['#6366f1', 'Anil'], ['#8b5cf6', 'Violeta'], ['#a855f7', 'Roxo'], ['#d946ef', 'Magenta'],
  ['#ec4899', 'Rosa'], ['#f43f5e', 'Rosa-escuro'], ['#78716c', 'Cinza']
];
var ETQ = { corNova: PALETA_ETQ[5][0], editandoCor: null, excluindo: null, fornecedorId: null, timersCor: {} };

function corEtq(c) {
  c = String(c || '').toLowerCase();
  return /^#[0-9a-f]{6}$/.test(c) ? c : '#78716c';
}
function nomeCorEtq(c) {
  c = corEtq(c);
  for (var i = 0; i < PALETA_ETQ.length; i++) if (PALETA_ETQ[i][0] === c) return PALETA_ETQ[i][1];
  return 'cor personalizada';
}
// Primeira cor da paleta que ainda não está em uso (a mesma regra do servidor)
function corLivreEtq() {
  var usadas = (ESTADO.etiquetas || []).map(function (e) { return corEtq(e.cor); });
  for (var i = 0; i < PALETA_ETQ.length; i++) if (usadas.indexOf(PALETA_ETQ[i][0]) < 0) return PALETA_ETQ[i][0];
  return PALETA_ETQ[usadas.length % PALETA_ETQ.length][0];
}
function acharEtiqueta(id) {
  var lista = ESTADO.etiquetas || [];
  for (var i = 0; i < lista.length; i++) if (String(lista[i].id) === String(id)) return lista[i];
  return null;
}
function posicaoEtiqueta(e) {
  var lista = ESTADO.etiquetas || [];
  for (var i = 0; i < lista.length; i++) if (String(lista[i].id) === String(e.id)) return i;
  return 9999;
}
// Etiquetas de um fornecedor com o nome e a cor de agora (renomeada ou excluída em outra tela), na ordem do gerenciador
function etiquetasAtuais(lista) {
  var saida = [];
  (Array.isArray(lista) ? lista : []).forEach(function (e) {
    if (!e) return;
    if (!ESTADO.etiquetasCarregadas) { saida.push(e); return; }
    var atual = acharEtiqueta(e.id);
    if (atual) saida.push(atual);
  });
  if (ESTADO.etiquetasCarregadas) saida.sort(function (a, b) { return posicaoEtiqueta(a) - posicaoEtiqueta(b); });
  return saida;
}

// ─── Chips ──────────────────────────────────────────────────────────
function htmlEtiqueta(e) {
  return '<span class="etq" style="--etq:' + corEtq(e.cor) + '"><span class="etq-ponto" aria-hidden="true"></span>' + esc(e.nome) + '</span>';
}
function htmlEtiquetas(lista, maximo) {
  var etqs = etiquetasAtuais(lista);
  if (!etqs.length) return '';
  var max = maximo || 6;
  var resto = etqs.length - max;
  return '<span class="etqs"><span class="sr-only">Etiquetas: </span>' + etqs.slice(0, max).map(htmlEtiqueta).join('') +
    (resto > 0 ? '<span class="etq etq-mais" title="' + esc(etqs.slice(max).map(function (e) { return e.nome; }).join(', ')) + '">+' + resto + '</span>' : '') + '</span>';
}

// ─── Carregar e avisar as telas ─────────────────────────────────────
function carregarEtiquetas() {
  return apiGet('/api/etiquetas').then(function (r) {
    ESTADO.etiquetas = (r && r.etiquetas) || [];
    ESTADO.etiquetasCarregadas = true;
    aoMudarEtiquetas();
    return ESTADO.etiquetas;
  }).catch(function () { return ESTADO.etiquetas || []; });
}
function modalAberto(id) { var m = $(id); return !!(m && m.classList.contains('open')); }
// Algo mudou nas etiquetas: atualiza o que está na tela (sem redesenhar o gerenciador enquanto a pessoa digita)
function aoMudarEtiquetas(opcoes) {
  opcoes = opcoes || {};
  if (ESTADO.filtroEtiqueta && ESTADO.filtroEtiqueta !== 'sem' && !acharEtiqueta(ESTADO.filtroEtiqueta)) ESTADO.filtroEtiqueta = '';
  renderSelectsEtiqueta();
  if (ESTADO.secao === 'fornecedores' && ESTADO.fornecedoresCarregados) renderFornecedores();
  if (ESTADO.secao === 'detalhe' && ESTADO.fornecedor) renderCabecalhoFornecedor();
  if (!opcoes.semGerenciador && modalAberto('modal-etiquetas')) renderGerenciarEtiquetas();
}
// Quantos fornecedores cada etiqueta tem (pela lista carregada; senão, pelo que o servidor contou)
function contagemEtiquetas() {
  var cont = {};
  if (ESTADO.fornecedoresCarregados) {
    (ESTADO.fornecedores || []).forEach(function (f) { etiquetasAtuais(f.etiquetas).forEach(function (e) { cont[e.id] = (cont[e.id] || 0) + 1; }); });
  } else {
    (ESTADO.etiquetas || []).forEach(function (e) { cont[e.id] = e.total_fornecedores || 0; });
  }
  return cont;
}
// Etiquetas novas de um fornecedor (depois de salvar): atualiza a lista, o detalhe e a contagem
function aplicarEtiquetasFornecedor(id, lista) {
  (ESTADO.fornecedores || []).forEach(function (f) { if (String(f.id) === String(id)) f.etiquetas = lista; });
  if (ESTADO.fornecedor && String(ESTADO.fornecedor.id) === String(id)) ESTADO.fornecedor.etiquetas = lista;
  aoMudarEtiquetas();
  carregarEtiquetas(); // contagem certa vem do servidor
}

// ─── Filtro da lista de fornecedores ────────────────────────────────
function passaFiltroEtiqueta(f) {
  var filtro = ESTADO.filtroEtiqueta;
  if (!filtro) return true;
  var etqs = etiquetasAtuais(f.etiquetas);
  if (filtro === 'sem') return !etqs.length;
  return etqs.some(function (e) { return String(e.id) === String(filtro); });
}
function renderFiltroEtiquetas() {
  var area = $('filtro-etiquetas');
  if (!area) return;
  var fs = ESTADO.fornecedores || [];
  var etqs = ESTADO.etiquetas || [];
  if (!fs.length) { area.innerHTML = ''; return; }
  if (!etqs.length) {
    area.innerHTML = '<div class="etq-filtros"><button type="button" class="btn btn-ghost btn-sm etq-criar-primeira" data-acao="etq-gerenciar">' + ICONES.etiqueta +
      'Criar etiquetas para separar seus fornecedores (ex.: Cabos, EPI, Preferidos)</button></div>';
    return;
  }
  var cont = contagemEtiquetas();
  var sem = fs.filter(function (f) { return !etiquetasAtuais(f.etiquetas).length; }).length;
  var atual = String(ESTADO.filtroEtiqueta || '');
  function botao(valorFiltro, rotulo, n, cor) {
    return '<button type="button" class="etq-filtro" data-acao="etq-filtrar" data-valor="' + esc(valorFiltro) + '" aria-pressed="' + (atual === valorFiltro ? 'true' : 'false') + '"' +
      (cor ? ' style="--etq:' + corEtq(cor) + '"' : '') + '>' + (cor ? '<span class="etq-ponto" aria-hidden="true"></span>' : '') +
      '<span>' + esc(rotulo) + '</span><span class="n">' + numero(n) + '</span></button>';
  }
  area.innerHTML = '<div class="etq-filtros" role="group" aria-label="Mostrar fornecedores por etiqueta">' +
    botao('', 'Todos', fs.length) +
    etqs.map(function (e) { return botao(String(e.id), e.nome, cont[e.id] || 0, e.cor); }).join('') +
    (sem && sem < fs.length ? botao('sem', 'Sem etiqueta', sem) : '') +
    '<button type="button" class="btn btn-ghost btn-sm etq-gerenciar" data-acao="etq-gerenciar">' + ICONES.etiqueta + 'Editar etiquetas</button></div>';
}
function filtrarPorEtiqueta(valorFiltro) {
  ESTADO.filtroEtiqueta = valorFiltro ? String(valorFiltro) : '';
  if (ESTADO.secao !== 'fornecedores') { navegar('fornecedores'); return; }
  renderFornecedores();
  var b = document.querySelector('.etq-filtro[data-valor="' + (/^(\d+|sem)?$/.test(ESTADO.filtroEtiqueta) ? ESTADO.filtroEtiqueta : '') + '"]');
  if (b) b.focus();
}

// ─── Seleção da busca e da cotação ──────────────────────────────────
var SELECTS_ETQ = [['busca-etiqueta', 'busca-etq-area'], ['cot-etiqueta', 'cot-etq-area']];
function renderSelectsEtiqueta() {
  var etqs = ESTADO.etiquetas || [];
  SELECTS_ETQ.forEach(function (par) {
    var sel = $(par[0]);
    if (!sel) return;
    var atual = sel.value;
    sel.innerHTML = '<option value="">Todos</option>' + etqs.map(function (e) {
      return '<option value="' + esc(e.id) + '">' + esc(e.nome) + '</option>';
    }).join('');
    sel.value = atual && acharEtiqueta(atual) ? atual : '';
    mostrar(par[1], etqs.length > 0);
    pintarSelectEtiqueta(sel);
  });
}
function pintarSelectEtiqueta(sel) {
  var area = sel && sel.closest ? sel.closest('.etq-escolha') : null;
  if (!area) return;
  var e = sel.value ? acharEtiqueta(sel.value) : null;
  area.classList.toggle('com-etq', !!e);
  area.style.setProperty('--etq', e ? corEtq(e.cor) : 'transparent');
}
function etiquetaEscolhida(idSelect) {
  var v = valor(idSelect);
  return v && acharEtiqueta(v) ? parseInt(v, 10) : null;
}
function htmlFiltroAtivoEtiqueta(id, rotuloAcao, acao) {
  var e = acharEtiqueta(id);
  if (!e) return '';
  return '<div class="filtro-ativo" role="note"><span>Só fornecedores com a etiqueta</span>' + htmlEtiqueta(e) +
    '<button type="button" class="link-btn" data-acao="' + esc(acao) + '">' + esc(rotuloAcao) + '</button></div>';
}

// ─── Seletor (formulário do fornecedor, conferência da importação, janela do fornecedor) ─
function renderSeletorEtiquetas(grupo, marcadas) {
  var area = $(grupo + '-etiquetas');
  if (!area) return;
  var ids = (marcadas || []).map(String);
  var etqs = ESTADO.etiquetas || [];
  area.innerHTML = (etqs.length
    ? '<div class="etq-opcoes" role="group" aria-label="Etiquetas (marque quantas quiser)">' + etqs.map(function (e) {
      var sim = ids.indexOf(String(e.id)) >= 0;
      return '<button type="button" class="etq-opcao" data-acao="etq-alternar" data-grupo="' + esc(grupo) + '" data-etq="' + esc(e.id) + '" aria-pressed="' +
        (sim ? 'true' : 'false') + '" style="--etq:' + corEtq(e.cor) + '"><span class="etq-ponto" aria-hidden="true"></span>' + esc(e.nome) +
        '<span class="etq-marca" aria-hidden="true">' + ICONES.ok + '</span></button>';
    }).join('') + '</div>'
    : '<p class="text-sm etq-vazio">Você ainda não tem etiquetas. Crie a primeira aqui (ex.: Cabos, EPI, Preferidos).</p>') +
    '<div class="etq-criar"><label class="sr-only" for="' + esc(grupo) + '-etq-nova">Nome da nova etiqueta</label>' +
    '<input class="input" id="' + esc(grupo) + '-etq-nova" maxlength="40" placeholder="Nova etiqueta" autocomplete="off" data-etq-nova="' + esc(grupo) + '">' +
    '<button type="button" class="btn btn-secondary" data-acao="etq-criar-inline" data-grupo="' + esc(grupo) + '">' + ICONES.mais + 'Criar</button></div>';
}
function etiquetasMarcadas(grupo) {
  var area = $(grupo + '-etiquetas');
  if (!area) return [];
  return Array.prototype.map.call(area.querySelectorAll('.etq-opcao[aria-pressed="true"]'), function (b) {
    return parseInt(b.getAttribute('data-etq'), 10);
  }).filter(function (n) { return n > 0; });
}
function alternarEtiqueta(botao) {
  botao.setAttribute('aria-pressed', botao.getAttribute('aria-pressed') === 'true' ? 'false' : 'true');
  var grupo = botao.getAttribute('data-grupo');
  if (grupo === 'imp' && ESTADO.importacao) ESTADO.importacao.etiquetas = etiquetasMarcadas('imp');
}
function criarEtiqueta(nome, cor) {
  return apiPost('/api/etiquetas', { nome: nome, cor: cor || undefined }).then(function (r) {
    ESTADO.etiquetas = (ESTADO.etiquetas || []).concat([r.etiqueta]);
    ESTADO.etiquetasCarregadas = true;
    aoMudarEtiquetas();
    return r.etiqueta;
  });
}
function criarEtiquetaInline(grupo, botao) {
  var input = $(grupo + '-etq-nova');
  var nome = input ? input.value.trim() : '';
  if (!nome) { showToast('Escreva o nome da etiqueta.', 'warning'); if (input) input.focus(); return; }
  var marcadas = etiquetasMarcadas(grupo);
  if (botao) setLoading(botao, true, 'Criando…');
  criarEtiqueta(nome, null).then(function (e) {
    marcadas.push(e.id);
    renderSeletorEtiquetas(grupo, marcadas);
    if (grupo === 'imp' && ESTADO.importacao) ESTADO.importacao.etiquetas = marcadas.slice();
    var novo = $(grupo + '-etq-nova');
    if (novo) novo.focus();
    showToast('Etiqueta “' + e.nome + '” criada e marcada.', 'success');
  }).catch(function (err) {
    if (botao) setLoading(botao, false);
    showToast(msgErro(err, 'Não foi possível criar a etiqueta.'), 'error');
    if (input) input.focus();
  });
}

// ─── Janela "Etiquetas do fornecedor" ───────────────────────────────
function abrirEtiquetasFornecedor(id) {
  var f = acharFornecedor(id);
  if (!f) {
    apiGet('/api/fornecedores/' + id).then(function (det) { ESTADO.fornecedores.push(det); abrirEtiquetasFornecedor(id); })
      .catch(function (err) { showToast(msgErro(err, 'Fornecedor não encontrado.'), 'error'); });
    return;
  }
  if (!ESTADO.etiquetasCarregadas) {
    carregarEtiquetas().then(function () {
      if (ESTADO.etiquetasCarregadas) abrirEtiquetasFornecedor(id);
      else showToast('Não consegui carregar as etiquetas agora. Tente de novo.', 'error');
    });
    return;
  }
  ETQ.fornecedorId = f.id;
  html('etq-forn-texto', 'Marque as etiquetas de <strong>' + esc(f.nome) + '</strong>. Elas aparecem na lista, no detalhe e na busca.');
  renderSeletorEtiquetas('pick', etiquetasAtuais(f.etiquetas).map(function (e) { return e.id; }));
  openModal('modal-etq-forn');
}
function salvarEtiquetasFornecedor(e) {
  if (e) e.preventDefault();
  if (!ETQ.fornecedorId) return;
  var btn = $('btn-salvar-etq-forn');
  var id = ETQ.fornecedorId;
  setLoading(btn, true, 'Salvando…');
  apiPut('/api/fornecedores/' + id + '/etiquetas', { etiquetas: etiquetasMarcadas('pick') }).then(function (r) {
    setLoading(btn, false);
    closeModal('modal-etq-forn');
    aplicarEtiquetasFornecedor(id, (r && r.etiquetas) || []);
    showToast('Etiquetas salvas.', 'success');
  }).catch(function (err) {
    setLoading(btn, false);
    showToast(msgErro(err, 'Não foi possível salvar as etiquetas.'), 'error');
  });
}

// ─── Gerenciador (criar, renomear, trocar a cor, excluir) ───────────
function abrirGerenciarEtiquetas() {
  if (modalAberto('modal-etq-forn')) closeModal('modal-etq-forn');
  ETQ.editandoCor = null;
  ETQ.excluindo = null;
  $('etq-nova-nome').value = '';
  ETQ.corNova = corLivreEtq();
  renderPaletaNova();
  renderGerenciarEtiquetas();
  openModal('modal-etiquetas');
  if (!ESTADO.etiquetasCarregadas) carregarEtiquetas();
}
function htmlPaleta(alvo, corAtual, rotulo) {
  var c = corEtq(corAtual);
  var naPaleta = PALETA_ETQ.some(function (p) { return p[0] === c; });
  return '<div class="etq-paleta" role="radiogroup" aria-label="' + esc(rotulo) + '" data-alvo="' + esc(alvo) + '">' +
    PALETA_ETQ.map(function (p, i) {
      var sim = p[0] === c;
      var foco = sim || (!naPaleta && i === 0);
      return '<button type="button" class="etq-cor" role="radio" aria-checked="' + (sim ? 'true' : 'false') + '" tabindex="' + (foco ? '0' : '-1') +
        '" aria-label="' + esc(p[1]) + '" title="' + esc(p[1]) + '" data-acao="etq-cor" data-alvo="' + esc(alvo) + '" data-cor="' + p[0] + '" style="--etq:' + p[0] + '"></button>';
    }).join('') +
    '<label class="etq-cor etq-cor-livre' + (naPaleta ? '' : ' marcada') + '" title="Escolher outra cor" style="--etq:' + c + '">' +
      '<span class="sr-only">Outra cor' + (naPaleta ? '' : ' (escolhida)') + '</span>' +
      '<input type="color" value="' + c + '" data-etq-cor-livre="' + esc(alvo) + '"></label>' +
    '</div>';
}
function renderPaletaNova() {
  html('etq-nova-cores', htmlPaleta('nova', ETQ.corNova, 'Cor da nova etiqueta'));
  var amostra = $('etq-nova-amostra');
  if (amostra) amostra.style.setProperty('--etq', corEtq(ETQ.corNova));
}
function renderGerenciarEtiquetas() {
  var etqs = ESTADO.etiquetas || [];
  if (!ESTADO.etiquetasCarregadas) { html('etq-lista', carregando('Carregando suas etiquetas…')); return; }
  if (!etqs.length) {
    html('etq-lista', '<p class="etq-vazio-grande">Nenhuma etiqueta ainda. Crie a primeira acima: por exemplo <strong>Cabos</strong>, <strong>EPI</strong>, ' +
      '<strong>Atende licitação</strong> ou <strong>Preferidos</strong>.</p>');
    return;
  }
  var cont = contagemEtiquetas();
  html('etq-lista', '<h3 class="etq-lista-titulo">Suas etiquetas <span class="etq-lista-n">' + numero(etqs.length) + '</span></h3><ul class="etq-itens">' + etqs.map(function (e) {
    var n = cont[e.id] || 0;
    var qtd = numero(n) + ' ' + plural(n, 'fornecedor', 'fornecedores');
    if (String(ETQ.excluindo) === String(e.id)) {
      return '<li class="etq-item excluindo" style="--etq:' + corEtq(e.cor) + '"><p>Excluir a etiqueta <strong>' + esc(e.nome) + '</strong>? ' +
        (n ? 'Ela sai de ' + qtd + '. Os fornecedores continuam cadastrados.' : 'Nenhum fornecedor usa esta etiqueta.') + '</p>' +
        '<div class="etq-item-acoes"><button type="button" class="btn btn-danger btn-sm" id="etq-excluir-sim-' + esc(e.id) + '" data-acao="etq-excluir-sim" data-etq="' + esc(e.id) + '">Excluir etiqueta</button>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-acao="etq-excluir-nao" data-etq="' + esc(e.id) + '">Cancelar</button></div></li>';
    }
    var abrindo = String(ETQ.editandoCor) === String(e.id);
    return '<li class="etq-item" style="--etq:' + corEtq(e.cor) + '">' +
      '<button type="button" class="etq-amostra" id="etq-amostra-' + esc(e.id) + '" data-acao="etq-editar-cor" data-etq="' + esc(e.id) + '" aria-expanded="' + (abrindo ? 'true' : 'false') +
        '" aria-label="Cor de ' + esc(e.nome) + ': ' + esc(nomeCorEtq(e.cor)) + '. Trocar a cor" title="Trocar a cor"></button>' +
      '<label class="sr-only" for="etq-nome-' + esc(e.id) + '">Nome da etiqueta</label>' +
      '<input class="input etq-nome" id="etq-nome-' + esc(e.id) + '" maxlength="40" value="' + esc(e.nome) + '" autocomplete="off" data-etq-nome="' + esc(e.id) + '">' +
      (n ? '<button type="button" class="link-btn etq-qtd" data-acao="etq-ver" data-etq="' + esc(e.id) + '" title="Ver estes fornecedores">' + qtd + '</button>'
        : '<span class="etq-qtd">' + qtd + '</span>') +
      '<button type="button" class="btn btn-ghost btn-icon btn-sm etq-lixo" id="etq-lixo-' + esc(e.id) + '" data-acao="etq-excluir" data-etq="' + esc(e.id) +
        '" aria-label="Excluir a etiqueta ' + esc(e.nome) + '" title="Excluir">' + ICONES.lixo + '</button>' +
      (abrindo ? '<div class="etq-item-paleta">' + htmlPaleta(String(e.id), e.cor, 'Cor da etiqueta ' + e.nome) + '</div>' : '') +
      '</li>';
  }).join('') + '</ul>');
}
function focar(id) { setTimeout(function () { var el = $(id); if (el) el.focus(); }, 20); }
function focarPaleta(alvo) {
  setTimeout(function () {
    var pal = document.querySelector('.etq-paleta[data-alvo="' + (/^(\d+|nova)$/.test(String(alvo)) ? alvo : '') + '"]');
    if (!pal) return;
    var el = pal.querySelector('[aria-checked="true"]') || pal.querySelector('.etq-cor');
    if (el) el.focus();
  }, 20);
}
function criarEtiquetaGerenciador(e) {
  if (e) e.preventDefault();
  var input = $('etq-nova-nome');
  var nome = input.value.trim();
  if (!nome) { showToast('Escreva o nome da etiqueta.', 'warning'); input.focus(); return; }
  var btn = $('btn-criar-etiqueta');
  setLoading(btn, true, 'Criando…');
  criarEtiqueta(nome, ETQ.corNova).then(function (nova) {
    setLoading(btn, false);
    input.value = '';
    ETQ.corNova = corLivreEtq();
    renderPaletaNova();
    renderGerenciarEtiquetas();
    input.focus();
    showToast('Etiqueta “' + nova.nome + '” criada.', 'success');
  }).catch(function (err) {
    setLoading(btn, false);
    showToast(msgErro(err, 'Não foi possível criar a etiqueta.'), 'error');
    input.focus();
  });
}
function renomearEtiqueta(input) {
  var id = input.getAttribute('data-etq-nome');
  var e = acharEtiqueta(id);
  if (!e) return;
  var nome = input.value.replace(/\s+/g, ' ').trim();
  if (nome === e.nome) { input.value = e.nome; return; }
  if (!nome) { input.value = e.nome; showToast('A etiqueta precisa de um nome.', 'warning'); return; }
  apiPut('/api/etiquetas/' + e.id, { nome: nome }).then(function (r) {
    e.nome = r.etiqueta.nome;
    if (document.activeElement !== input) input.value = e.nome;
    var amostra = $('etq-amostra-' + e.id);
    if (amostra) amostra.setAttribute('aria-label', 'Cor de ' + e.nome + ': ' + nomeCorEtq(e.cor) + '. Trocar a cor');
    var lixo = $('etq-lixo-' + e.id);
    if (lixo) lixo.setAttribute('aria-label', 'Excluir a etiqueta ' + e.nome);
    aoMudarEtiquetas({ semGerenciador: true });
    showToast('Etiqueta renomeada para “' + e.nome + '”.', 'success');
  }).catch(function (err) {
    input.value = e.nome;
    showToast(msgErro(err, 'Não foi possível renomear a etiqueta.'), 'error');
  });
}
// Cor escolhida: a nova etiqueta só guarda; a existente muda na hora e salva logo depois (setas não disparam um pedido por tecla)
function escolherCorEtiqueta(alvo, cor, manterFoco) {
  cor = corEtq(cor);
  if (alvo === 'nova') {
    ETQ.corNova = cor;
    renderPaletaNova();
    if (manterFoco) focarPaleta('nova');
    return;
  }
  var e = acharEtiqueta(alvo);
  if (!e || e.cor === cor) return;
  var antes = ETQ.timersCor[e.id] ? ETQ.timersCor[e.id].antes : e.cor;
  e.cor = cor;
  renderGerenciarEtiquetas();
  if (manterFoco) focarPaleta(String(e.id));
  aoMudarEtiquetas({ semGerenciador: true });
  if (ETQ.timersCor[e.id]) clearTimeout(ETQ.timersCor[e.id].t);
  ETQ.timersCor[e.id] = { antes: antes, t: setTimeout(function () {
    delete ETQ.timersCor[e.id];
    apiPut('/api/etiquetas/' + e.id, { cor: e.cor }).catch(function (err) {
      e.cor = antes;
      renderGerenciarEtiquetas();
      aoMudarEtiquetas({ semGerenciador: true });
      showToast(msgErro(err, 'Não foi possível trocar a cor.'), 'error');
    });
  }, 450) };
}
function excluirEtiqueta(id, botao) {
  var e = acharEtiqueta(id);
  if (!e) return;
  setLoading(botao, true, 'Excluindo…');
  apiDelete('/api/etiquetas/' + e.id).then(function () {
    ESTADO.etiquetas = (ESTADO.etiquetas || []).filter(function (x) { return String(x.id) !== String(e.id); });
    (ESTADO.fornecedores || []).forEach(function (f) {
      f.etiquetas = (f.etiquetas || []).filter(function (x) { return String(x.id) !== String(e.id); });
    });
    if (ESTADO.fornecedor) ESTADO.fornecedor.etiquetas = (ESTADO.fornecedor.etiquetas || []).filter(function (x) { return String(x.id) !== String(e.id); });
    ETQ.excluindo = null;
    aoMudarEtiquetas();
    focar('etq-nova-nome');
    showToast('Etiqueta “' + e.nome + '” excluída.', 'success');
  }).catch(function (err) {
    setLoading(botao, false);
    showToast(msgErro(err, 'Não foi possível excluir a etiqueta.'), 'error');
  });
}

// ─── Eventos (chamados pelo aoClicar e pelos ouvintes do app.js) ────
function acaoEtiqueta(acao, el) {
  var id = el.getAttribute('data-etq');
  switch (acao) {
    case 'etq-gerenciar': abrirGerenciarEtiquetas(); return true;
    case 'etq-fornecedor': abrirEtiquetasFornecedor(el.getAttribute('data-id')); return true;
    case 'etq-filtrar': filtrarPorEtiqueta(el.getAttribute('data-valor')); return true;
    case 'etq-alternar': alternarEtiqueta(el); return true;
    case 'etq-criar-inline': criarEtiquetaInline(el.getAttribute('data-grupo'), el); return true;
    case 'etq-editar-cor':
      ETQ.editandoCor = String(ETQ.editandoCor) === String(id) ? null : id;
      ETQ.excluindo = null;
      renderGerenciarEtiquetas();
      if (ETQ.editandoCor) focarPaleta(id); else focar('etq-amostra-' + id);
      return true;
    case 'etq-cor': escolherCorEtiqueta(el.getAttribute('data-alvo'), el.getAttribute('data-cor'), true); return true;
    case 'etq-excluir':
      ETQ.excluindo = id;
      ETQ.editandoCor = null;
      renderGerenciarEtiquetas();
      focar('etq-excluir-sim-' + id);
      return true;
    case 'etq-excluir-nao': ETQ.excluindo = null; renderGerenciarEtiquetas(); focar('etq-lixo-' + id); return true;
    case 'etq-excluir-sim': excluirEtiqueta(id, el); return true;
    case 'etq-ver': closeModal('modal-etiquetas'); filtrarPorEtiqueta(id); return true;
    default: return false;
  }
}
// Setas na paleta (grupo de opções): a seleção acompanha o foco
function teclasEtiquetas(e) {
  var alvo = e.target;
  if (!alvo || !alvo.classList) return;
  if (alvo.classList.contains('etq-cor') && alvo.getAttribute('role') === 'radio') {
    var teclas = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1, Home: 'inicio', End: 'fim' };
    var passo = teclas[e.key];
    if (!passo) return;
    e.preventDefault();
    var opcoes = Array.prototype.slice.call(alvo.parentNode.querySelectorAll('button.etq-cor[role="radio"]'));
    var i = opcoes.indexOf(alvo);
    var j = passo === 'inicio' ? 0 : passo === 'fim' ? opcoes.length - 1 : (i + passo + opcoes.length) % opcoes.length;
    var prox = opcoes[j];
    escolherCorEtiqueta(prox.getAttribute('data-alvo'), prox.getAttribute('data-cor'), true);
    return;
  }
  if (e.key === 'Enter' && alvo.hasAttribute('data-etq-nova')) {
    e.preventDefault(); // não envia o formulário do fornecedor: cria a etiqueta
    var grupo = alvo.getAttribute('data-etq-nova');
    criarEtiquetaInline(grupo, document.querySelector('[data-acao="etq-criar-inline"][data-grupo="' + (/^[a-z]+$/.test(grupo) ? grupo : '') + '"]'));
    return;
  }
  if (e.key === 'Enter' && alvo.hasAttribute('data-etq-nome')) { e.preventDefault(); alvo.blur(); }
}
function aoMudarCampoEtiqueta(e) {
  var alvo = e.target;
  if (!alvo || !alvo.getAttribute) return false;
  if (alvo.hasAttribute('data-etq-nome')) { renomearEtiqueta(alvo); return true; }
  if (alvo.hasAttribute('data-etq-cor-livre')) { escolherCorEtiqueta(alvo.getAttribute('data-etq-cor-livre'), alvo.value, false); return true; }
  if (alvo.id === 'busca-etiqueta' || alvo.id === 'cot-etiqueta') { pintarSelectEtiqueta(alvo); return false; }
  return false;
}
