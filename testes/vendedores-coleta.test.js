// Testes da v3.8: vários vendedores por fornecedor e leitura completa do site enviada direto para a conta (chave de envio)
// Precisa da API rodando em BASE (padrão http://localhost:3000) com um Postgres de teste.
const BASE = process.env.BASE || 'http://localhost:3000';
let falhas = 0, ok = 0;
function check(cond, msg, extra) { if (cond) { ok++; console.log('  ✓ ' + msg); } else { falhas++; console.log('  ✗ ' + msg + (extra ? ' → ' + JSON.stringify(extra).slice(0, 400) : '')); } }
async function api(method, caminho, body, token, cab) {
  const h = Object.assign({ 'Content-Type': 'application/json' }, cab || {});
  if (token) h.Authorization = 'Bearer ' + token;
  const r = await fetch(BASE + caminho, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch (_) {}
  return { s: r.status, j, h: r.headers };
}
(async () => {
  const sufixo = Date.now();
  let r = await api('POST', '/api/auth/cadastro', { nome: 'Vendas A', email: 'va' + sufixo + '@teste.com', senha: 'segredo1' });
  const A = r.j.token;
  r = await api('POST', '/api/auth/cadastro', { nome: 'Vendas B', email: 'vb' + sufixo + '@teste.com', senha: 'segredo2' });
  const B = r.j.token;

  console.log('1) vendedores do fornecedor');
  r = await api('POST', '/api/fornecedores', { nome: 'Fios Rio', whatsapp: '(21) 99999-0000', contatos: [
    { nome: 'Joyce', cargo: 'representante RJ', whatsapp: '21 96970-0031', email: 'JOYCE@DLREP.COM.BR' },
    { nome: '', whatsapp: '(21) 98002-7647' },
    { nome: 'Sem contato' },
    { nome: 'Joyce de novo', whatsapp: '+55 21 96970-0031' }
  ] }, A);
  check(r.s === 201, 'cria fornecedor com vendedores', r);
  const F = r.j.fornecedor.id;
  const c = r.j.fornecedor.contatos || [];
  check(c.length === 2, 'guarda 2 vendedores (sem contato sai; número repetido junta)', c);
  check(c[0] && c[0].whatsapp === '(21) 96970-0031' && c[0].email === 'joyce@dlrep.com.br' && c[0].cargo === 'representante RJ', 'formata WhatsApp e e-mail do vendedor', c[0]);
  r = await api('PUT', '/api/fornecedores/' + F, { nome: 'Fios Rio Ltda', whatsapp: '(21) 99999-0000' }, A);
  check(r.s === 200 && (r.j.fornecedor.contatos || []).length === 2, 'editar sem a lista (tela antiga) mantém os vendedores', r.j && r.j.fornecedor && r.j.fornecedor.contatos);
  r = await api('PUT', '/api/fornecedores/' + F, { nome: 'Fios Rio Ltda', contatos: [{ nome: 'Ana', telefone: '(21) 3333-4444' }] }, A);
  check(r.s === 200 && r.j.fornecedor.contatos.length === 1 && r.j.fornecedor.contatos[0].nome === 'Ana', 'editar com a lista troca os vendedores', r.j);
  const muitos = []; for (let i = 0; i < 31; i++) muitos.push({ nome: 'V' + i, whatsapp: '(21) 9' + String(80000000 + i) });
  r = await api('PUT', '/api/fornecedores/' + F, { nome: 'Fios Rio Ltda', contatos: muitos }, A);
  check(r.s === 400, 'mais de 30 vendedores = 400', r);
  r = await api('GET', '/api/fornecedores?busca=3333-4444', null, A);
  check(r.s === 200 && r.j.fornecedores.some(function (f) { return f.id === F; }), 'lista de fornecedores acha pelo telefone do vendedor', r.j);
  r = await api('GET', '/api/fornecedores/' + F, null, B);
  check(r.s === 404, 'outra conta não vê o fornecedor', r);

  console.log('2) Prompt Mestre com vendedores no bloco FORNECEDOR');
  const pm = 'FORNECEDOR\nNome: Cabos Teste\nCNPJ: 11.222.333/0001-81\nVendedor: Carlos (interno) — (11) 98888-7777 — carlos@cabos.com.br\nRepresentante 2: Maria - (31) 97777-6666\n\n' +
    'PRODUTO 1\nNome: Cabo PP 3x2,5\nCódigo: PP325\nTensão: 500V\n\nPRODUTO 2\nNome: Cabo PP 3x4\nCódigo: PP34\nTensão: 500V\n';
  r = await api('POST', '/api/extracao/analisar', { texto: pm }, A);
  const fc = r.j && r.j.fornecedor && r.j.fornecedor.contatos || [];
  check(r.s === 200 && fc.length === 2 && fc[0].nome === 'Carlos' && fc[0].whatsapp === '(11) 98888-7777' && fc[1].whatsapp === '(31) 97777-6666', 'leitor separa os vendedores', r.j && r.j.fornecedor);

  console.log('3) leitura completa do site enviada direto para a conta');
  r = await api('POST', '/api/coleta/token', {}, null);
  check(r.s === 401, 'chave de envio exige login', r);
  r = await api('POST', '/api/coleta/token', {}, A);
  check(r.s === 201 && /^lfc_/.test(r.j.token) && r.j.expira_em, 'cria chave de envio temporária', r.j && { expira: r.j.expira_em });
  const CH = r.j.token;
  r = await api('POST', '/api/coleta/enviar', { dominio: 'fiosteste.com.br', produtos: [] }, null, { 'X-Coleta': 'lfc_' + 'x'.repeat(43) });
  check(r.s === 401, 'chave errada = 401', r);
  r = await api('POST', '/api/coleta/enviar', { dominio: 'fiosteste.com.br', produtos: [] }, A);
  check(r.s === 401, 'o login da conta não serve no lugar da chave', r);
  const prods = [];
  for (let i = 1; i <= 5; i++) prods.push({ nome: 'Cabo Flex ' + i + ',5mm²', codigo: 'CF' + i, categoria: 'Cabos', 'Tensão': '750V', 'Página do produto': 'https://fiosteste.com.br/p/' + i });
  r = await api('POST', '/api/coleta/enviar', { dominio: 'www.fiosteste.com.br', www: true, parte: 1, total: 2, produtos: prods.slice(0, 3), relatorio: 'Lido do site: 10 páginas, 5 produtos.',
    fornecedor: { nome: 'Fios Teste', cnpj: '11.222.333/0001-81', telefone: '(21) 3333-4444', whatsapp: '21999998888', email: 'vendas@fiosteste.com.br', especialidade: 'Fabricante de fios' } }, null, { 'X-Coleta': CH, Origin: 'https://www.fiosteste.com.br' });
  check(r.s === 201 && r.j.fornecedor_criado === true && r.j.catalogo_id && r.j.produtos === 3, 'parte 1 cria o fornecedor e o catálogo do site', r.j);
  check(r.h.get('access-control-allow-origin') === 'https://www.fiosteste.com.br', 'envio aceita a aba do site do fornecedor (CORS só nesta rota)', r.h.get('access-control-allow-origin'));
  const FS = r.j.fornecedor_id, CS = r.j.catalogo_id;
  r = await api('POST', '/api/coleta/enviar', { dominio: 'fiosteste.com.br', parte: 2, total: 2, catalogo_id: CS, produtos: prods.slice(3) }, null, { 'X-Coleta': CH });
  check(r.s === 200 && r.j.total_produtos === 5, 'parte 2 acrescenta ao mesmo catálogo', r.j);
  r = await api('POST', '/api/coleta/enviar', { dominio: 'outro.com.br', parte: 2, total: 2, catalogo_id: CS, produtos: prods }, null, { 'X-Coleta': CH });
  check(r.s === 404, 'parte 2 de outro site não entra no catálogo', r);
  r = await api('GET', '/api/fornecedores/' + FS, null, A);
  check(r.s === 200 && r.j.cnpj === '11.222.333/0001-81' && r.j.site === 'https://www.fiosteste.com.br' && r.j.total_produtos === 5, 'fornecedor com CNPJ, site e 5 produtos', r.j);
  check((r.j.catalogos || []).some(function (c2) { return c2.origem === 'site' && c2.nome_arquivo === 'Site fiosteste.com.br (leitura completa)' && /5 produtos/.test(c2.ia_info || ''); }), 'catálogo "Site fiosteste.com.br (leitura completa)" com o resumo da leitura', r.j.catalogos);
  r = await api('POST', '/api/busca', { consulta: 'cabo flex 2,5' }, A);
  check(r.s === 200 && JSON.stringify(r.j).indexOf('Cabo Flex 2,5mm') >= 0, 'busca acha o produto lido do site', r.j && r.j.total);
  r = await api('POST', '/api/coleta/enviar', { dominio: 'fiosteste.com.br', parte: 1, total: 1, produtos: prods, fornecedor: { nome: 'Fios Teste' } }, null, { 'X-Coleta': CH });
  check(r.s === 409 && r.j.code === 'JA_IMPORTADO', 'mesmo site de novo = 409 (não duplica)', r);
  r = await api('POST', '/api/coleta/enviar', { dominio: 'fiosteste.com.br', parte: 1, total: 1, substituir: true, produtos: prods.slice(0, 2), fornecedor: { nome: 'Fios Teste' } }, null, { 'X-Coleta': CH });
  check(r.s === 201 && r.j.fornecedor_criado === false && r.j.fornecedor_id === FS, 'substituir troca o catálogo do site no mesmo fornecedor', r.j);
  r = await api('GET', '/api/fornecedores/' + FS, null, A);
  check(r.j.total_produtos === 2 && r.j.catalogos.filter(function (c3) { return c3.origem === 'site'; }).length === 1, 'fica só o catálogo novo', { total: r.j.total_produtos, cats: r.j.catalogos.length });
  // releitura vazia (site bloqueado ou fora do ar) não apaga o catálogo nem renomeia o fornecedor
  r = await api('POST', '/api/coleta/enviar', { dominio: 'fiosteste.com.br', parte: 1, total: 1, substituir: true, corrigir: { nome: 'Página Bloqueada', especialidade: '' },
    produtos: [], fornecedor: { nome: 'Página Bloqueada' } }, null, { 'X-Coleta': CH });
  check((r.s === 200 || r.s === 201) && r.j.mantido === true && r.j.produtos === 0, 'releitura vazia mantém o catálogo anterior', r.j);
  r = await api('GET', '/api/fornecedores/' + FS, null, A);
  check(r.j.total_produtos === 2 && r.j.nome === 'Fios Teste', 'produtos e nome continuam depois da releitura vazia', { t: r.j.total_produtos, n: r.j.nome });
  r = await api('POST', '/api/coleta/enviar', { dominio: 'semprodutos.com.br', parte: 1, total: 1, produtos: [], fornecedor: { nome: 'Empresa Sem Loja', telefone: '(11) 4444-5555' } }, null, { 'X-Coleta': CH });
  check(r.s === 201 && r.j.fornecedor_criado === true && r.j.catalogo_id === null, 'site sem produtos: cadastra só o fornecedor', r.j);
  r = await api('POST', '/api/coleta/enviar', { dominio: 'etiquetado.com.br', parte: 1, total: 1, etiquetas: ['Placa de isopor', 'placa de isopor', 'EPI, luvas e usinagem'],
    produtos: [{ nome: 'Placa EPS 20mm', codigo: 'EPS20' }], fornecedor: { nome: 'Isopor Teste', contatos: [{ nome: 'Rep', whatsapp: '(21) 96532-5389' }] } }, null, { 'X-Coleta': CH });
  check(r.s === 201 && r.j.fornecedor_criado, 'envio com etiquetas e vendedor', r.j);
  const FE = r.j.fornecedor_id;
  r = await api('GET', '/api/fornecedores/' + FE, null, A);
  check((r.j.contatos || []).length === 1 && r.j.contatos[0].whatsapp === '(21) 96532-5389', 'vendedor da lista entra no fornecedor', r.j.contatos);
  r = await api('GET', '/api/etiquetas', null, A);
  const nomesEt = (r.j.etiquetas || []).map(function (e) { return e.nome; });
  check(nomesEt.indexOf('Placa de isopor') >= 0 && nomesEt.indexOf('EPI, luvas e usinagem') >= 0 && nomesEt.filter(function (n) { return /placa de isopor/i.test(n); }).length === 1,
    'cria as etiquetas pelo nome, sem repetir', nomesEt);
  r = await api('POST', '/api/coleta/enviar', { dominio: 'etiquetado.com.br', parte: 1, total: 1, substituir: true, etiquetas: ['Placa de isopor'],
    produtos: [{ nome: 'Placa EPS 30mm', codigo: 'EPS30' }], fornecedor: { nome: 'Isopor Teste', contatos: [{ nome: 'Outro', whatsapp: '(21) 97777-1111' }] } }, null, { 'X-Coleta': CH });
  r = await api('GET', '/api/fornecedores/' + FE, null, A);
  check((r.j.contatos || []).length === 2 && (r.j.etiquetas || []).length === 2, 'lido de novo: soma o vendedor novo e mantém as etiquetas', { c: r.j.contatos, e: r.j.etiquetas });
  // catálogo antigo do "Ler o site" (com IA) tem o nome "Site <domínio>": não bloqueia nem é apagado
  r = await api('POST', '/api/extracao/importar', { novo_fornecedor: { nome: 'Lacres Conflito', site: 'https://www.conflito.com.br' }, nome_arquivo: 'Site conflito.com.br',
    origem: 'site', formato: 'json', produtos: [{ nome: 'Lacre antigo 1', codigo: 'LA1' }] }, A);
  check(r.s === 201, 'catálogo do Ler o site (nome antigo)', r);
  const FC = r.j.fornecedor_id;
  r = await api('POST', '/api/coleta/enviar', { dominio: 'conflito.com.br', parte: 1, total: 1, produtos: [{ nome: 'Lacre novo 9', codigo: 'LN9' }], fornecedor: { nome: 'Lacres Conflito' } }, null, { 'X-Coleta': CH });
  check(r.s === 201 && r.j.fornecedor_id === FC && r.j.fornecedor_criado === false, 'leitura completa entra no mesmo fornecedor sem conflito com o catálogo antigo', r.j);
  r = await api('GET', '/api/fornecedores/' + FC, null, A);
  check(r.j.total_produtos === 2 && r.j.catalogos.length === 2, 'catálogo antigo continua e o novo soma', { t: r.j.total_produtos, c: r.j.catalogos.map(function (c) { return c.nome_arquivo; }) });
  // produtos que o fornecedor já tem (PDF importado antes) não entram repetidos
  r = await api('POST', '/api/extracao/importar', { novo_fornecedor: { nome: 'Balcão Teste', site: 'https://www.balcaoteste.com.br' }, nome_arquivo: 'Balcão - Parte 1.pdf',
    formato: 'json', produtos: [{ nome: 'Registro gaveta 3/4', codigo: 'RG34' }, { nome: 'Joelho 90 25mm', codigo: 'J9025' }] }, A);
  const FB = r.j.fornecedor_id;
  r = await api('POST', '/api/coleta/enviar', { dominio: 'balcaoteste.com.br', parte: 1, total: 2, fornecedor: { nome: 'Balcão Teste' },
    produtos: [{ nome: 'Registro gaveta 3/4', codigo: 'RG34' }, { nome: 'JOELHO 90 25MM', codigo: 'j-9025' }] }, null, { 'X-Coleta': CH });
  check(r.s === 201 && r.j.catalogo_id === null && r.j.repetidos === 2, 'parte 1 toda repetida: não cria catálogo vazio', r.j);
  r = await api('POST', '/api/coleta/enviar', { dominio: 'balcaoteste.com.br', parte: 2, total: 2, catalogo_id: null,
    produtos: [{ nome: 'Registro gaveta 3/4', codigo: 'RG34' }, { nome: 'Tubo PVC 25mm', codigo: 'TP25' }] }, null, { 'X-Coleta': CH });
  check((r.s === 200 || r.s === 201) && r.j.catalogo_id && r.j.produtos === 1 && r.j.repetidos === 1, 'parte seguinte cria o catálogo só com o que é novo', r.j);
  r = await api('GET', '/api/fornecedores/' + FB, null, A);
  check(r.j.total_produtos === 3, 'fornecedor fica com 3 produtos (sem repetidos)', r.j.total_produtos);
  // correção de nome: só no fornecedor criado pela leitura
  r = await api('POST', '/api/coleta/enviar', { dominio: 'balcaoteste.com.br', parte: 1, total: 1, substituir: true, corrigir: { nome: 'Nome Errado' },
    produtos: [{ nome: 'Tubo PVC 25mm', codigo: 'TP25' }], fornecedor: { nome: 'Balcão Teste' } }, null, { 'X-Coleta': CH });
  r = await api('GET', '/api/fornecedores/' + FB, null, A);
  check(r.j.nome === 'Balcão Teste', 'não renomeia fornecedor que tem catálogo do dono', r.j.nome);
  r = await api('POST', '/api/coleta/enviar', { dominio: 'etiquetado.com.br', parte: 1, total: 1, substituir: true, corrigir: { nome: 'Isomix Isopor', especialidade: '' },
    produtos: [{ nome: 'Placa EPS 40mm', codigo: 'EPS40' }], fornecedor: { nome: 'Isopor Teste' } }, null, { 'X-Coleta': CH });
  check(r.s === 201 && (r.j.corrigido || []).indexOf('nome') >= 0, 'corrige o nome do fornecedor criado pela leitura', r.j);
  r = await api('GET', '/api/fornecedores/' + FE, null, A);
  check(r.j.nome === 'Isomix Isopor' && !r.j.observacoes, 'nome corrigido e descrição limpa', { n: r.j.nome, o: r.j.observacoes });
  // página de erro não vira nome de empresa; nome pode ser corrigido sem reler o site; HTML e zero de discagem saem
  r = await api('POST', '/api/coleta/enviar', { dominio: 'kagivateste.com.br', parte: 1, total: 1, produtos: [],
    fornecedor: { nome: 'Site indisponível', telefone: '02125801946', especialidade: '<p><strong>Bolas</strong> e tatames</p>' } }, null, { 'X-Coleta': CH });
  check(r.s === 201 && r.j.fornecedor_criado === true, 'site fora do ar: cadastra o fornecedor', r.j);
  const FK = r.j.fornecedor_id;
  r = await api('GET', '/api/fornecedores/' + FK, null, A);
  check(r.j.nome === 'Kagivateste' && r.j.telefone === '(21) 2580-1946' && r.j.observacoes === 'Bolas e tatames', 'nome pelo domínio, telefone sem o zero e descrição sem HTML', { n: r.j.nome, t: r.j.telefone, o: r.j.observacoes });
  r = await api('POST', '/api/coleta/enviar', { dominio: 'kagivateste.com.br', parte: 1, total: 1, produtos: [], substituir: true, corrigir: { nome: 'Kagiva Esportes', forcar: true } }, null, { 'X-Coleta': CH });
  r = await api('GET', '/api/fornecedores/' + FK, null, A);
  check(r.j.nome === 'Kagiva Esportes', 'nome corrigido sem reler o site', r.j.nome);
  r = await api('POST', '/api/coleta/enviar', { dominio: 'kagivateste.com.br', parte: 1, total: 1, produtos: [], substituir: true, corrigir: { nome: 'Página não encontrada', forcar: true } }, null, { 'X-Coleta': CH });
  r = await api('GET', '/api/fornecedores/' + FK, null, A);
  check(r.j.nome === 'Kagiva Esportes', 'título de página de erro não troca o nome', r.j.nome);
  r = await api('GET', '/api/fornecedores', null, B);
  check(r.s === 200 && r.j.total === 0, 'nada do envio aparece na outra conta', r.j && r.j.total);
  // CORS: as outras rotas continuam fechadas para sites de fora
  const pre = await fetch(BASE + '/api/fornecedores', { method: 'OPTIONS', headers: { Origin: 'https://site-qualquer.com.br', 'Access-Control-Request-Method': 'GET' } });
  check(!pre.headers.get('access-control-allow-origin'), 'outras rotas da API seguem fechadas para outros sites', pre.headers.get('access-control-allow-origin'));
  const pre2 = await fetch(BASE + '/api/coleta/enviar', { method: 'OPTIONS', headers: { Origin: 'https://site-qualquer.com.br', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,x-coleta' } });
  check(pre2.status === 204 && pre2.headers.get('access-control-allow-origin') === 'https://site-qualquer.com.br' && /x-coleta/i.test(pre2.headers.get('access-control-allow-headers') || ''), 'pré-verificação do envio aceita o cabeçalho X-Coleta', pre2.status);

  console.log('\nRESULTADO VENDEDORES E COLETA: ' + ok + ' ok, ' + falhas + ' falha(s)');
  process.exit(falhas ? 1 : 0);
})().catch(function (e) { console.error(e); process.exit(1); });
