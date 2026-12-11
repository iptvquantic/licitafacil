// src/services/coleta.service.js — leitura completa do site do fornecedor feita no navegador (extrator do LicitaFácil):
// o navegador lê o site inteiro e envia os produtos já organizados direto para a conta, em partes.
// A chave de envio (token de coleta) é temporária e só serve para isto: não lê dados, não apaga e não mexe em mais nada.
'use strict';
const crypto = require('crypto');
const db = require('../utils/db');
const extrator = require('./extrator.service');
const indexacao = require('./indexacao.service');
const etiquetas = require('./etiquetas.service');
const { statusAcesso, ehAdmin } = require('../middleware/auth');

const HORAS_TOKEN = 12;
const MAX_USOS_TOKEN = 600;
const MAX_PRODUTOS_PARTE = 2500;

class ErroColeta extends Error {
  constructor(msg, status, code) { super(msg); this.status = status || 400; this.code = code || 'COLETA'; this.amigavel = true; }
}

// Proteção do banco: o plano grátis do Supabase vai até 500 MB e, passando disso, o banco fica só leitura (o sistema
// inteiro para de salvar). A leitura completa de site não grava nada novo acima deste limite.
function limiteBancoMb() { return Math.max(1, parseInt(process.env.COLETA_LIMITE_BANCO_MB, 10) || 470); }
async function conferirEspacoBanco() {
  const r = await db.query('SELECT pg_database_size(current_database())::bigint AS b');
  const mb = Math.round(Number(r.rows[0].b || 0) / 1048576);
  if (mb >= limiteBancoMb()) {
    throw new ErroColeta('O banco de dados está quase cheio (' + mb + ' MB; o plano grátis vai até 500 MB). Nada foi gravado. Veja o painel do dono.', 507, 'BANCO_CHEIO');
  }
  return mb;
}

function hash(token) { return crypto.createHash('sha256').update(String(token)).digest('hex'); }

async function criarToken(usuarioId, dias) {
  const token = 'lfc_' + crypto.randomBytes(32).toString('base64url');
  const d = Math.min(30, Math.max(0, parseInt(dias, 10) || 0));
  const expira = new Date(Date.now() + (d ? d * 24 : HORAS_TOKEN) * 3600 * 1000);
  // as chaves vencidas do usuário saem na hora
  await db.query('DELETE FROM coleta_tokens WHERE usuario_id = $1 AND expira_em < NOW()', [usuarioId]);
  const maxUsos = d ? 3000 : MAX_USOS_TOKEN;
  await db.query('INSERT INTO coleta_tokens (usuario_id, token_hash, expira_em, max_usos) VALUES ($1, $2, $3, $4)',
    [usuarioId, hash(token), expira, maxUsos]);
  return { token: token, expira_em: expira.toISOString(), max_envios: maxUsos };
}

// Confere a chave e gasta um uso (de forma atômica). Devolve o usuário dono, com o plano conferido.
async function usarToken(token) {
  if (!token || !/^lfc_[A-Za-z0-9_-]{30,80}$/.test(String(token))) throw new ErroColeta('Chave de envio inválida.', 401, 'TOKEN');
  const r = await db.query(
    'UPDATE coleta_tokens SET usos = usos + 1 WHERE token_hash = $1 AND expira_em > NOW() AND usos < max_usos RETURNING usuario_id',
    [hash(token)]);
  if (!r.rows.length) throw new ErroColeta('Chave de envio vencida ou já usada demais. Gere outra.', 401, 'TOKEN');
  const u = (await db.query('SELECT id, nome, email, plano, status, trial_fim, plano_fim FROM usuarios WHERE id = $1', [r.rows[0].usuario_id])).rows[0];
  if (!u || u.status === 'suspenso') throw new ErroColeta('Conta indisponível.', 403, 'CONTA');
  u.admin = ehAdmin(u);
  if (statusAcesso(u) !== 'ativo') throw new ErroColeta('O período de acesso da conta terminou.', 402, 'PLANO_EXPIRADO');
  return u;
}

function dominioDe(s) {
  return String(s || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\d?\./, '').split(/[/?#:]/)[0].trim();
}
// Nome próprio (não confunde com o catálogo do "Ler o site" com IA, que se chama só "Site <domínio>")
function nomeCatalogo(dominio) { return 'Site ' + dominio + ' (leitura completa)'; }
// catálogos desta leitura: o nome novo ou o antigo desta mesma leitura (marcado pelo resumo "Lido do site em …")
const SQL_CATALOGO_DA_LEITURA = "c.origem = 'site' AND (c.nome_arquivo = $3 OR (c.nome_arquivo = $4 AND c.ia_info LIKE 'Lido do site em%'))";

// Fornecedor já cadastrado que é o mesmo do site: mesmo site, mesmo CNPJ ou mesmo nome
async function acharFornecedor(executor, usuarioId, dominio, dados) {
  const lista = (await executor.query('SELECT id, nome, site, cnpj, email FROM fornecedores WHERE usuario_id = $1 AND ativo = 1', [usuarioId])).rows;
  const cnpj = String(dados.cnpj || '').replace(/\D/g, '');
  const porSite = lista.filter(function (f) { return f.site && dominioDe(f.site) === dominio; })[0];
  if (porSite) return { id: porSite.id, motivo: 'mesmo site' };
  if (cnpj.length === 14) {
    const porCnpj = lista.filter(function (f) { return String(f.cnpj || '').replace(/\D/g, '') === cnpj; })[0];
    if (porCnpj) return { id: porCnpj.id, motivo: 'mesmo CNPJ' };
  }
  const porEmail = lista.filter(function (f) { return f.email && dominioDe(String(f.email).split('@')[1]) === dominio; })[0];
  if (porEmail) return { id: porEmail.id, motivo: 'e-mail do mesmo site' };
  const chave = function (s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); };
  const nome = chave(dados.nome);
  if (nome.length >= 4) {
    const porNome = lista.filter(function (f) { return chave(f.nome) === nome; })[0];
    if (porNome) return { id: porNome.id, motivo: 'mesmo nome' };
  }
  return null;
}

function chaveTexto(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
// Produtos que o fornecedor já tem em OUTROS catálogos (PDF, colado, à mão): não entram de novo
async function chavesExistentes(fornecedorId, exceto) {
  const r = await db.query('SELECT nome, codigo FROM produtos WHERE fornecedor_id = $1' + (exceto ? ' AND catalogo_id <> $2' : ''),
    exceto ? [fornecedorId, exceto] : [fornecedorId]);
  const nomes = new Set();
  const codigos = new Set();
  r.rows.forEach(function (p) {
    nomes.add(chaveTexto(p.nome) + '|' + chaveTexto(p.codigo));
    const c = chaveTexto(p.codigo).replace(/ /g, '');
    if (c.length >= 3) codigos.add(c);
  });
  return { nomes: nomes, codigos: codigos };
}
function semRepetidos(produtos, existentes) {
  if (!existentes || (!existentes.nomes.size && !existentes.codigos.size)) return produtos;
  return produtos.filter(function (p) {
    if (!p || typeof p !== 'object') return false;
    const c = chaveTexto(p.codigo).replace(/ /g, '');
    if (c.length >= 3 && existentes.codigos.has(c)) return false;
    return !existentes.nomes.has(chaveTexto(p.nome) + '|' + chaveTexto(p.codigo));
  });
}
// Correção do nome e da descrição: só em fornecedor que só tem catálogos desta leitura (criado por ela), nunca nos do dono
async function corrigirFornecedor(fornecedorId, dominio, corrigir) {
  if (!corrigir || typeof corrigir !== 'object') return [];
  const outros = await db.query('SELECT count(*)::int AS n FROM catalogos c WHERE c.fornecedor_id = $1 AND NOT (' + SQL_CATALOGO_DA_LEITURA.replace(/\$3/g, '$2').replace(/\$4/g, '$3') + ')',
    [fornecedorId, nomeCatalogo(dominio), 'Site ' + dominio]);
  if (outros.rows[0].n > 0) return [];
  const sets = [];
  const vals = [];
  const feitos = [];
  if (corrigir.nome && String(corrigir.nome).trim() && !RE_PAGINA_ERRO.test(String(corrigir.nome))) { vals.push(String(corrigir.nome).trim().slice(0, 255)); sets.push('nome = $' + vals.length); feitos.push('nome'); }
  if (corrigir.especialidade != null) { vals.push(String(corrigir.especialidade).trim().slice(0, 2000) || null); sets.push('observacoes = $' + vals.length); feitos.push('especialidade'); }
  if (!sets.length) return [];
  vals.push(fornecedorId);
  await db.query('UPDATE fornecedores SET ' + sets.join(', ') + ', atualizado_em = NOW() WHERE id = $' + vals.length, vals);
  return feitos;
}

// Etiquetas pelo nome (como no WhatsApp Business): usa a que já existe com o mesmo nome ou cria; só soma, nunca tira
async function etiquetarPorNome(usuarioId, fornecedorId, nomes) {
  const lista = (Array.isArray(nomes) ? nomes : []).map(etiquetas.limparNome).filter(Boolean).slice(0, 10);
  if (!lista.length || !fornecedorId) return [];
  const ids = [];
  for (const nome of lista) {
    let e = (await db.query('SELECT id FROM etiquetas WHERE usuario_id = $1 AND lower(nome) = lower($2) LIMIT 1', [usuarioId, nome])).rows[0];
    if (!e) {
      try { e = await etiquetas.criar(usuarioId, { nome: nome }); } catch (err) {
        e = (await db.query('SELECT id FROM etiquetas WHERE usuario_id = $1 AND lower(nome) = lower($2) LIMIT 1', [usuarioId, nome])).rows[0];
        if (!e) continue; // limite de etiquetas: segue sem esta
      }
    }
    ids.push(e.id);
  }
  if (!ids.length) return [];
  return etiquetas.definirDoFornecedor(usuarioId, fornecedorId, ids, { modo: 'acrescentar' });
}

// Recebe uma parte da leitura do site. Parte 1: acha (ou cria) o fornecedor e cria o catálogo "Site <domínio>".
// Partes seguintes: acrescentam produtos ao mesmo catálogo.
// Título de página de erro/bloqueio não é nome de empresa (ex.: "Site indisponível", "A loja está temporariamente fora de serviço")
const RE_PAGINA_ERRO = /indispon[ií]vel|fora de servi[cç]o|em manuten[cç][aã]o|p[aá]gina n[aã]o encontrada|not found|\b40[34]\b|\b50[023]\b|forbidden|access denied|acesso negado|suspected activity|attention required|just a moment|checking your browser|em constru[cç][aã]o|under construction|account suspended|conta suspensa|for sale|[àa] venda|^index of /i;

// "kagiva.com.br" → "Kagiva"; "lojapettour.com.br" → "Pettour"; "csl.com.br" → "CSL"
function nomeDoDominio(dominio) {
  const partes = String(dominio || '').toLowerCase().split('.');
  let i = 0;
  while (i < partes.length - 2 && /^(www\d?|loja|b2b|shop|store|m|marketing|site|app|portal|catalogo)$/.test(partes[i])) i++;
  const base = (partes[i] || partes[0] || '').replace(/^(loja|site|grupo)(?=[a-z]{4,})/, '').replace(/[-_]+/g, ' ').trim();
  if (!base) return 'Fornecedor ' + dominio;
  if (base.replace(/ /g, '').length <= 4) return base.toUpperCase();
  return base.replace(/(^|\s)([a-z0-9])/g, function (m, a, b) { return a + b.toUpperCase(); });
}

async function receberParte(usuario, corpo) {
  corpo = corpo || {};
  const dominio = dominioDe(corpo.dominio);
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(dominio)) throw new ErroColeta('Domínio do site inválido.');
  const produtos = Array.isArray(corpo.produtos) ? corpo.produtos.slice(0, MAX_PRODUTOS_PARTE) : [];
  const parte = Math.max(1, parseInt(corpo.parte, 10) || 1);
  const total = Math.max(parte, parseInt(corpo.total, 10) || 1);

  // envio que só acrescenta produtos (cada parte) passa antes pela conferência do espaço no banco
  if (produtos.length) await conferirEspacoBanco();

  const continuacao = parte > 1 && !parseInt(corpo.catalogo_id, 10);
  if (parte > 1 && !continuacao) {
    const catalogoId = parseInt(corpo.catalogo_id, 10);
    const c = (await db.query(
      'SELECT c.id, c.fornecedor_id FROM catalogos c JOIN fornecedores f ON f.id = c.fornecedor_id WHERE c.id = $1 AND f.usuario_id = $2 AND ' + SQL_CATALOGO_DA_LEITURA,
      [catalogoId, usuario.id, nomeCatalogo(dominio), 'Site ' + dominio])).rows[0];
    if (!c) throw new ErroColeta('Catálogo do site não encontrado.', 404);
    const novos = semRepetidos(produtos, await chavesExistentes(c.fornecedor_id, catalogoId));
    if (!novos.length) return { ok: true, catalogo_id: catalogoId, produtos: 0, repetidos: produtos.length, parte: parte, total: total };
    const r = await indexacao.acrescentarProdutos({ usuarioId: usuario.id, catalogoId: catalogoId, produtos: novos });
    return Object.assign({ ok: true, parte: parte, total: total, repetidos: produtos.length - novos.length }, r);
  }

  const dados = extrator.normalizarFornecedor(corpo.fornecedor || {}) || {};
  if (!dados.nome || RE_PAGINA_ERRO.test(dados.nome)) dados.nome = nomeDoDominio(dominio);
  if (!dados.site) dados.site = 'https://' + (corpo.www ? 'www.' : '') + dominio;
  const relatorio = String(corpo.relatorio || '').slice(0, 280);
  const achado = await acharFornecedor(db, usuario.id, dominio, dados);
  // lida de novo: o catálogo anterior do mesmo site é trocado pelo novo (só os criados por esta leitura)
  let repetidos = 0;
  let produtosNovos = produtos;
  let corrigidos = [];
  if (achado) {
    if (!continuacao) {
      const antigos = (await db.query('SELECT c.id FROM catalogos c WHERE c.fornecedor_id = $1 AND $2::text IS NOT NULL AND ' + SQL_CATALOGO_DA_LEITURA,
        [achado.id, 'x', nomeCatalogo(dominio), 'Site ' + dominio])).rows;
      if (antigos.length && !corpo.substituir) {
        throw new ErroColeta('Este site já foi lido para este fornecedor.', 409, 'JA_IMPORTADO');
      }
      // releitura vazia (site fora do ar, bloqueado ou mudou): não apaga o catálogo anterior nem mexe no fornecedor
      if (!produtos.length && total === 1) {
        // só com pedido explícito (forcar): a leitura automática nunca renomeia com base numa página vazia
        const nomeCerto = corpo.corrigir && typeof corpo.corrigir === 'object' && corpo.corrigir.forcar === true ? String(corpo.corrigir.nome || '').trim() : '';
        const corr = nomeCerto.length >= 2 && !RE_PAGINA_ERRO.test(nomeCerto) ? await corrigirFornecedor(achado.id, dominio, { nome: nomeCerto }) : [];
        return { ok: true, fornecedor_id: achado.id, fornecedor_criado: false, catalogo_id: null, produtos: 0, repetidos: 0, mantido: true, corrigido: corr,
          motivo: antigos.length ? 'leitura vazia: o catálogo anterior foi mantido' : 'leitura vazia' };
      }
      for (const a of antigos) await db.query('DELETE FROM catalogos WHERE id = $1 AND fornecedor_id = $2', [a.id, achado.id]);
      corrigidos = await corrigirFornecedor(achado.id, dominio, corpo.corrigir);
    }
    // o que o fornecedor já tem em outros catálogos (ex.: PDF importado antes) não entra repetido
    produtosNovos = semRepetidos(produtos, await chavesExistentes(achado.id));
    repetidos = produtos.length - produtosNovos.length;
  }
  if (!produtosNovos.length) {
    // site sem produtos novos: cadastra (ou completa) só o fornecedor, sem catálogo vazio
    if (achado) {
      const campos = await indexacao.completarFornecedor(db, achado.id, dados);
      await etiquetarPorNome(usuario.id, achado.id, corpo.etiquetas);
      return { ok: true, fornecedor_id: achado.id, fornecedor_criado: false, catalogo_id: null, produtos: 0, repetidos: repetidos,
        fornecedor_atualizado: campos, corrigido: corrigidos, motivo: achado.motivo };
    }
    if (!dados.nome) throw new ErroColeta('Sem nome do fornecedor.');
    const novo = await db.query(
      'INSERT INTO fornecedores (usuario_id, nome, telefone, whatsapp, whatsapp_link, email, cnpj, site, endereco, observacoes, contatos)' +
      ' VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id',
      [usuario.id, String(dados.nome).slice(0, 255), dados.telefone || null, dados.whatsapp || null, indexacao.waLink(dados.whatsapp),
        dados.email || null, dados.cnpj || null, dados.site || null, dados.endereco || null, dados.especialidade || null,
        JSON.stringify(dados.contatos || [])]);
    await etiquetarPorNome(usuario.id, novo.rows[0].id, corpo.etiquetas);
    return { ok: true, fornecedor_id: novo.rows[0].id, fornecedor_criado: true, catalogo_id: null, produtos: 0 };
  }
  const out = await indexacao.importarCatalogo({
    usuarioId: usuario.id,
    fornecedorId: achado ? achado.id : null,
    novoFornecedor: achado ? null : dados,
    fornecedor: dados,
    nomeArquivo: nomeCatalogo(dominio),
    paginas: parseInt(corpo.paginas, 10) || 0,
    origem: 'site',
    texto: '',
    produtos: produtosNovos,
    resumos: [],
    completarFornecedor: true,
    infoIA: relatorio,
    formato: 'json'
  });
  if (relatorio) await db.query('UPDATE catalogos SET ia_info = $1 WHERE id = $2', [relatorio, out.catalogo_id]).catch(function () {});
  await etiquetarPorNome(usuario.id, out.fornecedor_id, corpo.etiquetas);
  return Object.assign({ ok: true, parte: parte, total: total, motivo: achado ? achado.motivo : null, repetidos: repetidos, corrigido: corrigidos }, out);
}

module.exports = { criarToken, usarToken, receberParte, ErroColeta, dominioDe, nomeDoDominio, RE_PAGINA_ERRO, MAX_PRODUTOS_PARTE };
