// Site aberto sem "www" mas com todos os links em "www." (ou o contrário): o navegador bloqueia a leitura do outro endereço.
// O extrator tem de parar logo, sem enviar nada, e dizer qual endereço abrir. No endereço certo, lê normal.
const http = require('http'); const fs = require('fs');
const { chromium } = require('playwright');
const EXTRATOR = fs.readFileSync(process.argv[2] || require('path').join(__dirname, '..', '..', 'frontend', 'public', 'js', 'leitor-completo.js'), 'utf8');
const srv = http.createServer((q, r) => {
  const host = (q.headers.host || '').split(':')[0];
  const u = q.url.split('?')[0];
  const ok = (h) => { r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); r.end(h); };
  let links = ''; for (let i = 1; i <= 12; i++) links += '<li><a href="http://www.newfix.teste:4150/produtos/rebite-' + i + '">Rebite repuxado ' + i + ' mm</a></li>';
  if (u === '/robots.txt') { r.writeHead(404); return r.end(); }
  if (u === '/') return ok('<!doctype html><html><head><meta charset="utf-8"><title>Rebites - Newfix</title></head><body><nav><ul>' + links + '</ul></nav><h1>Newfix</h1><p>Fábrica de rebites e parafusos. Telefone (11) 3333-4444.</p></body></html>');
  const m = /^\/produtos\/rebite-(\d+)$/.exec(u);
  if (m && host === 'www.newfix.teste') return ok('<!doctype html><html><head><meta charset="utf-8"><title>Rebite repuxado ' + m[1] + ' mm - Newfix</title></head><body><div class="product-page"><h1>Rebite repuxado ' + m[1] + ' mm</h1><p>Código: RB' + m[1] + '. Rebite de alumínio, cabeça abaulada.</p><button class="comprar">Comprar</button></div></body></html>');
  r.writeHead(404); r.end('<h1>404</h1>');
});
let posts = 0, rec = [];
const api = http.createServer((req, res) => {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, X-Coleta', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { posts++; rec = rec.concat(JSON.parse(b).produtos); res.writeHead(200, Object.assign({ 'Content-Type': 'application/json' }, cors)); res.end('{"ok":true,"fornecedor_id":1,"catalogo_id":1}'); });
});
async function rodar(nav, url) {
  const pg = await nav.newPage(); await pg.goto(url);
  await pg.evaluate((c) => { window.__lfCfg = { enviar: { token: 'x', api: 'http://127.0.0.1:4151' } }; (0, eval)(c); }, EXTRATOR);
  const t0 = Date.now(); while (Date.now() - t0 < 60000) { await pg.waitForTimeout(500); if (await pg.evaluate(() => !!(window.__lf && window.__lf.envio))) break; }
  const st = await pg.evaluate(() => ({ envio: window.__lf.envio, estado: window.__lf.estado() }));
  await pg.close(); return st;
}
(async () => {
  await new Promise((r) => srv.listen(4150, '127.0.0.1', r)); await new Promise((r) => api.listen(4151, '127.0.0.1', r));
  const nav = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox', '--host-resolver-rules=MAP *.teste 127.0.0.1, MAP newfix.teste 127.0.0.1'] });
  let falhas = 0; const check = (c, m) => { console.log((c ? 'ok  ' : 'FALHOU ') + m); if (!c) falhas++; };
  const a = await rodar(nav, 'http://newfix.teste:4150/');
  check(a.envio && a.envio.code === 'OUTRO_ENDERECO' && /www\.newfix\.teste/.test(a.envio.erro) && posts === 0, 'sem www com links em www: para e manda abrir o outro endereço (posts=' + posts + ') ' + JSON.stringify(a.envio));
  const b = await rodar(nav, 'http://www.newfix.teste:4150/');
  check(b.envio && b.envio.ok && rec.length === 12, 'no endereço certo lê normal: ' + rec.length + ' produtos · ' + b.estado);
  await nav.close(); srv.close(); api.close();
  process.exit(falhas ? 1 : 0);
})();
