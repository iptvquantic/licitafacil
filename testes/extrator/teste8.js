// (a) página com Prototype.js antigo (map/filter trocados e toJSON nos arrays); (b) menu com linhas de produto sem a palavra "produto" (como a Conemax)
const http = require('http'); const fs = require('fs');
const { chromium } = require('playwright');
const EXTRATOR = fs.readFileSync(process.argv[2] || require('path').join(__dirname, '..', '..', 'frontend', 'public', 'js', 'leitor-completo.js'), 'utf8');
const proto = '<script>Array.prototype.each=function(f){for(var i=0;i<this.length;i++)f(this[i],i)};Array.prototype.map=function(f){var r=[];this.each(function(v,i){r.push(f(v,i))});return r};Array.prototype.filter=function(f){var r=[];this.each(function(v,i){if(f(v,i))r.push(v)});return r};Array.prototype.toJSON=function(){return "PROTO"+this.length};Array.prototype.reduce=function(){return this.length>1?this:this[0]};</script>';
const cabA = (t) => '<!doctype html><html><head><meta charset="utf-8"><title>' + t + '</title>' + proto + '</head><body><nav><a href="/">Início</a> <a href="/produtos/luvas.html">Luvas</a></nav>';
const nomesA = ['Luva nitrílica verde', 'Luva de vaqueta', 'Luva de látex amarela', 'Luva tricotada pigmentada', 'Luva de raspa cano longo', 'Luva térmica 300 graus'];
const slug = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-');
const sA = http.createServer((q, r) => {
  const u = q.url.split('?')[0]; const ok = (h) => { r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); r.end(h); };
  if (u === '/') return ok(cabA('Rio Teste EPI') + '<h1>Rio Teste EPI</h1></body></html>');
  if (u === '/produtos/luvas.html') return ok(cabA('Luvas') + '<h1>Luvas</h1>' + nomesA.map((n) => '<div class="item"><a href="/' + slug(n) + '.html">' + n + '</a></div>').join('') + '</body></html>');
  const i = nomesA.findIndex((n) => '/' + slug(n) + '.html' === u);
  if (i >= 0) return ok(cabA(nomesA[i]) + '<div class="breadcrumbs"><a href="/">Início</a> <span>></span> <a href="/produtos/luvas.html">Luvas</a> <span>></span> <span>' + nomesA[i] + '</span></div><div class="product-view"><h1>' + nomesA[i] + '</h1><p>Luva de segurança. CA 1234' + i + '. Tamanhos P ao GG.</p></div></body></html>');
  r.writeHead(404); r.end();
});
const linhas = [['mangueiras-hidraulicas-rj', 'Mangueiras Hidráulicas'], ['tubos-flexiveis-rj', 'Tubos Flexíveis'], ['conexoes-tubulares-rj', 'Conexões Tubulares'], ['juntas-expansao-rj', 'Juntas de Expansão']];
const menuB = '<nav><a href="/">Home</a> ' + linhas.map(([s1, n]) => '<a href="' + s1 + '">' + n + '</a>').join(' ') + ' <a href="trabalhe-conosco">Trabalhe Conosco</a> <a href="contato">Contato</a></nav>';
const cabB = (t) => '<!doctype html><html><head><meta charset="utf-8"><title>' + t + ' | Conemax Teste</title></head><body>' + menuB;
const sB = http.createServer((q, r) => {
  const u = q.url.split('?')[0].replace(/^\//, ''); const ok = (h) => { r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); r.end(h); };
  if (!u) return ok(cabB('Início') + '<h3>Título do Slide</h3><h2>Solicite seu orçamento!</h2></body></html>');
  const l = linhas.find(([s1]) => s1 === u);
  if (l) return ok(cabB(l[1]) + '<h1>' + l[1] + '</h1><p>Fornecemos ' + l[1].toLowerCase() + ' para indústria, com pronta entrega no Rio de Janeiro e assistência técnica.</p></body></html>');
  if (u === 'trabalhe-conosco') return ok(cabB('Trabalhe Conosco') + '<h1>Trabalhe Conosco</h1><p>Envie seu currículo para o nosso e-mail de recursos humanos.</p></body></html>');
  if (u === 'contato') return ok(cabB('Contato') + '<h1>Contato</h1><p>(21) 3000-0000 vendas@conemaxteste.com.br</p></body></html>');
  r.writeHead(404); r.end();
});
let rec = {};
const api = http.createServer((req, res) => {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, X-Coleta', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { const j = JSON.parse(b); const k = j.paginas + ':' + Date.now(); rec[req.headers['x-teste'] || 'x'] = rec[req.headers['x-teste'] || 'x'] || []; rec.ultimo = j; (rec.todos = rec.todos || []).push(j); res.writeHead(200, Object.assign({ 'Content-Type': 'application/json' }, cors)); res.end('{"ok":true,"fornecedor_id":1,"catalogo_id":1}'); });
});
async function rodar(nav, url) {
  const pag = await nav.newPage(); const erros = []; pag.on('pageerror', (e) => erros.push(String(e)));
  await pag.goto(url);
  await pag.evaluate((c) => { window.__lfCfg = { enviar: { token: 'x', api: 'http://127.0.0.1:4103' } }; (0, eval)(c); }, EXTRATOR);
  const t0 = Date.now(); while (Date.now() - t0 < 60000) { await pag.waitForTimeout(700); if (await pag.evaluate(() => !!(window.__lf && window.__lf.envio))) break; }
  const e = await pag.evaluate(() => ({ envio: __lf.envio, erros: __lf.erros }));
  await pag.close(); return { e, erros };
}
(async () => {
  await new Promise((r) => sA.listen(4101, '127.0.0.1', r)); await new Promise((r) => sB.listen(4102, '127.0.0.1', r)); await new Promise((r) => api.listen(4103, '127.0.0.1', r));
  const nav = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });
  const a = await rodar(nav, 'http://127.0.0.1:4101/');
  const corpoA = (rec.todos || [])[0];
  const b = await rodar(nav, 'http://127.0.0.1:4102/');
  const corpoB = (rec.todos || [])[1];
  await nav.close(); sA.close(); sB.close(); api.close();
  const ok = [];
  const conf = (c, t) => ok.push((c ? 'ok  ' : 'FALHOU ') + t);
  const na = corpoA && Array.isArray(corpoA.produtos) ? corpoA.produtos.map((p) => p.nome) : [];
  conf(nomesA.every((n) => na.includes(n)), '(a) Prototype.js: produtos enviados como lista: ' + JSON.stringify(na).slice(0, 120) + ' erros=' + JSON.stringify(a.e.erros).slice(0, 160));
  const nb = corpoB && Array.isArray(corpoB.produtos) ? corpoB.produtos.map((p) => p.nome) : [];
  conf(linhas.every(([, n]) => nb.includes(n)) && !nb.some((n) => /trabalhe|contato/i.test(n)), '(b) linhas do menu: ' + JSON.stringify(nb));
  console.log(ok.join('\n'));
  process.exit(ok.some((x) => x.startsWith('FALHOU')) ? 1 : 0);
})();
