// src/routes/coleta.js — leitura completa do site feita no navegador, enviada direto para a conta
//   POST /api/coleta/token   (com login)            → chave temporária de envio (12 h, só serve para enviar produtos)
//   POST /api/coleta/enviar  (cabeçalho X-Coleta)    → uma parte da leitura de um site (fornecedor + produtos)
'use strict';
const express = require('express');
const rateLimit = require('express-rate-limit');
const { requireAuth, requireAcesso } = require('../middleware/auth');
const coleta = require('../services/coleta.service');

const router = express.Router();

const limiteToken = rateLimit({
  windowMs: 60 * 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false,
  keyGenerator: function (req) { return 'coleta-token:' + (req.usuario ? req.usuario.id : 'anonimo'); },
  message: { error: 'Muitas chaves de envio em pouco tempo.' }
});
router.post('/token', requireAuth, requireAcesso, limiteToken, async (req, res) => {
  try {
    res.status(201).json(Object.assign({ ok: true }, await coleta.criarToken(req.usuario.id, req.body && req.body.dias)));
  } catch (err) {
    console.error('Erro ao criar chave de coleta:', err.message);
    res.status(500).json({ error: 'Não foi possível criar a chave de envio.' });
  }
});

// Envio vindo da aba do site do fornecedor (outro domínio): a chave vai no cabeçalho X-Coleta, nunca o login da conta
const limiteEnvio = rateLimit({
  windowMs: 60 * 1000, max: 60, standardHeaders: true, legacyHeaders: false,
  keyGenerator: function (req) { return 'coleta:' + String(req.headers['x-coleta'] || req.ip).slice(-24); },
  message: { error: 'Muitos envios em pouco tempo. Aguarde um minuto.' }
});
router.post('/enviar', limiteEnvio, async (req, res) => {
  try {
    const usuario = await coleta.usarToken(req.headers['x-coleta']);
    const r = await coleta.receberParte(usuario, req.body);
    res.status(r.parte > 1 ? 200 : 201).json(r);
  } catch (err) {
    if (err.amigavel) return res.status(err.status || 400).json({ error: err.message, code: err.code });
    console.error('Erro ao receber leitura do site:', err.message);
    res.status(500).json({ error: 'Não foi possível salvar esta parte agora. Tente de novo.' });
  }
});

module.exports = router;
