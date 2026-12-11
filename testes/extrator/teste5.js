// Loja sem JSON-LD, produtos na raiz do site (como a KomatsuPet): a página de produto tem div.product-page
const http = require('http');
const fs = require('fs');
const { chromium } = require('playwright');
const EXTRATOR = fs.readFileSync(process.argv[2] || require('path').join(__dirname, '..', '..', 'frontend', 'public', 'js', 'leitor-completo.js'), 'utf8');
const N = 300, CATS = ['caes', 'gatos', 'aves', 'roedores'];
const nomes = Array.from({ length: N }, (_, i) => 'SHAMPOO CEREJA ' + (i + 1) + ' 700ML MY PET');
const slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-');
const loja = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const html = (titulo, corpo) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end('<!doctype html><html><head><meta charset="utf-8"><title>' + titulo + '</title><meta name="description" content="' + titulo + '"></head><body><header><nav>' + CATS.map((c) => '<a href="/' + c + '">' + c + '</a>').join(' ') + '</nav></header><main>' + corpo + '</main><footer>KomatsuTeste · (11) 2222-3333 · contato@exemplo.com.br</footer></body></html>'); };
  const p = u.pathname.slice(1);
  if (!p) return html('KomatsuTeste', '<h2>Destaques</h2><a href="/dicas-para-escolher-shampoo-de-cachorro-2024">Blog</a>' + nomes.slice(0, 12).map((n) => '<div class="card"><a href="/' + slug(n) + '">' + n + '</a></div>').join(''));
  const ci = CATS.indexOf(p);
  if (ci >= 0) return setTimeout(() => html(p, '<h1>' + p + '</h1>' + nomes.filter((_, i) => i % CATS.length === ci).map((n) => '<div class="item-lista"><a href="/' + slug(n) + '">' + n + '</a></div>').join('')), 100);
  if (p === 'dicas-para-escolher-shampoo-de-cachorro-2024') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end('<!doctype html><html><head><meta charset="utf-8"><title>Dicas</title><meta property="og:type" content="article"></head><body><article><h1>Dicas para escolher shampoo de cachorro 2024</h1><time datetime="2024-01-01">1/1/2024</time><p>Texto do blog sobre shampoo com mais de trinta caracteres aqui.</p></article></body></html>'); }
  const i = nomes.findIndex((n) => slug(n) === p);
  if (i >= 0) return setTimeout(() => html(nomes[i], '<div class="abr-prod__info"><img src="/x.jpg" alt=""><h1>' + nomes[i] + '</h1><div class="descricao">Shampoo para cães e gatos, frasco de 700 ml. Referência KP' + (i + 1) + '.</div><div class="buttons-product"><a href="/conta/acessar">Entrar para ver o preço</a></div></div></div>'), 150);
  res.writeHead(404); res.end('não');
});
let recebidos = [], nomeForn = '';
const api = http.createServer((req, res) => {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, X-Coleta', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    const j = JSON.parse(b); recebidos = recebidos.concat(j.produtos); if (j.fornecedor) nomeForn = j.fornecedor.nome;
    res.writeHead(200, Object.assign({ 'Content-Type': 'application/json' }, cors));
    res.end(JSON.stringify({ ok: true, fornecedor_id: 9, fornecedor_criado: true, catalogo_id: 5 }));
  });
});
(async () => {
  await new Promise((r) => loja.listen(4080, '127.0.0.1', r));
  await new Promise((r) => api.listen(4081, '127.0.0.1', r));
  const nav = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });
  const pag = await nav.newPage();
  const erros = []; pag.on('pageerror', (e) => erros.push(String(e)));
  await pag.goto('http://127.0.0.1:4080/');
  await pag.evaluate((codigo) => { window.__lfCfg = { tempoMaxMs: 2500, tempoMaxLojaMs: 120000, enviar: { token: 'lfc_teste', api: 'http://127.0.0.1:4081' } }; (0, eval)(codigo); }, EXTRATOR);
  const t0 = Date.now();
  while (Date.now() - t0 < 120000) {
    await pag.waitForTimeout(1000);
    if (await pag.evaluate(() => !!(window.__lf && window.__lf.envio && (window.__lf.envio.ok || window.__lf.envio.erro)))) break;
  }
  const r = await pag.evaluate(() => ({ lidas: __lf.lidas, prodPag: __lf.paginasProduto, loja: !!__lf.lojaGrande, versao: __lf.versao }));
  await nav.close(); loja.close(); api.close();
  const nomesRec = new Set(recebidos.map((p) => p.nome));
  const achados = nomes.filter((n) => nomesRec.has(n)).length;
  const lixo = recebidos.filter((p) => !nomes.includes(p.nome)).map((p) => p.nome);
  const ok = [];
  const conf = (c, t) => ok.push((c ? 'ok  ' : 'FALHOU ') + t);
  conf(r.prodPag >= N, 'páginas de produto reconhecidas: ' + r.prodPag + ' de ' + N);
  conf(r.loja, 'seguiu como loja grande depois do tempo (lojaGrande=' + r.loja + ')');
  conf(achados === N, 'produtos com o nome certo: ' + achados + ' de ' + N);
  conf(lixo.length <= 5, 'itens que não são produto: ' + lixo.length + ' ' + JSON.stringify(lixo.slice(0, 6)));
  const exemplo = recebidos.find((p) => p.nome === nomes[4]) || {};
  conf(/700 ml|Referência KP5/.test(JSON.stringify(exemplo)), 'descrição do produto veio junto: ' + JSON.stringify(exemplo).slice(0, 220));
  conf(erros.length === 0, 'sem erros na página ' + erros.join(' | '));
  console.log('versão', r.versao, '· lidas', r.lidas, '· fornecedor', nomeForn);
  console.log(ok.join('\n'));
  process.exit(ok.some((x) => x.startsWith('FALHOU')) ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
