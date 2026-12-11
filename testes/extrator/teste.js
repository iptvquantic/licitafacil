// Teste do extrator 2.5: (1) loja grande que estoura o tempo antes do limite de páginas continua lendo;
// (2) o painel não interpreta HTML vindo do site (nome da empresa)
const http = require('http');
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const EXTRATOR = fs.readFileSync(process.argv[2] || require('path').join(__dirname, '..', '..', 'frontend', 'public', 'js', 'leitor-completo.js'), 'utf8');
const N = 400;
const nomeMau = '<img src=x onerror="window.__xss=1">';
const atrib = (t) => t.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const loja = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const html = (corpo, cab = '') => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end('<!doctype html><html><head><meta charset="utf-8">' + cab + '</head><body>' + corpo + '</body></html>'); };
  if (u.pathname === '/') return html('<nav>' + Array.from({ length: N }, (_, i) => '<a href="/produto/item-' + (i + 1) + '">Item ' + (i + 1) + '</a>').join(' ') + '</nav><footer>Tel: (21) 3333-4444</footer>', '<title>Loja Teste</title><meta property="og:site_name" content="' + atrib(nomeMau) + '">');
  const m = u.pathname.match(/^\/produto\/item-(\d+)$/);
  if (m) return setTimeout(() => html('<h1>Parafuso ' + m[1] + ' mm</h1><p>Código: P' + m[1] + '</p>', '<title>Parafuso ' + m[1] + '</title><script type="application/ld+json">' + JSON.stringify({ '@type': 'Product', name: 'Parafuso sextavado ' + m[1] + ' mm', sku: 'P' + m[1] }) + '</script>'), 150);
  res.writeHead(404); res.end('não');
});
let recebidos = 0, corpoForn = null;
const api = http.createServer((req, res) => {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, X-Coleta', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    const j = JSON.parse(b); recebidos += j.produtos.length; if (j.fornecedor) corpoForn = j.fornecedor;
    res.writeHead(200, Object.assign({ 'Content-Type': 'application/json' }, cors));
    res.end(JSON.stringify({ ok: true, fornecedor_id: 9, fornecedor_criado: true, catalogo_id: 5 }));
  });
});
(async () => {
  await new Promise((r) => loja.listen(4040, '127.0.0.1', r));
  await new Promise((r) => api.listen(4041, '127.0.0.1', r));
  const nav = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });
  const pag = await nav.newPage();
  const erros = []; pag.on('pageerror', (e) => erros.push(String(e)));
  await pag.goto('http://127.0.0.1:4040/');
  await pag.evaluate((codigo) => {
    window.__lfCfg = { tempoMaxMs: 2500, tempoMaxLojaMs: 120000, painel: true, enviar: { token: 'lfc_teste', api: 'http://127.0.0.1:4041' } };
    (0, eval)(codigo);
  }, EXTRATOR);
  const t0 = Date.now();
  let est = '';
  while (Date.now() - t0 < 90000) {
    await pag.waitForTimeout(1000);
    est = await pag.evaluate(() => (window.__lf && window.__lf.envio && (window.__lf.envio.ok || window.__lf.envio.erro)) ? 'fim' : '');
    if (est) break;
  }
  await pag.waitForTimeout(1600);
  const r = await pag.evaluate(() => ({ lidas: __lf.lidas, loja: !!__lf.lojaGrande, envio: __lf.envio, painel: (document.querySelector('[role=status]') || {}).innerHTML || '', imgs: document.querySelectorAll('[role=status] img').length, xss: window.__xss || 0 }));
  await nav.close(); loja.close(); api.close();
  const ok = [];
  const conf = (cond, txt) => { ok.push((cond ? 'ok  ' : 'FALHOU ') + txt); };
  conf(r.loja, 'virou loja grande depois que o tempo acabou (lojaGrande=' + r.loja + ')');
  conf(r.lidas >= N, 'leu todas as páginas: ' + r.lidas);
  conf(recebidos >= N, 'enviou todos os produtos: ' + recebidos);
  conf(r.imgs === 0 && !r.xss, 'painel sem HTML do site (img=' + r.imgs + ', xss=' + r.xss + ')');
  conf(/Pronto!/.test(r.painel), 'painel mostra Pronto');
  conf(erros.length === 0, 'sem erros na página ' + erros.join(' | '));
  console.log(ok.join('\n'));
  console.log('nome enviado:', corpoForn && corpoForn.nome);
  process.exit(ok.some((x) => x.startsWith('FALHOU')) ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
