// src/services/sessao.service.js — sessão que não vence com o uso e cai na hora em que a senha muda
// O token leva "sv": uma marca curta feita da senha atual (nunca a senha nem o hash). Trocou a senha, a marca muda e
// todos os aparelhos precisam entrar de novo. Quem usa o sistema recebe um token novo a cada dia de uso (cabeçalho
// X-Sessao, guardado pelo site), então a validade de 1 ano só vence para quem ficou 1 ano sem entrar.
'use strict';
const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const VALIDADE = '365d';
const RENOVAR_DEPOIS_S = 24 * 3600;
const CABECALHO = 'X-Sessao';

function segredo() {
  const s = process.env.JWT_SECRET;
  if (!s) throw new Error('JWT_SECRET ausente');
  return s;
}

function marcaSenha(u) {
  return crypto.createHmac('sha256', segredo()).update('sessao:' + u.id + ':' + u.senha).digest('hex').slice(0, 24);
}

function gerarToken(u) {
  return jwt.sign({ id: u.id, email: u.email, sv: marcaSenha(u) }, segredo(), { algorithm: 'HS256', expiresIn: VALIDADE });
}

function lerToken(token) { return jwt.verify(token, segredo(), { algorithms: ['HS256'] }); }

// Tokens de antes da 3.9.0 não têm a marca: valem até os 7 dias deles e são trocados no primeiro uso
function valeParaSenhaAtual(dados, u) {
  if (dados.sv === undefined) return true;
  const a = Buffer.from(String(dados.sv)), b = Buffer.from(marcaSenha(u));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function precisaRenovar(dados) { return dados.sv === undefined || Date.now() / 1000 - (dados.iat || 0) > RENOVAR_DEPOIS_S; }

// manda o token novo no cabeçalho da resposta (o último chamado vale: a troca de senha sobrescreve a renovação do dia)
function enviarNova(res, u) { if (!res.headersSent) res.setHeader(CABECALHO, gerarToken(u)); }

module.exports = { gerarToken, lerToken, valeParaSenhaAtual, precisaRenovar, enviarNova, CABECALHO };
