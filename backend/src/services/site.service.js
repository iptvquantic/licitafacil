// src/services/site.service.js — lê o site de um fornecedor (início, produtos e contato) e devolve o texto de cada página
// para a IA gratuita organizar em produtos, mais os dados da empresa achados no próprio site (nome, CNPJ, telefones, e-mail).
// Segurança: só http/https públicos (bloqueia endereços internos, inclusive depois de redirecionamentos), tamanho e tempo limitados.
'use strict';
const dnsNativo = require('dns');
const dns = dnsNativo.promises;
const net = require('net');
const http = require('http');
const https = require('https');
const zlib = require('zlib');
const extrator = require('./extrator.service');

function inteiro(v, padrao, min, max) {
  const n = parseInt(v, 10);
  return Math.min(max, Math.max(min, isNaN(n) ? padrao : n));
}
const MAX_PAGINAS = inteiro(process.env.SITE_MAX_PAGINAS, 12, 1, 30);
const MAX_BYTES = 3 * 1024 * 1024;
const TEMPO_PAGINA = inteiro(process.env.SITE_TEMPO_MS, 15000, 1000, 60000);
const TEMPO_TOTAL = inteiro(process.env.SITE_TEMPO_TOTAL_MS, 70000, 5000, 240000);
const MAX_TEXTO_PAGINA = 15000;
const MAX_TEXTO_TOTAL = 90000;
const PARALELO = 4;
// Leitor externo gratuito (Jina Reader) para sites que só mostram o conteúdo com JavaScript ou recusam robôs.
// Recebe só o endereço público do site. Desligar: SITE_LEITOR_EXTERNO=0
const LEITOR_EXTERNO = process.env.SITE_LEITOR_EXTERNO === '0' ? '' : (process.env.SITE_LEITOR_EXTERNO_URL || 'https://r.jina.ai/');
// Só nos testes automáticos (NODE_ENV=test): permite ler um site falso no próprio computador
const PERMITIR_LOCAL = process.env.SITE_PERMITIR_LOCAL === '1' && process.env.NODE_ENV === 'test';
const AGENTE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 LicitaFacil/3.7';

class ErroSite extends Error {
  constructor(msg, code, status) { super(msg); this.code = code || 'SITE'; this.status = status || 422; this.amigavel = true; }
}

// ─── Endereço e segurança ────────────────────────────────────────────────────
function normalizarUrl(entrada) {
  let s = String(entrada == null ? '' : entrada).trim();
  if (s.length > 520) throw new ErroSite('Endereço longo demais.', 'URL', 400); // antes de qualquer conta com o texto
  s = s.replace(/^[<("'\s]+|[>)"'\s]+$/g, '');
  if (!s) throw new ErroSite('Cole o endereço do site do fornecedor.', 'URL', 400);
  if (s.length > 500) throw new ErroSite('Endereço longo demais.', 'URL', 400);
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'https://' + s.replace(/^\/+/, '');
  let u;
  try { u = new URL(s); } catch (e) { throw new ErroSite('Endereço inválido. Exemplo: www.fornecedor.com.br', 'URL', 400); }
  if (!/^https?:$/.test(u.protocol)) throw new ErroSite('O endereço precisa ser de um site (http ou https).', 'URL', 400);
  if (!u.hostname || (u.hostname.indexOf('.') < 0 && !PERMITIR_LOCAL)) throw new ErroSite('Endereço inválido. Exemplo: www.fornecedor.com.br', 'URL', 400);
  u.hash = '';
  return u;
}

function ipv4DeMapeado(s) { // ::ffff:7f00:1 → 127.0.0.1
  const m = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(s);
  if (!m) return null;
  const a = parseInt(m[1], 16);
  const b = parseInt(m[2], 16);
  return [a >> 8, a & 255, b >> 8, b & 255].join('.');
}
function ipBloqueado(ip) {
  const s = String(ip || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIPv4(s)) {
    const p = s.split('.').map(Number);
    return p[0] === 0 || p[0] === 10 || p[0] === 127 || p[0] >= 224 ||
      (p[0] === 100 && p[1] >= 64 && p[1] <= 127) || (p[0] === 169 && p[1] === 254) ||
      (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168) ||
      (p[0] === 192 && p[1] === 0 && (p[2] === 0 || p[2] === 2)) || (p[0] === 198 && (p[1] === 18 || p[1] === 19)) ||
      (p[0] === 198 && p[1] === 51 && p[2] === 100) || (p[0] === 203 && p[1] === 0 && p[2] === 113);
  }
  if (net.isIPv6(s)) {
    if (s === '::' || s === '::1') return true;
    if (s.indexOf('::ffff:') === 0) {
      const v4 = net.isIPv4(s.slice(7)) ? s.slice(7) : ipv4DeMapeado(s);
      return v4 ? ipBloqueado(v4) : true;
    }
    return /^(fc|fd|fe[89ab]|ff|64:ff9b|2001:db8|2002:|100::)/.test(s);
  }
  return true;
}
function bloqueado() { return new ErroSite('Esse endereço não pode ser lido (rede interna).', 'URL', 400); }

async function validarDestino(u) {
  if (!/^https?:$/.test(u.protocol)) throw new ErroSite('O endereço precisa ser de um site (http ou https).', 'URL', 400);
  if (u.username || u.password) throw new ErroSite('Endereço com usuário e senha não é aceito.', 'URL', 400);
  if (PERMITIR_LOCAL) return;
  if (u.port && ['80', '443', '8080', '8443'].indexOf(u.port) < 0) throw new ErroSite('Esse endereço usa uma porta que não pode ser lida.', 'URL', 400);
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (/(^|\.)(localhost|local|localdomain|internal|intranet|lan|home|corp|arpa)$/.test(host)) throw bloqueado();
  if (net.isIP(host)) { if (ipBloqueado(host)) throw bloqueado(); return; }
  let enderecos;
  try { enderecos = await dns.lookup(host, { all: true, verbatim: true }); } catch (e) {
    throw new ErroSite('Não achei o site ' + host + '. Confira o endereço.', 'SITE_INACESSIVEL', 422);
  }
  if (!enderecos.length || enderecos.some(function (e) { return ipBloqueado(e.address); })) throw bloqueado();
}

// ─── Download ────────────────────────────────────────────────────────────────
// Confere o IP na hora de conectar: impede o "DNS rebinding" (o nome responde um IP público na conferência
// e um IP interno na conexão). Vale para cada redirecionamento, porque cada salto abre uma conexão nova.
function lookupSeguro(hostname, opcoes, cb) {
  if (typeof opcoes === 'function') { cb = opcoes; opcoes = {}; }
  dnsNativo.lookup(hostname, opcoes, function (err, endereco, familia) {
    if (err) return cb(err);
    if (!PERMITIR_LOCAL) {
      const lista = Array.isArray(endereco) ? endereco : [{ address: endereco }];
      if (!lista.length || lista.some(function (e) { return ipBloqueado(e.address); })) {
        const erro = new Error('endereço interno bloqueado');
        erro.code = 'EBLOQUEADO';
        return cb(erro);
      }
    }
    cb(null, endereco, familia);
  });
}
const ERROS_CERTIFICADO = /^(CERT_|UNABLE_TO_|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|ERR_TLS_CERT_ALTNAME_INVALID|ERR_SSL_)/;

// GET simples (sem cookies e sem enviar dados): devolve status, cabeçalhos e até MAX_BYTES do corpo já descompactado
function requisitar(u, ms, inseguro) {
  return new Promise(function (resolve, reject) {
    const modulo = u.protocol === 'http:' ? http : https;
    let acabou = false;
    let req = null;
    function fim(fn, v) { if (acabou) return; acabou = true; clearTimeout(timer); fn(v); }
    const timer = setTimeout(function () {
      const e = new Error('tempo esgotado');
      e.name = 'AbortError';
      fim(reject, e);
      if (req) req.destroy();
    }, ms);
    req = modulo.request(u, {
      method: 'GET', agent: false, lookup: lookupSeguro, rejectUnauthorized: !inseguro,
      headers: { 'User-Agent': AGENTE, Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.5', 'Accept-Encoding': 'gzip, deflate, br' }
    }, function (res) {
      const cab = res.headers;
      const status = res.statusCode || 0;
      const tipo = String(cab['content-type'] || '').toLowerCase();
      if (status < 200 || status >= 300 || (tipo && !/html|xml|text\/plain/.test(tipo))) {
        res.resume();
        return fim(resolve, { status: status, headers: cab, corpo: Buffer.alloc(0) });
      }
      const cod = String(cab['content-encoding'] || '').toLowerCase().trim();
      let fluxo = res;
      if (cod === 'gzip' || cod === 'x-gzip') fluxo = res.pipe(zlib.createGunzip());
      else if (cod === 'deflate') fluxo = res.pipe(zlib.createInflate());
      else if (cod === 'br') fluxo = res.pipe(zlib.createBrotliDecompress());
      const partes = [];
      let total = 0;
      function entregar() { fim(resolve, { status: status, headers: cab, corpo: Buffer.concat(partes).subarray(0, MAX_BYTES) }); }
      fluxo.on('data', function (c) {
        partes.push(c);
        total += c.length;
        if (total >= MAX_BYTES) { entregar(); req.destroy(); } // limite de tamanho (vale também para arquivo compactado "bomba")
      });
      fluxo.on('end', entregar);
      fluxo.on('error', function (e) { if (total) entregar(); else fim(reject, e); });
      res.on('error', function (e) { if (total) entregar(); else fim(reject, e); });
    });
    req.on('error', function (e) { fim(reject, e); });
    req.end();
  });
}

async function lerCorpo(r, max) {
  if (!r.body) return Buffer.alloc(0);
  const leitor = r.body.getReader();
  const partes = [];
  let total = 0;
  for (;;) {
    const lido = await leitor.read();
    if (lido.done) break;
    partes.push(Buffer.from(lido.value));
    total += lido.value.length;
    if (total >= max) { try { await leitor.cancel(); } catch (e) { /* ignora */ } break; }
  }
  return Buffer.concat(partes).subarray(0, max);
}
function decodificar(buf, tipo) {
  let cs = (/charset\s*=\s*["']?([\w-]+)/i.exec(tipo || '') || [])[1];
  if (!cs) {
    const m = /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(buf.subarray(0, 4096).toString('latin1'));
    if (m) cs = m[1];
  }
  cs = String(cs || 'utf-8').toLowerCase();
  if (cs === 'iso-8859-1' || cs === 'latin1' || cs === 'us-ascii' || cs === 'ascii') cs = 'windows-1252';
  try { return new TextDecoder(cs).decode(buf); } catch (e) { return new TextDecoder('utf-8').decode(buf); }
}
function descartar(r) { try { if (r && r.body) r.body.cancel(); } catch (e) { /* ignora */ } }

// Baixa uma página seguindo redirecionamentos (cada salto é conferido de novo). Nunca lança por falha do site:
// devolve { url, erro } para quem chamou decidir (a página inicial que falha vira mensagem para a pessoa).
// Certificado vencido ou incompleto é comum em sites pequenos: lê assim mesmo (só leitura, nada é enviado) e avisa.
async function baixar(urlInicial, prazoFinal) {
  let u = urlInicial;
  let semCertificado = false;
  for (let salto = 0; salto < 6; salto++) {
    await validarDestino(u);
    const restante = prazoFinal - Date.now();
    if (restante < 1500) return { url: u, erro: 'tempo esgotado' };
    try {
      let r;
      try {
        r = await requisitar(u, Math.min(TEMPO_PAGINA, restante), semCertificado);
      } catch (err) {
        if (semCertificado || !err || !ERROS_CERTIFICADO.test(String(err.code || ''))) throw err;
        semCertificado = true;
        r = await requisitar(u, Math.min(TEMPO_PAGINA, Math.max(1500, prazoFinal - Date.now())), true);
      }
      const destino = r.headers.location;
      if (r.status >= 300 && r.status < 400 && destino) {
        try { u = new URL(destino, u); } catch (e) { return { url: u, erro: 'redirecionamento inválido' }; }
        u.hash = '';
        continue;
      }
      const tipo = String(r.headers['content-type'] || '').toLowerCase();
      if (r.status < 200 || r.status >= 300) return { url: u, status: r.status, erro: 'o site respondeu ' + r.status };
      if (tipo && !/html|xml|text\/plain/.test(tipo)) return { url: u, status: r.status, tipo: tipo, html: '', semCertificado: semCertificado };
      return { url: u, status: r.status, tipo: tipo, html: decodificar(r.corpo, tipo), semCertificado: semCertificado };
    } catch (err) {
      if (err && err.amigavel) throw err;
      if (err && err.code === 'EBLOQUEADO') throw bloqueado();
      if (err && (err.code === 'ENOTFOUND' || err.code === 'EAI_AGAIN')) return { url: u, erro: 'site não encontrado' };
      return { url: u, erro: err && err.name === 'AbortError' ? 'tempo esgotado' : 'sem resposta' };
    }
  }
  return { url: u, erro: 'redirecionamentos demais' };
}

// ─── HTML → texto ────────────────────────────────────────────────────────────
const ENTIDADES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ', ndash: '–', mdash: '—',
  hellip: '…', copy: '©', reg: '®', trade: '™', deg: '°', ordm: 'º', ordf: 'ª', sup1: '¹', sup2: '²', sup3: '³', middot: '·', bull: '•',
  times: '×', divide: '÷', laquo: '«', raquo: '»', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', sbquo: '‚', bdquo: '„', euro: '€',
  frac12: '½', frac14: '¼', frac34: '¾', plusmn: '±', micro: 'µ', Oslash: 'Ø', oslash: 'ø', szlig: 'ß', iexcl: '¡', iquest: '¿',
  para: '¶', sect: '§', cent: '¢', pound: '£', yen: '¥', Omega: 'Ω', ohm: 'Ω', le: '≤', ge: '≥', ne: '≠', asymp: '≈', minus: '−', prime: '′', Prime: '″' };
const MARCAS = { acute: '\u0301', grave: '\u0300', circ: '\u0302', tilde: '\u0303', uml: '\u0308', cedil: '\u0327', ring: '\u030a' };
function decodificarEntidades(s) {
  return String(s || '').replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z][a-z0-9]{1,8});/gi, function (m, e) {
    if (e.charAt(0) === '#') {
      const n = e.charAt(1).toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n < 0x110000 && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : ' ';
    }
    if (ENTIDADES[e] != null) return ENTIDADES[e];
    const marca = MARCAS[e.slice(1)];
    if (marca && /^[a-z]$/i.test(e.charAt(0))) return (e.charAt(0) + marca).normalize('NFC');
    return m;
  });
}
function atributo(tag, nome) {
  const m = new RegExp('(?:^|\\s)' + nome + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i').exec(tag || '');
  return m ? (m[1] != null ? m[1] : (m[2] != null ? m[2] : m[3])) : '';
}
function limparLinha(l) {
  return String(l || '').replace(/[\t \u00a0\u200b\u200c\u200d\ufeff]+/g, ' ')
    .replace(/(\s*\|\s*)+/g, ' | ').replace(/^\s*\|\s*|\s*\|\s*$/g, '').replace(/^[•·\-\s]+$/, '').trim();
}
function linhaUtil(l) {
  return l.length >= 2 && /[a-z0-9à-ú]/i.test(l) && !/\bcookies?\b/i.test(l);
}

// Lê o HTML: título, descrição, nome do site, dados estruturados (JSON-LD), links e o texto visível em linhas
function analisarHtml(html) {
  const out = { titulo: '', descricao: '', siteNome: '', links: [], jsonld: [], linhas: [] };
  let h = String(html || '');
  h.replace(/<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script\s*>/gi, function (m, json) {
    try { out.jsonld.push(JSON.parse(json.trim())); } catch (e) { /* JSON-LD quebrado: ignora */ }
    return '';
  });
  const t = /<title[^>]*>([\s\S]*?)<\/title\s*>/i.exec(h);
  if (t) out.titulo = limparLinha(decodificarEntidades(t[1].replace(/<[^>]+>/g, ' '))).slice(0, 200);
  (h.match(/<meta\b[^>]*>/gi) || []).forEach(function (tag) {
    const nome = (atributo(tag, 'name') || atributo(tag, 'property')).toLowerCase();
    const conteudo = limparLinha(decodificarEntidades(atributo(tag, 'content')));
    if (!conteudo) return;
    if ((nome === 'description' || nome === 'og:description') && !out.descricao) out.descricao = conteudo.slice(0, 400);
    if (nome === 'og:site_name' && !out.siteNome) out.siteNome = conteudo.slice(0, 120);
  });
  h = h.replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|iframe|canvas|object|head|select)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  h.replace(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi, function (m, attrs, dentro) {
    const href = decodificarEntidades(atributo(attrs, 'href')).trim();
    if (href) {
      const texto = limparLinha(decodificarEntidades(dentro.replace(/<[^>]+>/g, ' ')));
      out.links.push({ href: href.slice(0, 600), texto: (texto || atributo(attrs, 'title')).slice(0, 120) });
    }
    return m;
  });
  const texto = decodificarEntidades(h
    .replace(/<(br|hr)\b[^>]*>/gi, '\n')
    .replace(/<\/(td|th)\s*>/gi, ' | ')
    .replace(/<li\b[^>]*>/gi, '\n• ')
    .replace(/<\/?(p|div|section|article|header|footer|nav|main|aside|ul|ol|li|tr|table|thead|tbody|tfoot|caption|h[1-6]|dl|dt|dd|form|fieldset|figure|figcaption|blockquote|pre|address|label|button|details|summary)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' '));
  out.linhas = texto.split('\n').map(limparLinha).filter(linhaUtil);
  return out;
}

// Texto de um leitor externo (markdown): links viram texto e os endereços vão para a lista de links
function analisarMarkdown(md) {
  const out = { titulo: '', descricao: '', siteNome: '', links: [], jsonld: [], linhas: [] };
  let s = String(md || '');
  const t = /^Title:\s*(.+)$/m.exec(s);
  if (t) out.titulo = limparLinha(t[1]).slice(0, 200);
  const corpo = s.indexOf('Markdown Content:');
  if (corpo >= 0) s = s.slice(corpo + 17);
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]{0,200})\]\(([^)\s]{1,600})(?:\s+"[^"]*")?\)/g, function (m, texto, href) {
      out.links.push({ href: href, texto: limparLinha(texto).slice(0, 120) });
      return texto;
    })
    .replace(/^#{1,6}\s+/gm, '').replace(/\*\*|__/g, '');
  out.linhas = s.split('\n').map(limparLinha).filter(linhaUtil);
  return out;
}

// ─── Quais páginas ler ───────────────────────────────────────────────────────
const RE_PRODUTO = /produt|cat[aá]logo|catalog|linha|categor|loja|shop|store|\/item|cabo|fios?\b|materia|solu[cç]|portf[oó]lio|equipament|ferrament|pe[cç]as|segmento|marcas?\b|aplica[cç]/i;
const RE_CONTATO = /contato|contact|fale|atendimento|onde-estamos|localiza|endere[cç]o|televendas|or[cç]amento|representante/i;
const RE_EMPRESA = /sobre|empresa|quem-somos|quem somos|institucional|about|nossa-hist|historia/i;
const RE_FORA = /login|entrar|logar|cadastr|carrinho|cart\b|checkout|minha-conta|my-account|senha|password|pol[ií]tica|privacidade|termos|cookie|lgpd|\bblog\b|not[ií]cia|news|artigo|evento|trabalhe|vagas|carreira|curr[ií]culo|wp-admin|wp-login|\/feed|\/tag\/|\/author\/|add-to-cart|wishlist|comparar|compare|facebook|instagram|linkedin|youtube|twitter|tiktok|pinterest|whatsapp|wa\.me|maps\.google|goo\.gl\/maps|share|compartilh|imprimir|print/i;
const EXT_ARQUIVO = /\.(jpe?g|png|gif|webp|svg|ico|bmp|tiff?|mp4|mp3|avi|mov|webm|zip|rar|7z|exe|dmg|css|js|json|xml|rss|doc|docx|xls|xlsx|ppt|pptx|csv)$/i;

function semWww(h) { return String(h || '').toLowerCase().replace(/^www\./, ''); }
function chaveUrl(u) { return semWww(u.hostname) + u.pathname.replace(/\/+$/, '') + (u.search || ''); }

function avaliarLinks(links, base, dominio, visitadas) {
  const vistos = {};
  const paginas = [];
  const pdfs = [];
  links.forEach(function (l) {
    const href = l.href;
    if (!href || /^(#|mailto:|tel:|javascript:|data:|sms:)/i.test(href)) return;
    let u;
    try { u = new URL(href, base); } catch (e) { return; }
    if (!/^https?:$/.test(u.protocol)) return;
    u.hash = '';
    const mesmoSite = semWww(u.hostname) === dominio || semWww(u.hostname).endsWith('.' + dominio);
    const caminho = decodeURIComponentSeguro(u.pathname + u.search).toLowerCase();
    const texto = String(l.texto || '').toLowerCase();
    if (/\.pdf$/i.test(u.pathname)) {
      if (pdfs.length < 20 && !pdfs.some(function (p) { return p.url === u.href; })) pdfs.push({ url: u.href, texto: l.texto || '' });
      return;
    }
    if (!mesmoSite || EXT_ARQUIVO.test(u.pathname)) return;
    if (RE_FORA.test(caminho) || RE_FORA.test(texto)) return;
    const k = chaveUrl(u);
    if (visitadas.has(k) || vistos[k]) return;
    vistos[k] = 1;
    const alvo = caminho + ' ' + texto;
    let nota = 0;
    if (RE_PRODUTO.test(alvo)) nota += 6;
    if (RE_CONTATO.test(alvo)) nota += 4;
    if (RE_EMPRESA.test(alvo)) nota += 2;
    if (!nota) nota = 0.5;
    nota -= Math.max(0, u.pathname.split('/').filter(Boolean).length - 2) * 0.5;
    if (u.search) nota -= 1;
    paginas.push({ url: u, nota: nota, contato: RE_CONTATO.test(alvo), produto: RE_PRODUTO.test(alvo) });
  });
  paginas.sort(function (a, b) { return b.nota - a.nota; });
  return { paginas: paginas, pdfs: pdfs };
}
function decodeURIComponentSeguro(s) { try { return decodeURIComponent(s); } catch (e) { return s; } }

// ─── Dados da empresa achados no site ────────────────────────────────────────
function tiposJsonLd(no) {
  const t = no && no['@type'];
  return (Array.isArray(t) ? t : [t]).map(function (x) { return String(x || '').toLowerCase(); });
}
function nosJsonLd(lista) {
  const saida = [];
  function visitar(no, prof) {
    if (!no || typeof no !== 'object' || prof > 5 || saida.length > 400) return;
    if (Array.isArray(no)) { no.forEach(function (x) { visitar(x, prof + 1); }); return; }
    saida.push(no);
    if (no['@graph']) visitar(no['@graph'], prof + 1);
    if (no.itemListElement) visitar(no.itemListElement, prof + 1);
    if (no.item) visitar(no.item, prof + 1);
  }
  visitar(lista, 0);
  return saida;
}
function textoSimples(v) {
  if (v == null) return '';
  if (Array.isArray(v)) return textoSimples(v[0]);
  if (typeof v === 'object') return textoSimples(v.name || v['@value'] || v.streetAddress || '');
  return String(v).trim();
}
// Produtos descritos em JSON-LD (lojas virtuais) viram linhas fáceis de ler para a IA
function linhasProdutosJsonLd(nos) {
  const linhas = [];
  nos.filter(function (n) { return tiposJsonLd(n).indexOf('product') >= 0 && n.name; }).slice(0, 200).forEach(function (n) {
    const oferta = Array.isArray(n.offers) ? n.offers[0] : n.offers;
    const preco = oferta && (oferta.price || oferta.lowPrice);
    linhas.push(['Produto: ' + textoSimples(n.name),
      n.sku ? 'Código: ' + textoSimples(n.sku) : (n.mpn ? 'Código: ' + textoSimples(n.mpn) : ''),
      n.brand ? 'Marca: ' + textoSimples(n.brand) : '',
      preco ? 'Preço: R$ ' + String(preco).replace('.', ',') : '',
      n.description ? 'Descrição: ' + textoSimples(n.description).slice(0, 300) : ''].filter(Boolean).join(' | '));
  });
  return linhas;
}
function enderecoJsonLd(a) {
  if (!a) return '';
  if (typeof a === 'string') return a;
  if (Array.isArray(a)) return enderecoJsonLd(a[0]);
  return [a.streetAddress, a.addressLocality, a.addressRegion, a.postalCode].map(textoSimples).filter(Boolean).join(', ');
}
function nomeDoTitulo(titulo, dominio) {
  const generico = /^(home|in[ií]cio|p[aá]gina inicial|bem[- ]vindo.*|produtos?|contato|loja( virtual)?|site oficial|oficial)$/i;
  const partes = String(titulo || '').split(/\s+[|\-–—:•·]\s+|\s*::\s*/).map(function (p) { return p.trim(); })
    .filter(function (p) { return p.length >= 2 && p.length <= 80 && !generico.test(p); });
  if (!partes.length) return '';
  // a parte que lembra o domínio é o nome da empresa (energycabos.com.br → "Energy Cabos")
  const raiz = String(dominio || '').split('.')[0].replace(/[^a-z0-9]/g, '');
  const casa = raiz.length >= 3 ? partes.filter(function (p) {
    return p.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '').indexOf(raiz.slice(0, 5)) >= 0;
  })[0] : null;
  return casa || partes[0];
}
function fornecedorDoSite(info) {
  const f = {};
  const org = info.nos.filter(function (n) {
    const t = tiposJsonLd(n);
    return t.some(function (x) { return /organization|localbusiness|store|corporation|wholesale|electrician|homeandconstructionbusiness/.test(x); });
  })[0];
  if (org) {
    f.nome = textoSimples(org.name || org.legalName);
    f.telefone = textoSimples(org.telephone || (org.contactPoint && (org.contactPoint.telephone || (org.contactPoint[0] || {}).telephone)));
    f.email = textoSimples(org.email);
    f.endereco = enderecoJsonLd(org.address);
    if (org.taxID || org.vatID) f.cnpj = textoSimples(org.taxID || org.vatID);
    if (org.description) f.especialidade = textoSimples(org.description).slice(0, 300);
  }
  if (!f.nome) f.nome = info.siteNome || nomeDoTitulo(info.titulo, info.dominio);
  f.site = extrator.normalizarSite(info.origem) || '';
  info.links.forEach(function (l) {
    const href = String(l.href || '');
    if (/^tel:/i.test(href) && !f.telefone) f.telefone = href.slice(4);
    else if (/^mailto:/i.test(href) && !f.email) f.email = decodeURIComponentSeguro(href.slice(7).split('?')[0]);
    else if (/wa\.me\/|api\.whatsapp\.com\/send|web\.whatsapp\.com\/send/i.test(href) && !f.whatsapp) {
      const m = /wa\.me\/\+?(\d{10,13})|phone=\+?(\d{10,13})/i.exec(href);
      if (m) f.whatsapp = m[1] || m[2];
    }
  });
  if (!f.especialidade && info.descricao) f.especialidade = info.descricao.slice(0, 300);
  // o que faltou: CNPJ, telefones, e-mail e endereço escritos no texto (rodapé, página de contato)
  const doTexto = extrator.extrairContatos(info.textoContatos) || {};
  ['cnpj', 'telefone', 'whatsapp', 'email', 'endereco'].forEach(function (c) { if (!f[c] && doTexto[c]) f[c] = doTexto[c]; });
  return extrator.normalizarFornecedor(f) || {};
}

// ─── Leitura do site ─────────────────────────────────────────────────────────
async function lerComLeitorExterno(u, prazoFinal) {
  if (!LEITOR_EXTERNO) return null;
  const restante = prazoFinal - Date.now();
  if (restante < 4000) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(function () { ctrl.abort(); }, Math.min(30000, restante));
  try {
    const r = await fetch(LEITOR_EXTERNO + u.href, { signal: ctrl.signal, headers: { Accept: 'text/plain', 'X-Return-Format': 'markdown' } });
    if (!r.ok) { descartar(r); return null; }
    const texto = decodificar(await lerCorpo(r, MAX_BYTES), r.headers.get('content-type'));
    return texto && texto.replace(/\s/g, '').length >= 80 ? texto : null;
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function caracteresUteis(linhas) { return linhas.join('').replace(/\s/g, '').length; }

async function lerSite(entrada) {
  const prazo = Date.now() + TEMPO_TOTAL;
  const pedido = normalizarUrl(entrada);
  await validarDestino(pedido);
  let inicio = await baixar(pedido, prazo);
  // digitou sem "https://" e o https falhou: tenta http
  if ((inicio.erro || !inicio.html) && !/^https?:\/\//i.test(String(entrada).trim()) && pedido.protocol === 'https:') {
    const http = new URL(pedido.href);
    http.protocol = 'http:';
    const outra = await baixar(http, prazo);
    if (!outra.erro && outra.html) inicio = outra;
  }
  const avisos = [];
  let via = 'direto';
  let analise = inicio.html ? analisarHtml(inicio.html) : null;
  // sem resposta, bloqueado para robôs ou montado por JavaScript (quase sem texto): pede ao leitor externo
  if (!analise || caracteresUteis(analise.linhas) < 300) {
    const md = await lerComLeitorExterno(inicio.url || pedido, prazo);
    if (md) {
      const externo = analisarMarkdown(md);
      if (!analise || caracteresUteis(externo.linhas) > caracteresUteis(analise.linhas)) {
        if (analise) { externo.siteNome = analise.siteNome; externo.descricao = analise.descricao; externo.jsonld = analise.jsonld; externo.titulo = analise.titulo || externo.titulo; }
        analise = externo;
        via = 'leitor_externo';
      }
    }
  }
  if (!analise) {
    const motivo = inicio.erro ? ' (' + inicio.erro + ')' : '';
    throw new ErroSite('Não consegui abrir o site' + motivo + '. Confira o endereço ou tente mais tarde.', 'SITE_INACESSIVEL', 422);
  }

  const base = inicio.url || pedido;
  const dominio = semWww(base.hostname);
  const visitadas = new Set([chaveUrl(base)]);
  const vistas = new Set();
  const paginas = [];
  const todosLinks = analise.links.slice();
  const nos = nosJsonLd(analise.jsonld);
  let totalTexto = 0;
  let textoContatos = analise.linhas.join('\n');

  function guardar(u, a, primeira) {
    const linhas = [];
    a.linhas.forEach(function (l) {
      const k = l.toLowerCase();
      if (!primeira && vistas.has(k)) return; // menu e rodapé repetidos em todas as páginas
      vistas.add(k);
      linhas.push(l);
    });
    const extras = primeira ? linhasProdutosJsonLd(nos) : linhasProdutosJsonLd(nosJsonLd(a.jsonld));
    let texto = linhas.concat(extras).join('\n').slice(0, MAX_TEXTO_PAGINA);
    if (totalTexto + texto.length > MAX_TEXTO_TOTAL) texto = texto.slice(0, Math.max(0, MAX_TEXTO_TOTAL - totalTexto));
    if (texto.replace(/\s/g, '').length < 40 && !primeira) return false;
    totalTexto += texto.length;
    paginas.push({ url: u.href, titulo: a.titulo || '', texto: texto });
    return true;
  }
  guardar(base, analise, true);

  const escolha = avaliarLinks(analise.links, base, dominio, visitadas);
  const pdfs = escolha.pdfs.slice();
  // 1ª rodada: as melhores páginas ligadas ao início (produtos primeiro, com pelo menos uma de contato);
  // o resto do limite fica para a 2ª rodada (categoria → páginas de produtos)
  const limite1 = MAX_PAGINAS > 1 ? Math.max(1, Math.ceil((MAX_PAGINAS - 1) * 0.6)) : 0;
  const fila = escolha.paginas.slice(0, limite1);
  const contato = escolha.paginas.filter(function (p) { return p.contato; })[0];
  if (limite1 && contato && fila.indexOf(contato) < 0) { if (fila.length >= limite1) fila.pop(); fila.push(contato); }

  async function rodada(lista) {
    const lidas = [];
    let i = 0;
    async function trabalhador() {
      while (i < lista.length && Date.now() < prazo - 3000 && paginas.length < MAX_PAGINAS && totalTexto < MAX_TEXTO_TOTAL) {
        const item = lista[i++];
        visitadas.add(chaveUrl(item.url));
        let a = null;
        if (via === 'leitor_externo') {
          const md = await lerComLeitorExterno(item.url, prazo);
          if (md) a = analisarMarkdown(md);
        } else {
          const r = await baixar(item.url, prazo).catch(function () { return { erro: 'endereço recusado' }; });
          if (r.url && r.url !== item.url) visitadas.add(chaveUrl(r.url));
          if (r.html) a = analisarHtml(r.html);
        }
        if (!a) continue;
        a.links.forEach(function (l) { todosLinks.push(l); });
        if (item.contato) textoContatos += '\n' + a.linhas.join('\n');
        if (guardar(item.url, a, false)) lidas.push({ item: item, analise: a });
      }
    }
    const trabalhos = [];
    for (let k = 0; k < Math.min(via === 'leitor_externo' ? 2 : PARALELO, lista.length); k++) trabalhos.push(trabalhador());
    await Promise.all(trabalhos);
    return lidas;
  }

  const lidas = await rodada(fila);
  // 2ª rodada: páginas de produtos ligadas às páginas de produtos lidas (categoria → produtos)
  if (paginas.length < MAX_PAGINAS && Date.now() < prazo - 5000) {
    const links2 = [];
    lidas.filter(function (x) { return x.item.produto; }).forEach(function (x) { x.analise.links.forEach(function (l) { links2.push(l); }); });
    const resto = escolha.paginas.filter(function (p) { return fila.indexOf(p) < 0; });
    const novas = avaliarLinks(links2, base, dominio, visitadas).paginas.filter(function (p) { return p.produto; });
    const fila2 = novas.concat(resto.filter(function (p) { return p.produto && !novas.some(function (n) { return chaveUrl(n.url) === chaveUrl(p.url); }); }))
      .slice(0, MAX_PAGINAS - paginas.length);
    await rodada(fila2);
  }
  avaliarLinks(todosLinks, base, dominio, new Set()).pdfs.forEach(function (p) {
    if (pdfs.length < 20 && !pdfs.some(function (x) { return x.url === p.url; })) pdfs.push(p);
  });

  if (caracteresUteis(paginas.map(function (p) { return p.texto; })) < 120) {
    throw new ErroSite('O site abriu, mas quase não tem texto para ler (pode ser só imagens ou um site montado por JavaScript). ' +
      'Se o fornecedor tiver catálogo em PDF, importe o arquivo.', 'SITE_VAZIO', 422);
  }
  if (via === 'leitor_externo') avisos.push('O site foi lido por um leitor externo gratuito (ele mostra o conteúdo montado por JavaScript).');
  if (inicio.semCertificado) avisos.push('O certificado de segurança do site está vencido ou incompleto. Li só o texto público; confira os dados antes de salvar.');
  if (Date.now() >= prazo - 3000) avisos.push('O site é grande: li as páginas principais dentro do tempo.');
  // páginas de produtos encontradas e não lidas nesta leitura: avisa quanto ficou de fora
  const chaveDe = function (u) { try { return chaveUrl(typeof u === 'string' ? new URL(u) : u); } catch (e) { return String(u); } };
  const lidasSet = new Set(paginas.map(function (p) { return chaveDe(p.url); }));
  visitadas.forEach(function (v) { lidasSet.add(typeof v === 'string' && !/^https?:/.test(v) ? v : chaveDe(v)); });
  const faltam = avaliarLinks(todosLinks, base, dominio, new Set()).paginas
    .filter(function (p) { return p.produto && !lidasSet.has(chaveDe(p.url)); }).length;
  if (faltam > 0) {
    avisos.push('Ficaram ' + faltam + ' página' + (faltam === 1 ? '' : 's') + ' de produtos sem ler (li ' + paginas.length + '). ' +
      'Para trazer o site inteiro de uma vez, use "Ler site inteiro" em Configurações → Leitura completa de sites.');
  }

  const fornecedor = fornecedorDoSite({
    nos: nos, siteNome: analise.siteNome, titulo: analise.titulo, descricao: analise.descricao, dominio: dominio,
    origem: base.origin, links: todosLinks, textoContatos: textoContatos.slice(0, 200000)
  });
  return {
    ok: true,
    url: base.href,
    dominio: dominio,
    titulo: analise.titulo || '',
    via: via,
    paginas: paginas,
    fornecedor: fornecedor,
    pdfs: pdfs,
    avisos: avisos
  };
}

module.exports = { lerSite, normalizarUrl, ipBloqueado, analisarHtml, analisarMarkdown, decodificarEntidades, avaliarLinks, nomeDoTitulo, ErroSite };
