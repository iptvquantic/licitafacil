// Páginas /produtos-detalhes/<nome> sem dados estruturados (como a Danny EPI)
const http = require('http'); const fs = require('fs');
const { chromium } = require('playwright');
const EXTRATOR = fs.readFileSync(process.argv[2] || require('path').join(__dirname, '..', '..', 'frontend', 'public', 'js', 'leitor-completo.js'), 'utf8');
const N = 30;
const nomes = Array.from({ length: N }, (_, i) => 'Luva tricotada em nylon modelo ' + (i + 1));
const slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-');
const cab = (t) => '<!doctype html><html><head><meta charset="utf-8"><title>' + t + '</title></head><body><nav><a href="/">Início</a> <a href="/produtos">Produtos</a> <a href="/contato">Contato</a></nav>';
const srv = http.createServer((q, r) => {
  const u = q.url.split('?')[0];
  const ok = (h) => { r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); r.end(h); };
  if (u === '/') return ok(cab('Danny Teste') + '<h1>Danny Teste EPI</h1><p>Luvas de proteção.</p></body></html>');
  if (u === '/produtos') return ok(cab('Produtos') + '<h1>Produtos</h1>' + nomes.map((n) => '<div class="it"><a href="/produtos-detalhes/' + slug(n) + '">' + n + '</a></div>').join('') + '</body></html>');
  if (u === '/contato') return ok(cab('Contato') + '<h1>Contato</h1><p>(11) 3333-0000 vendas@teste.com.br</p></body></html>');
  const m = u.match(/^\/produtos-detalhes\/(.+)$/);
  const i = m ? nomes.findIndex((n) => slug(n) === m[1]) : -1;
  if (i >= 0) return ok(cab(nomes[i]) + '<h1>' + nomes[i] + '</h1><p>Luva de segurança tricotada em nylon, palma com PU. CA 12345. Tamanhos P, M e G.</p></body></html>');
  r.writeHead(404); r.end();
});
let rec = [];
const api = http.createServer((req, res) => {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, X-Coleta', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { rec = rec.concat(JSON.parse(b).produtos); res.writeHead(200, Object.assign({ 'Content-Type': 'application/json' }, cors)); res.end('{"ok":true,"fornecedor_id":1,"catalogo_id":1}'); });
});
(async () => {
  await new Promise((r) => srv.listen(4090, '127.0.0.1', r)); await new Promise((r) => api.listen(4091, '127.0.0.1', r));
  const nav = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });
  const pag = await nav.newPage(); await pag.goto('http://127.0.0.1:4090/');
  await pag.evaluate((c) => { window.__lfCfg = { enviar: { token: 'x', api: 'http://127.0.0.1:4091' } }; (0, eval)(c); }, EXTRATOR);
  const t0 = Date.now(); while (Date.now() - t0 < 60000) { await pag.waitForTimeout(700); if (await pag.evaluate(() => !!(window.__lf && window.__lf.envio))) break; }
  const pp = await pag.evaluate(() => __lf.paginasProduto);
  await nav.close(); srv.close(); api.close();
  const nomesRec = rec.map((p) => p.nome);
  const certo = nomes.filter((n) => nomesRec.includes(n)).length;
  console.log((pp >= N ? 'ok  ' : 'FALHOU ') + 'páginas de produto: ' + pp);
  console.log((certo === N && rec.length === N ? 'ok  ' : 'FALHOU ') + 'produtos: ' + certo + ' de ' + N + ' (enviados ' + rec.length + ')');
  process.exit(certo === N ? 0 : 1);
})();
