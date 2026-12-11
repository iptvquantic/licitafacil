// (a) uma página com 2 linhas por seção (como a RD International); (b) página "Nossos produtos" só com títulos (como a Zorflex)
const http = require('http');
const fs = require('fs');
const { chromium } = require('playwright');
const EXTRATOR = fs.readFileSync(process.argv[2] || require('path').join(__dirname, '..', '..', 'frontend', 'public', 'js', 'leitor-completo.js'), 'utf8');
const cab = (t) => '<!doctype html><html><head><meta charset="utf-8"><title>' + t + '</title></head><body>';
const siteA = cab('RD Teste | Borrachas e resinas') + '<nav><a href="#cotacao">Cotação</a> <a href="#produtos">Produtos</a> <a href="#equipamentos">Equipamentos</a> <a href="#sobre">Sobre</a> <a href="#contato">Contato</a></nav>' +
  '<section id="cotacao"><h2>Peça sua cotação</h2><p>Atendemos todo o Brasil.</p></section>' +
  '<section id="produtos"><h2>Duas linhas completas de matérias-primas</h2><div><h3>Borrachas e aditivos</h3><p>Borracha natural, SBR, EPDM, negro de fumo e aceleradores.</p></div><div><h3>Compósitos</h3><p>Resinas poliéster, gelcoat, manta e roving de fibra de vidro.</p></div></section>' +
  '<section id="equipamentos"><h2>Equipamentos para laminação</h2><div><h3>Laminadora Air-Less e Spray-Up</h3><p>Para laminação de fibra de vidro.</p></div><div><h3>Gelcoateadeira Air-Less e Spray-Up</h3><p>Aplicação de gelcoat.</p></div></section>' +
  '<section id="sobre"><h2>Sobre a RD</h2><p>Desde 1990.</p></section><section id="contato"><h2>Fale com a nossa equipe comercial</h2><p>(11) 4000-0000</p></section></body></html>';
const linhas = ['ABRAÇADEIRA', 'ARTEFATOS DE BORRACHA', 'BORRACHA ESPONJOSA', 'COLAS E ADESIVOS', 'CONEXÕES HIDRÁULICAS', 'CORDAS', 'CORREIAS INDUSTRIAIS', 'ENGATE RÁPIDO', 'MANGUEIRA HIDRÁULICA', 'TUBOS PU'];
const menuB = '<header><a href="/">Início</a> <a href="/zorflex/">A empresa</a> <a href="/nossos-produtos/">Nossos produtos</a> <a href="/fale-conosco/">Fale conosco</a></header>';
const cartoes = '<h2>NOSSOS PRODUTOS</h2>' + linhas.map((l) => '<div class="card"><img src="/i.jpg" alt=""><h3>' + l + '</h3></div>').join('');
const paginasB = {
  '/': cab('Zorteste | Produtos Industriais') + menuB + '<h2>Somos a</h2><h2>ZORTESTE</h2>' + cartoes + '<footer>(11) 2429-0000</footer></body></html>',
  '/zorflex/': cab('A empresa') + menuB + '<h1>A empresa</h1><p>Há 20 anos no mercado de produtos industriais em São Paulo, atendendo indústrias e comércio.</p><footer>(11) 2429-0000</footer></body></html>',
  '/nossos-produtos/': cab('Nossos produtos') + menuB + '<h1>Nossos produtos</h1>' + cartoes + '<footer>(11) 2429-0000</footer></body></html>',
  '/fale-conosco/': cab('Fale conosco') + menuB + '<h1>Fale conosco</h1><p>Telefone (11) 2429-0000, e-mail vendas@exemplo.com.br</p><footer>(11) 2429-0000</footer></body></html>'
};
const sA = http.createServer((q, r) => { if (q.url === '/') { r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return r.end(siteA); } r.writeHead(404); r.end(); });
const sB = http.createServer((q, r) => { const p = paginasB[q.url.split('?')[0]]; if (p) { r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return r.end(p); } r.writeHead(404); r.end(); });
let recebidos = {};
const api = http.createServer((req, res) => {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, X-Coleta', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    const j = JSON.parse(b); recebidos[j.dominio] = (recebidos[j.dominio] || []).concat(j.produtos);
    res.writeHead(200, Object.assign({ 'Content-Type': 'application/json' }, cors)); res.end(JSON.stringify({ ok: true, fornecedor_id: 9, catalogo_id: 5 }));
  });
});
async function rodar(nav, url) {
  const pag = await nav.newPage();
  const erros = []; pag.on('pageerror', (e) => erros.push(String(e)));
  await pag.goto(url);
  await pag.evaluate((codigo) => { window.__lfCfg = { enviar: { token: 'lfc_teste', api: 'http://127.0.0.1:4071' } }; (0, eval)(codigo); }, EXTRATOR);
  const t0 = Date.now();
  while (Date.now() - t0 < 90000) { await pag.waitForTimeout(800); if (await pag.evaluate(() => !!(window.__lf && window.__lf.envio && (window.__lf.envio.ok || window.__lf.envio.erro)))) break; }
  await pag.close();
  return erros;
}
(async () => {
  await new Promise((r) => sA.listen(4072, '127.0.0.1', r));
  await new Promise((r) => sB.listen(4073, '127.0.0.1', r));
  await new Promise((r) => api.listen(4071, '127.0.0.1', r));
  const nav = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });
  const eA = await rodar(nav, 'http://127.0.0.1:4072/');
  const eB = await rodar(nav, 'http://127.0.0.1:4073/');
  await nav.close(); sA.close(); sB.close(); api.close();
  const A = (recebidos['127.0.0.1'] || []).slice(0, 50);
  const doms = Object.keys(recebidos); if (doms.length === 1) { recebidos.b = recebidos[doms[0]].slice(4); recebidos[doms[0]] = recebidos[doms[0]].slice(0, 4); doms.push('b'); }
  const pa = recebidos[doms[0]] || [], pb = recebidos[doms[1]] || [];
  const ok = [];
  const conf = (c, t) => ok.push((c ? 'ok  ' : 'FALHOU ') + t);
  const na = pa.map((p) => p.nome);
  conf(['Borrachas e aditivos', 'Compósitos', 'Laminadora Air-Less e Spray-Up', 'Gelcoateadeira Air-Less e Spray-Up'].every((n) => na.includes(n)) && pa.length === 4, '(a) 4 linhas de 2 seções: ' + JSON.stringify(na));
  const nb = pb.map((p) => p.nome);
  conf(linhas.every((n) => nb.some((x) => x.toUpperCase() === n)) && pb.length === linhas.length, '(b) 10 linhas só com título: ' + pb.length + ' ' + JSON.stringify(nb.slice(0, 4)));
  conf(!eA.length && !eB.length, 'sem erros ' + eA.concat(eB).join(' | '));
  console.log(ok.join('\n'));
  process.exit(ok.some((x) => x.startsWith('FALHOU')) ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
