// Sessão que não vence com o uso (3.9.0): renovação diária, senha trocada derruba os outros aparelhos, tokens antigos
// continuam valendo, assinatura e algoritmo conferidos, senha mínima e login de e-mail inexistente.
// Precisa da API no ar (BASE) e do mesmo JWT_SECRET no ambiente.
const path = require('path');
const jwt = require(path.join(__dirname, '..', 'backend', 'node_modules', 'jsonwebtoken'));
const BASE = process.env.BASE || 'http://localhost:3000', SEGREDO = process.env.JWT_SECRET;
let ok = 0, falhas = 0;
function check(c, msg, extra) { if (c) { ok++; console.log('  ✓ ' + msg); } else { falhas++; console.log('  ✗ ' + msg + (extra !== undefined ? ' → ' + JSON.stringify(extra).slice(0, 300) : '')); } }
async function api(method, rota, body, token, extra) {
  const r = await fetch(BASE + rota, { method, headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}, extra || {}), body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch (_) { /* sem corpo */ }
  return { s: r.status, j, nova: r.headers.get('x-sessao'), expoe: r.headers.get('access-control-expose-headers') };
}
const dia = 24 * 3600, agora = () => Math.floor(Date.now() / 1000);
(async () => {
  const mail = 'sessao' + Date.now() + '@teste.com';
  let r = await api('POST', '/api/auth/cadastro', { nome: 'Sessão', email: mail, senha: 'curta12' });
  check(r.s === 400 && /8 caracteres/.test(r.j.error), 'senha com menos de 8 caracteres é recusada', r);
  r = await api('POST', '/api/auth/cadastro', { nome: 'Sessão', email: mail, senha: 'segredo12' });
  const T1 = r.j.token, d1 = jwt.decode(T1);
  check(r.s === 201 && d1.exp - d1.iat === 365 * dia && /^[0-9a-f]{24}$/.test(d1.sv), 'token de 1 ano com a marca da senha', d1);
  check(!JSON.stringify(d1).includes('$2'), 'o token não leva a senha nem o hash');
  r = await api('GET', '/api/auth/me', null, T1);
  check(r.s === 200 && !r.nova, 'no mesmo dia: não gera token novo a cada chamada');
  check(!('senha' in r.j), '/me não devolve a senha');

  // o mesmo usuário com um token de 3 dias atrás
  const velho = jwt.sign({ id: d1.id, email: d1.email, sv: d1.sv, iat: agora() - 3 * dia }, SEGREDO, { expiresIn: '365d' });
  r = await api('GET', '/api/auth/me', null, velho, { Origin: 'https://licitafacil-one.vercel.app' });
  check(r.s === 200 && r.nova && jwt.decode(r.nova).iat >= agora() - 5, 'token de 3 dias: a resposta traz um novo (a validade recomeça)', r.nova);
  check(/X-Sessao/i.test(r.expoe || ''), 'o site consegue ler a renovação também na API reserva (outro domínio)', r.expoe);

  // token do formato antigo (7 dias, sem a marca)
  const antigo = jwt.sign({ id: d1.id, email: d1.email }, SEGREDO, { expiresIn: '7d' });
  r = await api('GET', '/api/fornecedores', null, antigo);
  check(r.s === 200 && r.nova && jwt.decode(r.nova).sv === d1.sv, 'quem já estava logado antes da mudança continua, com o token trocado sozinho');

  // assinatura e algoritmo
  r = await api('GET', '/api/auth/me', null, jwt.sign({ id: d1.id, email: d1.email }, 'outro-segredo', { expiresIn: '7d' }));
  check(r.s === 401 && r.j.code === 'TOKEN_INVALID', 'token assinado com outro segredo é recusado', r.j);
  const semAssinatura = Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url') + '.' + Buffer.from(JSON.stringify({ id: d1.id, exp: agora() + 999 })).toString('base64url') + '.';
  r = await api('GET', '/api/auth/me', null, semAssinatura);
  check(r.s === 401, 'token sem assinatura (alg none) é recusado');
  r = await api('GET', '/api/auth/me', null, jwt.sign({ id: d1.id, email: d1.email, sv: 'f'.repeat(24) }, SEGREDO, { expiresIn: '365d' }));
  check(r.s === 401 && r.j.code === 'SESSAO_ENCERRADA' && !r.nova, 'marca de senha errada: sessão encerrada e nada é renovado', r.j);
  r = await api('GET', '/api/auth/me', null, jwt.sign({ id: d1.id, email: d1.email, iat: agora() - 9 * dia }, SEGREDO, { expiresIn: '7d' }));
  check(r.s === 401 && r.j.code === 'TOKEN_EXPIRED', 'token vencido é recusado');

  // troca de senha: este aparelho continua, os outros saem
  const outro = (await api('POST', '/api/auth/login', { email: mail, senha: 'segredo12' })).j.token;
  r = await api('PUT', '/api/auth/perfil', { nome: 'Sessão', senha_atual: 'segredo12', senha_nova: 'nova12' }, T1);
  check(r.s === 400 && /8 caracteres/.test(r.j.error), 'senha nova curta é recusada');
  r = await api('PUT', '/api/auth/perfil', { nome: 'Sessão', senha_atual: 'segredo12', senha_nova: 'nova12345' }, T1);
  const T2 = r.nova;
  check(r.s === 200 && T2 && jwt.decode(T2).sv !== d1.sv, 'trocar a senha devolve a sessão nova para este aparelho');
  check((await api('GET', '/api/auth/me', null, T2)).s === 200, 'este aparelho continua logado');
  const r1 = await api('GET', '/api/auth/me', null, T1), r2 = await api('GET', '/api/auth/me', null, outro);
  check(r1.s === 401 && r2.s === 401 && r2.j.code === 'SESSAO_ENCERRADA' && /senha.*trocada/.test(r2.j.error), 'os outros aparelhos saem na hora, com o motivo', r2.j);
  // token velho + troca de senha na mesma chamada: vale a sessão da senha nova, não a renovação do dia
  const velho2 = jwt.sign({ id: d1.id, email: d1.email, sv: jwt.decode(T2).sv, iat: agora() - 3 * dia }, SEGREDO, { expiresIn: '365d' });
  r = await api('PUT', '/api/auth/perfil', { senha_atual: 'nova12345', senha_nova: 'outra12345' }, velho2);
  check(r.s === 200 && (await api('GET', '/api/auth/me', null, r.nova)).s === 200, 'troca de senha com token de outro dia: a sessão devolvida vale');

  const t0 = Date.now(); r = await api('POST', '/api/auth/login', { email: mail, senha: 'errada123' }); const tErrada = Date.now() - t0;
  const t1 = Date.now(); const rn = await api('POST', '/api/auth/login', { email: 'nao-existe-' + mail, senha: 'errada123' }); const tInexistente = Date.now() - t1;
  check(r.s === 401 && rn.s === 401 && r.j.error === rn.j.error && tInexistente > tErrada * 0.4, `e-mail inexistente e senha errada: mesma resposta e tempo parecido (${tInexistente} × ${tErrada} ms)`);
  console.log('\nRESULTADO SESSAO: ' + ok + ' ok, ' + falhas + ' falha(s)');
  process.exit(falhas ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
