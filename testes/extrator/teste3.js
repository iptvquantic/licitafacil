// Site de uma página só (como a Korban): menu com âncoras e a seção #produtos com cartões em carrossel
const http = require('http');
const fs = require('fs');
const { chromium } = require('playwright');
const EXTRATOR = fs.readFileSync(process.argv[2] || require('path').join(__dirname, '..', '..', 'frontend', 'public', 'js', 'leitor-completo.js'), 'utf8');
const itens = [['BORBOLETA', 'Compacta e eficiente, indicada para grandes tubulações com limitação de espaço.'], ['GAVETA', 'Utilizada para bloqueio total do fluxo com baixa perda de carga e fácil operação.'], ['ESFERA', 'Permite acionamento rápido com 1/4 de volta e vedação confiável.'], ['RETENÇÃO', 'Evita o refluxo de fluidos, protegendo equipamentos.'], ['CONTROLE', 'Regula pressão, vazão e temperatura em processos industriais.'], ['GLOBO', 'Ideal para controle de vazão, permite operações frequentes.']];
const cartoes = itens.map(([n, d]) => '<div class="item"><img src="/v.png" alt=""><h2>' + n + '</h2><h3>' + d + '</h3></div>').join('');
const pagina = '<!doctype html><html><head><meta charset="utf-8"><title>Korban Teste | Válvulas</title></head><body>' +
  '<div id="inicio"></div><nav><a href="#inicio">PÁGINA INICIAL</a> <a href="#servicos">SERVIÇOS</a> <a href="#produtos">PRODUTOS</a> <a href="#contato">CONTATO</a> <a href="https://wa.me/5521900000000">WhatsApp</a></nav>' +
  '<h1>Fabricação e Manutenção de Válvulas</h1><div id="servicos"></div><h1>Serviços Completos em Válvulas</h1>' +
  '<div class="srv"><h2>Projetos em caldeiraria e Usinagem</h2><p>Projetos sob medida.</p></div><div class="srv"><h2>Reforma e manutenção de válvulas</h2><p>Reforma completa.</p></div><div class="srv"><h2>Calibração de Válvulas de Segurança</h2><p>Com laudo.</p></div>' +
  '<h2>Soluções Industriais para os Principais Setores</h2><h2>Siderúrgicas</h2><h2>Refinarias</h2><h2>Mineradoras</h2>' +
  '<div id="produtos"></div><section><h1>Válvulas Industriais para Diversas Aplicações</h1><h3>A empresa oferece uma linha completa de válvulas industriais das principais marcas do mercado, com pronta entrega.</h3>' +
  '<div id="carrossel">' + cartoes + cartoes + '</div></section>' +
  '<div id="contato"></div><h1>Contato</h1><p>Telefone (21) 2177-0000 · contato@exemplo.com.br</p><form><input id="formNome"></form></body></html>';
const site = http.createServer((req, res) => {
  if (req.url === '/' || req.url.startsWith('/?')) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(pagina); }
  res.writeHead(404); res.end('não');
});
let recebidos = [];
const api = http.createServer((req, res) => {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, X-Coleta', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    recebidos = recebidos.concat(JSON.parse(b).produtos);
    res.writeHead(200, Object.assign({ 'Content-Type': 'application/json' }, cors)); res.end(JSON.stringify({ ok: true, fornecedor_id: 9, catalogo_id: 5 }));
  });
});
(async () => {
  await new Promise((r) => site.listen(4060, '127.0.0.1', r));
  await new Promise((r) => api.listen(4061, '127.0.0.1', r));
  const nav = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });
  const pag = await nav.newPage();
  const erros = []; pag.on('pageerror', (e) => erros.push(String(e)));
  await pag.goto('http://127.0.0.1:4060/');
  await pag.evaluate((codigo) => { window.__lfCfg = { enviar: { token: 'lfc_teste', api: 'http://127.0.0.1:4061' } }; (0, eval)(codigo); }, EXTRATOR);
  const t0 = Date.now();
  while (Date.now() - t0 < 90000) { await pag.waitForTimeout(800); if (await pag.evaluate(() => !!(window.__lf && window.__lf.envio && (window.__lf.envio.ok || window.__lf.envio.erro)))) break; }
  await nav.close(); site.close(); api.close();
  const nomes = recebidos.map((p) => p.nome);
  const ok = [];
  const conf = (c, t) => ok.push((c ? 'ok  ' : 'FALHOU ') + t);
  conf(itens.every(([n]) => nomes.some((x) => x.toUpperCase() === n)), 'os 6 tipos de válvula viraram produto: ' + JSON.stringify(nomes));
  conf(recebidos.length === 6, 'sem repetidos do carrossel nem serviços/setores: ' + recebidos.length);
  const g = recebidos.find((p) => /gaveta/i.test(p.nome)) || {};
  conf(/bloqueio total/.test(g.descricao || '') && /Válvulas Industriais/.test(g.categoria || ''), 'descrição e categoria: ' + JSON.stringify(g).slice(0, 200));
  conf(erros.length === 0, 'sem erros na página ' + erros.join(' | '));
  console.log(ok.join('\n'));
  process.exit(ok.some((x) => x.startsWith('FALHOU')) ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
