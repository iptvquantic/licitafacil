// Nome do fornecedor: combina com o domínio, nunca página de erro nem frase do título
const http = require('http'); const fs = require('fs');
const { chromium } = require('playwright');
const EXTRATOR = fs.readFileSync(process.argv[2] || require('path').join(__dirname, '..', '..', 'frontend', 'public', 'js', 'leitor-completo.js'), 'utf8');
const sites = {
  'dalponte.teste': { cab: '<title>Dalponte - Onde tem futebol, tem Dalponte</title><meta property="og:site_name" content="Chuteira Society">', esperado: 'Dalponte' },
  'fadix.teste': { cab: '<title>Materiais para Borracharia e Oficinas - Loja no RJ</title><script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Person","name":"Felipe"}]}</script>', rodape: '© 2024 Fadix Distribuidora. Todos os direitos reservados.', esperado: 'Fadix Distribuidora' },
  'lojapettour.teste': { cab: '<title>Caixas para cachorro</title>', rodape: 'Copyright 2025', esperado: 'Pettour' },
  'acusticario.teste': { cab: '<title>ESPUMA ACÚSTICA | Acústica rio</title><meta property="og:site_name" content="Acústica rioAcústica rio">', esperado: 'Acústica rio' },
  'kagiva.teste': { cab: '<title>Site indisponível</title>', esperado: 'Kagiva' },
  'csl.teste': { cab: '<title>Home</title>', esperado: 'CSL' },
  'luckspuma.teste': { cab: '<title>Home - Luckspuma - Institucional</title><meta property="og:site_name" content="Luckspuma - Institucional"><meta name="description" content="Campos com (*) são de preenchimento obrigatório.">', esperado: 'Luckspuma', esp: null },
  'acrocabos.teste': { cab: '<title>Acro Cabos</title><meta name="description" content="Home. Distribuidora de cabos de aço e acessórios para amarração e elevação.">', esperado: 'Acro Cabos', esp: /^Distribuidora de cabos/ },
  'topcintos.teste': { cab: '<title>Top Cintos</title><meta name="description" content="(11) 5028-6427 Home Empresa Nossa História Conheça nossa trajetória Diretrizes Estratégicas Produtos Contato">', esperado: 'Top Cintos', esp: null }
};
const srv = http.createServer((q, r) => {
  const host = (q.headers.host || '').split(':')[0].replace(/^www\./, '');
  const s = sites[host];
  if (!s) { r.writeHead(404); return r.end(); }
  const u = q.url.split('?')[0];
  const html = (corpo) => { r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); r.end('<!doctype html><html><head><meta charset="utf-8">' + s.cab + '</head><body><nav><a href="/">Início</a> <a href="/produto/item-um">Item</a></nav>' + corpo + '<footer>' + (s.rodape || '') + ' Tel (21) 3333-4444</footer></body></html>'); };
  if (u === '/') return html('<h1>Bem-vindo</h1><p>Texto da página inicial com mais de trinta caracteres.</p>');
  if (u === '/produto/item-um') return html('<div class="product-page"><h1>Produto de teste 2,5 mm</h1><p>Código: AB123. Descrição do produto de teste.</p></div>');
  r.writeHead(404); r.end();
});
const nomes = {}; const esps = {};
const api = http.createServer((req, res) => {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, X-Coleta', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { const j = JSON.parse(b); if (j.fornecedor) { nomes[j.dominio] = j.fornecedor.nome; esps[j.dominio] = j.fornecedor.especialidade || null; } res.writeHead(200, Object.assign({ 'Content-Type': 'application/json' }, cors)); res.end('{"ok":true,"fornecedor_id":1,"catalogo_id":1}'); });
});
(async () => {
  await new Promise((r) => srv.listen(4110, '127.0.0.1', r)); await new Promise((r) => api.listen(4111, '127.0.0.1', r));
  const nav = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox', '--host-resolver-rules=MAP *.teste 127.0.0.1'] });
  for (const host of Object.keys(sites)) {
    const pag = await nav.newPage();
    await pag.goto('http://www.' + host + ':4110/');
    await pag.evaluate((c) => { window.__lfCfg = { enviar: { token: 'x', api: 'http://127.0.0.1:4111' } }; (0, eval)(c); }, EXTRATOR);
    const t0 = Date.now(); while (Date.now() - t0 < 40000) { await pag.waitForTimeout(500); if (await pag.evaluate(() => !!(window.__lf && window.__lf.envio))) break; }
    await pag.close();
  }
  await nav.close(); srv.close(); api.close();
  let falhas = 0;
  for (const host of Object.keys(sites)) {
    const n = nomes[host]; const e = esps[host]; const x = sites[host];
    const okEsp = !('esp' in x) || (x.esp === null ? !e : x.esp.test(e || ''));
    const ok = n === x.esperado && okEsp; if (!ok) falhas++;
    console.log((ok ? 'ok  ' : 'FALHOU ') + host + ' → ' + n + ' (esperado ' + x.esperado + ')' + ('esp' in x ? ' · descrição ' + JSON.stringify(e) : ''));
  }
  process.exit(falhas ? 1 : 0);
})();
