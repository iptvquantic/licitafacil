// Site institucional em WordPress: títulos "Linha X - Marca - Institucional", descrições com "Read More »"/"Detalhes do Produto »",
// palavra repetida ("bICAMA BICAMA") e frase de propaganda no lugar de título: categoria e descrição limpas, frase não vira produto
const http = require('http'); const fs = require('fs');
const { chromium } = require('playwright');
const EXTRATOR = fs.readFileSync(process.argv[2] || require('path').join(__dirname, '..', '..', 'frontend', 'public', 'js', 'leitor-completo.js'), 'utf8');
function pag(titulo, corpo) {
  return '<!doctype html><html><head><meta charset="utf-8"><title>' + titulo + '</title><meta property="og:site_name" content="Luckteste - Institucional"></head><body>' +
    '<header><nav><a href="/">Home</a> <a href="/linha-napa">Linha Napa</a> <a href="/contato">Contato</a></nav></header><main>' + corpo + '</main><footer>Luckteste Colchões · (11) 4444-5555</footer></body></html>';
}
const srv = http.createServer((q, r) => {
  const u = q.url.split('?')[0];
  const ok = (h) => { r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); r.end(h); };
  if (u === '/robots.txt') { r.writeHead(404); return r.end(); }
  if (u === '/') return ok(pag('Home - Luckteste - Institucional', '<h1>Luckteste</h1><p>Fábrica de colchões e espumas.</p>'));
  if (u === '/contato') return ok(pag('Contato - Luckteste - Institucional', '<h1>Contato</h1><p>Telefone (11) 4444-5555</p>'));
  if (u === '/linha-napa') {
    return ok(pag('Linha Napa - Luckteste - Institucional', '<h1>Linha Napa - Luckteste - Institucional</h1>' +
      '<div class="item"><h3>COLCHONETE EM NAPA</h3><p>Colchonete revestido em napa, espuma D20. Detalhes do Produto »</p></div>' +
      '<div class="item"><h3>COLCHÃO EM NAPA</h3><p>Colchão revestido em napa, densidade D28. Detalhes do Produto »</p></div>' +
      '<div class="item"><h3>BICAMA</h3><p>bICAMA BICAMA com gavetas. Read More »</p></div>' +
      '<div class="item"><h3>A maior variedade em colchões, com a tecnologia perfeita para um sono tranquilo.</h3><p>Conheça todas as linhas.</p></div>'));
  }
  r.writeHead(404); r.end('<h1>404</h1>');
});
let rec = []; let forn = null;
const api = http.createServer((req, res) => {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, X-Coleta', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { const j = JSON.parse(b); rec = rec.concat(j.produtos); if (j.fornecedor) forn = j.fornecedor; res.writeHead(200, Object.assign({ 'Content-Type': 'application/json' }, cors)); res.end('{"ok":true,"fornecedor_id":1,"catalogo_id":1}'); });
});
(async () => {
  await new Promise((r) => srv.listen(4160, '127.0.0.1', r)); await new Promise((r) => api.listen(4161, '127.0.0.1', r));
  const nav = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox', '--host-resolver-rules=MAP *.teste 127.0.0.1'] });
  const pg = await nav.newPage(); await pg.goto('http://luckteste.teste:4160/');
  await pg.evaluate((c) => { window.__lfCfg = { enviar: { token: 'x', api: 'http://127.0.0.1:4161' } }; (0, eval)(c); }, EXTRATOR);
  const t0 = Date.now(); while (Date.now() - t0 < 60000) { await pg.waitForTimeout(500); if (await pg.evaluate(() => !!(window.__lf && window.__lf.envio))) break; }
  await nav.close(); srv.close(); api.close();
  let falhas = 0; const check = (c, m) => { console.log((c ? 'ok  ' : 'FALHOU ') + m); if (!c) falhas++; };
  const nomes = rec.map((p) => p.nome).sort();
  check(JSON.stringify(nomes) === JSON.stringify(['BICAMA', 'COLCHONETE EM NAPA', 'COLCHÃO EM NAPA']), 'só os 3 produtos (frase de propaganda fora): ' + JSON.stringify(nomes));
  check(rec.every((p) => p.categoria === 'Linha Napa'), 'categoria sem "- Marca - Institucional": ' + JSON.stringify(rec.map((p) => p.categoria)));
  check(rec.every((p) => !/»|read more|detalhes do produto/i.test(p.descricao || '')), 'descrição sem "Read More »"/"Detalhes do Produto »": ' + JSON.stringify(rec.map((p) => p.descricao)));
  const bi = rec.filter((p) => p.nome === 'BICAMA')[0] || {};
  check(/^bICAMA com gavetas\.?$/.test(bi.descricao || ''), 'palavra repetida sai: ' + JSON.stringify(bi.descricao));
  check(forn && forn.nome === 'Luckteste', 'nome do fornecedor: ' + JSON.stringify(forn && forn.nome));
  process.exit(falhas ? 1 : 0);
})();
