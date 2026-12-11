// Releitura de site bloqueado ("atividade suspeita", 404): não envia nada com substituir
const http = require('http'); const fs = require('fs');
const { chromium } = require('playwright');
const EXTRATOR = fs.readFileSync(process.argv[2] || require('path').join(__dirname, '..', '..', 'frontend', 'public', 'js', 'leitor-completo.js'), 'utf8');
const srv = http.createServer((q, r) => { r.writeHead(404, { 'Content-Type': 'text/html' }); r.end('<html><body>Suspected activity on the website, the URL requested is inaccessible at this time.</body></html>'); });
let posts = 0;
const api = http.createServer((req, res) => {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, X-Coleta', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  posts++; req.resume(); req.on('end', () => { res.writeHead(200, Object.assign({ 'Content-Type': 'application/json' }, cors)); res.end('{"ok":true,"fornecedor_id":1}'); });
});
(async () => {
  await new Promise((r) => srv.listen(4095, '127.0.0.1', r)); await new Promise((r) => api.listen(4096, '127.0.0.1', r));
  const nav = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });
  const pag = await nav.newPage(); await pag.goto('http://127.0.0.1:4095/');
  await pag.evaluate((c) => { window.__lfCfg = { enviar: { token: 'x', api: 'http://127.0.0.1:4096', substituir: true, corrigir: true } }; (0, eval)(c); }, EXTRATOR);
  const t0 = Date.now(); while (Date.now() - t0 < 60000) { await pag.waitForTimeout(700); if (await pag.evaluate(() => !!(window.__lf && window.__lf.envio))) break; }
  const e = await pag.evaluate(() => __lf.envio);
  await nav.close(); srv.close(); api.close();
  const ok = posts === 0 && e && e.code === 'VAZIA';
  console.log((ok ? 'ok  ' : 'FALHOU ') + 'releitura vazia não envia (posts=' + posts + ', code=' + (e && e.code) + ')');
  process.exit(ok ? 0 : 1);
})();
