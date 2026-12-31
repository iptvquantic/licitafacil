// Varredura de acessibilidade (axe-core) nas telas principais, temas escuro, claro e Matrix
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const SITE = process.env.SITE || 'http://localhost:8080';
const NAVEGADOR = process.env.CHROMIUM || undefined;
const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const TEMAS = ['dark', 'light', 'matrix'];
// Contraste só vale com a tela parada: espera as animações de entrada (finitas) terminarem
// (por evaluate: a política de segurança do site, CSP, proíbe o eval do waitForFunction)
async function esperarAnimacoes(pg) {
  for (let i = 0; i < 50; i++) {
    const parada = await pg.evaluate(function () {
      return document.getAnimations().every(function (a) {
        return a.playState !== 'running' || (a.effect && a.effect.getTiming().iterations === Infinity);
      });
    }).catch(function () { return false; });
    if (parada) return;
    await new Promise(r => setTimeout(r, 100));
  }
}
(async () => {
  const b = await chromium.launch({ executablePath: NAVEGADOR });
  const ctx = await b.newContext({ viewport: { width: 1366, height: 860 }, locale: 'pt-BR' });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  const p = await ctx.newPage();
  await p.goto(SITE + '/login.html');
  await p.fill('#email', 'admin@teste.com'); await p.fill('#senha', 'admin123'); await p.click('#btn-login');
  await p.waitForURL(SITE + '/');
  // garante um fornecedor com produtos para as telas
  const fid = await p.evaluate(async () => {
    const h = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('lf_token') };
    const r = await fetch(API_URL + '/api/fornecedores', { method: 'POST', headers: h, body: JSON.stringify({ nome: 'Acessibilidade Ltda', whatsapp: '11999998888', email: 'a@b.com.br' }) });
    const f = (await r.json()).fornecedor;
    await fetch(API_URL + '/api/extracao/texto/' + f.id, { method: 'POST', headers: h, body: JSON.stringify({ texto: 'PRODUTO 1\nNome: Cabo PP 3x2,5mm² 500V\nCódigo: PP-325\nNorma: NBR 13249\nPreço: R$ 8,90\nUnidade: metro\n\nPRODUTO 2\nNome: Cabo flexível 2,5mm²\nCódigo: FX-25\nTensão: 750V' }) });
    // etiquetas com cores claras e escuras (o contraste do texto não pode depender da cor)
    const etqs = [];
    for (const [nome, cor] of [['Amarelo ' + Date.now(), '#eab308'], ['Roxo ' + Date.now(), '#6d28d9'], ['Cinza ' + Date.now(), '#78716c']]) {
      const e = await (await fetch(API_URL + '/api/etiquetas', { method: 'POST', headers: h, body: JSON.stringify({ nome: nome, cor: cor }) })).json();
      if (e.etiqueta) etqs.push(e.etiqueta.id);
    }
    await fetch(API_URL + '/api/fornecedores/' + f.id + '/etiquetas', { method: 'PUT', headers: h, body: JSON.stringify({ etiquetas: etqs }) });
    window.__etqsTeste = etqs;
    return f.id;
  });
  const etqsTeste = await p.evaluate(() => window.__etqsTeste || []);
  const telas = [
    ['busca', SITE + '/#busca', async () => { await p.fill('#campo-busca', 'cabo PP 3x2,5mm'); await p.click('#btn-buscar'); await p.waitForSelector('#resultados .tabela'); }],
    ['busca (só parecido)', SITE + '/#busca', async () => { await p.fill('#campo-busca', 'cabo flexível 4mm 750V'); await p.click('#btn-buscar'); await p.waitForSelector('#resultados .res-forn-item.parecido'); }],
    ['cotação em lista', SITE + '/#cotacao', async () => {
      await p.fill('#cot-itens', 'cabo PP 3x2,5mm - 300 m\ncabo flexível 4mm 750V - 20 m\ncimento CP-III - 40 sacos');
      await p.click('#btn-cotacao');
      await p.waitForSelector('#cot-resultado .cot-lista');
    }],
    ['fornecedores', SITE + '/#fornecedores', async () => { await p.waitForSelector('#lista-fornecedores .tabela'); await p.waitForSelector('#filtro-etiquetas .etq-filtro'); }],
    ['fornecedores filtrados por etiqueta', SITE + '/#fornecedores', async () => {
      await p.waitForSelector('#filtro-etiquetas .etq-filtro');
      await p.click('#filtro-etiquetas .etq-filtro[data-valor="' + etqsTeste[0] + '"]');
    }, false, async () => { await p.click('#filtro-etiquetas .etq-filtro[data-valor=""]'); }],
    ['etiquetas (gerenciar e trocar a cor)', SITE + '/#fornecedores', async () => {
      await p.waitForSelector('#filtro-etiquetas .etq-gerenciar');
      await p.click('#filtro-etiquetas .etq-gerenciar');
      await p.waitForSelector('#modal-etiquetas.open #etq-lista .etq-item');
      await p.click('#etq-lista .etq-item [data-acao="etq-editar-cor"]');
      await p.waitForSelector('#etq-lista .etq-paleta');
    }, false, async () => { await p.keyboard.press('Escape'); }],
    ['etiquetas do fornecedor (janela)', SITE + '/#fornecedores', async () => {
      await p.waitForSelector('#lista-fornecedores [data-acao="etq-fornecedor"]');
      await p.click('#lista-fornecedores .tabela [data-acao="etq-fornecedor"]');
      await p.waitForSelector('#modal-etq-forn.open .etq-opcao');
    }, false, async () => { await p.keyboard.press('Escape'); }],
    ['busca filtrada por etiqueta', SITE + '/#busca', async () => {
      await p.waitForSelector('#busca-etq-area:not(.hidden)');
      await p.selectOption('#busca-etiqueta', String(etqsTeste[0]));
      await p.fill('#campo-busca', 'cabo PP 3x2,5mm'); await p.click('#btn-buscar');
      await p.waitForSelector('#resultados .filtro-ativo');
    }, false, async () => { await p.selectOption('#busca-etiqueta', ''); }],
    ['adicionar pelo site', SITE + '/#fornecedor/' + fid + '/adicionar', async () => {
      await p.waitForSelector('#painel-adicionar:not(.hidden)');
      await p.click('#painel-adicionar [data-modo="site"]');
      await p.waitForSelector('#entrada-site:not(.hidden)');
    }, false, async () => { await p.click('#painel-adicionar [data-modo="arquivo"]'); }],
    ['produtos', SITE + '/#fornecedor/' + fid, async () => { await p.waitForSelector('#tbody-produtos tr'); }],
    ['produto à mão (formulário)', SITE + '/#fornecedor/' + fid, async () => {
      await p.waitForSelector('#tbody-produtos tr');
      await p.click('#tbody-produtos [data-acao="editar-produto"]');
      await p.waitForSelector('#modal-produto.open');
      await p.click('#prod-mais summary');
    }, false, async () => {
      await p.click('#modal-produto [data-acao="fechar-modal"]');
    }],
    ['adicionar', SITE + '/#fornecedor/' + fid + '/adicionar', async () => { await p.waitForSelector('#painel-adicionar:not(.hidden)'); }],
    ['config', SITE + '/#config', async () => { await p.waitForSelector('#secao-config:not(.hidden)'); }],
    ['admin', SITE + '/#admin', async () => { await p.waitForSelector('#adm-usuarios .tabela'); }],
    ['importar', SITE + '/#importar', async () => { await p.waitForSelector('#imp-capacidades-importar .cap-linha'); }],
    // conferência de um catálogo lido (PDF já organizado: não gasta IA); um produto desmarcado para checar o contraste da linha riscada
    ['conferencia', SITE + '/#importar', async () => {
      await p.setInputFiles('#input-importar', path.join(__dirname, 'arquivos', 'catalogo-flex-fast-prompt-mestre.pdf'));
      await p.click('#imp-trabalho-importar [data-acao="imp-comecar"]');
      await p.waitForSelector('#imp-btn-salvar', { timeout: 60000 });
      await p.locator('#imp-tbody input.imp-sel').first().uncheck();
    }, false, async () => {
      await p.click('[data-acao="imp-descartar-confirmar"]');
      await p.click('#btn-confirmar-ok');
      await p.waitForSelector('#imp-entrada-importar:not(.hidden)');
    }]
  ];
  let total = 0;
  const anon = await (await b.newContext({ viewport: { width: 1366, height: 860 }, locale: 'pt-BR' })).newPage();
  await anon.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await anon.goto(SITE + '/login.html');
  for (const tema of TEMAS) {
    await anon.evaluate(t => localStorage.setItem('tema', t), tema);
    for (const pub of ['login', 'cadastro', 'planos', 'recuperar']) {
      await anon.goto(SITE + '/' + pub + '.html');
      await esperarAnimacoes(anon);
      await anon.evaluate(AXE + '; 0');
      const r = await anon.evaluate(async () => {
        const res = await axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'best-practice'], resultTypes: ['violations'] });
        return res.violations.filter(v => v.impact === 'serious' || v.impact === 'critical').map(v => v.impact + ' ' + v.id + ' (' + v.nodes.length + '): ' + v.nodes.slice(0, 3).map(n => n.target.join(' ')).join(' | '));
      });
      total += r.length;
      console.log((r.length ? '✗ ' : '✓ ') + 'pública / ' + tema + ' / ' + pub + (r.length ? '\n    ' + r.join('\n    ') : ''));
    }
  }
  await anon.evaluate(() => localStorage.setItem('tema', 'dark'));
  for (const tema of TEMAS) {
    for (const [nome, url, preparar, publica, depois] of telas) {
      if (publica && tema === 'light') continue;
      await p.evaluate(t => localStorage.setItem('tema', t), tema);
      await p.goto(url);
      if (url.indexOf('#') > 0) await p.waitForSelector('.secao:not(.hidden)');
      if (preparar) await preparar();
      await p.waitForTimeout(400);
      await esperarAnimacoes(p);
      await p.evaluate(AXE + '; 0');
      const r = await p.evaluate(async () => {
        const res = await axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'best-practice'], resultTypes: ['violations'] });
        return res.violations.filter(v => v.impact === 'serious' || v.impact === 'critical')
          .map(v => v.impact + ' ' + v.id + ' (' + v.nodes.length + '): ' + v.nodes.slice(0, 3).map(n => n.target.join(' ')).join(' | ') + ' → ' + (v.nodes[0].failureSummary || '').split('\n').slice(1, 2).join(''));
      });
      total += r.length;
      console.log((r.length ? '✗ ' : '✓ ') + tema + ' / ' + nome + (r.length ? '\n    ' + r.join('\n    ') : ''));
      if (depois) await depois();
    }
  }
  await p.evaluate(async (dados) => {
    const h = { Authorization: 'Bearer ' + localStorage.getItem('lf_token') };
    await fetch(API_URL + '/api/fornecedores/' + dados.fid, { method: 'DELETE', headers: h });
    for (const id of dados.etqs) await fetch(API_URL + '/api/etiquetas/' + id, { method: 'DELETE', headers: h });
    localStorage.setItem('tema', 'dark');
  }, { fid: fid, etqs: etqsTeste });
  await b.close();
  console.log('\nViolações graves/críticas: ' + total);
})();
