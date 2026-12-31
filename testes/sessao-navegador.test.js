// A conta não cai por causa da internet (3.9.0): servidor fora, página de bloqueio no caminho e servidor reserva que não
// reconhece a sessão não tiram a pessoa do sistema; o login espera o servidor; a sessão renovada é guardada.
// Precisa só do site em SITE (a API é simulada). Uso: SITE=http://localhost:8090 node testes/sessao-navegador.test.js
const { chromium } = require('playwright');
const SITE = process.env.SITE || 'http://localhost:8090', NAVEGADOR = process.env.CHROMIUM || undefined;
const RESERVA = /localhost|127\.0\.0\.1/.test(SITE) ? 'http://localhost:3000' : 'https://licitafacil-api-kxks.onrender.com'; // o mesmo de utils.js
let ok = 0, falhas = 0;
function check(c, msg) { if (c) { ok++; console.log('  ✓ ' + msg); } else { falhas++; console.log('  ✗ ' + msg); } }
const espera = ms => new Promise(r => setTimeout(r, ms));
const usuario = { id: 1, nome: 'Cliente Teste', email: 'c@teste.com', plano: 'mensal', status: 'ativo', acesso: 'ativo', admin: false, dias_restantes: 20, planos: {} };
(async () => {
  const b = await chromium.launch({ executablePath: NAVEGADOR });
  // srv.modo: 'ok' | 'fora' | 'bloqueio' (401 em HTML de antivírus/rede) | 'reserva' (principal fora; reserva não reconhece) | 'encerrada'
  async function abrir(srv, pagina, token) {
    const ctx = await b.newContext({ locale: 'pt-BR', viewport: { width: 1280, height: 800 } });
    await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
    if (token) await ctx.addInitScript(t => { try { if (!sessionStorage.getItem('_s')) { sessionStorage.setItem('_s', '1'); localStorage.setItem('lf_token', t); } } catch (e) { /* ignora */ } }, token);
    srv.chamadas = [];
    await ctx.route(u => /\/api\//.test(u.pathname), r => {
      const u = new URL(r.request().url()), reserva = u.origin === RESERVA, cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-expose-headers': 'X-Sessao' };
      if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
      const J = (o, s, h) => r.fulfill({ status: s || 200, headers: Object.assign({ 'content-type': 'application/json' }, cors, h || {}), body: JSON.stringify(o) });
      srv.chamadas.push(r.request().method() + ' ' + (reserva ? 'reserva' : '') + u.pathname);
      if (srv.modo === 'fora' || (srv.modo === 'reserva' && !reserva)) return r.abort('connectionfailed');
      if (/health/.test(u.pathname)) return J({ status: 'ok', db: 'ok', config: { banco: true, jwt: true }, version: '3.9.0' });
      if (srv.modo === 'reserva') return J({ error: 'Sessão inválida. Entre novamente.', code: 'TOKEN_INVALID' }, 401);
      if (srv.modo === 'bloqueio') return r.fulfill({ status: 401, contentType: 'text/html', body: '<h1>Acesso bloqueado pela rede</h1>' });
      if (srv.modo === 'encerrada') return J({ error: 'A senha desta conta foi trocada. Entre com a senha nova.', code: 'SESSAO_ENCERRADA' }, 401);
      if (/auth\/login/.test(u.pathname)) {
        if (srv.falhas > 0) { srv.falhas--; return r.abort('connectionfailed'); }
        if (/errada/.test(r.request().postData() || '')) return J({ error: 'E-mail ou senha incorretos.' }, 401);
        return J({ ok: true, token: 'novo.login', usuario });
      }
      if (/auth\/me/.test(u.pathname)) return J(usuario, 200, srv.renova ? { 'x-sessao': srv.renova } : {});
      return J({ fornecedores: [], etiquetas: [], paleta: [], total: 0, total_fornecedores: 0, total_produtos: 0, total_catalogos: 0 });
    });
    const p = await ctx.newPage();
    p.on('pageerror', e => { falhas++; console.log('  ✗ erro na página: ' + e.message); });
    await p.goto(SITE + pagina, { waitUntil: 'load' });
    return p;
  }
  const estado = p => p.evaluate(() => ({ url: location.pathname + location.hash, token: localStorage.getItem('lf_token'), nome: (document.getElementById('user-nome') || {}).textContent || '', aviso: (document.getElementById('banners') || {}).textContent || '', erro: (document.getElementById('erro-msg') || {}).textContent || '' }));
  async function ate(p, f, ms) { const fim = Date.now() + (ms || 20000); let s; do { s = await estado(p).catch(() => ({ url: '', token: null, nome: '', aviso: '', erro: '' })); if (f(s)) return s; await espera(200); } while (Date.now() < fim); return s; }

  console.log('1) Servidor fora com a conta aberta');
  {
    const srv = { modo: 'fora' }, p = await abrir(srv, '/#fornecedores', 'tok.antigo');
    let s = await ate(p, x => /Continuo tentando/.test(x.aviso), 40000);
    check(s.url === '/#fornecedores' && s.token === 'tok.antigo' && /Continuo tentando/.test(s.aviso), 'fica no sistema, com o aviso de que continua tentando (não vai para o login)');
    srv.modo = 'ok'; srv.renova = 'tok.renovado';
    s = await ate(p, x => x.nome === 'Cliente Teste', 45000);
    check(s.nome === 'Cliente Teste' && !/Continuo tentando/.test(s.aviso), 'servidor voltou: abre sozinho');
    check(s.token === 'tok.renovado', 'a sessão renovada pela API fica guardada');
    await p.context().close();
  }
  console.log('2) Bloqueio no caminho e servidor reserva');
  {
    const srv = { modo: 'bloqueio' }, p = await abrir(srv, '/', 'tok.a');
    const s = await ate(p, x => /bloqueou|Continuo/.test(x.aviso), 40000);
    check(s.url === '/' && s.token === 'tok.a' && /bloqueou o acesso/.test(s.aviso), 'página de bloqueio (401 que não é da API) não encerra a sessão');
    await p.context().close();
  }
  {
    const srv = { modo: 'reserva' }, p = await abrir(srv, '/', 'tok.b');
    let s = await ate(p, x => /reserva não reconheceu/.test(x.aviso), 40000);
    check(s.url === '/' && s.token === 'tok.b' && /reserva não reconheceu/.test(s.aviso), 'servidor reserva que não reconhece a sessão não tira a pessoa da conta');
    srv.modo = 'ok'; s = await ate(p, x => x.nome === 'Cliente Teste', 45000);
    check(s.nome === 'Cliente Teste' && s.token === 'tok.b', 'principal voltou: abre com a mesma sessão');
    await p.context().close();
  }
  console.log('3) Sessão encerrada de verdade');
  {
    const srv = { modo: 'encerrada' }, p = await abrir(srv, '/#config', 'tok.c');
    let s = await ate(p, x => /login\.html/.test(x.url) && x.erro, 20000);
    check(/login\.html/.test(s.url) && !s.token && /senha desta conta foi trocada/.test(s.erro), 'vai para o login com o motivo');
    srv.modo = 'ok'; await p.fill('#email', 'c@teste.com'); await p.fill('#senha', 'segredo12'); await p.click('#btn-login');
    s = await ate(p, x => x.nome === 'Cliente Teste', 15000);
    check(s.url === '/#config' && s.token === 'novo.login', 'depois de entrar, volta para a mesma tela');
    await p.context().close();
  }
  console.log('4) Login');
  {
    const srv = { modo: 'ok', falhas: 1 }, p = await abrir(srv, '/login.html');
    await p.fill('#email', 'c@teste.com'); await p.fill('#senha', 'segredo12'); await p.click('#btn-login');
    const s = await ate(p, x => x.nome === 'Cliente Teste', 15000);
    check(s.nome === 'Cliente Teste' && srv.chamadas.filter(c => /login/.test(c)).length === 2, 'uma falha de rede: tenta de novo sozinho e entra');
    await p.context().close();
  }
  {
    const srv = { modo: 'fora' }, p = await abrir(srv, '/login.html');
    await p.fill('#email', 'c@teste.com'); await p.fill('#senha', 'segredo12'); await p.click('#btn-login');
    let s = await ate(p, x => /continuo tentando e entro sozinho/.test(x.erro), 60000);
    check(/não respondeu/.test(s.erro) && /entro sozinho/.test(s.erro), 'servidor fora: explica e continua tentando');
    srv.modo = 'ok'; s = await ate(p, x => x.nome === 'Cliente Teste', 40000);
    check(s.nome === 'Cliente Teste', 'servidor voltou: entra sozinho');
    await p.context().close();
  }
  {
    const srv = { modo: 'ok' }, p = await abrir(srv, '/login.html');
    await p.fill('#email', 'c@teste.com'); await p.fill('#senha', 'errada123'); await p.click('#btn-login');
    const s = await ate(p, x => x.erro, 8000);
    check(/E-mail ou senha incorretos/.test(s.erro) && srv.chamadas.filter(c => /login/.test(c)).length === 1, 'senha errada: responde na hora, sem repetir');
    await p.context().close();
  }
  {
    const srv = { modo: 'ok' }, p = await abrir(srv, '/login.html');
    const csp = await p.evaluate(async () => { const s = document.createElement('script'); s.textContent = 'window.__injetado = 1'; document.body.appendChild(s); return { rodou: !!window.__injetado, cab: (await fetch('/login.html')).headers.get('content-security-policy') || '' }; });
    check(!csp.rodou && /script-src 'self'/.test(csp.cab), 'política de segurança: script injetado na página não roda');
    await p.context().close();
  }
  await b.close();
  console.log('\nRESULTADO SESSAO NAVEGADOR: ' + ok + ' ok, ' + falhas + ' falha(s)');
  process.exit(falhas ? 1 : 0);
})().catch(e => { console.error('ERRO GERAL', e); process.exit(2); });
