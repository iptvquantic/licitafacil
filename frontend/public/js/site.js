// public/js/site.js — "Cole o site e ele faz o resto": o servidor lê o site do fornecedor (início, produtos e contato),
// a IA gratuita organiza os produtos em blocos de texto e a pessoa confere na mesma tela da importação de catálogos.
// Nada do Claude é usado aqui: a leitura é do servidor e a IA é a gratuita configurada (Gemini ou OpenRouter).
// Carregado antes do app.js: usa as funções da importação (contextoImportacao, comecarLeitura…) só quando chamadas.
'use strict';

var TEMPO_LER_SITE = 150000; // o servidor lê o site em até ~70 s; folga para o servidor acordar

function enderecoCurto(url) {
  return String(url || '').trim().replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/[/?#].*$/, '').slice(0, 80) || 'site';
}
function caminhoDaPagina(url) {
  try { var u = new URL(url); return (u.pathname || '/') + (u.search || ''); } catch (e) { return String(url || ''); }
}
function nomeDoPdf(url) {
  var nome = caminhoDaPagina(url).split('/').filter(Boolean).pop() || 'catalogo.pdf';
  try { nome = decodeURIComponent(nome); } catch (e) { /* fica como está */ }
  return nome.slice(0, 80);
}

// O site vira um "documento" com uma página por página do site (a importação já sabe ler e conferir isso)
function documentoDoSite(r) {
  var paginas = (r && r.paginas) || [];
  return {
    tipo: 'site',
    nome: r.dominio || 'site',
    paginas: paginas.length,
    textoPagina: function (k) {
      var p = paginas[k - 1];
      if (!p) return Promise.resolve('');
      var titulo = [caminhoDaPagina(p.url), p.titulo].filter(Boolean).join(' — ');
      return Promise.resolve('Página do site: ' + titulo + '\n\n' + String(p.texto || ''));
    },
    imagemPagina: function () { return Promise.reject({ error: 'Página de site não tem imagem.' }); },
    ocrPagina: function () { return Promise.resolve(''); },
    fechar: function () { /* nada aberto no navegador */ }
  };
}

function renderLendoSite(imp) {
  if (!importacaoVisivel(imp)) return;
  html(imp.ctx.trabalho, '<div class="card imp-card site-lendo fade-in">' +
    '<div class="imp-topo"><div><h3 class="card-title">' + ICONES.globo + 'Lendo o site ' + esc(imp.nomeArquivo) + '</h3>' +
      '<p class="text-sm mt-1" role="status">Abro a página inicial, as de produtos e a de contato. Leva até 1 minuto.</p></div>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-acao="imp-descartar">Cancelar</button></div>' +
    '<div class="barra-ind mt-3" aria-hidden="true"><span></span></div></div>');
}

function lerSiteFornecedor(tela) {
  var ctx = contextoImportacao(tela);
  var campo = $(tela === 'fornecedor' ? 'site-url-fornecedor' : 'site-url-importar');
  var url = campo ? campo.value.trim() : '';
  if (!url) { showToast('Cole o endereço do site do fornecedor. Ex.: www.fornecedor.com.br', 'warning'); if (campo) campo.focus(); return; }
  var atual = ESTADO.importacao;
  if (atual && (atual.fase === 'lendo' || atual.fase === 'revisar')) {
    showToast(atual.fase === 'lendo' ? 'Aguarde a leitura atual terminar ou cancele.' : 'Salve ou descarte a leitura atual antes de começar outra.', 'warning', 5000);
    return;
  }
  if (tela === 'fornecedor' && !ESTADO.fornecedorId) return;
  descartarImportacao(true);
  var imp = {
    ctx: ctx, fornecedorId: tela === 'fornecedor' ? ESTADO.fornecedorId : null, arquivos: [], fase: 'abrindo', origemSite: true,
    fornecedor: tela === 'fornecedor' ? ESTADO.fornecedor : null, nomeArquivo: enderecoCurto(url),
    excluidos: {}, filtro: '', limite: IMP_LIMITE_TABELA, modoForn: null, etiquetas: []
  };
  ESTADO.importacao = imp;
  mostrar(ctx.entrada, false);
  renderLendoSite(imp);
  var leitura = apiPost('/api/extracao/site', { url: url }, { timeout: TEMPO_LER_SITE }).then(function (r) {
    // site que não abre ou sem texto vem como { ok:false, error } (não é erro de rede)
    if (!r || r.ok === false) throw { error: (r && r.error) || 'Não consegui ler o site agora. Tente de novo.', code: r && r.code };
    return r;
  });
  Promise.all([leitura, carregarCapacidades(true)]).then(function (r) {
    if (ESTADO.importacao !== imp) return;
    imp.site = r[0];
    imp.doc = documentoDoSite(imp.site);
    imp.cap = r[1] || {};
    imp.nomeArquivo = imp.site.dominio || imp.nomeArquivo;
    imp.fase = 'preparar';
    if (campo) campo.value = '';
    // site tem poucas páginas: começa direto, com a IA se ela estiver disponível
    comecarLeitura({ de: 1, ate: imp.doc.paginas, usarIA: !!imp.cap.ia && restanteIA(imp.cap) !== 0 });
  }).catch(function (err) {
    if (ESTADO.importacao !== imp) return;
    var visivel = importacaoVisivel(imp);
    ESTADO.importacao = null;
    var msg = msgErro(err, 'Não consegui ler o site agora. Tente de novo.');
    if (!visivel) { showToast(msg, 'error', 8000); return; }
    mostrar(ctx.entrada, true);
    html(ctx.trabalho, erroLeituraHTML(msg));
    if (campo) campo.focus();
  });
}

// Na conferência: avisos da leitura e os catálogos em PDF que o site oferece (o PDF tem medidas e preços completos)
function htmlExtrasSite(s) {
  if (!s) return '';
  var partes = (s.avisos || []).map(function (a) { return '<div class="banner info mt-3"><span>' + esc(a) + '</span></div>'; });
  var pdfs = (s.pdfs || []).filter(function (p) { return /^https?:\/\//i.test(p.url || ''); }).slice(0, 6);
  if (pdfs.length) {
    partes.push('<div class="site-pdfs mt-3"><p class="text-sm"><strong>O site tem ' + plural(pdfs.length, 'um catálogo', 'catálogos') + ' em PDF.</strong> ' +
      'Baixe e importe também para ter medidas e preços completos:</p><ul>' + pdfs.map(function (p) {
        return '<li><a href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer">' + ICONES.arquivo + '<span>' + esc(p.texto || nomeDoPdf(p.url)) + '</span></a></li>';
      }).join('') + '</ul></div>');
  }
  return partes.join('');
}

// Aba "Adicionar" do fornecedor: o campo já vem com o site cadastrado
function prepararEntradaSite() {
  var campo = $('site-url-fornecedor');
  if (campo && !campo.value && ESTADO.fornecedor && ESTADO.fornecedor.site) campo.value = ESTADO.fornecedor.site;
}
