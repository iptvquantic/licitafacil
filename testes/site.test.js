// Testes da leitura do site do fornecedor ("cole o site e ele faz o resto"):
// 1) proteções do endereço (rede interna, protocolo) e leitura do HTML, sem servidor;
// 2) API /api/extracao/site contra o site falso (testes/site-falso.js, porta 4020): páginas certas, sem menu e rodapé
//    repetidos, dados da empresa, PDF do catálogo, página em latin1, gzip e redirecionamento;
// 3) a IA (OpenRouter simulado) organiza o texto do site com o prompt próprio de site.
// A API precisa rodar com NODE_ENV=test, SITE_PERMITIR_LOCAL=1 e SITE_LEITOR_EXTERNO=0 (só nos testes lê endereço local).
const path = require('path');
const BASE = process.env.BASE || 'http://localhost:3000';
const SITE = process.env.SITE_FALSO || 'http://127.0.0.1:4020';
let falhas = 0, ok = 0;
function check(cond, msg, extra) { if (cond) { ok++; console.log('  ✓ ' + msg); } else { falhas++; console.log('  ✗ ' + msg + (extra !== undefined ? ' → ' + JSON.stringify(extra).slice(0, 500) : '')); } }
async function api(method, caminho, body, token) {
  const h = { 'Content-Type': 'application/json' };
  if (token) h.Authorization = 'Bearer ' + token;
  const r = await fetch(BASE + caminho, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch (_) {}
  return { s: r.status, j };
}

(async () => {
  console.log('1) proteções e leitura do HTML (sem servidor)');
  delete process.env.SITE_PERMITIR_LOCAL; // neste processo vale a regra de produção
  const site = require(path.join(__dirname, '..', 'backend', 'src', 'services', 'site.service'));
  const bloqueados = ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.0.10', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1',
    '::1', '::', '::ffff:127.0.0.1', '::ffff:7f00:1', 'fd00::1', 'fe80::1', 'texto-qualquer'];
  const liberados = ['8.8.8.8', '172.32.0.1', '200.160.2.3', '2001:4860:4860::8888', '::ffff:8.8.8.8'];
  check(bloqueados.every(site.ipBloqueado), 'bloqueia endereços internos (IPv4, IPv6 e IPv4 dentro de IPv6)', bloqueados.filter(ip => !site.ipBloqueado(ip)));
  check(liberados.every(ip => !site.ipBloqueado(ip)), 'libera endereços públicos', liberados.filter(site.ipBloqueado));
  check(site.normalizarUrl('www.fornecedor.com.br/produtos#topo').href === 'https://www.fornecedor.com.br/produtos', 'completa https:// e tira o #');
  {
    const t0 = Date.now(); let cod = '';
    try { site.normalizarUrl('a' + ' '.repeat(2000000) + 'b'); } catch (e) { cod = e.code + e.status; }
    check(cod === 'URL400' && Date.now() - t0 < 300, 'texto gigante no lugar do endereço: recusa na hora, sem prender o servidor', [cod, Date.now() - t0]);
    const ext = require('../backend/src/services/extrator.service');
    const m = ext.mesclarFornecedores([{ nome: 'constructor' }, { nome: 'constructor' }, { nome: 'Outra' }]);
    check(m && m.nome === 'constructor' && ({}).polluted === undefined, 'nome igual a palavra reservada do JavaScript não atrapalha a junção', m);
  }
  const erros = ['', 'ftp://arquivos.fornecedor.com.br', 'javascript:alert(1)', 'http://localhost:3000', 'http://intranet', 'x'.repeat(600) + '.com']
    .map(u => { try { site.normalizarUrl(u); return 'aceitou ' + u.slice(0, 40); } catch (e) { return e.code === 'URL' && e.status === 400 ? null : 'erro errado ' + e.code; } })
    .filter(Boolean);
  check(!erros.length, 'recusa endereço vazio, ftp, javascript:, sem domínio e longo demais (400)', erros);
  check(site.decodificarEntidades('S&atilde;o Paulo &amp; Cia &#8212; &#x2014; &ccedil;&Atilde;o &nbsp;10&deg;C &copy;') === 'São Paulo & Cia — — çÃo  10°C ©', 'decodifica entidades HTML (acentos e símbolos)',
    site.decodificarEntidades('S&atilde;o Paulo &amp; Cia &#8212; &#x2014; &ccedil;&Atilde;o &nbsp;10&deg;C &copy;'));
  const a = site.analisarHtml('<html><head><title>Cabos | Loja</title><style>.x{}</style><script>var x="<p>oculto</p>";</script></head><body>' +
    '<!-- comentário --><table><tr><th>Produto</th><th>Código</th></tr><tr><td>Cabo PP 3x2,5</td><td>PP-325</td></tr></table>' +
    '<ul><li>Fio 1,5 mm²</li><li><a href="/produtos/fio-2-5" title="Fio">Fio 2,5 mm²</a></li></ul><p>Aceite os cookies</p></body></html>');
  check(a.titulo === 'Cabos | Loja' && a.linhas.indexOf('Produto | Código') >= 0 && a.linhas.indexOf('Cabo PP 3x2,5 | PP-325') >= 0,
    'tabela vira linhas "coluna | coluna"', a.linhas);
  check(a.linhas.indexOf('• Fio 1,5 mm²') >= 0 && !a.linhas.some(l => /oculto|comentário|cookies|\.x\{/.test(l)), 'lista com marcador; sem script, estilo, comentário e aviso de cookies', a.linhas);
  check(a.links.length === 1 && a.links[0].href === '/produtos/fio-2-5' && a.links[0].texto === 'Fio 2,5 mm²', 'guarda os links com o texto', a.links);
  check(site.nomeDoTitulo('Início | Energy Cabos — Fios e cabos', 'energycabos.com.br') === 'Energy Cabos', 'nome da empresa pelo título que lembra o domínio');

  console.log('2) API: lê o site falso');
  const sufixo = Date.now();
  let r = await api('POST', '/api/auth/cadastro', { nome: 'Leitora de Sites', email: 'site' + sufixo + '@teste.com', senha: 'segredo1' });
  check(r.s === 201 && r.j.token, 'cadastro', r);
  const T = r.j.token;
  r = await api('POST', '/api/extracao/site', { url: SITE + '/' });
  check(r.s === 401, 'sem login = 401', r.s);
  await fetch(SITE + '/__limpar');
  const t0 = Date.now();
  r = await api('POST', '/api/extracao/site', { url: SITE + '/' }, T);
  const ms = Date.now() - t0;
  const L = r.j || {};
  const pags = L.paginas || [];
  const tudo = pags.map(p => p.texto).join('\n');
  check(r.s === 200 && L.ok === true && L.via === 'direto' && pags.length >= 5 && pags.length <= 12, 'lê o início e as páginas ligadas (' + pags.length + ' páginas em ' + ms + ' ms)', r.s === 200 ? pags.map(p => p.url) : r);
  check(pags[0] && pags[0].url === SITE + '/' && /Cabos para energia solar e baixa tensão/.test(pags[0].texto), 'a 1ª página é o início, com acentos de entidades HTML', pags[0]);
  const urls = pags.map(p => p.url.replace(SITE, ''));
  check(['/produtos', '/contato', '/produtos/cabo-solar-4mm', '/produtos/cabo-solar-6mm'].every(u => urls.indexOf(u) >= 0), 'lê produtos, contato e as páginas de cada produto', urls);
  check(!/NAO DEVERIA SER LIDA/.test(tudo) && !urls.some(u => /blog|login|politica|instagram|wa\.me/.test(u)), 'não lê blog, login, política, redes sociais nem WhatsApp', urls);
  const acessos = await (await fetch(SITE + '/__acessos')).json();
  check(!acessos.some(u => /blog|login|politica/.test(u)), 'nem chega a abrir essas páginas no site', acessos);
  check((tudo.match(/Todos os direitos reservados/g) || []).length === 1 && (tudo.match(/Fale conosco/g) || []).length <= 2, 'menu e rodapé repetidos aparecem uma vez só', (tudo.match(/Todos os direitos reservados/g) || []).length);
  check(!/cookies/i.test(tudo), 'aviso de cookies fica de fora');
  check(/Cabo Solar Fotovoltaico 6 mm² \| SOL-6 \| 6 mm² \| 1,8 kV CC/.test(tudo), 'tabela de produtos (site com gzip) chega em linhas', tudo.slice(0, 600));
  check((tudo.match(/FLX-25/g) || []).length === 1, 'o redirecionamento /linha-antiga → /produtos não repete a página', (tudo.match(/FLX-25/g) || []).length);
  check(/Produto: Cabo Solar Fotovoltaico 4 mm² Preto \| Código: SOL-4-PT \| Marca: Solaris \| Preço: R\$ 5,90/.test(tudo), 'produto da loja virtual (JSON-LD) vira linha pronta para a IA');
  check(/Fundada em 2006, a Solaris é referência em condução elétrica/.test(tudo) && /São Paulo/.test(tudo), 'página em latin1 (iso-8859-1) com acentos certos');
  const F = L.fornecedor || {};
  check(F.nome === 'Solaris Cabos Elétricos Ltda' && F.cnpj === '11.444.777/0001-61' && /4002-8922/.test(F.telefone || '') && F.email === 'vendas@solariscabos.com.br',
    'dados da empresa: nome, CNPJ, telefone e e-mail', F);
  check(/91234-?5678/.test(F.whatsapp || '') && /Rua das Indústrias, 100/.test(F.endereco || '') && /cabos fotovoltaicos/i.test(F.especialidade || ''),
    'WhatsApp do link wa.me, endereço e especialidade', F);
  check((L.pdfs || []).some(p => p.url === SITE + '/catalogo-solaris-2026.pdf' && /catálogo completo/i.test(p.texto)), 'acha o catálogo em PDF ligado no site', L.pdfs);
  check(Array.isArray(L.avisos) && !L.avisos.length, 'sem avisos num site normal', L.avisos);

  console.log('3) API: erros com mensagem clara');
  // falha esperada volta como 200 + ok:false (o navegador mostra o motivo sem erro de rede no console)
  r = await api('POST', '/api/extracao/site', { url: SITE + '/vazio/' }, T);
  check(r.s === 200 && r.j.ok === false && r.j.code === 'SITE_VAZIO' && /PDF/.test(r.j.error), 'site montado por JavaScript (sem texto): ok:false e sugere o PDF', r);
  r = await api('POST', '/api/extracao/site', { url: 'http://127.0.0.1:4029/' }, T);
  check(r.s === 200 && r.j.ok === false && r.j.code === 'SITE_INACESSIVEL' && /Não consegui abrir o site/.test(r.j.error), 'site fora do ar: ok:false com mensagem', r);
  r = await api('POST', '/api/extracao/site', { url: '' }, T);
  const r2 = await api('POST', '/api/extracao/site', { url: 'ftp://arquivos.exemplo.com.br' }, T);
  check(r.j.ok === false && r.j.code === 'URL' && r2.j.ok === false && r2.j.code === 'URL', 'endereço vazio ou ftp: ok:false, code URL', [r.j, r2.j]);

  console.log('4) IA organiza o texto do site (prompt próprio de site)');
  r = await api('POST', '/api/extracao/estruturar-bloco', { texto: tudo.slice(0, 6000), fonte: 'site', contexto: 'Site de ' + L.dominio }, T);
  const cods = ((r.j && r.j.produtos) || []).map(p => p.codigo);
  check(r.s === 200 && r.j.ok === true && ['SOL-4', 'SOL-6', 'FLX-25', 'SOL-4-PT'].every(c => cods.indexOf(c) >= 0), 'a IA devolve os produtos do site', r.j);
  check(r.j && r.j.fornecedor && r.j.fornecedor.nome === 'Solaris Cabos' && /fotovoltaicos/.test(r.j.fornecedor.especialidade || ''), 'e o fornecedor com a especialidade', r.j && r.j.fornecedor);
  r = await api('POST', '/api/extracao/estruturar-bloco', { texto: tudo.slice(0, 6000) }, T);
  check(r.s === 200 && !((r.j && r.j.produtos) || []).some(p => p.codigo === 'SOL-4'), 'sem fonte=site usa o prompt de catálogo (o de site é só para site)', r.j && r.j.produtos);

  console.log('5) salva como catálogo de origem "site"');
  r = await api('POST', '/api/extracao/importar', { novo_fornecedor: { nome: F.nome, cnpj: F.cnpj, email: F.email, site: F.site },
    nome_arquivo: 'Site ' + L.dominio, paginas: pags.length, origem: 'site', texto: tudo,
    produtos: [{ nome: 'Cabo Solar Fotovoltaico 4 mm²', codigo: 'SOL-4', bitola: '4 mm²', tensao: '1,8 kV CC' }] }, T);
  check(r.s === 201 && r.j.fornecedor_criado === true && r.j.produtos === 1, 'salva fornecedor e produtos lidos do site', r.j);
  const FID = r.j && r.j.fornecedor_id;
  r = await api('GET', '/api/fornecedores/' + FID, null, T);
  check(r.s === 200 && r.j.catalogos[0].origem === 'site' && r.j.catalogos[0].total_produtos === 1, 'catálogo com origem "site"', r.j && r.j.catalogos);
  r = await api('POST', '/api/busca', { consulta: 'cabo solar 4mm' }, T);
  check(r.s === 200 && r.j.produtos[0] && r.j.produtos[0].codigo === 'SOL-4', 'o produto do site já aparece na busca', r.j && r.j.produtos);

  console.log('\nRESULTADO: ' + ok + ' ok, ' + falhas + ' falha(s)');
  process.exit(falhas ? 1 : 0);
})().catch(e => { console.error('ERRO NO TESTE', e); process.exit(2); });
