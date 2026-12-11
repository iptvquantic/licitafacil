// Proteção do banco: com o banco "cheio" (limite baixo de teste), a leitura completa do site não grava nada e avisa
// Sobe a própria API na porta 3021 com COLETA_LIMITE_BANCO_MB=1. Precisa de DATABASE_URL e JWT_SECRET de um Postgres de teste.
'use strict';
const path = require('path');
const { spawn } = require('child_process');
const PORTA = 3021;
const BASE = 'http://localhost:' + PORTA;
let ok = 0, falhas = 0;
function check(c, msg, extra) { if (c) { ok++; console.log('  ✓ ' + msg); } else { falhas++; console.log('  ✗ ' + msg + (extra ? ' → ' + JSON.stringify(extra).slice(0, 300) : '')); } }
async function api(method, caminho, body, token, cab) {
  const h = Object.assign({ 'Content-Type': 'application/json' }, cab || {});
  if (token) h.Authorization = 'Bearer ' + token;
  const r = await fetch(BASE + caminho, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch (_) {}
  return { s: r.status, j };
}
(async () => {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'backend', 'src', 'server.js')], {
    env: Object.assign({}, process.env, { PORT: String(PORTA), COLETA_LIMITE_BANCO_MB: '1', NODE_ENV: 'test' }), stdio: 'ignore' });
  try {
    for (let i = 0; i < 40; i++) { try { const r = await fetch(BASE + '/api/health'); if (r.ok) break; } catch (_) {} await new Promise((r) => setTimeout(r, 250)); }
    const suf = Date.now();
    let r = await api('POST', '/api/auth/cadastro', { nome: 'Banco Cheio', email: 'cheio' + suf + '@teste.com', senha: 'segredo1' });
    const A = r.j.token;
    r = await api('POST', '/api/coleta/token', {}, A);
    const CH = r.j && r.j.token;
    check(!!CH, 'chave de envio criada');
    r = await api('POST', '/api/coleta/enviar', { dominio: 'cheioteste.com.br', fornecedor: { nome: 'Cheio Teste' },
      produtos: [{ nome: 'Cabo PP 3x2,5', codigo: 'PP325' }] }, null, { 'X-Coleta': CH });
    check(r.s === 507 && r.j && r.j.code === 'BANCO_CHEIO' && /quase cheio/.test(r.j.error || ''), 'banco acima do limite: 507 BANCO_CHEIO com aviso claro', r);
    r = await api('GET', '/api/fornecedores', null, A);
    check(r.s === 200 && !(r.j.fornecedores || []).length, 'nada foi gravado (nenhum fornecedor criado)', r.j);
    // releitura vazia (sem produtos) não grava nada e continua respondendo normalmente
    r = await api('POST', '/api/coleta/enviar', { dominio: 'cheioteste.com.br', fornecedor: { nome: 'Cheio Teste' }, produtos: [] }, null, { 'X-Coleta': CH });
    check(r.s !== 507, 'envio sem produtos não esbarra na trava', r);
  } finally { srv.kill(); }
  console.log('\nRESULTADO BANCO CHEIO: ' + ok + ' ok, ' + falhas + ' falha(s)');
  process.exit(falhas ? 1 : 0);
})();
