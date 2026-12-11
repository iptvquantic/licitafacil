// robots.txt com várias linhas "User-agent" no mesmo grupo (Loja Integrada) + filtros ?fq= / ?sort= na listagem:
// o extrator não pode abrir endereço proibido nem gastar o tempo com filtros; os produtos têm de vir todos
const http = require('http'); const fs = require('fs');
const { chromium } = require('playwright');
const EXTRATOR = fs.readFileSync(process.argv[2] || require('path').join(__dirname, '..', '..', 'frontend', 'public', 'js', 'leitor-completo.js'), 'utf8');
const N = 9;
const ROBOTS = ['User-agent: *', 'User-agent: Googlebot', 'User-agent: ClaudeBot', 'Allow: /', 'Disallow: /conta/*',
  'Disallow: /*fq=*', 'Disallow: /*.pdf$', 'Disallow: /segredo', '', 'User-agent: BadBot', 'Disallow: /'].join('\n');
const abertos = [];
function html(titulo, corpo) { return '<!doctype html><html><head><meta charset="utf-8"><title>' + titulo + ' - Tatico Teste</title></head><body>' + corpo + '</body></html>'; }
const srv = http.createServer((q, r) => {
  const u = q.url; abertos.push(u);
  const ok = (h) => { r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); r.end(h); };
  if (u === '/robots.txt') { r.writeHead(200, { 'Content-Type': 'text/plain' }); return r.end(ROBOTS); }
  if (u === '/') return ok(html('Início', '<nav><a href="/todos">Todos os produtos</a> <a href="/segredo">Área</a> <a href="/manual.pdf">Manual</a> <a href="/contato">Contato</a></nav><h1>Tatico Teste</h1>'));
  if (u === '/contato') return ok(html('Contato', '<h1>Contato</h1><p>Telefone (21) 2222-3333</p>'));
  if (u.startsWith('/todos')) {
    let filtros = ''; for (let i = 0; i < 40; i++) filtros += '<a href="/todos?fq=M__modelo__Modelo%3AG' + i + '">Modelo G' + i + '</a> <a href="/todos?sort=preco' + i + '">Ordenar ' + i + '</a> ';
    let itens = ''; for (let i = 1; i <= N; i++) itens += '<div class="listagem-item"><a href="/coldre-tatico-modelo-' + i + '"><h3>Coldre tático modelo ' + i + '</h3></a><span class="preco">R$ ' + (100 + i) + ',00</span></div>';
    return ok(html('Todos', '<h1>Todos os produtos</h1><aside>' + filtros + '</aside><section class="produtos">' + itens + '</section>'));
  }
  const m = /^\/coldre-tatico-modelo-(\d+)$/.exec(u);
  if (m) return ok(html('Coldre tático modelo ' + m[1], '<div class="produto"><h1 class="nome-produto">Coldre tático modelo ' + m[1] + '</h1><div class="codigo-produto">SKU: CT-' + m[1] + '00</div><div class="preco-produto"><strong>R$ ' + (100 + +m[1]) + ',00</strong></div><button class="botao-comprar">Comprar</button><div id="descricao"><p>Coldre em polímero injetado, retenção nível 2, para pistola G' + m[1] + '.</p></div></div>'));
  r.writeHead(404); r.end('<h1>404</h1>');
});
let rec = [];
const api = http.createServer((req, res) => {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, X-Coleta', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { rec = rec.concat(JSON.parse(b).produtos); res.writeHead(200, Object.assign({ 'Content-Type': 'application/json' }, cors)); res.end('{"ok":true,"fornecedor_id":1,"catalogo_id":1}'); });
});
(async () => {
  await new Promise((r) => srv.listen(4130, '127.0.0.1', r)); await new Promise((r) => api.listen(4131, '127.0.0.1', r));
  const nav = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });
  const pag = await nav.newPage(); await pag.goto('http://127.0.0.1:4130/');
  await pag.evaluate((c) => { window.__lfCfg = { enviar: { token: 'x', api: 'http://127.0.0.1:4131' } }; (0, eval)(c); }, EXTRATOR);
  const t0 = Date.now(); while (Date.now() - t0 < 90000) { await pag.waitForTimeout(600); if (await pag.evaluate(() => !!(window.__lf && window.__lf.envio && (window.__lf.envio.ok || window.__lf.envio.erro)))) break; }
  const st = await pag.evaluate(() => ({ envio: __lf.envio, erros: __lf.erros, estado: __lf.estado() }));
  await nav.close(); srv.close(); api.close();
  const proibidosAbertos = abertos.filter((u) => /fq=|sort=|^\/segredo|\.pdf$|^\/conta\//.test(u));
  const nomes = rec.map((p) => p.nome).sort();
  const okProd = rec.length === N && rec.every((p) => /^Coldre tático modelo \d$/.test(p.nome));
  const ok = okProd && !proibidosAbertos.length;
  console.log((ok ? 'ok  ' : 'FALHOU ') + 'robots em grupo + filtros: produtos ' + rec.length + '/' + N + ' · proibidos abertos ' + JSON.stringify(proibidosAbertos.slice(0, 5)) + ' (' + proibidosAbertos.length + ') · páginas abertas ' + abertos.length + ' · ' + st.estado);
  if (!okProd) console.log('  nomes: ' + JSON.stringify(nomes));
  process.exit(ok ? 0 : 1);
})();
