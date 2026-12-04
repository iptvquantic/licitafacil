// src/services/etiquetas.service.js — etiquetas do dono (nome e cor livres) para separar os fornecedores
'use strict';
const db = require('../utils/db');

const MAX_ETIQUETAS = 200;
const MAX_NOME = 40;
// Paleta padrão (a mesma do site): cores vivas e fáceis de diferenciar
const PALETA = ['#ef4444', '#f97316', '#f59e0b', '#eab308', '#84cc16', '#22c55e', '#10b981', '#14b8a6', '#06b6d4',
  '#0ea5e9', '#3b82f6', '#6366f1', '#8b5cf6', '#a855f7', '#d946ef', '#ec4899', '#f43f5e', '#78716c'];

class ErroEtiqueta extends Error {
  constructor(msg, status) { super(msg); this.status = status || 400; this.amigavel = true; }
}

function limparNome(v) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_NOME);
}
function corValida(v) {
  const c = String(v == null ? '' : v).trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(c) ? c : null;
}
// Cor padrão de uma etiqueta nova: a primeira da paleta que ainda não está em uso (todas em uso: segue a ordem)
function corLivre(usadas) {
  const livre = PALETA.filter(function (c) { return usadas.indexOf(c) < 0; })[0];
  return livre || PALETA[usadas.length % PALETA.length];
}
// ids vindos do navegador: só números inteiros positivos, sem repetir
function idsValidos(lista) {
  const out = [];
  (Array.isArray(lista) ? lista : []).slice(0, MAX_ETIQUETAS).forEach(function (v) {
    const n = parseInt(v, 10);
    if (n > 0 && String(n) === String(v).trim() && out.indexOf(n) < 0) out.push(n);
  });
  return out;
}

// Nome repetido: mostra o nome como está guardado ("Cabos"), não como foi digitado ("cabos")
async function erroRepetida(usuarioId, nome) {
  let atual = nome;
  try {
    const r = await db.query('SELECT nome FROM etiquetas WHERE usuario_id = $1 AND lower(nome) = lower($2) LIMIT 1', [usuarioId, nome]);
    if (r.rows.length) atual = r.rows[0].nome;
  } catch (_) { /* fica com o digitado */ }
  return new ErroEtiqueta('Já existe uma etiqueta chamada “' + atual + '”.', 409);
}

async function listar(usuarioId) {
  const r = await db.query(
    'SELECT e.id, e.nome, e.cor, e.ordem,' +
    ' (SELECT count(*) FROM fornecedor_etiquetas fe JOIN fornecedores f ON f.id = fe.fornecedor_id AND f.ativo = 1' +
    '   WHERE fe.etiqueta_id = e.id)::int AS total_fornecedores' +
    ' FROM etiquetas e WHERE e.usuario_id = $1 ORDER BY e.ordem ASC, lower(e.nome) ASC', [usuarioId]);
  return r.rows;
}

async function criar(usuarioId, dados) {
  const nome = limparNome(dados && dados.nome);
  if (!nome) throw new ErroEtiqueta('Dê um nome para a etiqueta.');
  const usadas = await db.query('SELECT cor FROM etiquetas WHERE usuario_id = $1', [usuarioId]);
  if (usadas.rows.length >= MAX_ETIQUETAS) throw new ErroEtiqueta('Você chegou ao limite de ' + MAX_ETIQUETAS + ' etiquetas.');
  const cor = corValida(dados && dados.cor) || corLivre(usadas.rows.map(function (r) { return r.cor; }));
  try {
    const r = await db.query(
      'INSERT INTO etiquetas (usuario_id, nome, cor, ordem) VALUES ($1, $2, $3,' +
      ' COALESCE((SELECT max(ordem) + 1 FROM etiquetas WHERE usuario_id = $1), 0)) RETURNING id, nome, cor, ordem',
      [usuarioId, nome, cor]);
    return Object.assign({ total_fornecedores: 0 }, r.rows[0]);
  } catch (err) {
    if (err.code === '23505') throw await erroRepetida(usuarioId, nome);
    throw err;
  }
}

async function atualizar(usuarioId, id, dados) {
  const atual = await db.query('SELECT id, nome, cor FROM etiquetas WHERE id = $1 AND usuario_id = $2', [parseInt(id, 10) || 0, usuarioId]);
  if (!atual.rows.length) throw new ErroEtiqueta('Etiqueta não encontrada.', 404);
  const nome = dados && dados.nome != null ? limparNome(dados.nome) : atual.rows[0].nome;
  if (!nome) throw new ErroEtiqueta('Dê um nome para a etiqueta.');
  let cor = atual.rows[0].cor;
  if (dados && dados.cor != null) {
    cor = corValida(dados.cor);
    if (!cor) throw new ErroEtiqueta('Cor inválida. Use o formato #RRGGBB.');
  }
  try {
    const r = await db.query('UPDATE etiquetas SET nome = $1, cor = $2 WHERE id = $3 AND usuario_id = $4 RETURNING id, nome, cor, ordem',
      [nome, cor, atual.rows[0].id, usuarioId]);
    return r.rows[0];
  } catch (err) {
    if (err.code === '23505') throw await erroRepetida(usuarioId, nome);
    throw err;
  }
}

async function excluir(usuarioId, id) {
  const r = await db.query('DELETE FROM etiquetas WHERE id = $1 AND usuario_id = $2 RETURNING id', [parseInt(id, 10) || 0, usuarioId]);
  if (!r.rows.length) throw new ErroEtiqueta('Etiqueta não encontrada.', 404);
  return { ok: true };
}

// Define as etiquetas de um fornecedor. modo 'substituir' (padrão) troca todas; 'acrescentar' só soma (importação).
// Só aceita etiquetas do próprio dono; ids de outra pessoa são ignorados.
async function definirDoFornecedor(usuarioId, fornecedorId, ids, opcoes) {
  opcoes = opcoes || {};
  const cliente = opcoes.client || db;
  const fid = parseInt(fornecedorId, 10) || 0;
  const f = await cliente.query('SELECT id FROM fornecedores WHERE id = $1 AND usuario_id = $2 AND ativo = 1', [fid, usuarioId]);
  if (!f.rows.length) throw new ErroEtiqueta('Fornecedor não encontrado', 404);
  const lista = idsValidos(ids);
  const validas = lista.length
    ? (await cliente.query('SELECT id FROM etiquetas WHERE usuario_id = $1 AND id = ANY($2::int[])', [usuarioId, lista])).rows.map(function (r) { return r.id; })
    : [];
  if (opcoes.modo !== 'acrescentar') {
    await cliente.query('DELETE FROM fornecedor_etiquetas WHERE fornecedor_id = $1' + (validas.length ? ' AND NOT (etiqueta_id = ANY($2::int[]))' : ''),
      validas.length ? [fid, validas] : [fid]);
  }
  if (validas.length) {
    await cliente.query('INSERT INTO fornecedor_etiquetas (fornecedor_id, etiqueta_id) SELECT $1, unnest($2::int[]) ON CONFLICT DO NOTHING', [fid, validas]);
  }
  const r = await cliente.query(
    'SELECT e.id, e.nome, e.cor FROM fornecedor_etiquetas fe JOIN etiquetas e ON e.id = fe.etiqueta_id' +
    ' WHERE fe.fornecedor_id = $1 ORDER BY e.ordem ASC, lower(e.nome) ASC', [fid]);
  return r.rows;
}

// Etiquetas de vários fornecedores de uma vez: { fornecedor_id: [{ id, nome, cor }] }
async function dosFornecedores(ids) {
  const lista = idsValidos(ids && ids.map ? ids.map(String) : []);
  const mapa = {};
  if (!lista.length) return mapa;
  const r = await db.query(
    'SELECT fe.fornecedor_id, e.id, e.nome, e.cor FROM fornecedor_etiquetas fe JOIN etiquetas e ON e.id = fe.etiqueta_id' +
    ' WHERE fe.fornecedor_id = ANY($1::int[]) ORDER BY e.ordem ASC, lower(e.nome) ASC', [lista]);
  r.rows.forEach(function (row) {
    (mapa[row.fornecedor_id] = mapa[row.fornecedor_id] || []).push({ id: row.id, nome: row.nome, cor: row.cor });
  });
  return mapa;
}

// Trecho SQL que agrega as etiquetas de f.id (para as listas de fornecedores)
const SQL_ETIQUETAS_DO_FORNECEDOR = "COALESCE((SELECT json_agg(json_build_object('id', e.id, 'nome', e.nome, 'cor', e.cor) ORDER BY e.ordem, lower(e.nome))" +
  ' FROM fornecedor_etiquetas fe JOIN etiquetas e ON e.id = fe.etiqueta_id WHERE fe.fornecedor_id = f.id), \'[]\'::json)';

module.exports = {
  PALETA, MAX_ETIQUETAS, ErroEtiqueta, limparNome, corValida, corLivre, idsValidos,
  listar, criar, atualizar, excluir, definirDoFornecedor, dosFornecedores, SQL_ETIQUETAS_DO_FORNECEDOR
};
