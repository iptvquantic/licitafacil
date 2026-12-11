// WordPress com tipo personalizado "produtos" (como a Top Cintos): itens viram produtos com a categoria dos termos
const http = require('http'); const fs = require('fs');
const { chromium } = require('playwright');
const EXTRATOR = fs.readFileSync(process.argv[2] || require('path').join(__dirname, '..', '..', 'frontend', 'public', 'js', 'leitor-completo.js'), 'utf8');
const N = 12;
const itens = Array.from({ length: N }, (_, i) => ({ id: i + 1, title: { rendered: 'Cinto paraquedista modelo ' + (i + 1) }, link: 'http://127.0.0.1:4120/produtos/cinto-' + (i + 1) + '/',
  excerpt: { rendered: '<p>Cinto de segurança tipo paraquedista, CA ' + (1000 + i) + '.</p>' }, content: { rendered: '<p>Cinto paraquedista com 3 pontos de ancoragem.</p>' },
  _embedded: { 'wp:term': [[{ taxonomy: 'categoria_produto', name: 'Cintos' }, { taxonomy: 'categoria_produto', name: 'Cintos' }]] } }));
const srv = http.createServer((q, r) => {
  const u = q.url;
  const j = (o) => { r.writeHead(200, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(o)); };
  if (u.startsWith('/wp-json/wp/v2/types')) return j({ post: { slug: 'post', rest_base: 'posts' }, produtos: { slug: 'produtos', name: 'Produtos', rest_base: 'produtos' } });
  if (u.startsWith('/wp-json/wp/v2/produtos')) return j(/page=1(&|$)/.test(u) ? itens : []);
  if (u === '/' ) { r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return r.end('<!doctype html><html><head><meta charset="utf-8"><title>Home - Top Teste</title></head><body><h1>Top Teste</h1><p>Cintos e talabartes.</p></body></html>'); }
  r.writeHead(404); r.end();
});
let rec = [];
const api = http.createServer((req, res) => {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, X-Coleta', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { rec = rec.concat(JSON.parse(b).produtos); res.writeHead(200, Object.assign({ 'Content-Type': 'application/json' }, cors)); res.end('{"ok":true,"fornecedor_id":1,"catalogo_id":1}'); });
});
(async () => {
  await new Promise((r) => srv.listen(4120, '127.0.0.1', r)); await new Promise((r) => api.listen(4121, '127.0.0.1', r));
  const nav = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });
  const pag = await nav.newPage(); await pag.goto('http://127.0.0.1:4120/');
  await pag.evaluate((c) => { window.__lfCfg = { enviar: { token: 'x', api: 'http://127.0.0.1:4121' } }; (0, eval)(c); }, EXTRATOR);
  const t0 = Date.now(); while (Date.now() - t0 < 60000) { await pag.waitForTimeout(600); if (await pag.evaluate(() => !!(window.__lf && window.__lf.envio && (window.__lf.envio.ok || window.__lf.envio.erro)) || (window.__lf && (window.__lf.erros || []).length))) break; }
  const st = await pag.evaluate(() => ({ envio: __lf.envio, erros: __lf.erros }));
  await nav.close(); srv.close(); api.close();
  const ok = rec.length === N && rec.every((p) => /Cintos/.test(p.categoria || '')) && !(st.erros || []).length;
  console.log((ok ? 'ok  ' : 'FALHOU ') + 'itens do WordPress: ' + rec.length + ' de ' + N + ' · categoria ' + JSON.stringify((rec[0] || {}).categoria) + ' · erros ' + JSON.stringify(st.erros));
  process.exit(ok ? 0 : 1);
})();
