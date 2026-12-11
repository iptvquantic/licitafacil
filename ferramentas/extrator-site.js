/* LicitaFácil — extrator completo de site de fornecedor (roda dentro da aba do próprio site, na mesma origem).
 * Lê a loja pelas interfaces públicas (WooCommerce, Shopify, VTEX, WordPress), os sitemaps e todas as páginas
 * ligadas nos menus e submenus; guarda o texto, as tabelas técnicas e os dados estruturados de cada página de produto,
 * os dados da empresa (CNPJ, telefones, WhatsApp, e-mails, endereço) e os catálogos em PDF ligados no site.
 * No fim baixa UM arquivo extr_<dominio>.json no computador. Não envia nada para nenhum outro endereço.
 * Uso: window.__lfCfg = { maxPaginas, tempoMaxMs, paralelo, baixar }; depois carregar este arquivo.
 * Acompanhar: window.__lf.estado()  ·  baixar de novo: window.__lf.baixar()
 */
(function () {
  'use strict';
  if (window.__lf && window.__lf.rodando) return;
  var CFG = Object.assign({ maxPaginas: 2500, tempoMaxMs: 14 * 60000, paralelo: 6, baixar: false, maxApi: 30000, spa: true,
    maxPaginasLoja: 20000, tempoMaxLojaMs: 45 * 60000 }, window.__lfCfg || {});
  var VERSAO = '2.21';
  var INICIO = Date.now();
  var ORIGEM = location.origin;
  var HOST = location.hostname.toLowerCase();
  var BASE = HOST.replace(/^www\d?\./, '');
  var X = window.__lf = {
    versao: VERSAO, rodando: true, fase: 'início', inicio: INICIO, lidas: 0, falhas: 0, naFila: 0, produtosApi: 0,
    paginasProduto: 0, erros: [], baixado: false, resultado: null
  };

  // ─── utilidades ──────────────────────────────────────────────────────────
  function log(msg) { X.erros.length < 200 && X.erros.push(String(msg).slice(0, 300)); }
  function agora() { return Date.now() - INICIO; }
  function tempoAcabou() { return agora() > CFG.tempoMaxMs; }
  // sem repetidos, sem depender do 3º argumento do filter (o Prototype.js não passa a lista)
  function semRepetir(arr) { var out = []; for (var i = 0; i < (arr || []).length; i++) if (out.indexOf(arr[i]) < 0) out.push(arr[i]); return out; }
  // soma sem Array.prototype.reduce (o Prototype.js 1.6 troca o reduce por outra coisa)
  function soma(arr, fn) { var t = 0; for (var i = 0; i < (arr || []).length; i++) t += fn(arr[i]) || 0; return t; }
  function lista(nl) { var a = []; if (!nl) return a; for (var i = 0; i < nl.length; i++) a.push(nl[i]); return a; }
  var AP = {
    forEach: { call: function (nl, fn, ctx) { var a = lista(nl); for (var i = 0; i < a.length; i++) fn.call(ctx, a[i], i, a); } },
    map: { call: function (nl, fn, ctx) { var a = lista(nl); var r = []; for (var i = 0; i < a.length; i++) r.push(fn.call(ctx, a[i], i, a)); return r; } },
    filter: { call: function (nl, fn, ctx) { var a = lista(nl); var r = []; for (var i = 0; i < a.length; i++) if (fn.call(ctx, a[i], i, a)) r.push(a[i]); return r; } },
    slice: { call: function (nl, ini, fim) { var a = lista(nl); var r = []; var n = a.length; ini = ini == null ? 0 : (ini < 0 ? Math.max(n + ini, 0) : Math.min(ini, n)); fim = fim == null ? n : (fim < 0 ? Math.max(n + fim, 0) : Math.min(fim, n)); for (var i = ini; i < fim; i++) r.push(a[i]); return r; } }
  };
  // JSON sem o toJSON que bibliotecas antigas (Prototype.js) põem nos arrays
  function jsonSeguro(o) {
    var guardados = [];
    [Array.prototype, Object.prototype, String.prototype, Number.prototype, Boolean.prototype].forEach(function (pr) {
      if (Object.prototype.hasOwnProperty.call(pr, 'toJSON')) { guardados.push([pr, pr.toJSON]); try { delete pr.toJSON; } catch (e) { /* ok */ } }
    });
    try { return JSON.stringify(o); } finally { guardados.forEach(function (g) { g[0].toJSON = g[1]; }); }
  }
  function limpo(s) { return String(s == null ? '' : s).replace(/[\u00a0\u2007\u202f]/g, ' ').replace(/[ \t\f\v]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim(); }
  function curto(s, n) { s = limpo(s); return s.length > n ? s.slice(0, n) : s; }
  function mesmoSite(host) { return String(host || '').toLowerCase().replace(/^www\d?\./, '') === BASE; }

  // Timer que não é atrasado com a aba em segundo plano (o navegador freia os timers da página, não os do worker)
  var worker = null;
  var esperas = {};
  var nEspera = 0;
  try {
    var codigoW = 'onmessage=function(e){setTimeout(function(){postMessage(e.data.id)},e.data.ms)}';
    worker = new Worker(URL.createObjectURL(new Blob([codigoW], { type: 'text/javascript' })));
    worker.onmessage = function (e) { var f = esperas[e.data]; delete esperas[e.data]; if (f) f(); };
  } catch (e) { worker = null; }
  function dormir(ms) {
    return new Promise(function (ok) {
      if (worker) { var id = ++nEspera; esperas[id] = ok; worker.postMessage({ id: id, ms: ms }); }
      else setTimeout(ok, ms);
    });
  }

  function charsetDe(tipo, bytes) {
    var m = /charset=["']?([\w-]+)/i.exec(tipo || '');
    if (m) return m[1];
    var cab = '';
    var v = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 4096));
    for (var i = 0; i < v.length; i++) cab += String.fromCharCode(v[i]);
    m = /<meta[^>]+charset=["']?([\w-]+)/i.exec(cab);
    return m ? m[1] : 'utf-8';
  }
  function decodificar(bytes, tipo) {
    var cs = charsetDe(tipo, bytes);
    try { return new TextDecoder(cs).decode(bytes); } catch (e) { return new TextDecoder('utf-8').decode(bytes); }
  }

  // GET/POST com prazo; devolve { ok, status, url, tipo, texto, json } — nunca lança
  function pedir(url, opc) {
    opc = opc || {};
    var ctrl = new AbortController();
    var fim = false;
    dormir(opc.tempo || 30000).then(function () { if (!fim) ctrl.abort(); });
    return fetch(url, {
      method: opc.method || 'GET', body: opc.body, credentials: 'same-origin', redirect: 'follow', signal: ctrl.signal,
      headers: opc.headers || { Accept: opc.json ? 'application/json' : 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' }
    }).then(function (r) {
      var tipo = r.headers.get('content-type') || '';
      var tam = parseInt(r.headers.get('content-length') || '0', 10);
      if (tam > (opc.maxBytes || 8e6)) { fim = true; try { ctrl.abort(); } catch (e) { /* ok */ } return { ok: false, status: r.status, url: r.url, tipo: tipo, grande: true }; }
      if (opc.cabecalhos) opc.cabecalhos(r.headers);
      return r.arrayBuffer().then(function (buf) {
        fim = true;
        var texto = decodificar(buf, tipo);
        var saida = { ok: r.ok, status: r.status, url: r.url || url, tipo: tipo, texto: texto };
        if (opc.json || /json/i.test(tipo)) { try { saida.json = JSON.parse(texto); } catch (e) { saida.json = null; } }
        return saida;
      });
    }).catch(function (e) { fim = true; return { ok: false, status: 0, url: url, erro: String(e && e.name || e) }; });
  }

  function paralelo(itens, n, fn) {
    var i = 0;
    function trabalhador() {
      if (i >= itens.length || tempoAcabou()) return Promise.resolve();
      var item = itens[i++];
      return Promise.resolve().then(function () { return fn(item); }).catch(function (e) { log('falha: ' + (e && e.message || e)); })
        .then(trabalhador);
    }
    var t = [];
    for (var k = 0; k < Math.min(n, itens.length); k++) t.push(trabalhador());
    return Promise.all(t);
  }

  function htmlParaTexto(html) {
    if (!html) return '';
    var d = new DOMParser().parseFromString('<div>' + html + '</div>', 'text/html');
    return textoDe(d.body);
  }

  // Texto com quebras de linha nos blocos (o documento lido por DOMParser não tem layout, então innerText não serve)
  var BLOCOS = /^(P|DIV|LI|UL|OL|TR|TABLE|TBODY|THEAD|H1|H2|H3|H4|H5|H6|SECTION|ARTICLE|HEADER|FOOTER|NAV|ASIDE|DL|DT|DD|FORM|FIELDSET|BLOCKQUOTE|PRE|ADDRESS|FIGURE|FIGCAPTION|MAIN|DETAILS|SUMMARY|LABEL|OPTION|BR|HR)$/;
  var PULAR = /^(SCRIPT|STYLE|NOSCRIPT|SVG|IFRAME|TEMPLATE|CANVAS|VIDEO|AUDIO|OBJECT|EMBED|HEAD|LINK|META|BUTTON|INPUT|TEXTAREA)$/;
  function textoDe(no, max) {
    var partes = [];
    var total = 0;
    max = max || 60000;
    function visitar(n) {
      if (total > max) return;
      if (n.nodeType === 3) { var v = n.nodeValue; if (v && /\S/.test(v)) { partes.push(v); total += v.length; } return; }
      if (n.nodeType !== 1) return;
      var tag = n.tagName;
      if (PULAR.test(tag)) return;
      if (n.getAttribute && (n.getAttribute('aria-hidden') === 'true' || /display\s*:\s*none/i.test(n.getAttribute('style') || ''))) return;
      var bloco = BLOCOS.test(tag);
      if (bloco) partes.push('\n');
      if ((tag === 'TD' || tag === 'TH') && n !== no) partes.push(' | ');
      for (var c = n.firstChild; c; c = c.nextSibling) visitar(c);
      if (bloco) partes.push('\n');
    }
    visitar(no);
    return limpo(partes.join(' ').replace(/ ?\n ?/g, '\n')).slice(0, max);
  }

  // ─── endereços ───────────────────────────────────────────────────────────
  var RE_FORA = /\/(wp-admin|wp-login|wp-json|feed|xmlrpc|cgi-bin|cdn-cgi)\b|\/(login|logar|entrar|sign-?in|registr|cadastr|minha-conta|my-account|conta|account|carrinho|cart|checkout|finalizar|pedido|wishlist|lista-de-desejos|favoritos|comparar|compare|busca|search|pesquisa)(\/|$|\?)|\/(blog|noticias?|news|artigos?|eventos?|imprensa|trabalhe|vagas|carreiras?|curriculo|politica|privacidade|termos|lgpd|cookies?)(\/|$)|\/(tag|author|autor|comments?|trackback|embed|amp)(\/|$)|add-to-cart=|add_to_wishlist|replytocom=|orderby=|filter_|min_price|max_price|[?&](fq|sort|ordem|ordenar|ordenacao|order)=|\?s=|&s=|share=|print=|\/print\//i;
  var RE_ARQUIVO = /\.(jpe?g|png|gif|webp|avif|svg|ico|bmp|tiff?|mp4|mp3|avi|mov|webm|wmv|zip|rar|7z|gz|exe|dmg|apk|css|js|json|xml|rss|txt|doc|docx|xls|xlsx|ppt|pptx|csv|dwg|stp|step|igs)$/i;
  var RE_PRODUTO = /produt|product|\/p\/|\/item|catalog|cat%c3%a1logo|linha|linhas|categor|departamento|colec|collection|loja|shop|store|familia|fam%c3%adlia|modelo|portfolio|portf%c3%b3lio|solucoes|solu%c3%a7%c3%b5es|segmento|equipament|acessorio|aplicac|marcas?\b|serie|s%c3%a9rie|\.html?$/i;
  var RE_CONTATO = /contato|contact|fale|atendimento|onde-estamos|localiza|endereco|representante|revenda|vendedor|orcamento|sobre|empresa|quem-somos|institucional|about/i;
  var RE_PAGINACAO = /[?&](page|pagina|pg|paged|mpage|p)=\d+|\/page\/\d+\/?$|\/pagina\/\d+\/?$/i;
  var PARAMS_LIXO = /^(utm_|fbclid|gclid|gad_|srsltid|_ga|mc_|ref$|source$|_pos|_sid|_ss|variant$|v$|ver$)/i;

  function normalizar(href, base) {
    var u;
    try { u = new URL(href, base); } catch (e) { return null; }
    if (!/^https?:$/.test(u.protocol)) return null;
    u.hash = '';
    var ps = [];
    u.searchParams.forEach(function (v, k) { if (!PARAMS_LIXO.test(k)) ps.push([k, v]); });
    ps.sort(function (a, b) { return a[0] < b[0] ? -1 : 1; });
    u.search = ps.length ? '?' + ps.map(function (p) { return encodeURIComponent(p[0]) + '=' + encodeURIComponent(p[1]); }).join('&') : '';
    return u;
  }
  function chave(u) { return u.hostname.toLowerCase().replace(/^www\d?\./, '') + (u.pathname.replace(/\/+$/, '') || '/') + u.search; }

  // ─── robots.txt ──────────────────────────────────────────────────────────
  var proibidos = [];
  var sitemapsRobots = [];
  // linhas "User-agent" seguidas formam UM grupo (ex.: "User-agent: *" e logo abaixo "User-agent: Googlebot"
  // dividem as mesmas regras); "$" no fim da regra = fim do endereço
  function lerRobots(txt) {
    var grupoTodos = false, ultimaFoiAgente = false;
    String(txt || '').split(/\r?\n/).forEach(function (l) {
      var m = /^\s*([\w-]+)\s*:\s*(.*?)\s*(#.*)?$/.exec(l);
      if (!m) return;
      var k = m[1].toLowerCase();
      var v = m[2];
      if (k === 'user-agent') {
        grupoTodos = (ultimaFoiAgente ? grupoTodos : false) || v === '*';
        ultimaFoiAgente = true;
        return;
      }
      ultimaFoiAgente = false;
      if (k === 'sitemap' && v) sitemapsRobots.push(v);
      else if (k === 'disallow' && grupoTodos && v && v !== '/') {
        var fim = /\$$/.test(v);
        var re = (fim ? v.slice(0, -1) : v).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
        try { proibidos.push(new RegExp('^' + re + (fim ? '$' : ''))); } catch (e) { /* ignora */ }
      }
    });
  }
  function permitido(u) { var p = u.pathname + u.search; return !proibidos.some(function (re) { return re.test(p); }); }

  // ─── dados estruturados ──────────────────────────────────────────────────
  function tiposLd(n) { var t = n && n['@type']; return (Array.isArray(t) ? t : [t]).map(function (x) { return String(x || '').toLowerCase(); }); }
  function nosLd(doc) {
    var saida = [];
    function visitar(n, prof) {
      if (!n || typeof n !== 'object' || prof > 6 || saida.length > 300) return;
      if (Array.isArray(n)) { n.forEach(function (x) { visitar(x, prof + 1); }); return; }
      saida.push(n);
      ['@graph', 'itemListElement', 'item', 'hasVariant', 'mainEntity', 'about'].forEach(function (k) { if (n[k] && typeof n[k] === 'object') visitar(n[k], prof + 1); });
    }
    AP.forEach.call(doc.querySelectorAll('script[type*="ld+json"]'), function (s) {
      var t = (s.textContent || '').trim();
      if (!t) return;
      try { visitar(JSON.parse(t), 0); } catch (e) {
        try { visitar(JSON.parse(t.replace(/,\s*([}\]])/g, '$1').replace(/[\u0000-\u001f]+/g, ' ')), 0); } catch (e2) { /* ld+json inválido */ }
      }
    });
    return saida;
  }
  function enxugar(v, prof) {
    prof = prof || 0;
    if (v == null) return v;
    if (typeof v === 'string') return v.length > 4000 ? v.slice(0, 4000) : v;
    if (typeof v !== 'object') return v;
    if (prof > 4) return undefined;
    if (Array.isArray(v)) return v.slice(0, 60).map(function (x) { return enxugar(x, prof + 1); });
    var o = {};
    Object.keys(v).forEach(function (k) {
      if (/^(image|logo|thumbnail|photo|video|potentialAction|review|aggregateRating|@context|publisher|author|isPartOf|primaryImageOfPage|inLanguage|datePublished|dateModified|speakable|sameAs)$/i.test(k)) return;
      var x = enxugar(v[k], prof + 1);
      if (x !== undefined && x !== '') o[k] = x;
    });
    return o;
  }
  function microdados(doc) {
    var lista = [];
    AP.forEach.call(doc.querySelectorAll('[itemtype*="schema.org/Product"]'), function (el) {
      if (lista.length > 50) return;
      var p = {};
      AP.forEach.call(el.querySelectorAll('[itemprop]'), function (c) {
        var k = c.getAttribute('itemprop');
        if (!k || p[k]) return;
        var v = c.getAttribute('content') || c.getAttribute('value') || (/^(META|LINK)$/.test(c.tagName) ? c.getAttribute('href') : textoDe(c, 2000));
        if (v) p[k] = curto(v, 2000);
      });
      if (Object.keys(p).length) lista.push(p);
    });
    return lista;
  }
  function metas(doc) {
    var m = {};
    AP.forEach.call(doc.querySelectorAll('meta[property],meta[name]'), function (el) {
      var k = (el.getAttribute('property') || el.getAttribute('name') || '').toLowerCase();
      if (/^(og:(type|title|description|site_name)|product:|description$|keywords$|generator$|twitter:(title|description|data\d|label\d))/.test(k)) {
        var v = el.getAttribute('content');
        if (v && !m[k]) m[k] = curto(v, 1500);
      }
    });
    return m;
  }

  function principal(doc) {
    var seletores = ['main', '[role=main]', '#main-content', '.main-content', '#conteudo', '.conteudo', '#content', '.site-content', '#primary', 'article', '.content', '#main', '.main', 'body'];
    for (var i = 0; i < seletores.length; i++) {
      var el = doc.querySelector(seletores[i]);
      if (el && (el.textContent || '').replace(/\s/g, '').length > 150) return el;
    }
    return doc.body || doc.documentElement;
  }
  function semMolduras(el) {
    var c = el.cloneNode(true);
    AP.forEach.call(c.querySelectorAll('header,footer,nav,aside,script,style,noscript,svg,iframe,form[role=search],[class*="cookie"],[id*="cookie"],[class*="newsletter"],[class*="breadcrumb"],[class*="share"],[class*="social"],[class*="menu"],[id*="menu"],[class*="modal"],[class*="popup"]'), function (x) {
      if (x !== c) x.remove();
    });
    return c;
  }

  function tabelas(el) {
    var saida = [];
    AP.forEach.call(el.querySelectorAll('table'), function (t) {
      if (saida.length >= 12 || t.querySelector('table')) return; // tabela de diagramação (tem outra dentro): fica só a de dentro
      var linhas = [];
      AP.forEach.call(t.querySelectorAll('tr'), function (tr) {
        if (linhas.length >= 150) return;
        var cels = AP.map.call(tr.querySelectorAll('th,td'), function (c) { return curto(textoDe(c, 400), 300); });
        if (cels.length && cels.some(function (x) { return x; })) linhas.push(cels.slice(0, 16));
      });
      if (linhas.length) saida.push(linhas);
    });
    AP.forEach.call(el.querySelectorAll('dl'), function (dl) {
      if (saida.length >= 16) return;
      var linhas = [];
      AP.forEach.call(dl.querySelectorAll('dt'), function (dt) {
        var dd = dt.nextElementSibling;
        if (dd && dd.tagName === 'DD') linhas.push([curto(textoDe(dt, 200), 150), curto(textoDe(dd, 600), 500)]);
      });
      if (linhas.length) saida.push(linhas);
    });
    return saida;
  }
  // Blocos de conteúdo (título h2–h5 + o texto que vem logo depois): sites que listam as linhas de produto em seções ou cartões
  function blocosDe(el) {
    var saida = [];
    AP.forEach.call(el.querySelectorAll('h2,h3,h4,h5'), function (h) {
      if (saida.length >= 80) return;
      var titulo = curto(textoDe(h, 300), 150);
      if (!titulo || titulo.length < 3) return;
      var partes = [];
      var total = 0;
      for (var irm = h.nextElementSibling; irm && total < 800; irm = irm.nextElementSibling) {
        if (/^H[1-5]$/.test(irm.tagName) || irm.querySelector('h1,h2,h3,h4,h5')) break;
        var t = textoDe(irm, 900);
        if (t) { partes.push(t); total += t.length; }
      }
      var pai = h.parentElement;
      if (!partes.length && pai && pai !== el && pai.querySelectorAll('h2,h3,h4,h5').length === 1) {
        var tp = textoDe(pai, 1200).replace(titulo, '').trim();
        if (tp) partes.push(tp);
      }
      saida.push({ t: titulo, x: curto(partes.join('\n'), 900) });
    });
    return saida;
  }
  // ─── site de uma página só: a seção do menu "Produtos" (âncora #produtos) vira a lista de produtos ───
  var RE_SECAO_PRODUTO = /produt|linha|cat[aá]logo|portf[oó]lio|equipamento|modelo/i;
  function secoesProduto(doc) {
    var saida = [];
    try {
      var alvos = [];
      var vistosId = {};
      var aqui = location.pathname.replace(/\/+$/, '');
      AP.forEach.call(doc.querySelectorAll('a[href*="#"]'), function (a) {
        var href = a.getAttribute('href') || '';
        var i = href.indexOf('#');
        var antes = href.slice(0, i).replace(/^https?:\/\/[^/]+/i, '');
        // só âncoras desta mesma página (#produtos, /#produtos, index.html#produtos)
        if (antes && antes !== '/' && antes.replace(/\/+$/, '') !== aqui && !/^(\/?index\.(html?|php)|\.\/?)$/i.test(antes)) return;
        var id = decodeURIComponentSeguro(href.slice(i + 1));
        if (!id || vistosId[id]) return;
        var el = doc.getElementById(id);
        if (!el) return;
        vistosId[id] = 1;
        alvos.push({ id: id, el: el, rotulo: limpo(a.textContent || '') });
      });
      if (alvos.length < 2) return saida;
      alvos.sort(function (a, b) { return a.el === b.el ? 0 : (a.el.compareDocumentPosition(b.el) & 4 ? -1 : 1); });
      var todos = AP.slice.call(doc.querySelectorAll('h1,h2,h3,h4,h5,h6'));
      alvos.forEach(function (al, n) {
        if (!RE_SECAO_PRODUTO.test(al.rotulo + ' ' + al.id) || saida.length >= 300) return;
        var fim = alvos[n + 1] ? alvos[n + 1].el : null;
        var cand = todos.filter(function (h) {
          var depois = al.el === h || (al.el.compareDocumentPosition(h) & 4);
          var antesDoFim = !fim || ((h.compareDocumentPosition(fim) & 4) && !fim.contains(h));
          return depois && antesDoFim;
        }).map(function (h) { return { h: h, n: +h.tagName.charAt(1), t: curto(textoDe(h, 300), 150) }; })
          .filter(function (c) { return c.t && c.t.length >= 2 && c.t.length <= 70; });
        // o nível de título que mais se repete são os produtos; um nível acima, o nome da seção
        var cont = {};
        cand.forEach(function (c) { cont[c.n] = (cont[c.n] || 0) + 1; });
        var nivel = 0;
        var maior = 0;
        Object.keys(cont).forEach(function (k) { if (cont[k] > maior || (cont[k] === maior && +k < nivel)) { maior = cont[k]; nivel = +k; } });
        if (maior < 2) return;
        var titulo = '';
        cand.some(function (c) { if (c.n < nivel && !RE_GENERICO.test(c.t)) { titulo = c.t; return true; } return false; });
        var vistos = {};
        cand.forEach(function (c) {
          if (c.n !== nivel || RE_GENERICO.test(c.t) || RE_BLOCO_GENERICO.test(c.t) || /[?:]$/.test(c.t)) return;
          var k = c.t.toLowerCase();
          if (vistos[k]) return; // carrossel repete os mesmos cartões
          vistos[k] = 1;
          var partes = [];
          var total = 0;
          for (var irm = c.h.nextElementSibling; irm && total < 600; irm = irm.nextElementSibling) {
            if (/^H[1-6]$/.test(irm.tagName) && +irm.tagName.charAt(1) <= nivel) break;
            if (irm.querySelector && irm.querySelector('h1,h2,h3,h4,h5,h6'.split(',').slice(0, nivel).join(','))) break;
            var t = textoDe(irm, 700);
            if (t) { partes.push(t); total += t.length; }
          }
          var pai = c.h.parentElement;
          if (!partes.length && pai && pai.querySelectorAll('h' + nivel).length === 1) {
            var tp = textoDe(pai, 900).replace(c.t, '').trim();
            if (tp) partes.push(tp);
          }
          saida.push({ secao: titulo || al.rotulo, nome: c.t, desc: curto(partes.join('\n'), 600) });
        });
      });
    } catch (e) { log('seções: ' + e.message); }
    return saida;
  }
  function selecoes(el) {
    var saida = [];
    AP.forEach.call(el.querySelectorAll('select'), function (s) {
      if (saida.length >= 8) return;
      var nome = s.getAttribute('data-attribute_name') || s.getAttribute('name') || s.id || '';
      var rot = s.id && el.querySelector('label[for="' + s.id.replace(/"/g, '') + '"]');
      var ops = AP.map.call(s.querySelectorAll('option'), function (o) { return curto(o.textContent, 120); })
        .filter(function (o) { return o && !/^(escolha|selecione|choose|select|--)/i.test(o); });
      if (ops.length && ops.length <= 200) saida.push({ nome: curto((rot && rot.textContent) || nome, 80), opcoes: ops.slice(0, 120) });
    });
    return saida;
  }
  function trilha(doc, nos) {
    var bc = nos.filter(function (n) { return tiposLd(n).indexOf('breadcrumblist') >= 0; })[0];
    if (bc && Array.isArray(bc.itemListElement)) {
      var itens = bc.itemListElement.map(function (i) { return limpo(i.name || (i.item && (i.item.name || (typeof i.item === 'string' ? '' : ''))) || ''); }).filter(Boolean);
      if (itens.length) return itens.join(' > ');
    }
    var el = doc.querySelector('[class*="breadcrumb"],[id*="breadcrumb"],nav[aria-label*="read"],.woocommerce-breadcrumb,.breadcrumbs,.trilha,[class*="caminho"]');
    if (!el) return '';
    var partes = AP.map.call(el.querySelectorAll('a,span,li'), function (a) { return limpo(a.textContent); })
      .filter(function (t) { return t && t.length < 80 && !/^[>/»›|•·-]$/.test(t); });
    partes = semRepetir(partes);
    return partes.length ? partes.join(' > ').slice(0, 400) : curto(el.textContent, 300);
  }

  // ─── coleta ──────────────────────────────────────────────────────────────
  var R = {
    formato: 'licitafacil-extracao', versao: VERSAO, dominio: BASE, origem: ORIGEM, url_inicial: location.href, data: new Date().toISOString(),
    plataforma: [], estatisticas: {}, empresa: { orgs: [], tel: [], email: [], whatsapp: [], textos: [], meta: {}, titulo: '' },
    menus: [], api: { woo: null, woo_categorias: null, wp: [], shopify: null, vtex: null, magento: null }, paginas: [], pdfs: [], sitemaps: [], secoes: [], erros: X.erros
  };
  var vistas = {};
  var filas = [[], [], []]; // 0 = alta (produtos/menus), 1 = média, 2 = baixa
  var pdfsVistos = {};
  var lidasPorChave = {};

  function registrarPdf(u, texto, de) {
    var k = u.href.split('#')[0];
    if (pdfsVistos[k] || R.pdfs.length >= 400) return;
    pdfsVistos[k] = 1;
    R.pdfs.push({ url: k, texto: curto(texto, 200), pagina: de || '' });
  }
  function enfileirar(href, base, prioridade, origem) {
    var u = normalizar(href, base);
    if (!u) return;
    if (/\.pdf$/i.test(u.pathname)) { registrarPdf(u, origem && origem.texto, base); return; }
    if (!mesmoSite(u.hostname) || RE_ARQUIVO.test(u.pathname) || RE_FORA.test(u.pathname + u.search) || !permitido(u)) return;
    if (u.search && !RE_PAGINACAO.test(u.search) && (u.search.length > 60 || /[?&](sort|order|dir|limit|view|mode|display|lang|currency|add|remove|q|query|busca|filtro|filter)=/i.test(u.search))) return;
    var k = chave(u);
    if (vistas[k]) return;
    vistas[k] = 1;
    filas[Math.max(0, Math.min(2, prioridade))].push({ url: u.href, origem: origem || null });
    X.naFila++;
  }
  function proximo() {
    for (var i = 0; i < filas.length; i++) if (filas[i].length) { X.naFila--; return filas[i].shift(); }
    return null;
  }
  function prioridadeLink(u, texto, deMenu) {
    var alvo = decodeURIComponentSeguro(u) + ' ' + (texto || '');
    if (RE_PAGINACAO.test(u)) return 0;
    if (RE_PRODUTO.test(alvo) || deMenu) return 0;
    if (RE_CONTATO.test(alvo)) return 1;
    return 2;
  }
  function decodeURIComponentSeguro(s) { try { return decodeURIComponent(s); } catch (e) { return s; } }

  function linksDe(doc, base, raiz) {
    var lista = [];
    var vistos = {};
    var baseDoc = doc.querySelector('base[href]');
    var b = base;
    if (baseDoc) { try { b = new URL(baseDoc.getAttribute('href'), base).href; } catch (e) { /* mantém */ } }
    AP.forEach.call((raiz || doc).querySelectorAll('a[href]'), function (a) {
      var href = a.getAttribute('href');
      if (!href || /^(#|mailto:|tel:|javascript:|data:|sms:|whatsapp:)/i.test(href)) return;
      var u;
      try { u = new URL(href, b); } catch (e) { return; }
      if (vistos[u.href]) return;
      vistos[u.href] = 1;
      var deMenu = !!a.closest('nav,header,[class*="menu"],[id*="menu"],[class*="nav"],[class*="categor"],[class*="departament"],[class*="sidebar"],[class*="filtro"],[class*="footer-links"]');
      lista.push({ u: u, texto: curto(a.textContent || a.getAttribute('title') || a.getAttribute('aria-label') || '', 150), deMenu: deMenu,
        moldura: !!a.closest('header,footer,nav,aside,[class*="rodape"],[id*="rodape"],[class*="footer"],[id*="footer"]'),
        card: !!a.closest('[class*="product"],[class*="produto"],[class*="item"],[class*="card"],[class*="vitrine"],[class*="grid"],[class*="listagem"],[class*="lista"],li') });
    });
    return lista;
  }

  function contatosDe(doc, texto, url) {
    AP.forEach.call(doc.querySelectorAll('a[href]'), function (a) {
      var h = a.getAttribute('href') || '';
      if (/^tel:/i.test(h)) { var t = decodeURIComponentSeguro(h.slice(4)).trim(); if (t && R.empresa.tel.indexOf(t) < 0 && R.empresa.tel.length < 40) R.empresa.tel.push(t); }
      else if (/^mailto:/i.test(h)) { var e = decodeURIComponentSeguro(h.slice(7).split('?')[0]).trim().toLowerCase(); if (/@/.test(e) && R.empresa.email.indexOf(e) < 0 && R.empresa.email.length < 40) R.empresa.email.push(e); }
      else if (/wa\.me\/|api\.whatsapp\.com\/send|web\.whatsapp\.com\/send|whatsapp\.com\/send/i.test(h)) {
        var m = /wa\.me\/\+?(\d{8,15})|phone=\+?(\d{8,15})/i.exec(h);
        if (m) { var n = m[1] || m[2]; if (R.empresa.whatsapp.indexOf(n) < 0 && R.empresa.whatsapp.length < 30) R.empresa.whatsapp.push(n); }
      }
    });
    if (texto && R.empresa.textos.length < 25) R.empresa.textos.push({ url: url, texto: curto(texto, 6000) });
  }

  function paginaDeProdutoPeloEndereco(doc, url, titulo, me) {
    try {
      if (/article|blog/i.test(me['og:type'] || '') || doc.querySelector('article time[datetime],.post-meta,.entry-meta,.blog-post,[class*="post-date"]')) return false;
      var caminho = new URL(url).pathname.replace(/\/+$/, '');
      // endereço típico de página de um produto (/produto/x, /produtos-detalhes/x, /product/x, /p/x, /item/x) com poucos links de cartão
      if (/\/(produtos?[-_]detalhes?|detalhes?[-_](do[-_])?produto|ficha[-_]tecnica|ficha)\/[^/]{3,}$/i.test(caminho)) return true;
      if (/\/(produto|product|p|item)\/[^/]{3,}$/i.test(caminho) &&
        doc.querySelectorAll('a[href*="/produto/"],a[href*="/product/"],a[href*="/p/"],a[href*="/item/"]').length < 150) return true;
      var seg = chaveTexto(decodeURIComponentSeguro(caminho.split('/').pop() || '').replace(/\.html?$/i, '')).replace(/ /g, '-');
      var tit = chaveTexto(titulo).replace(/ /g, '-');
      if (seg.split('-').length < 4 || tit.split('-').length < 2 || tit.length < 8 || seg.indexOf(tit.slice(0, 40)) !== 0) return false;
      var compra = doc.querySelector('input[type="number"],[name*="quant" i],[class*="quantidade"],[class*="qty"],[class*="comprar"],[class*="add-to-cart"],[class*="addtocart"],[class*="orcamento"],[class*="cotacao"],[class*="buy"]');
      return !!compra || /\d{3,}/.test(seg) || /\b(c[oó]d(igo)?|sku|ref(er[eê]ncia)?)\b\s*[:.]?\s*[a-z0-9-]{3,}/i.test(textoDe(doc.body || doc.documentElement, 4000));
    } catch (e) { return false; }
  }
  function lerPagina(doc, url, html, viaSpa) {
    var nos = nosLd(doc);
    var prodLd = nos.filter(function (n) { var t = tiposLd(n); return t.indexOf('product') >= 0 || t.indexOf('productgroup') >= 0 || t.indexOf('individualproduct') >= 0 || t.indexOf('productmodel') >= 0; });
    var orgs = nos.filter(function (n) { return tiposLd(n).some(function (x) { return /organization|localbusiness|store|corporation|wholesale|business/.test(x); }); });
    orgs.forEach(function (o) { if (R.empresa.orgs.length < 10) R.empresa.orgs.push(enxugar(o)); });
    var micro = microdados(doc);
    var me = metas(doc);
    var corpo = principal(doc);
    var limpoEl = semMolduras(corpo);
    var titulo = curto(doc.title || '', 300);
    var h1 = doc.querySelector('h1');
    var produtoProvavel = prodLd.length > 0 || micro.length > 0 || /product/i.test(me['og:type'] || '') ||
      !!doc.querySelector('.product_meta,.single-product,[class*="product-detail"],[class*="produto-detalhe"],[id*="product-detail"],[class*="detalhe-produto"],[class*="ficha-tecnica"],[itemprop="sku"],form.cart,[data-product-id],#produto,.produto-detalhe,.pagina-produto,' +
      '[class*="product-page"],[class*="page-product"],[class*="product-single"],[class*="produto-single"],[class*="produto-interna"],.product-info-main,[class*="catalog-product-view"],[class*="primary-img-product"]');
    // loja sem dados estruturados: endereço da página = nome do produto + código/medida (ex.: /colete-refletivo-verde-tam-g-108023-1)
    if (!produtoProvavel && h1 && !viaSpa) produtoProvavel = paginaDeProdutoPeloEndereco(doc, url, textoDe(h1, 300), me);
    var muitas = R.paginas.length > 2000;
    var texto = textoDe(limpoEl, produtoProvavel ? (muitas ? 4000 : 12000) : (muitas ? 1500 : 5000));
    var links = linksDe(doc, url);
    var cards = [];
    var raizCards = corpo;
    var chavesCards = {};
    linksDe(doc, url, raizCards).forEach(function (l) {
      if (cards.length < (produtoProvavel ? 40 : 500) && l.card && !l.deMenu && !l.moldura && mesmoSite(l.u.hostname) && l.texto && l.texto.length >= 3 && !RE_FORA.test(l.u.pathname)) {
        cards.push({ texto: l.texto, url: l.u.href.split('#')[0] });
        chavesCards[l.u.href] = 1;
      }
    });
    var pag = {
      url: url, titulo: titulo, h1: h1 ? curto(textoDe(h1, 400), 300) : '', trilha: trilha(doc, nos),
      canonical: (doc.querySelector('link[rel="canonical"]') || {}).href || '', meta: me, texto: texto,
      tabelas: tabelas(limpoEl), selecoes: produtoProvavel ? selecoes(corpo) : [], blocos: produtoProvavel ? [] : blocosDe(limpoEl),
      ld: prodLd.slice(0, 20).map(function (n) { return enxugar(n); }), micro: micro.slice(0, 20), cards: cards,
      produto: produtoProvavel, spa: !!viaSpa
    };
    if (produtoProvavel) X.paginasProduto++;
    // menus e rodapé: contatos e pistas da empresa
    var rodape = doc.querySelector('footer,#footer,.footer,[class*="rodape"],[id*="rodape"]');
    var ehContato = RE_CONTATO.test(url) || R.paginas.length === 0;
    contatosDe(doc, ehContato ? textoDe(semMolduras(doc.body || doc.documentElement), 8000) : '', url);
    if (rodape && R.empresa.textos.length < 25 && !R.empresa.rodape) R.empresa.rodape = curto(textoDe(rodape, 4000), 4000);
    R.paginas.push(pag);
    // segue os links
    links.forEach(function (l) {
      if (/\.pdf$/i.test(l.u.pathname)) { registrarPdf(l.u, l.texto, url); return; }
      // cartões de produto na listagem (o endereço do produto nem sempre tem "produto" no caminho): vão na frente
      enfileirar(l.u.href, url, chavesCards[l.u.href] ? 0 : prioridadeLink(l.u.href, l.texto, l.deMenu), { texto: l.texto });
    });
    return pag;
  }

  function menusDe(doc) {
    var conts = doc.querySelectorAll('nav,header,[class*="menu"],[id*="menu"],[class*="departament"],[class*="categor"]');
    var vistos = {};
    AP.forEach.call(conts, function (c) {
      AP.forEach.call(c.querySelectorAll('a[href]'), function (a) {
        if (R.menus.length >= 800) return;
        var t = curto(a.textContent || a.getAttribute('title') || '', 100);
        var h = a.getAttribute('href') || '';
        if (!t || /^(#|javascript:)/i.test(h)) return;
        var u;
        try { u = new URL(h, location.href); } catch (e) { return; }
        var k = u.href + '|' + t;
        if (vistos[k]) return;
        vistos[k] = 1;
        var nivel = 0;
        for (var p = a.parentElement; p && p !== c; p = p.parentElement) if (/^(UL|OL)$/.test(p.tagName)) nivel++;
        R.menus.push({ texto: t, url: u.href, nivel: nivel });
      });
    });
  }

  // ─── interfaces públicas das lojas ───────────────────────────────────────
  function woo() {
    X.fase = 'WooCommerce';
    return pedir(ORIGEM + '/wp-json/wc/store/v1/products?per_page=1', { json: true, tempo: 25000 }).then(function (r) {
      if (!r.ok || !Array.isArray(r.json)) return false;
      R.plataforma.push('woocommerce');
      var itens = [];
      var total = null;
      var pagina = 1;
      function cab(h) { var t = parseInt(h.get('x-wp-totalpages') || '0', 10); if (t) total = t; }
      function mapear(p) {
        return {
          id: p.id, parent: p.parent || 0, tipo: p.type, nome: p.name, sku: p.sku, url: p.permalink,
          resumo: curto(htmlParaTexto(p.short_description), 3000), descricao: curto(htmlParaTexto(p.description), 6000),
          preco: p.prices ? { preco: p.prices.price, regular: p.prices.regular_price, casas: p.prices.currency_minor_unit, moeda: p.prices.currency_code } : null,
          categorias: (p.categories || []).map(function (c) { return c.name; }),
          tags: (p.tags || []).map(function (c) { return c.name; }),
          atributos: (p.attributes || []).map(function (a) { return { nome: a.name, valores: (a.terms || []).map(function (t) { return t.name; }) }; }),
          variacoes: (p.variations || []).map(function (v) { return { id: v.id, atributos: (v.attributes || []).map(function (a) { return a.name + ': ' + a.value; }) }; }),
          estoque: p.is_in_stock
        };
      }
      function lerPagina2() {
        if (tempoAcabou() || itens.length >= CFG.maxApi) return Promise.resolve();
        return pedir(ORIGEM + '/wp-json/wc/store/v1/products?per_page=100&page=' + pagina, { json: true, tempo: 45000, cabecalhos: cab }).then(function (r2) {
          if (!r2.ok || !Array.isArray(r2.json) || !r2.json.length) return;
          r2.json.forEach(function (p) { itens.push(mapear(p)); });
          X.produtosApi = itens.length;
          pagina++;
          if (r2.json.length < 100 || (total && pagina > total)) return;
          return lerPagina2();
        });
      }
      return lerPagina2().then(function () {
        // variações com código próprio (quando a loja deixa listar)
        var variaveis = itens.filter(function (p) { return p.variacoes && p.variacoes.length; }).length;
        if (!variaveis) return;
        var vars = [];
        var pv = 1;
        function lerVar() {
          if (tempoAcabou() || vars.length >= CFG.maxApi) return Promise.resolve();
          return pedir(ORIGEM + '/wp-json/wc/store/v1/products?type=variation&per_page=100&page=' + pv, { json: true, tempo: 45000 }).then(function (r3) {
            if (!r3.ok || !Array.isArray(r3.json) || !r3.json.length) return;
            r3.json.forEach(function (p) { vars.push(mapear(p)); });
            pv++;
            if (r3.json.length < 100) return;
            return lerVar();
          });
        }
        return lerVar().then(function () { if (vars.length) itens = itens.concat(vars.filter(function (v) { return v.parent; })); });
      }).then(function () {
        return pedir(ORIGEM + '/wp-json/wc/store/v1/products/categories?per_page=100', { json: true }).then(function (rc) {
          if (rc.ok && Array.isArray(rc.json)) R.api.woo_categorias = rc.json.map(function (c) { return { id: c.id, nome: c.name, pai: c.parent, qtd: c.count, url: c.permalink }; });
        });
      }).then(function () {
        R.api.woo = itens;
        X.produtosApi = itens.length;
        return itens.length > 0;
      });
    });
  }

  var RE_WP_FORA = /catalog|cartilh|document|download|manua|arquivo|biblioteca|noticia|not[ií]cia|blog|evento|case|depoiment|faq|vaga|sgi|pol[ií]tica|galeria|video|v[ií]deo|banner|slide|equipe|parceir|cliente|unidade|loja-fisica|treinamento|curso|certificad/i;
  function wordpress(incluirProduct) {
    X.fase = 'WordPress';
    return pedir(ORIGEM + '/wp-json/wp/v2/types', { json: true, tempo: 20000 }).then(function (r) {
      if (!r.ok || !r.json || typeof r.json !== 'object' || Array.isArray(r.json)) return false;
      R.plataforma.push('wordpress');
      var tipos = Object.keys(r.json).map(function (k) { return r.json[k]; }).filter(function (t) {
        var nome = (t.slug || '') + ' ' + (t.name || '') + ' ' + (t.rest_base || '');
        if (t.slug === 'product') return !!incluirProduct && !!t.rest_base; // WooCommerce sem a interface da loja: lê os produtos pelo WordPress
        return t.rest_base && !/^(post|page|attachment|nav_menu_item|wp_|elementor|e-landing|jet|product$|shop_|acf|oembed|feedback|popup|font|ct_template|wpcf7|mailpoet|tablepress|revisao)/i.test(t.slug || '') &&
          (/produt|product|\bitens?\b|\bitem|linha|portfolio|portifolio|modelo|equipament|solu|aplica|serie|famil|marca|acessori/i.test(nome) || /^(itens?|items?)$/i.test(t.slug || '')) &&
          !RE_WP_FORA.test(nome);
      });
      return paralelo(tipos, 2, function (t) {
        var lista = [];
        var p = 1;
        function ler() {
          if (tempoAcabou() || lista.length >= 20000) return Promise.resolve();
          return pedir(ORIGEM + '/wp-json/wp/v2/' + t.rest_base + '?per_page=100&page=' + p + '&_embed=wp:term', { json: true, tempo: 45000 }).then(function (r2) {
            if (!r2.ok || !Array.isArray(r2.json) || !r2.json.length) return;
            r2.json.forEach(function (it) {
              var termos = [];
              ((it._embedded && it._embedded['wp:term']) || []).forEach(function (g) { (g || []).forEach(function (x) { if (x && x.name) termos.push((x.taxonomy || '') + ':' + x.name); }); });
              lista.push({ id: it.id, nome: htmlParaTexto(it.title && it.title.rendered), url: it.link, resumo: curto(htmlParaTexto(it.excerpt && it.excerpt.rendered), 1500),
                texto: curto(htmlParaTexto(it.content && it.content.rendered), 8000), termos: termos.slice(0, 30), acf: it.acf ? enxugar(it.acf) : undefined, pai: it.parent || 0 });
            });
            p++;
            if (r2.json.length < 100) return;
            return ler();
          });
        }
        return ler().then(function () { if (lista.length) R.api.wp.push({ tipo: t.slug, nome: t.name, itens: lista }); });
      }).then(function () { return soma(R.api.wp, function (g) { return g.itens.length; }) > 0; });
    });
  }

  function shopify() {
    X.fase = 'Shopify';
    return pedir(ORIGEM + '/products.json?limit=1', { json: true, tempo: 20000 }).then(function (r) {
      if (!r.ok || !r.json || !Array.isArray(r.json.products)) return false;
      R.plataforma.push('shopify');
      var itens = [];
      var p = 1;
      function ler() {
        if (tempoAcabou() || itens.length >= CFG.maxApi) return Promise.resolve();
        return pedir(ORIGEM + '/products.json?limit=250&page=' + p, { json: true, tempo: 45000 }).then(function (r2) {
          var ps = r2.json && r2.json.products;
          if (!r2.ok || !Array.isArray(ps) || !ps.length) return;
          ps.forEach(function (x) {
            itens.push({ id: x.id, nome: x.title, url: ORIGEM + '/products/' + x.handle, descricao: curto(htmlParaTexto(x.body_html), 6000), marca: x.vendor,
              tipo: x.product_type, tags: Array.isArray(x.tags) ? x.tags : String(x.tags || '').split(','), opcoes: (x.options || []).map(function (o) { return { nome: o.name, valores: o.values }; }),
              variantes: (x.variants || []).slice(0, 300).map(function (v) { return { sku: v.sku, titulo: v.title, preco: v.price, ean: v.barcode, o1: v.option1, o2: v.option2, o3: v.option3 }; }) });
          });
          X.produtosApi = itens.length;
          p++;
          if (ps.length < 250) return;
          return ler();
        });
      }
      return ler().then(function () { R.api.shopify = itens; return itens.length > 0; });
    });
  }

  function vtex() {
    X.fase = 'VTEX';
    return pedir(ORIGEM + '/api/catalog_system/pub/products/search?_from=0&_to=0', { json: true, tempo: 20000 }).then(function (r) {
      if (!Array.isArray(r.json) || (r.status !== 200 && r.status !== 206)) return false;
      R.plataforma.push('vtex');
      var itens = {};
      function mapear(x) {
        var specs = {};
        (x.allSpecifications || []).forEach(function (s) { if (x[s]) specs[s] = [].concat(x[s]).join(' | '); });
        return { id: x.productId, nome: x.productName, marca: x.brand, ref: x.productReference, url: x.link, categorias: x.categories, descricao: curto(htmlParaTexto(x.description), 6000),
          specs: specs, itens: (x.items || []).slice(0, 200).map(function (i) {
            var oferta = i.sellers && i.sellers[0] && i.sellers[0].commertialOffer;
            return { nome: i.name || i.nameComplete, ean: i.ean, ref: ((i.referenceId || [])[0] || {}).Value, preco: oferta ? oferta.Price : null,
              variacoes: (i.variations || []).map(function (v) { return v + ': ' + [].concat(i[v] || []).join(', '); }) };
          }) };
      }
      function faixa(fq) {
        var de = 0;
        function ler() {
          if (tempoAcabou() || de > 2450 || Object.keys(itens).length >= CFG.maxApi) return Promise.resolve();
          return pedir(ORIGEM + '/api/catalog_system/pub/products/search?' + (fq ? 'fq=' + encodeURIComponent(fq) + '&' : '') + '_from=' + de + '&_to=' + (de + 49), { json: true, tempo: 45000 }).then(function (r2) {
            if (!Array.isArray(r2.json) || !r2.json.length) return;
            r2.json.forEach(function (x) { itens[x.productId] = mapear(x); });
            X.produtosApi = Object.keys(itens).length;
            de += 50;
            if (r2.json.length < 50) return;
            return ler();
          });
        }
        return ler();
      }
      return faixa('').then(function () {
        if (Object.keys(itens).length < 2400) return;
        // catálogo grande: lê por categoria (a busca pública para em 2.500 itens)
        return pedir(ORIGEM + '/api/catalog_system/pub/category/tree/3', { json: true }).then(function (rc) {
          var cats = [];
          (function andar(l) { (l || []).forEach(function (c) { cats.push(c.id); andar(c.children); }); })(rc.json);
          return paralelo(cats, 3, function (id) { return faixa('C:/' + id + '/'); });
        });
      }).then(function () { R.api.vtex = Object.keys(itens).map(function (k) { return itens[k]; }); return R.api.vtex.length > 0; });
    });
  }

  // ─── sitemaps ────────────────────────────────────────────────────────────
  function sitemaps() {
    X.fase = 'sitemaps';
    var fila = sitemapsRobots.slice();
    ['/sitemap.xml', '/sitemap_index.xml', '/wp-sitemap.xml', '/product-sitemap.xml', '/sitemap/sitemap.xml', '/sitemap-produtos.xml', '/produtos-sitemap.xml'].forEach(function (p) { fila.push(ORIGEM + p); });
    var feitos = {};
    var urls = [];
    function lerSitemap(url) {
      var k = String(url).replace(/^https?:\/\/(www\d?\.)?/i, '');
      if (feitos[k] || Object.keys(feitos).length > 80 || urls.length > 40000 || tempoAcabou()) return Promise.resolve();
      feitos[k] = 1;
      return pedir(url, { tempo: 40000, maxBytes: 30e6, headers: { Accept: 'application/xml,text/xml,*/*' } }).then(function (r) {
        if (!r.ok || !r.texto || !/<(urlset|sitemapindex)/i.test(r.texto.slice(0, 3000))) return;
        var doc = new DOMParser().parseFromString(r.texto, 'text/xml');
        var produto = /product|produto|item|loja|shop|catalog/i.test(url);
        R.sitemaps.push(url);
        var filhos = [];
        AP.forEach.call(doc.getElementsByTagName('sitemap'), function (s) {
          var loc = s.getElementsByTagName('loc')[0];
          if (loc && loc.textContent) filhos.push(loc.textContent.trim());
        });
        AP.forEach.call(doc.getElementsByTagName('url'), function (s) {
          var loc = s.getElementsByTagName('loc')[0];
          if (loc && loc.textContent) urls.push({ url: loc.textContent.trim(), produto: produto });
        });
        // sitemaps de posts/blog/autores ficam por último (e só se sobrar tempo)
        filhos.sort(function (a, b) { return peso(a) - peso(b); });
        return paralelo(filhos.filter(function (f) { return !/post-sitemap|author|autor|tag-sitemap|blog|noticia|news|video|image|attachment|wp-sitemap-users|wp-sitemap-taxonomies-post_tag/i.test(f); }), 3, lerSitemap);
      });
    }
    function peso(f) { return /product|produto|item|catalog|loja|shop/i.test(f) ? 0 : /categor|colec|departa/i.test(f) ? 1 : 2; }
    return paralelo(fila, 3, lerSitemap).then(function () {
      urls.forEach(function (x) {
        var u;
        try { u = new URL(x.url); } catch (e) { return; }
        if (!mesmoSite(u.hostname)) {
          // sitemap aponta para o mesmo site com outro endereço (http/https, www)
          try { u = new URL(u.pathname + u.search, ORIGEM); } catch (e) { return; }
        }
        enfileirar(u.href, ORIGEM, x.produto || RE_PRODUTO.test(u.pathname) ? 0 : 1, { sitemap: true });
      });
      return urls.length;
    });
  }

  // ─── leitura das páginas (rastreamento por menus, categorias e sitemaps) ─
  var homeHtmlTexto = 0;
  function rastrear(limite) {
    X.fase = 'páginas';
    var ativos = 0;
    return new Promise(function (fim) {
      function tocar() {
        // loja virtual grande (a maioria das páginas é de produto): segue até ler tudo
        if ((X.lidas >= limite || tempoAcabou()) && limite < CFG.maxPaginasLoja && X.lidas >= 50 && X.paginasProduto >= X.lidas * 0.5 && X.naFila > 0) {
          limite = CFG.maxPaginasLoja;
          CFG.tempoMaxMs = Math.max(CFG.tempoMaxMs, CFG.tempoMaxLojaMs);
          X.lojaGrande = true;
        }
        if ((tempoAcabou() || X.lidas >= limite) && ativos === 0) return fim();
        while (ativos < CFG.paralelo && !tempoAcabou() && X.lidas + ativos < limite) {
          var item = proximo();
          if (!item) break;
          ativos++;
          lerUma(item).catch(function (e) { falhaDaPagina(item, e); }).then(function () { ativos--; tocar(); });
        }
        if (ativos === 0) fim();
      }
      tocar();
    });
  }
  // erro numa página não pode parar a leitura (antes o rastreio ficava parado para sempre)
  function falhaDaPagina(item, e) { X.falhas++; if (X.erros.length < 30) X.erros.push('página ' + String(item && item.url || '').slice(0, 120) + ': ' + String(e && e.message || e).slice(0, 160)); }
  function lerUma(item) {
    return (CFG.pausaMs ? dormir(CFG.pausaMs) : Promise.resolve()).then(function () { return pedir(item.url, { tempo: 30000 }); }).then(function (r) {
      // site pediu calma (429/503): diminui o ritmo, espera e tenta a mesma página de novo
      if ((r.status === 429 || r.status === 503) && (item.tentativas || 0) < 4) {
        X.limitado = (X.limitado || 0) + 1;
        CFG.paralelo = Math.max(1, Math.floor(CFG.paralelo / 2));
        item.tentativas = (item.tentativas || 0) + 1;
        filas[0].unshift(item);
        X.naFila++;
        return dormir(6000 * item.tentativas);
      }
      X.lidas++;
      if (!r.ok || !r.texto) { X.falhas++; if (r.status && r.status !== 404) log(r.status + ' ' + item.url); return; }
      if (r.url) {
        var u2 = normalizar(r.url);
        if (u2) {
          if (!mesmoSite(u2.hostname)) return;
          var k2 = chave(u2);
          if (lidasPorChave[k2]) return; // redirecionou para página já lida
          lidasPorChave[k2] = 1;
          vistas[k2] = 1;
        }
      }
      if (!/html|xml|text\/plain/i.test(r.tipo || '') && !/<html|<body|<div/i.test(r.texto.slice(0, 2000))) return;
      var doc = new DOMParser().parseFromString(r.texto, 'text/html');
      lerPagina(doc, r.url || item.url, r.texto);
    });
  }

  // Site montado por JavaScript (o HTML vem quase vazio): abre as páginas num quadro invisível e lê depois de montadas
  function lerComQuadro(url) {
    return new Promise(function (ok) {
      var f = document.createElement('iframe');
      f.setAttribute('aria-hidden', 'true');
      f.style.cssText = 'position:fixed;left:-12000px;top:0;width:1300px;height:900px;opacity:0;pointer-events:none';
      var feito = false;
      function terminar() {
        if (feito) return;
        feito = true;
        try {
          var d = f.contentDocument;
          if (d && d.body) lerPagina(d, f.contentWindow.location.href, '', true);
        } catch (e) { log('quadro: ' + e.message); }
        f.remove();
        ok();
      }
      f.onload = function () {
        var antes = -1;
        var voltas = 0;
        (function conferir() {
          dormir(900).then(function () {
            var n = 0;
            try { n = (f.contentDocument && f.contentDocument.body && f.contentDocument.body.textContent.length) || 0; } catch (e) { return terminar(); }
            voltas++;
            if ((n === antes && n > 200) || voltas > 12) return terminar();
            antes = n;
            conferir();
          });
        })();
      };
      dormir(25000).then(terminar);
      f.src = url;
      document.body.appendChild(f);
    });
  }
  function rastrearSpa(limite) {
    X.fase = 'páginas (montadas por JavaScript)';
    var lista = [];
    var item;
    while (lista.length < limite && (item = proximo())) lista.push(item.url);
    return paralelo(lista, 2, function (u) { X.lidas++; return lerComQuadro(u); });
  }

  // ─── organização (sem IA): loja, páginas e dados da empresa → fornecedor + produtos ───
  var RE_GENERICO = /^(home|in[ií]cio|p[aá]gina inicial|produtos?|nossos produtos|todos os produtos|cat[aá]logos?|categorias?|linhas?( de produtos)?|solu[cç][oõ]es|servi[cç]os|contato|fale conosco|quem somos|sobre( n[oó]s)?|a empresa|empresa|institucional|blog|not[ií]cias|loja( virtual)?|shop|carrinho|minha conta|login|entrar|cadastr[eo].*|ver (mais|todos|produto)|saiba mais|leia mais|clique aqui|comprar|adicionar ao carrinho|veja (mais|tamb[eé]m)|voltar|pr[oó]xim[oa]|anterior|menu|buscar|pesquisar|ofertas|lan[cç]amentos|promo[cç][oõ]es|marcas|downloads?|v[ií]deos?|galeria|trabalhe conosco|pol[ií]tica.*|termos.*|ajuda|faq|d[uú]vidas.*|onde comprar|onde encontrar|representantes|seja (um )?revendedor|or[cç]amento|solicit[ea].*|404|p[aá]gina n[aã]o encontrada|resultados? da busca|segmentos|aplica[cç][oõ]es|biblioteca|cases.*|eventos.*|unidades.*|mapa do site)$/i;
  var RE_FIM_PRODUTO = /^(produtos? relacionados?|voc[eê] (tamb[eé]m )?pode gostar|quem (viu|comprou)|veja tamb[eé]m|compre junto|avalia[cç][oõ]es|coment[aá]rios|perguntas|calcul(e|ar) (o )?frete|formas de pagamento|newsletter|cadastre-se|receba (nossas )?novidades)/i;
  var RE_LIXO_LINHA = /^(compartilh|tweet|pin it|whatsapp$|facebook$|instagram$|comprar$|adicionar|quantidade|qtd|esgotado|avise-me|indispon[ií]vel|ver mais$|saiba mais$|clique aqui$|leia mais$|cep\b|frete\b|\d+x de |parcel|r\$\s*[\d.,]+\s*$|em estoque$|sku:?$|c[oó]digo:?$|ref\.?:?$|categoria:?$|tags?:?$|-$|\|$)/i;
  var RE_CODIGO = /(?:^|[\s|(])(?:c[oó]d(?:igo)?\.?(?:\s+(?:do\s+)?(?:produto|item|fabricante|refer[eê]ncia|ref\.?))?|ref(?:er[eê]ncia)?\.?|sku|part\s*number|p\/n|modelo)\s*[:#º°.\-–]*\s*([A-Za-z0-9][A-Za-z0-9.\-\/]{0,24}[A-Za-z0-9])/i;
  var RE_PRECO = /R\$\s*\d/;
  var RE_MENU_INSTITUCIONAL = /^(clientes?|nossos clientes|obras|portf[oó]lio|certifica[cç](ões|ão)|qualidade|localiza[cç][aã]o|nossa localiza[cç][aã]o|onde estamos|como chegar|depoimentos|parceiros|equipe|nossa equipe|hist[oó]ria|miss[aã]o.*|trabalhe conosco|carreiras|vagas|imprensa|not[ií]cias|blog|artigos|dicas|sustentabilidade|responsabilidade.*|privacidade|lgpd|ouvidoria|sac|atendimento|suporte|assist[eê]ncia t[eé]cnica|downloads?|cat[aá]logos?( em pdf)?|v[ií]deos?|fotos|galeria|eventos|feiras|trabalhos|cases)$/i;
  var RE_BLOCO_GENERICO = /^(benef[ií]cios|vantagens|aplica[cç](ão|ões)|caracter[ií]sticas|diferenciais|especifica[cç](ão|ões)( t[eé]cnicas)?|como funciona|por que (escolher|comprar).*|sobre.*|miss[aã]o|vis[aã]o|valores|nossa hist[oó]ria|hist[oó]ria|depoimentos|perguntas frequentes|fale com.*|entre em contato|atendimento|endere[cç]o|hor[aá]rio.*|redes sociais|siga.*|newsletter|receba.*|certifica[cç](ões|ão)|qualidade|sustentabilidade|nossos clientes|clientes|parceiros|downloads?|cat[aá]logos?|v[ií]deos?|galeria|not[ií]cias|blog|eventos|mais vendidos|destaques|lan[cç]amentos|ofertas|novidades|categorias|marcas|produtos relacionados|veja tamb[eé]m|compartilhe|links? [uú]teis|institucional|menu|navega[cç][aã]o|informa[cç](ões|ão).*|pol[ií]ticas?.*|ajuda|suporte|login|minha conta|carrinho|pagamento.*|formas de pagamento|entrega.*|frete.*|seguran[cç]a|empresa|quem somos|a empresa|nossa empresa|unidades|onde estamos|trabalhe conosco|solicite.*|or[cç]amento.*|\d+ anos.*)$/i;

  // ─── páginas e blocos de propaganda (feitos para buscador): não são produto ───
  // seções numeradas de artigo ("5 Saco de lixo hospitalar — linha técnica", "1. Introdução"); "100L", "3M", "2 vias" não contam
  var RE_TITULO_NUMERADO = /^\d{1,2}\s*[.)\-–—º°]?\s+(?!(?:mm|cm|m|mts?|metros?|kg|g|l|lts?|litros?|ml|v|w|kw|kva|a|kv|pol|polegadas?|x|p[cç]s?|pe[cç]as?|unidades?|un|vias?|teclas?|lugares?|portas?|gavetas?|camadas?|dobras?|furos?|fios?|pontos?|velocidades?|bocas?|tomadas?|cores?|pares?)\b)[^\d\s]/i;
  var RE_TITULO_MARKETING = /perguntas frequentes|\bfaq\b|como (comprar|funciona|escolher|solicitar|pedir|contratar)|por ?que (escolher|comprar|contratar|a |o |somos|n[oó]s)|entrega(mos)? (para|em) todo|atendemos (todo|toda|em)|nossos (clientes|diferenciais|valores)|depoimentos?|quem somos|nossa (hist[oó]ria|miss[aã]o|equipe)|fale conosco|trabalhe conosco|solicite (seu |um |uma )?or[cç]amento|pe[cç]a (seu |um |uma )?or[cç]amento|mais barat[oa]|melhor pre[cç]o|\d+\s?% (mais|de desconto|off)|garantia de (qualidade|satisfa)| x (distribuidor|concorr|atacad)|vantagens? de (comprar|ser|contratar)|onde (estamos|comprar)|formas? de pagamento|pol[ií]tica de|aviso legal/i;
  // página feita só para buscador: "Comprar …", "Fornecedor de …", "Fábrica de … em Campinas", "… na zona leste"
  var RE_SEO_PREFIXO = /^(comprar|onde comprar|pre[cç]os?( de| do| da)?|valor( de| do| da)?|vendas?( de)?|loja( de)?|distribuidor(a|es|as)?( autorizad[oa]| oficial| especializad[oa])?( em| de| do| da)?|fornecedor(a|es|as)?( de| do| da)?|fabricantes?( de| do| da)?|f[aá]bricas?( de| do| da)?|ind[uú]strias?( de| do| da)?|empresas?( especializadas?| fabricantes?| distribuidoras?)?( em| de| do| da)?|representantes?( de| do| da)?|atacad(o|ista)( de)?|revenda( de)?|importador(a)?( de)?|cota[cç][aã]o( de)?)\s+/i;
  var RE_SEO_SUFIXO = /\s+(por atacado|no atacado|atacado|pre[cç]o|barato|mais barato|com desconto|online|perto de mim|em promo[cç][aã]o)\s*$/i;
  var RE_SEO_LOCAL = /\s+(em|na|no|nas|nos|para|pra)\s+(a\s+|o\s+)?(zona\s+(norte|sul|leste|oeste|central)|todo o (brasil|estado)|grande\s+\S+|regi[aã]o\s+(metropolitana|sul|norte|leste|oeste|central)|interior( de s[aã]o paulo| de sp| paulista)?|capital|litoral|abc( paulista)?|s[aã]o paulo|sp|rj|mg|pr|sc|rs|es|ba|go|df|pe|ce|am|pa|mt|ms|rio de janeiro|minas gerais|campinas|guarulhos|osasco|barueri|santo andr[eé]|s[aã]o bernardo( do campo)?|s[aã]o caetano( do sul)?|diadema|mau[aá]|mogi das cruzes|sorocaba|jundia[ií]|ribeir[aã]o preto|santos|s[aã]o jos[eé] dos campos|piracicaba|bauru|niter[oó]i|duque de caxias|nova igua[cç]u|s[aã]o gon[cç]alo|belo horizonte|contagem|curitiba|porto alegre|bras[ií]lia|goi[aâ]nia|salvador|recife|fortaleza|manaus|bel[eé]m|vit[oó]ria|florian[oó]polis|joinville|londrina|maring[aá]|cuiab[aá]|campo grande|natal|jo[aã]o pessoa|macei[oó]|aracaju|teresina|s[aã]o lu[ií]s|uberl[aâ]ndia|juiz de fora)(\s*[-/]\s*[a-z]{2})?\s*$/i;
  function ehTituloSeo(t) { t = limpo(t); return RE_SEO_PREFIXO.test(t) || RE_SEO_LOCAL.test(t) || RE_SEO_SUFIXO.test(t); }
  function baseSeo(t) {
    var b = limpo(t);
    for (var i = 0; i < 3; i++) b = b.replace(RE_SEO_LOCAL, '').replace(RE_SEO_SUFIXO, '').replace(RE_SEO_PREFIXO, '').trim();
    return b;
  }
  // título que começa com emoji/símbolo ("🔴 Grupo A", "✔ Entrega") ou fala de compra/atendimento
  function ehTituloDePropaganda(t) { t = limpo(t); return RE_TITULO_MARKETING.test(t) || /^[^\wÀ-ú("'“‘]/.test(t); }
  function ehArtigo(titulos) {
    var numerados = titulos.filter(function (t) { return RE_TITULO_NUMERADO.test(limpo(t)); }).length;
    var propaganda = titulos.filter(function (t) { return RE_TITULO_MARKETING.test(limpo(t)); }).length;
    return numerados >= 2 || propaganda >= 2 || (numerados >= 1 && propaganda >= 1);
  }

  function chaveTexto(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
  function chaveUrlSimples(u) { try { var x = new URL(u, ORIGEM); return x.hostname.replace(/^www\d?\./, '') + (x.pathname.replace(/\/+$/, '') || '/'); } catch (e) { return String(u || ''); } }
  function cnpjOk(c) {
    var d = String(c || '').replace(/\D/g, '');
    if (d.length !== 14 || /^(\d)\1+$/.test(d)) return false;
    function dv(base) { var p = base.length - 7, s = 0; for (var i = 0; i < base.length; i++) { s += base.charAt(i) * p--; if (p < 2) p = 9; } var r = s % 11; return r < 2 ? 0 : 11 - r; }
    return dv(d.slice(0, 12)) === +d.charAt(12) && dv(d.slice(0, 13)) === +d.charAt(13);
  }
  function precoTexto(v, casas) {
    var n = parseFloat(String(v).replace(',', '.'));
    if (!isFinite(n) || n <= 0) return '';
    if (casas != null) n = n / Math.pow(10, casas);
    return 'R$ ' + n.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }
  function textoLd(v) {
    if (v == null) return '';
    if (Array.isArray(v)) return textoLd(v[0]);
    if (typeof v === 'object') return textoLd(v.name || v['@value'] || v.value || '');
    return limpo(String(v));
  }
  function nomeLimpo(s) {
    s = String(s || '');
    for (var k = 0; k < 2; k++) s = s.replace(/\s*[|\-–—•]\s*(site\s+)?(institucional|oficial|home|in[ií]cio|p[aá]gina inicial)\s*$/i, '');
    var t = limpo(s.replace(/\s*[|\-–—•]\s*[^|\-–—•]{2,60}$/, function (m) {
      return new RegExp(BASE.split('.')[0].slice(0, 5), 'i').test(chaveTexto(m)) ? '' : m;
    }));
    return t.length > 200 ? t.slice(0, 200) : t;
  }

  // linhas que se repetem em muitas páginas (menu, rodapé, avisos) não descrevem nenhum produto
  function linhasComuns(paginas) {
    var cont = {};
    paginas.forEach(function (p) {
      var vistas = {};
      String(p.texto || '').split('\n').forEach(function (l) {
        var k = l.trim().toLowerCase();
        if (!k || vistas[k]) return;
        vistas[k] = 1;
        cont[k] = (cont[k] || 0) + 1;
      });
    });
    var limite = Math.max(4, Math.ceil(paginas.length * 0.2));
    var comuns = {};
    Object.keys(cont).forEach(function (k) { if (cont[k] >= limite) comuns[k] = 1; });
    return comuns;
  }
  function textoUtil(p, comuns, nome) {
    var nomeK = chaveTexto(nome);
    var saida = [];
    var linhas = String(p.texto || '').split('\n');
    for (var i = 0; i < linhas.length; i++) {
      var l = linhas[i].trim();
      if (!l) continue;
      if (RE_FIM_PRODUTO.test(l)) break;
      if (comuns[l.toLowerCase()] || RE_LIXO_LINHA.test(l) || RE_GENERICO.test(l)) continue;
      if (nomeK && chaveTexto(l) === nomeK) continue;
      saida.push(l);
    }
    return saida;
  }
  function descricaoDe(linhas) {
    var partes = [];
    var total = 0;
    for (var i = 0; i < linhas.length && total < 1400; i++) {
      var l = linhas[i];
      if (/^\|/.test(l) || l.split(' | ').length > 3) continue; // linha de tabela: vai nos atributos
      partes.push(l);
      total += l.length + 1;
    }
    var d = partes.join(' ').replace(/\s+/g, ' ').trim()
      .replace(/\s*\b(detalhes? do produto|read more|leia mais|veja mais|saiba mais|ver mais|ver detalhes|mais detalhes)\s*[»›>→]+/gi, ' ')
      .replace(/\s+/g, ' ').trim();
    // "BICAMA BICAMA", "bICAMA BICAMA": a mesma palavra seguida não diz nada a mais
    d = d.replace(/(^|[^A-Za-zÀ-ú])([A-Za-zÀ-ú]{3,})(\s+\2)+(?=$|[^A-Za-zÀ-ú])/gi, '$1$2');
    return d.length > 1500 ? d.slice(0, 1497) + '…' : d;
  }
  function codigoDe(linhas) {
    for (var i = 0; i < Math.min(linhas.length, 60); i++) {
      var m = RE_CODIGO.exec(' ' + linhas[i]);
      if (m && /\d/.test(m[1]) && m[1].length <= 26) return m[1];
    }
    return '';
  }

  // tabela de 2 colunas = ficha técnica; tabela com cabeçalho e várias linhas = variações (uma por linha)
  function lerTabelas(p) {
    var atrib = {};
    var variantes = [];
    (p.tabelas || []).forEach(function (t) {
      var linhas = t.filter(function (r) { return r.some(function (c) { return c; }); });
      if (!linhas.length) return;
      var duas = linhas.every(function (r) { return r.length === 2; });
      if (duas) {
        linhas.forEach(function (r) {
          var k = r[0].replace(/[:：]\s*$/, '').trim();
          if (/^(propriedades?|caracter[ií]sticas?|especifica[cç](ão|ões)|itens?|descri[cç][aã]o|par[aâ]metros?|dados?( t[eé]cnicos?)?|informa[cç](ão|ões))$/i.test(k) &&
            /^(valor(es)?|descri[cç][aã]o|especifica[cç](ão|ões)|unidade|resultado|dados?|detalhes?)$/i.test(r[1].trim())) return;
          if (k && r[1] && k.length <= 60 && Object.keys(atrib).length < 40 && !atrib[k]) atrib[k] = r[1].slice(0, 400);
        });
        return;
      }
      var cab = linhas[0];
      var cols = cab.length;
      var dados = linhas.slice(1).filter(function (r) { return r.length === cols; });
      var cabecalhoOk = cols >= 2 && cab.every(function (c) { return c && c.length <= 60; }) && cab.filter(function (c) { return /^[\d.,\s]+$/.test(c); }).length === 0;
      if (cabecalhoOk && dados.length >= 2 && dados.length <= 300 && cols <= 14) {
        dados.forEach(function (r) {
          var v = {};
          cab.forEach(function (c, i) { if (r[i]) v[c] = r[i].slice(0, 200); });
          if (r[0]) variantes.push({ rotulo: r[0].slice(0, 80), atributos: v });
        });
      }
    });
    (p.selecoes || []).forEach(function (s) {
      var k = String(s.nome || 'Opções').replace(/^attribute_(pa_)?/i, '').replace(/[_-]+/g, ' ').trim();
      if (/ordenar|ordem|sort|exibir|mostrar|por p[aá]gina|limit|quantidade|qtd|parcel|frete|estado|uf\b|cidade|pa[ií]s|idioma|moeda/i.test(k) ||
        s.opcoes.some(function (o) { return /^(padr[aã]o|de a a z|menor pre[cç]o|maior pre[cç]o|mais vendidos|lan[cç]amentos)$/i.test(o); })) return;
      if (k && s.opcoes && s.opcoes.length && !atrib[k] && Object.keys(atrib).length < 40) atrib[k.charAt(0).toUpperCase() + k.slice(1)] = s.opcoes.slice(0, 60).join(', ');
    });
    return { atributos: atrib, variantes: variantes };
  }

  function marcado(p, origem) { if (p) p._o = origem; return p; }
  // "PlastiLixo - Fabricante de Sacos Lixo" (o título da página inicial) é o nome do site, não um produto
  function ehTituloDoSite(nome) {
    var k = chaveTexto(nome);
    if (!k) return false;
    if (k === chaveTexto((R_ATUAL && R_ATUAL.empresa && R_ATUAL.empresa.titulo) || '')) return true;
    var marca = chaveTexto((R_ATUAL && R_ATUAL.empresa && R_ATUAL.empresa.meta && R_ATUAL.empresa.meta['og:site_name']) || '');
    return marca.length >= 4 && k.indexOf(marca + ' ') === 0 && /\s[-–—|:]\s/.test(nome);
  }
  function montarProduto(base, extras) {
    var p = {};
    ['nome', 'codigo', 'marca', 'categoria', 'descricao', 'preco', 'unidade'].forEach(function (c) { if (base[c]) p[c] = String(base[c]).slice(0, c === 'descricao' ? 1500 : 300); });
    var at = Object.assign({}, base.atributos || {}, extras || {});
    Object.keys(at).forEach(function (k) {
      var rot = limpo(k).slice(0, 60);
      var val = limpo(at[k]).slice(0, 480);
      if (!rot || !val || p[rot] != null || /^(nome|name|produto)$/i.test(rot)) return;
      p[rot] = val;
    });
    if (base.ean) p['EAN'] = String(base.ean).slice(0, 20);
    if (base.url) p['Página do produto'] = String(base.url).slice(0, 300);
    return p;
  }

  function categoriaDaTrilha(trilha, nome) {
    var partes = String(trilha || '').split(/\s*>\s*/).map(limpo).filter(Boolean);
    if (partes.length && /^(home|in[ií]cio|p[aá]gina inicial|loja|principal)$/i.test(partes[0])) partes.shift();
    if (partes.length && chaveTexto(partes[partes.length - 1]) === chaveTexto(nome)) partes.pop();
    return partes.slice(-3).join(' > ').slice(0, 200);
  }

  var R_ATUAL = null;
  function organizar(R) {
    R_ATUAL = R;
    var paginas = R.paginas || [];
    var comuns = linhasComuns(paginas);
    var urlsItens = {};
    (R.api.wp || []).forEach(function (g) { g.itens.forEach(function (it) { if (it.url) urlsItens[chaveUrlSimples(it.url)] = 1; }); });
    (R.api.woo || []).forEach(function (w) { if (w.url) urlsItens[chaveUrlSimples(w.url)] = 1; });
    var paginasProduto = paginas.filter(function (p) { return p.produto || (p.ld && p.ld.length) || urlsItens[chaveUrlSimples(p.url)]; });
    if (paginasProduto.length >= 8) {
      var cont = {};
      paginasProduto.forEach(function (p) {
        var vistas = {};
        String(p.texto || '').split('\n').forEach(function (l) { var k = l.trim().toLowerCase(); if (k && !vistas[k]) { vistas[k] = 1; cont[k] = (cont[k] || 0) + 1; } });
      });
      Object.keys(cont).forEach(function (k) { if (cont[k] >= Math.max(5, paginasProduto.length * 0.35) && k.split(' ').length <= 16) comuns[k] = 1; });
    }
    var porUrl = {};
    paginas.forEach(function (p) { porUrl[chaveUrlSimples(p.url)] = p; });
    var precosPublicos = paginas.some(function (p) { return RE_PRECO.test(p.texto || ''); });
    var usadas = {};
    var produtos = [];
    var fontes = { loja: 0, wordpress: 0, paginas_produto: 0, paginas_linha: 0, variacoes: 0 };
    function pagDe(url) { var k = chaveUrlSimples(url); var p = porUrl[k]; if (p) usadas[k] = 1; return p; }
    function extrasDaPagina(p) { return p ? lerTabelas(p).atributos : {}; }
    function add(prod) {
      if (!prod || !prod.nome || prod.nome.length < 2 || RE_GENERICO.test(prod.nome)) return;
      if (/[.!]$/.test(prod.nome) && prod.nome.split(/\s+/).length >= 8) return; // frase, não nome de produto
      produtos.push(prod);
    }

    // 1) lojas com interface pública (catálogo completo)
    var woo = R.api.woo || [];
    var filhos = {};
    woo.filter(function (w) { return w.parent; }).forEach(function (v) { (filhos[v.parent] = filhos[v.parent] || []).push(v); });
    woo.filter(function (w) { return !w.parent; }).forEach(function (w) {
      var pg = pagDe(w.url);
      var atrib = {};
      (w.atributos || []).forEach(function (a) { if (a.nome && a.valores && a.valores.length) atrib[a.nome] = a.valores.join(', '); });
      var base = { nome: w.nome, codigo: w.sku, categoria: (w.categorias || []).join(' | '), descricao: w.resumo && w.resumo.length > 40 ? w.resumo : (w.descricao || w.resumo || (pg ? descricaoDe(textoUtil(pg, comuns, w.nome)) : '')),
        preco: precosPublicos && w.preco ? precoTexto(w.preco.preco, w.preco.casas) : '', atributos: atrib, url: w.url };
      var vs = filhos[w.id] || [];
      var eixos = {};
      (w.variacoes || []).forEach(function (v) { eixos[v.id] = v.atributos || []; });
      if (vs.length) {
        vs.forEach(function (v) {
          // cada variação leva só o próprio valor (Tamanho: P), não a lista inteira do produto (Tamanho: P, M, G)
          var proprios = {};
          (eixos[v.id] || []).forEach(function (txt) { var i = txt.indexOf(':'); if (i > 0 && txt.slice(i + 1).trim()) proprios[txt.slice(0, i).trim()] = txt.slice(i + 1).trim(); });
          var atribV = {};
          Object.keys(atrib).forEach(function (k) { if (!Object.keys(proprios).some(function (q) { return chaveTexto(q) === chaveTexto(k); })) atribV[k] = atrib[k]; });
          Object.keys(proprios).forEach(function (k) { atribV[k] = proprios[k]; });
          var rot = Object.keys(proprios).map(function (k) { return proprios[k]; }).join(' / ') ||
            (v.nome || '').replace(w.nome, '').replace(/^\s*[-–—]\s*/, '').trim();
          add(montarProduto(Object.assign({}, base, { nome: w.nome + (rot ? ' — ' + rot : ''), codigo: v.sku || '', atributos: atribV,
            preco: precosPublicos && v.preco ? precoTexto(v.preco.preco, v.preco.casas) || base.preco : base.preco }), extrasDaPagina(pg)));
          fontes.variacoes++;
        });
      } else {
        add(montarProduto(base, extrasDaPagina(pg)));
      }
      fontes.loja++;
    });
    (R.api.shopify || []).forEach(function (s) {
      var pg = pagDe(s.url);
      var base = { nome: s.nome, marca: s.marca, categoria: s.tipo || '', descricao: s.descricao, url: s.url };
      var vs = (s.variantes || []).filter(function (v) { return v.titulo && !/^default title$/i.test(v.titulo); });
      if (vs.length > 1) {
        vs.forEach(function (v) { add(montarProduto(Object.assign({}, base, { nome: s.nome + ' — ' + v.titulo, codigo: v.sku, ean: v.ean, preco: precoTexto(v.preco) }), extrasDaPagina(pg))); fontes.variacoes++; });
      } else {
        var v0 = (s.variantes || [])[0] || {};
        add(montarProduto(Object.assign({}, base, { codigo: v0.sku, ean: v0.ean, preco: precoTexto(v0.preco) }), extrasDaPagina(pg)));
      }
      fontes.loja++;
    });
    (R.api.vtex || []).forEach(function (x) {
      var pg = pagDe(x.url);
      var cat = (x.categorias || [])[0] || '';
      var base = { nome: x.nome, marca: x.marca, codigo: x.ref, categoria: String(cat).split('/').filter(Boolean).join(' > '), descricao: x.descricao, atributos: x.specs || {}, url: x.url };
      var itens = x.itens || [];
      if (itens.length > 1) {
        itens.forEach(function (i) { add(montarProduto(Object.assign({}, base, { nome: i.nome && chaveTexto(i.nome).indexOf(chaveTexto(x.nome)) >= 0 ? i.nome : x.nome + ' — ' + (i.nome || ''), codigo: i.ref || '', ean: i.ean, preco: precoTexto(i.preco) }), extrasDaPagina(pg))); fontes.variacoes++; });
      } else {
        var i0 = itens[0] || {};
        add(montarProduto(Object.assign({}, base, { codigo: i0.ref || base.codigo, ean: i0.ean, preco: precoTexto(i0.preco) }), extrasDaPagina(pg)));
      }
      fontes.loja++;
    });

    // 2) tipos de conteúdo do WordPress (linhas de produtos de fábricas e distribuidores)
    (R.api.wp || []).forEach(function (g) {
      if (RE_WP_FORA.test((g.tipo || '') + ' ' + (g.nome || '')) && !/produt|product/i.test((g.tipo || '') + ' ' + (g.nome || ''))) return;
      g.itens.forEach(function (it) {
        if (!it.nome || RE_GENERICO.test(it.nome)) return;
        var pg = pagDe(it.url);
        var lin = pg ? textoUtil(pg, comuns, it.nome) : String(it.texto || '').split('\n');
        var termos = (it.termos || []).map(function (t) { return t.split(':').slice(1).join(':'); }).filter(Boolean);
        var tab = pg ? lerTabelas(pg) : { atributos: {}, variantes: [] };
        var acf = {};
        Object.keys(it.acf || {}).forEach(function (k) { var v = it.acf[k]; if (typeof v === 'string' || typeof v === 'number') { var t = limpo(htmlParaTexto(String(v))); if (t && t.length <= 400 && !/^https?:/.test(t)) acf[k.replace(/[_-]+/g, ' ')] = t; } });
        var base = { nome: nomeLimpo(it.nome), codigo: codigoDe(lin), categoria: semRepetir(termos).slice(0, 3).join(' | ') || g.nome,
          descricao: descricaoDe(lin) || limpo(it.resumo || ''), atributos: Object.assign({}, acf, tab.atributos), url: it.url };
        if (tab.variantes.length >= 2) tab.variantes.forEach(function (v) { add(montarProduto(Object.assign({}, base, { nome: base.nome + ' — ' + v.rotulo, codigo: '' }), v.atributos)); fontes.variacoes++; });
        else add(montarProduto(base));
        fontes.wordpress++;
      });
    });

    // 3) páginas de produto (dados estruturados da loja ou cara de página de produto)
    paginas.forEach(function (p, idx) {
      var k = chaveUrlSimples(p.url);
      if (usadas[k] || idx === 0) return;
      var ld = (p.ld || [])[0];
      var mi = (p.micro || [])[0];
      if (!p.produto && !ld && !mi) return;
      // listagem com vários produtos (cada um tem a própria página): não é um produto
      var refs = (String(p.texto || '').match(/\b(?:ref|c[oó]d(?:igo)?|sku)\.?\s*[:#]/gi) || []).length;
      if (!ld && (p.cards || []).length >= 6 && refs >= 3) return;
      if (ld && (p.ld || []).length >= 4 && !/product/i.test((p.meta && p.meta['og:type']) || '')) return;
      usadas[k] = 1;
      var nome = nomeLimpo(textoLd(ld && ld.name) || (mi && mi.name) || p.h1 || (p.meta && p.meta['og:title']) || p.titulo);
      if (!nome || RE_GENERICO.test(nome)) return;
      var lin = textoUtil(p, comuns, nome);
      var tab = lerTabelas(p);
      var atrib = Object.assign({}, tab.atributos);
      if (ld && Array.isArray(ld.additionalProperty)) ld.additionalProperty.forEach(function (a) { var n = textoLd(a.name), v = textoLd(a.value); if (n && v && !atrib[n]) atrib[n] = v; });
      var oferta = ld && (Array.isArray(ld.offers) ? ld.offers[0] : ld.offers);
      var preco = '';
      if (precosPublicos) {
        if (oferta) preco = precoTexto(oferta.price || oferta.lowPrice || (oferta.priceSpecification && oferta.priceSpecification.price));
        if (!preco && mi && mi.price) preco = precoTexto(mi.price);
      }
      var base = { nome: nome, codigo: textoLd(ld && (ld.sku || ld.mpn || ld.productID)) || (mi && (mi.sku || mi.mpn || mi.productID)) || codigoDe(lin),
        marca: textoLd(ld && ld.brand) || (mi && mi.brand) || '', categoria: textoLd(ld && ld.category) || categoriaDaTrilha(p.trilha, nome),
        descricao: (ld && ld.description ? limpo(htmlParaTexto(textoLd(ld.description))) : '') || (mi && mi.description) || descricaoDe(lin),
        preco: preco, ean: textoLd(ld && (ld.gtin13 || ld.gtin || ld.gtin14 || ld.gtin12 || ld.gtin8)) || (mi && (mi.gtin13 || mi.gtin)) || '', atributos: atrib, url: p.url };
      var variantesLd = ld && Array.isArray(ld.hasVariant) ? ld.hasVariant : [];
      if (variantesLd.length > 1) {
        variantesLd.slice(0, 200).forEach(function (v) {
          var o = Array.isArray(v.offers) ? v.offers[0] : v.offers;
          add(montarProduto(Object.assign({}, base, { nome: nomeLimpo(textoLd(v.name)) || nome, codigo: textoLd(v.sku || v.mpn) || '', ean: textoLd(v.gtin13 || v.gtin) || '',
            preco: precosPublicos && o ? precoTexto(o.price) : base.preco })));
          fontes.variacoes++;
        });
      } else if (tab.variantes.length >= 2) {
        tab.variantes.forEach(function (v) { add(montarProduto(Object.assign({}, base, { nome: nome + ' — ' + v.rotulo, codigo: '' }), v.atributos)); fontes.variacoes++; });
      } else {
        add(montarProduto(base));
      }
      fontes.paginas_produto++;
    });

    // 4) site institucional (sem loja): cada página de linha/produto vira um produto com a descrição do site
    if (produtos.length < 5) {
      var menuProduto = {};
      var menuLinha = {};
      (R.menus || []).forEach(function (m) {
        if (RE_PRODUTO.test(m.url) || /produt|linha|solu|categor|catalog/i.test(m.texto)) menuProduto[chaveUrlSimples(m.url)] = m.texto;
        // site pequeno sem loja: item do menu que não é página institucional costuma ser uma linha de produto (ex.: "Mangueiras hidráulicas")
        var tm = limpo(m.texto || '');
        if (tm.length >= 4 && tm.length <= 60 && !RE_GENERICO.test(tm) && !RE_BLOCO_GENERICO.test(tm) && !RE_MENU_INSTITUCIONAL.test(tm) && !RE_CONTATO.test(m.url || '')) menuLinha[chaveUrlSimples(m.url)] = tm;
      });
      paginas.forEach(function (p, idx) {
        var k = chaveUrlSimples(p.url);
        if (usadas[k] || idx === 0) return;
        var caminho = decodeURIComponentSeguro(k.replace(/^[^/]*/, ''));
        var ehLinha = RE_PRODUTO.test(caminho) || menuProduto[k] || (paginas.length <= 80 && menuLinha[k]);
        if (!ehLinha || RE_CONTATO.test(caminho) || RE_FORA.test(caminho)) return;
        var nome = nomeLimpo(p.h1 || (p.meta && p.meta['og:title']) || String(p.titulo || '').split(/\s[|\-–—]\s/)[0]);
        var nomeGenerico = !nome || nome.length < 3 || RE_GENERICO.test(nome) || ehTituloDoSite(nome) || ehTituloDePropaganda(nome);
        // página que lista várias linhas em seções/cartões (título + texto, ou só o título): uma por produto
        // (artigo de propaganda — seções numeradas, perguntas frequentes, "por que comprar" — não é lista de produtos)
        var artigo = ehArtigo((p.blocos || []).map(function (b) { return b.t || ''; }));
        var blocos = artigo ? [] : (p.blocos || []).filter(function (b) {
          return b.t && b.t.length <= 120 && !RE_GENERICO.test(b.t) && !RE_BLOCO_GENERICO.test(b.t) && !/[?:]$/.test(b.t) && !comuns[b.t.toLowerCase()] && !ehTituloDePropaganda(b.t);
        });
        if (artigo) fontes.artigos = (fontes.artigos || 0) + 1;
        if (nomeGenerico && blocos.length < 3) return; // "Produtos", "Nossas linhas"… só valem pela lista de linhas
        var lin = textoUtil(p, comuns, nome);
        var desc = descricaoDe(lin);
        var tab = lerTabelas(p);
        if (desc.length < 30 && !Object.keys(tab.atributos).length && !tab.variantes.length && blocos.length < 3) return; // página vazia ou só lista
        usadas[k] = 1;
        var base = { nome: nome, codigo: codigoDe(lin), categoria: categoriaDaTrilha(p.trilha, nome) || menuProduto[k] || '', descricao: desc, atributos: tab.atributos, url: p.url };
        if (blocos.length >= 3) {
          blocos.forEach(function (b) {
            add(marcado(montarProduto({ nome: nomeLimpo(b.t), codigo: codigoDe(String(b.x || '').split('\n')), categoria: nomeGenerico ? '' : nome, descricao: descricaoDe(String(b.x || '').split('\n')), url: p.url }), 'bloco'));
            fontes.blocos = (fontes.blocos || 0) + 1;
          });
        } else if (tab.variantes.length >= 2) {
          tab.variantes.forEach(function (v) { add(montarProduto(Object.assign({}, base, { nome: nome + ' — ' + v.rotulo, codigo: '' }), v.atributos)); fontes.variacoes++; });
        } else {
          add(marcado(montarProduto(base), 'linha'));
        }
        fontes.paginas_linha++;
      });
      // site de uma página só: os itens da seção "Produtos" da página inicial
      if (produtos.length < 5 && (R.secoes || []).length >= 2) {
        R.secoes.forEach(function (it) {
          var nomeIt = nomeLimpo(it.nome);
          if (!nomeIt || nomeIt.length < 2) return;
          add(montarProduto({ nome: nomeIt, codigo: codigoDe(String(it.desc || '').split('\n')), categoria: nomeLimpo(it.secao || ''), descricao: descricaoDe(String(it.desc || '').split('\n')), url: ORIGEM + '/' }));
          fontes.secoes = (fontes.secoes || 0) + 1;
        });
      }
      // cartões de produto nas listagens que não viraram página lida
      if (produtos.length < 5) {
        paginas.forEach(function (p) {
          var caminho = decodeURIComponentSeguro(chaveUrlSimples(p.url).replace(/^[^/]*/, ''));
          if (!RE_PRODUTO.test(caminho) || (p.cards || []).length < 3) return;
          var cat = nomeLimpo(p.h1 || String(p.titulo || '').split(/\s[|\-–—]\s/)[0]);
          p.cards.forEach(function (c) {
            var kc = chaveUrlSimples(c.url);
            if (usadas[kc] || RE_GENERICO.test(c.texto) || RE_BLOCO_GENERICO.test(c.texto) || c.texto.length > 120) return;
            usadas[kc] = 1;
            add(montarProduto({ nome: nomeLimpo(c.texto), categoria: RE_GENERICO.test(cat) ? '' : cat, url: c.url }));
            fontes.cartoes = (fontes.cartoes || 0) + 1;
          });
        });
      }
    }

    // 4b) páginas feitas para buscador ("Comprar …", "Fornecedor de …", "… em Campinas", "… na zona leste"): com 3 ou mais,
    // cada assunto fica uma vez só, com o nome limpo ("Papel higiênico"); marca sozinha ("Distribuidor autorizado ABB") sai
    var seoIdx = [];
    produtos.forEach(function (p, i) { if ((p._o === 'linha' || p._o === 'bloco') && ehTituloSeo(p.nome)) seoIdx.push(i); });
    if (seoIdx.length >= 3) {
      var titulosSeo = seoIdx.map(function (i) { return chaveTexto(produtos[i].nome); });
      var jaTem = {};
      produtos.forEach(function (p, i) { if (seoIdx.indexOf(i) < 0) jaTem[chaveTexto(p.nome)] = 1; });
      var porBase = {};
      produtos = produtos.filter(function (p, i) {
        if (seoIdx.indexOf(i) < 0) return true;
        var base = baseSeo(p.nome);
        var kb = chaveTexto(base);
        if (!base || kb.split(' ').length < 2 || jaTem[kb] || porBase[kb]) return false;
        porBase[kb] = 1;
        p.nome = base.charAt(0).toUpperCase() + base.slice(1);
        // descrição que é só a lista das outras páginas de propaganda não descreve nada
        var dk = chaveTexto(p.descricao || '');
        if (titulosSeo.filter(function (t) { return t && dk.indexOf(t) >= 0; }).length >= 3) delete p.descricao;
        return true;
      });
      fontes.propaganda = seoIdx.length;
    }

    // 5) sem repetidos (mesmo nome e código)
    var vistos = {};
    var codigos = {};
    var unicos = [];
    produtos.forEach(function (p) {
      delete p._o;
      var k = chaveTexto(p.nome) + '|' + chaveTexto(p.codigo);
      var kc = chaveTexto(p.codigo).replace(/ /g, '');
      if (vistos[k] || (kc.length >= 3 && codigos[kc])) return;
      vistos[k] = 1;
      if (kc.length >= 3) codigos[kc] = 1;
      unicos.push(p);
    });
    return { produtos: unicos.slice(0, 30000), fontes: fontes, precosPublicos: precosPublicos };
  }

  // título de página de erro/bloqueio nunca vira nome de empresa
  var RE_PAGINA_ERRO = /indispon[ií]vel|fora de servi[cç]o|em manuten[cç][aã]o|p[aá]gina n[aã]o encontrada|not found|\b40[34]\b|\b50[023]\b|forbidden|access denied|acesso negado|suspected activity|attention required|just a moment|checking your browser|em constru[cç][aã]o|under construction|account suspended|conta suspensa|for sale|[àa] venda|^index of /i;
  // "lojapettour.com.br" → "pettour"; "b2b.issam.com.br" → "issam"
  function nucleoDominio() {
    var partes = BASE.split('.');
    var i = 0;
    while (i < partes.length - 2 && /^(www\d?|loja|b2b|shop|store|m|marketing|site|app|portal|catalogo)$/.test(partes[i])) i++;
    return String(partes[i] || partes[0] || '').replace(/^(loja|site|grupo)(?=[a-z]{4,})/, '');
  }
  function nomeDoNucleo(n) {
    var t = String(n || '').replace(/[-_]+/g, ' ').trim();
    if (t.replace(/ /g, '').length <= 4) return t.toUpperCase();
    return t.replace(/(^|\s)([a-z0-9])/g, function (m, a, b) { return a + b.toUpperCase(); });
  }
  // o nome combina com o domínio quando os dois têm um pedaço em comum de 5+ letras (ou o domínio inteiro, se curto)
  function combinaComDominio(nome, nucleo) {
    var a = chaveTexto(nome).replace(/ /g, '');
    var b = String(nucleo || '').replace(/[^a-z0-9]/g, '');
    if (!a || !b) return false;
    var min = Math.min(5, b.length);
    for (var i = 0; i + min <= b.length; i++) if (a.indexOf(b.slice(i, i + min)) >= 0) return true;
    return false;
  }
  function fornecedorDe(R) {
    var e = R.empresa || {};
    var org = (e.orgs || []).filter(function (o) { return o && (o.name || o.legalName); })[0] || {};
    var textos = [e.rodape || ''].concat((e.textos || []).map(function (t) { return t.texto; })).join('\n');
    var f = {};
    // nome curto da empresa (nunca uma frase do título nem página de erro), de preferência o que combina com o domínio
    var semDobro = function (t) { return limpo(t).replace(/^(.{3,}?)\s*\1$/i, '$1').replace(/[\s\-–—|:•·,]+$/, '').trim(); };
    var curtoNome = function (t) { t = semDobro(t); return t && t.length >= 2 && t.length <= 45 && !RE_GENERICO.test(t) && !RE_PAGINA_ERRO.test(t) && !/\s(é|e|de|da|do|com|para|em|há|desde)\s.*\s(é|de|da|do|com|para|em)\s/i.test(t) && !/[.!?]$/.test(t) ? t : ''; };
    var titulo = String(e.titulo || '').split(/\s+[|\-–—:•·]\s+|\s*[|–—]\s*/).map(limpo).filter(function (t) { return t.length >= 2 && t.length <= 80 && !RE_GENERICO.test(t); });
    var nucleo = nucleoDominio();
    var copy = /(?:©|&copy;|copyright)\s*(?:\d{4}\s*(?:[-–]\s*\d{4})?\s*)?(?:por\s+)?([A-ZÀ-Ú0-9][^|\n.,;©]{2,45})/i.exec(e.rodape || '');
    var orgs = (e.orgs || []).filter(function (o) { return o && !/person/i.test(String(o['@type'] || '')); });
    var candidatos = [e.meta && e.meta['og:site_name']].concat(titulo, orgs.map(function (o) { return textoLd(o.name); }), orgs.map(function (o) { return textoLd(o.legalName); }), [copy ? copy[1] : ''])
      .map(curtoNome).filter(Boolean);
    var doDominio = nomeDoNucleo(nucleo);
    f.nome = candidatos.filter(function (t) { return combinaComDominio(t, nucleo); })[0] || doDominio;
    // "Luckspuma - Institucional", "Home - Marca": o nome é só a marca
    f.nome = f.nome.replace(/^(home|in[ií]cio|p[aá]gina inicial)\s*[-–—|:]\s*/i, '')
      .replace(/\s*[-–—|:]\s*(site\s+)?(institucional|oficial|home|in[ií]cio|p[aá]gina inicial|loja (virtual|online|oficial))\s*$/i, '').trim() || doDominio;
    if (f.nome.length > 80) f.nome = f.nome.slice(0, 80);
    var cnpj = textoLd(org.taxID || org.vatID);
    if (!cnpjOk(cnpj)) {
      cnpj = '';
      var achados = textos.match(/\b\d{2}[.\s]?\d{3}[.\s]?\d{3}\s?\/?\s?\d{4}[-\s]?\d{2}\b/g) || [];
      for (var i = 0; i < achados.length; i++) if (cnpjOk(achados[i])) { cnpj = achados[i]; break; }
    }
    if (cnpj) f.cnpj = cnpj;
    var tels = (e.tel || []).concat(textoLd(org.telephone) ? [textoLd(org.telephone)] : []);
    var fixo = tels.filter(function (t) { var d = t.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, ''); return d.length === 10 || /^0800/.test(d); })[0];
    f.telefone = fixo || tels[0] || '';
    var was = (e.whatsapp || []).map(function (n) { return n.replace(/^55(?=\d{10,11}$)/, ''); });
    f.whatsapp = was[0] || '';
    var mails = (e.email || []).concat((textos.match(/[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)+/gi) || []).map(function (x) { return x.toLowerCase(); }))
      .filter(function (m) { return !/\.(png|jpe?g|gif|webp|svg)$/i.test(m) && !/sentry|wixpress|example|seudominio|email\.com$|dominio\.com/i.test(m); });
    f.email = mails.filter(function (m) { return /^(vendas|comercial|contato|atendimento|sac|orcamento)/.test(m); })[0] || mails[0] || textoLd(org.email) || '';
    var end = org.address;
    if (end && typeof end === 'object') end = [end.streetAddress, end.addressLocality, end.addressRegion, end.postalCode].map(textoLd).filter(Boolean).join(', ');
    if (!end) { var mc = /[^\n]{0,140}\b\d{5}-?\d{3}\b[^\n]{0,40}/.exec(textos); end = mc ? limpo(mc[0]) : ''; }
    if (end) f.endereco = String(end).slice(0, 300);
    var desc = String((e.meta && (e.meta['og:description'] || e.meta.description)) || textoLd(org.description) || '').replace(/<\/?[a-z][a-z0-9]*(?:\s[^<>]*)?\/?>/gi, ' ').replace(/&nbsp;/gi, ' ');
    desc = desc.replace(/^\s*(home|in[ií]cio|p[aá]gina inicial)\s*[-–—|:.]\s*/i, '').replace(/^\s*\(?\d{2}\)?\s?\d{4,5}[-\s]?\d{4}\s+/, '');
    // aviso de formulário ("Campos com (*) são de preenchimento obrigatório") e menu copiado ("Home Empresa Nossa História … Contato") não descrevem a empresa
    if (/campos? com \(?\*\)?|preenchimento obrigat[oó]rio|todos os campos s[aã]o/i.test(desc)) desc = '';
    if (/\b(home|in[ií]cio)\b[^.]{0,60}\b(empresa|sobre|quem somos|nossa hist[oó]ria)\b[^.]{0,80}\b(produtos|contato|servi[cç]os|trajet[oó]ria|diretrizes)\b/i.test(desc)) desc = '';
    if (/(\b[\wÀ-ú]+(?:\s+[\wÀ-ú]+)?)(?:\s+\1){2,}/i.test(desc)) desc = '';
    // descrição do site: fora textos de rodapé e propaganda injetada (site invadido costuma ter texto de cassino/apostas)
    if (desc && !/desenvolvid[oa] por|todos os direitos|powered by|copyright|©|plataforma|loja virtual criada|site criado/i.test(desc) &&
      !/gir[iı]ş|bahis|casino|cassino|apostas?|\bbet\b|slot|escort|viagra|porn|loan|crypto|hakk[iı]nda|ü|ş|ğ|ı/i.test(desc) && desc.length >= 20) f.especialidade = limpo(desc).slice(0, 300);
    f.site = ORIGEM;
    Object.keys(f).forEach(function (k) { if (!f[k]) delete f[k]; });
    return f;
  }

  function relatorioDe(R, org) {
    var st = R.estatisticas || {};
    var partes = ['Lido do site em ' + new Date(R.data).toLocaleDateString('pt-BR') + ': ' + (st.paginas_lidas || 0).toLocaleString('pt-BR') + ' páginas'];
    if (org.fontes.loja) partes.push(org.fontes.loja.toLocaleString('pt-BR') + ' itens da loja virtual');
    partes.push(org.produtos.length.toLocaleString('pt-BR') + ' produtos');
    var r = partes.join(', ') + '.';
    if (!st.completo && st.na_fila) r += ' Faltaram ' + st.na_fila.toLocaleString('pt-BR') + ' páginas (site grande).';
    if ((R.plataforma || []).indexOf('montado-por-javascript') >= 0) r += ' Site montado por JavaScript.';
    return r.slice(0, 280);
  }

  // ─── envio direto para a conta (chave temporária de envio; o login da conta não passa por aqui) ───
  async function enviar(R, cfg) {
    X.fase = 'organizando';
    var org = organizar(R);
    var forn = fornecedorDe(R);
    var relatorio = relatorioDe(R, org);
    X.organizado = { produtos: org.produtos.length, fontes: org.fontes, fornecedor: forn.nome };
    var api = String(cfg.api || 'https://licitafacil-one.vercel.app').replace(/\/$/, '');
    // releitura vazia (site bloqueado, fora do ar ou "atividade suspeita"): não troca nada na conta
    if (!org.produtos.length && cfg.substituir) {
      X.envio = { erro: 'a leitura não achou produtos (site bloqueado ou fora do ar?); nada foi trocado na sua conta.', code: 'VAZIA', parte: 0, total: 0 };
      X.fase = 'nada enviado';
      return X.envio;
    }
    var tam = cfg.porParte || 1200;
    var partes = [];
    for (var i = 0; i < org.produtos.length; i += tam) partes.push(org.produtos.slice(i, i + tam));
    if (!partes.length) partes.push([]);
    var catalogoId = null;
    var resumo = null;
    X.fase = 'enviando';
    for (var n = 0; n < partes.length; n++) {
      var corpo = { dominio: BASE, www: /^www\./.test(HOST), parte: n + 1, total: partes.length, catalogo_id: catalogoId, produtos: partes[n],
        substituir: !!cfg.substituir, paginas: (R.estatisticas || {}).paginas_lidas || 0 };
      if (n === 0) {
        // vendedores e etiquetas que o dono já tinha para este fornecedor (lista dele) entram junto
        if (Array.isArray(cfg.contatos) && cfg.contatos.length) forn.contatos = cfg.contatos;
        corpo.fornecedor = forn;
        corpo.relatorio = relatorio;
        if (Array.isArray(cfg.etiquetas)) corpo.etiquetas = cfg.etiquetas;
        // releitura: corrige nome e descrição (o servidor só aplica em fornecedor criado pela leitura completa)
        if (cfg.corrigir) corpo.corrigir = { nome: forn.nome, especialidade: forn.especialidade || '' };
      }
      var r = null;
      for (var t = 0; t < 4; t++) {
        r = await pedir(api + '/api/coleta/enviar', { method: 'POST', json: true, tempo: 120000,
          headers: { 'Content-Type': 'application/json', 'X-Coleta': cfg.token }, body: jsonSeguro(corpo) });
        if (r.ok || (r.status >= 400 && r.status < 500 && r.status !== 429)) break;
        await dormir(5000 * (t + 1));
      }
      if (!r || !r.ok) {
        X.envio = { erro: (r && r.json && r.json.error) || ('falhou (' + (r && r.status) + ')'), code: r && r.json && r.json.code, parte: n + 1, total: partes.length };
        X.fase = 'erro no envio';
        return X.envio;
      }
      if (n === 0) resumo = r.json;
      if (!catalogoId && r.json.catalogo_id) catalogoId = r.json.catalogo_id; // 1ª parte toda repetida: o catálogo nasce numa parte seguinte
      X.enviadas = n + 1;
    }
    X.envio = { ok: true, fornecedor_id: resumo.fornecedor_id, fornecedor_criado: resumo.fornecedor_criado, catalogo_id: catalogoId,
      produtos: org.produtos.length, partes: partes.length, nome: forn.nome, motivo: resumo.motivo || '' };
    X.fase = 'enviado';
    // nada fica guardado no computador depois do envio
    try { indexedDB.deleteDatabase('lf-extrator'); } catch (e) { /* ok */ }
    X.resultado = null;
    return X.envio;
  }
  X.organizar = function () { return X.resultado ? organizar(X.resultado) : null; };
  X.fornecedor = function () { return X.resultado ? fornecedorDe(X.resultado) : null; };
  X.enviar = function (cfg) { return X.resultado ? enviar(X.resultado, cfg || CFG.enviar || {}) : Promise.resolve('sem resultado'); };

  // ─── fim: arquivo ────────────────────────────────────────────────────────
  function nomeArquivo() { return 'extr_' + BASE.replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '') + '.json'; }
  function baixar() {
    var res = X.resultado;
    if (!res) return 'ainda lendo';
    var blob = new Blob([jsonSeguro(res)], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = nomeArquivo();
    a.style.display = 'none';
    (document.body || document.documentElement).appendChild(a);
    a.click();
    dormir(120000).then(function () { URL.revokeObjectURL(a.href); a.remove(); });
    X.baixado = a.download;
    return a.download + ' (' + Math.round(blob.size / 1024) + ' KB)';
  }
  X.baixar = baixar;
  function abrirBanco() {
    return new Promise(function (ok, erro) {
      var r = indexedDB.open('lf-extrator', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('dados'); };
      r.onsuccess = function () { ok(r.result); };
      r.onerror = function () { erro(r.error); };
    });
  }
  function guardar(res) {
    return abrirBanco().then(function (db) {
      return new Promise(function (ok) {
        var tx = db.transaction('dados', 'readwrite');
        tx.objectStore('dados').put(jsonSeguro(res), 'resultado');
        tx.oncomplete = function () { ok(true); };
        tx.onerror = function () { ok(false); };
      });
    }).catch(function () { return false; });
  }
  function recuperar() {
    return abrirBanco().then(function (db) {
      return new Promise(function (ok) {
        var g = db.transaction('dados').objectStore('dados').get('resultado');
        g.onsuccess = function () { ok(g.result ? JSON.parse(g.result) : null); };
        g.onerror = function () { ok(null); };
      });
    }).catch(function () { return null; });
  }
  X.recuperar = function () { return recuperar().then(function (r) { if (r) { X.resultado = r; X.rodando = false; X.fase = 'recuperado'; return baixar(); } return 'nada guardado'; }); };
  X.estado = function () {
    return [BASE, X.fase, 'lidas ' + X.lidas, 'fila ' + X.naFila, 'api ' + X.produtosApi, 'produto(pág) ' + X.paginasProduto, 'falhas ' + X.falhas + (X.limitado ? ' (429: ' + X.limitado + ')' : ''),
      Math.round(agora() / 1000) + 's', X.envio ? (X.envio.ok ? 'ENVIADO ' + X.envio.produtos + ' produtos (forn ' + X.envio.fornecedor_id + (X.envio.fornecedor_criado ? ' novo' : ' existente') + ')' : 'ERRO ' + X.envio.erro + ' ' + (X.envio.code || '')) :
        (X.baixado ? 'baixado ' + X.baixado : (X.rodando ? 'rodando' : 'pronto'))].join(' · ');
  };

  // ─── painel de andamento (quando aberto pelo botão "Ler site inteiro" do LicitaFácil) ───
  function painel() {
    if (!CFG.painel || !document.body) return;
    var caixa = document.createElement('div');
    caixa.setAttribute('role', 'status');
    caixa.setAttribute('aria-live', 'polite');
    caixa.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:340px;padding:14px 16px;border-radius:12px;' +
      'background:#0f172a;color:#f8fafc;font:15px/1.45 system-ui,Segoe UI,Arial,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.35);border:2px solid #22d3ee';
    document.body.appendChild(caixa);
    function esc(t) { return String(t == null ? '' : t).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
    function atualizar() {
      var txt;
      if (X.envio && X.envio.ok) txt = '<b>Pronto!</b> ' + X.envio.produtos.toLocaleString('pt-BR') + ' produtos de <b>' + esc(X.envio.nome || BASE) + '</b> foram para a sua conta no LicitaFácil. Pode fechar esta aba.';
      else if (X.envio && X.envio.erro) txt = '<b>Não deu para enviar:</b> ' + esc(X.envio.erro) + (X.envio.code === 'TOKEN' ? ' Gere outro botão em Configurações.' : '');
      else if (X.fase === 'enviando' || X.fase === 'organizando') txt = '<b>LicitaFácil:</b> organizando e enviando os produtos… ' + (X.enviadas ? '(' + X.enviadas + ' parte' + (X.enviadas > 1 ? 's' : '') + ')' : '');
      else txt = '<b>LicitaFácil:</b> lendo o site inteiro… ' + X.lidas.toLocaleString('pt-BR') + ' páginas · ' + (X.produtosApi + X.paginasProduto).toLocaleString('pt-BR') +
        ' produtos achados.<br><span style="color:#a5f3fc">Deixe esta aba aberta.</span>';
      caixa.innerHTML = txt;
      if (!(X.envio && (X.envio.ok || X.envio.erro))) dormir(1000).then(atualizar);
    }
    atualizar();
  }

  // ─── execução ────────────────────────────────────────────────────────────
  (async function () {
    painel();
    if (CFG.restaurar) {
      var antigo = await recuperar();
      if (antigo) {
        X.resultado = antigo;
        X.fase = 'recuperado';
        if (CFG.enviar && CFG.enviar.token) { try { await enviar(antigo, CFG.enviar); } catch (e) { log('envio: ' + e.message); X.fase = 'erro no envio'; } }
        else if (CFG.baixar) baixar();
        X.rodando = false;
        return;
      }
      X.fase = 'nada guardado: lendo de novo';
    }
    try {
      // 0) robots.txt antes de tudo: nenhum endereço que o site pede para não ler entra na fila
      var rob = await pedir(ORIGEM + '/robots.txt', { tempo: 15000 });
      if (rob.ok && rob.texto && !/<html/i.test(rob.texto.slice(0, 500))) lerRobots(rob.texto);
      // 0b) o site leva os links para o outro endereço (www ↔ sem www): daqui o navegador bloqueia a leitura de lá
      var gemeo = /^www\./i.test(location.hostname) ? location.hostname.slice(4) : 'www.' + location.hostname;
      var nAqui = 0, nGemeo = 0;
      AP.forEach.call(document.querySelectorAll('a[href]'), function (a) {
        try { var h = new URL(a.href, location.href).hostname; if (h === location.hostname) nAqui++; else if (h === gemeo) nGemeo++; } catch (e) { /* ignora */ }
      });
      if (nGemeo >= 10 && nGemeo > nAqui * 2) {
        var gemeoHost = gemeo + (location.port ? ':' + location.port : '');
        var teste = await pedir(location.protocol + '//' + gemeoHost + '/', { tempo: 10000 }).catch(function () { return { ok: false }; });
        if (!teste.ok) {
          X.envio = { erro: 'os links deste site levam para ' + gemeo + '. Abra ' + location.protocol + '//' + gemeoHost + location.pathname + ' e clique em "Ler site inteiro" de novo; nada foi enviado.', code: 'OUTRO_ENDERECO', parte: 0, total: 0 };
          X.fase = 'nada enviado';
          X.rodando = false;
          return;
        }
      }
      // 1) a página que já está aberta (montada pelo navegador): menus, contatos, links
      R.empresa.titulo = document.title;
      R.empresa.meta = metas(document);
      menusDe(document);
      var k0 = normalizar(location.href);
      if (k0) { vistas[chave(k0)] = 1; lidasPorChave[chave(k0)] = 1; }
      var raiz = normalizar('/', ORIGEM);
      (CFG.sementes || []).forEach(function (u) { enfileirar(u, location.href, 0, { semente: true }); });
      if (raiz && location.pathname.replace(/\/+$/, '') !== '') enfileirar(raiz.href, location.href, 0, { semente: true });
      else if (raiz) vistas[chave(raiz)] = 1;
      lerPagina(document, location.href, '', false);
      R.secoes = secoesProduto(document);
      // a página inicial também como o servidor entrega (para saber se o site depende de JavaScript)
      var bruto = await pedir(ORIGEM + '/', { tempo: 30000 });
      if (bruto.ok && bruto.texto) {
        var dBruto = new DOMParser().parseFromString(bruto.texto, 'text/html');
        homeHtmlTexto = textoDe(dBruto.body || dBruto.documentElement).length;
        linksDe(dBruto, bruto.url || ORIGEM + '/').forEach(function (l) { enfileirar(l.u.href, ORIGEM + '/', prioridadeLink(l.u.href, l.texto, l.deMenu), { texto: l.texto }); });
        var g = dBruto.querySelector('meta[name="generator"]');
        if (g) R.plataforma.push('gerador: ' + curto(g.getAttribute('content'), 80));
      }
      var vivoTexto = textoDe(document.body).length;
      var ehSpa = vivoTexto > 400 && homeHtmlTexto < Math.min(300, vivoTexto * 0.15);
      if (ehSpa) R.plataforma.push('montado-por-javascript');
      // plataforma pelos arquivos que a página carrega (não pelo texto, que pode citar qualquer coisa)
      var fontes = AP.map.call(document.querySelectorAll('script[src],link[href]'), function (el) { return el.getAttribute('src') || el.getAttribute('href') || ''; }).join(' ');
      if (window.LOJA_ID || /awsli\.com\.br|lojaintegrada/i.test(fontes)) R.plataforma.push('loja-integrada');
      if ((window.LS && window.LS.store) || /nuvemshop|tiendanube|d26lpennugtm8s/i.test(fontes)) R.plataforma.push('nuvemshop');
      if (/tcdn\.com\.br|traycorp|tray\.com\.br/i.test(fontes)) R.plataforma.push('tray');
      if (window.wixBiSession || /parastorage\.com|wixstatic/i.test(fontes)) R.plataforma.push('wix');
      if (/vtexassets|vteximg|vtex\.com/i.test(fontes)) R.plataforma.push('vtex-arquivos');
      if (/cdn\.shopify/i.test(fontes)) R.plataforma.push('shopify-arquivos');
      if (/\/wp-content\//i.test(fontes)) R.plataforma.push('wp-arquivos');

      // 2) lojas com interface pública (catálogo completo sem abrir página por página)
      var temApi = false;
      try { temApi = await woo(); } catch (e) { log('woo: ' + e.message); }
      if (!temApi) { try { temApi = await shopify(); } catch (e) { log('shopify: ' + e.message); } }
      if (!temApi) { try { temApi = await vtex(); } catch (e) { log('vtex: ' + e.message); } }
      var temWp = false;
      try { temWp = await wordpress(!temApi); } catch (e) { log('wp: ' + e.message); }

      // 3) sitemaps + páginas (menus, categorias, produtos, contato)
      var nSitemap = 0;
      try { nSitemap = await sitemaps(); } catch (e) { log('sitemap: ' + e.message); }
      R.estatisticas.urls_sitemap = nSitemap;
      // com a loja inteira lida pela interface, as páginas servem só para empresa, menus e o que faltar
      var limite = temApi ? Math.min(CFG.maxPaginas, 400) : CFG.maxPaginas;
      if (ehSpa && CFG.spa) {
        await rastrear(Math.min(limite, 60));
        var lidasDireto = R.paginas.slice(1).filter(function (p) { return !p.spa; });
        var media = lidasDireto.length ? soma(lidasDireto, function (p) { return p.texto.length; }) / lidasDireto.length : 0;
        if (X.paginasProduto >= 3 || media > 600) await rastrear(limite); // o HTML direto tem conteúdo: segue normal
        else await rastrearSpa(Math.min(limite, 160));
      } else {
        await rastrear(limite);
      }
      R.estatisticas = Object.assign(R.estatisticas, {
        paginas_lidas: X.lidas, paginas_guardadas: R.paginas.length, paginas_produto: X.paginasProduto, falhas: X.falhas,
        na_fila: X.naFila, produtos_api: X.produtosApi, tempo_ms: agora(), tempo_esgotado: tempoAcabou(), limite_paginas: limite,
        wp_itens: soma(R.api.wp, function (g2) { return g2.itens.length; }), home_html_texto: homeHtmlTexto, home_vivo_texto: vivoTexto,
        completo: !tempoAcabou() && X.naFila === 0
      });
      X.fase = 'pronto';
    } catch (e) {
      log('erro geral: ' + (e && e.stack || e));
      X.fase = 'erro';
    }
    X.resultado = R;
    X.guardado = await guardar(R);
    if (CFG.enviar && CFG.enviar.token) { try { await enviar(R, CFG.enviar); } catch (e) { log('envio: ' + e.message); X.fase = 'erro no envio'; } }
    else if (CFG.baixar) { try { baixar(); } catch (e) { log('baixar: ' + e.message); } }
    X.rodando = false;
  })();
})();
