// src/routes/etiquetas.js — etiquetas do dono: listar, criar, renomear/trocar a cor e apagar
'use strict';
const express = require('express');
const { requireAuth, requireAcessoEscrita } = require('../middleware/auth');
const etiquetas = require('../services/etiquetas.service');

const router = express.Router();
router.use(requireAuth, requireAcessoEscrita);

function falha(res, err, msg) {
  if (err && err.amigavel) return res.status(err.status).json({ error: err.message });
  console.error(msg + ':', err && err.message);
  return res.status(500).json({ error: msg + '. Tente de novo.' });
}

// GET /api/etiquetas → { etiquetas: [{ id, nome, cor, total_fornecedores }], paleta }
router.get('/', async (req, res) => {
  try {
    res.json({ etiquetas: await etiquetas.listar(req.usuario.id), paleta: etiquetas.PALETA });
  } catch (err) { falha(res, err, 'Não foi possível carregar as etiquetas'); }
});

// POST /api/etiquetas { nome, cor } → 201 { etiqueta }
router.post('/', async (req, res) => {
  try {
    res.status(201).json({ ok: true, etiqueta: await etiquetas.criar(req.usuario.id, req.body || {}) });
  } catch (err) { falha(res, err, 'Não foi possível criar a etiqueta'); }
});

// PUT /api/etiquetas/:id { nome?, cor? }
router.put('/:id', async (req, res) => {
  try {
    res.json({ ok: true, etiqueta: await etiquetas.atualizar(req.usuario.id, req.params.id, req.body || {}) });
  } catch (err) { falha(res, err, 'Não foi possível salvar a etiqueta'); }
});

// DELETE /api/etiquetas/:id — a etiqueta sai dos fornecedores; os fornecedores continuam cadastrados
router.delete('/:id', async (req, res) => {
  try {
    res.json(await etiquetas.excluir(req.usuario.id, req.params.id));
  } catch (err) { falha(res, err, 'Não foi possível apagar a etiqueta'); }
});

module.exports = router;
