// Site institucional com páginas feitas para buscador (menu "Informações") e uma página-artigo de propaganda:
// cada assunto vira UM produto com nome limpo; seções de propaganda, marca sozinha e "… na zona leste" não viram produto
const http = require('http'); const fs = require('fs');
const { chromium } = require('playwright');
const EXTRATOR = fs.readFileSync(process.argv[2] || require('path').join(__dirname, '..', '..', 'frontend', 'public', 'js', 'leitor-completo.js'), 'utf8');
const SEO = {
  '/comprar-papel-higienico-atacado': 'Comprar papel higiênico por atacado',
  '/fabrica-de-papel-higienico-em-campinas': 'Fábrica de papel higiênico em campinas',
  '/distribuidor-de-papel-toalha-em-sp': 'Distribuidor de papel toalha em sp',
  '/fornecedor-de-lencol-hospitalar': 'Fornecedor de lençol hospitalar',
  '/lencol-hospitalar-50x70': 'Lençol hospitalar 50x70',
  '/distribuidor-autorizado-abb': 'Distribuidor autorizado ABB',
  '/papel-toalha-na-zona-leste': 'Papel toalha na zona leste'
};
const LINHAS = {
  '/papel-toalha-interfolha-2-dobras': ['Papel Toalha Interfolha 2 dobras', 'Papel toalha interfolha 2 dobras, 100% celulose virgem, fardo com 1000 folhas de 20x21 cm.'],
  '/papel-higienico-rolao': ['Papel Higiênico Rolão', 'Papel higiênico institucional em rolão de 300 metros, folha dupla, caixa com 8 rolos.'],
  '/lencol-hospitalar': ['Lençol Hospitalar', 'Lençol hospitalar descartável de papel, rolo 50 cm x 50 m, para macas e consultórios.']
};
const nav = '<nav><ul><li><a href="/">Home</a></li><li><a href="/produtos">Produtos</a><ul>' +
  Object.keys(LINHAS).map((u) => '<li><a href="' + u + '">' + LINHAS[u][0] + '</a></li>').join('') + '</ul></li>' +
  '<li><a href="#">Informações</a><ul>' + Object.keys(SEO).map((u) => '<li><a href="' + u + '">' + SEO[u] + '</a></li>').join('') +
  '<li><a href="/sacos-de-lixo">Sacos de lixo hospitalares</a></li></ul></li><li><a href="/contato">Contato</a></li></ul></nav>';
const lista = 'Conheça todas as Informações da Prímula Teste: ' + Object.values(SEO).join(' ');
function pag(titulo, corpo, desc) {
  return '<!doctype html><html><head><meta charset="utf-8"><title>' + titulo + ' - Prímula Teste</title>' +
    '<meta name="description" content="' + (desc || 'Home - Há mais de 20 anos convertendo papéis institucionais para empresas e hospitais.') + '">' +
    '<meta property="og:site_name" content="Prímula Teste"></head><body><header>' + nav + '</header><main>' + corpo + '</main>' +
    '<footer><p>Prímula Teste Indústria de Papéis · Telefone (11) 3787-9999 · contato@primulateste.com.br</p></footer></body></html>';
}
const srv = http.createServer((q, r) => {
  const u = q.url.split('?')[0];
  const ok = (h) => { r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); r.end(h); };
  if (u === '/') return ok(pag('Início', '<h1>Prímula Teste</h1><p>Papéis institucionais para empresas.</p>'));
  if (u === '/contato') return ok(pag('Contato', '<h1>Contato</h1><p>Telefone (11) 3787-9999</p>'));
  if (u === '/produtos') return ok(pag('Produtos', '<h1>Produtos</h1><ul>' + Object.keys(LINHAS).map((k) => '<li><a href="' + k + '">' + LINHAS[k][0] + '</a></li>').join('') + '</ul>'));
  if (LINHAS[u]) return ok(pag(LINHAS[u][0], '<h1>' + LINHAS[u][0] + '</h1><p>' + LINHAS[u][1] + '</p><p>Embalagem própria para reposição em banheiros de alto tráfego.</p>'));
  if (SEO[u]) return ok(pag(SEO[u], '<h1>' + SEO[u] + '</h1><p>' + lista + '</p><p>' + SEO[u] + ' com entrega rápida e preço de fábrica para empresas.</p>'));
  if (u === '/sacos-de-lixo') {
    return ok(pag('Sacos de lixo hospitalares', '<h1>Sacos de lixo hospitalares</h1><p>Sacos para resíduos de serviços de saúde conforme a NBR 9191, em polietileno branco leitoso com simbologia de risco biológico.</p>' +
      '<h2>5 Saco de Lixo Hospitalar — Linha Técnica Prímula</h2><p>Linha técnica com laudo por lote.</p>' +
      '<h3>🔴 Grupo A — Resíduos Infectantes</h3><p>Saco branco leitoso com espessura mínima de 0,10 mm.</p>' +
      '<h3>Para Condomínios</h3><p>100L a 240L para coletores prediais.</p>' +
      '<h3>Até 40% mais barato</h3><p>Sem margens de distribuidor.</p>' +
      '<h2>11 Perguntas Frequentes — Prímula</h2><p>Vendemos para pessoa física e CNPJ.</p>'));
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
  await new Promise((r) => srv.listen(4140, '127.0.0.1', r)); await new Promise((r) => api.listen(4141, '127.0.0.1', r));
  const nav2 = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });
  const pg = await nav2.newPage(); await pg.goto('http://127.0.0.1:4140/');
  await pg.evaluate((c) => { window.__lfCfg = { enviar: { token: 'x', api: 'http://127.0.0.1:4141' } }; (0, eval)(c); }, EXTRATOR);
  const t0 = Date.now(); while (Date.now() - t0 < 90000) { await pg.waitForTimeout(600); if (await pg.evaluate(() => !!(window.__lf && window.__lf.envio && (window.__lf.envio.ok || window.__lf.envio.erro)))) break; }
  const st = await pg.evaluate(() => ({ estado: __lf.estado(), org: __lf.organizado }));
  await nav2.close(); srv.close(); api.close();
  const nomes = rec.map((p) => p.nome).sort();
  const esperados = ['Lençol Hospitalar', 'Lençol hospitalar 50x70', 'Papel Higiênico Rolão', 'Papel Toalha Interfolha 2 dobras', 'Papel higiênico', 'Papel toalha', 'Sacos de lixo hospitalares'].sort();
  const proibidos = nomes.filter((n) => /comprar|f[aá]brica|distribuidor|fornecedor|zona leste|abb|40%|perguntas|grupo a|^5 |condom/i.test(n));
  let falhas = 0;
  const check = (c, m) => { console.log((c ? 'ok  ' : 'FALHOU ') + m); if (!c) falhas++; };
  check(JSON.stringify(nomes) === JSON.stringify(esperados), 'produtos certos: ' + JSON.stringify(nomes));
  check(!proibidos.length, 'nada de propaganda/página de buscador: ' + JSON.stringify(proibidos));
  const ph = rec.filter((p) => p.nome === 'Papel higiênico')[0] || {};
  check(!/Conheça todas/.test(ph.descricao || ''), 'descrição que só lista as outras páginas sai: ' + JSON.stringify(ph.descricao || ''));
  check(forn && /^Há mais de 20 anos/.test(forn.especialidade || ''), 'descrição do fornecedor sem "Home - ": ' + JSON.stringify(forn && forn.especialidade));
  console.log('  ' + st.estado + ' · fontes ' + JSON.stringify(st.org && st.org.fontes));
  process.exit(falhas ? 1 : 0);
})();
