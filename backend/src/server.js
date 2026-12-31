// src/server.js — API LicitaFácil
'use strict';
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');

const { query } = require('./utils/db');
const { migrar } = require('./utils/migrar');
const indexacao = require('./services/indexacao.service');

const VERSAO = '3.9.1';
process.env.APP_VERSION = VERSAO;

const app = express();
const PORT = process.env.PORT || 3000;

app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet({
  // a API só devolve dados: nada do que ela responde pode rodar script nem abrir dentro de outra página (a CSP do site fica no vercel.json)
  contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'none'"], formAction: ["'none'"] } },
  crossOriginEmbedderPolicy: false, crossOriginResourcePolicy: { policy: 'cross-origin' }
}));

// ─── CORS: só o site oficial, prévias do próprio projeto e desenvolvimento local ─
const origensFixas = [process.env.FRONTEND_URL, 'https://licitafacil-one.vercel.app']
  .concat(String(process.env.ALLOWED_ORIGINS || '').split(','))
  .map(function (o) { return String(o || '').trim().replace(/\/$/, ''); })
  .filter(Boolean);

function origemPermitida(origem) {
  if (!origem) return true;
  if (origensFixas.indexOf(origem) >= 0) return true;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origem)) return true;
  if (/^https:\/\/licitafacil[a-z0-9-]*\.vercel\.app$/.test(origem)) return true;
  if (/^https:\/\/licitafacil[a-z0-9-]*\.onrender\.com$/.test(origem)) return true;
  return false;
}

// Envio da leitura completa do site (feita na aba do próprio site, outro domínio): aceita qualquer origem SÓ nesta rota,
// sem cookies e com a chave temporária de envio no cabeçalho X-Coleta (o login da conta nunca sai do site do LicitaFácil)
app.use('/api/coleta/enviar', cors({ origin: true, methods: ['POST', 'OPTIONS'], allowedHeaders: ['Content-Type', 'X-Coleta'], maxAge: 86400 }));

app.use(cors({
  origin: function (origem, cb) { cb(null, origemPermitida(origem)); },
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'x-auth-token'],
  exposedHeaders: ['X-Sessao'], // sessão renovada (o site guarda), também quando a API é a reserva em outro domínio
  maxAge: 86400
}));

app.use(compression());
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev', {
  skip: function (req) { return req.path === '/api/health'; }
}));
app.use(express.json({ limit: '8mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// ─── Saúde: consulta o banco (mantém o Supabase ativo com o UptimeRobot) ─────
// config diz só SE cada variável existe (nunca o valor), para o dono conferir a instalação de fora
function configuracao() {
  return {
    banco: !!process.env.DATABASE_URL,
    jwt: !!process.env.JWT_SECRET,
    admin: !!process.env.ADMIN_EMAILS,
    ia: !!process.env.OPENROUTER_API_KEY || !!process.env.GEMINI_API_KEY,
    gemini: !!process.env.GEMINI_API_KEY
  };
}

let saude = { em: 0, db: null, ms: null };
app.get('/api/health', async function (req, res) {
  const cfg = configuracao();
  // ?manter=1 (Action "Manter banco ativo", várias vezes por dia): lê as tabelas de verdade — o Supabase grátis pausa
  // o projeto quando não vê "atividade de usuário" no banco durante 7 dias, e um SELECT 1 por dia não bastou (pausou em 12/11/2026)
  const manter = req.query.manter === '1';
  if (manter || Date.now() - saude.em > 30000) {
    const t = Date.now();
    try {
      if (!cfg.banco) throw new Error('DATABASE_URL ausente');
      if (manter) {
        await query('SELECT (SELECT count(*) FROM usuarios)::int AS usuarios, (SELECT count(*) FROM fornecedores)::int AS fornecedores,' +
          ' (SELECT count(*) FROM produtos)::int AS produtos').catch(function () { return query('SELECT 1'); });
      } else {
        await query('SELECT 1');
      }
      saude = { em: Date.now(), db: 'ok', ms: Date.now() - t };
    } catch (err) {
      saude = { em: Date.now(), db: 'erro', ms: null };
    }
  }
  const pronto = saude.db === 'ok' && cfg.jwt;
  // ?sonda=1 (usado pelo site para escolher o servidor) sempre responde 200 para não sujar o console do navegador
  const codigo = (pronto || req.query.sonda === '1') ? 200 : 503;
  res.status(codigo).json({
    status: pronto ? 'ok' : 'degradado', db: saude.db, db_ms: saude.ms, config: cfg,
    version: VERSAO, timestamp: new Date().toISOString()
  });
});

// Garante que as migrações rodaram antes de atender rotas da API (e libera catálogos presos uma vez por instância)
let presosLiberados = false;
app.use('/api', function (req, res, next) {
  migrar().then(function (r) {
    if (!presosLiberados && r && r.ok !== false) {
      presosLiberados = true;
      indexacao.liberarPresos().catch(function (err) { console.error('[inicio] ' + err.message); });
    }
    next();
  }, function () { next(); });
});

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 900, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Muitas requisições em pouco tempo. Aguarde um instante.' }
});

app.use('/api/auth', require('./routes/auth'));
app.use('/api/fornecedores', apiLimiter, require('./routes/fornecedores'));
app.use('/api/etiquetas', apiLimiter, require('./routes/etiquetas'));
app.use('/api/busca', apiLimiter, require('./routes/busca'));
app.use('/api/extracao', apiLimiter, require('./routes/extracao'));
app.use('/api/admin', apiLimiter, require('./routes/admin'));
app.use('/api/coleta', require('./routes/coleta'));

app.use('/api', function (req, res) { res.status(404).json({ error: 'Rota não encontrada' }); });

// ─── Erros ───────────────────────────────────────────────────────────────────
app.use(function (err, req, res, next) { // eslint-disable-line no-unused-vars
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'Arquivo muito grande. Máximo: ' + (process.env.MAX_FILE_SIZE_MB || 50) + ' MB' });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Conteúdo muito grande para enviar de uma vez.' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Dados inválidos.' });
  if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message });
  console.error('Erro não tratado:', err);
  res.status(500).json({ error: 'Erro interno do servidor' });
});

if (require.main === module) {
  app.listen(PORT, '0.0.0.0', function () {
    console.log('🚀 LicitaFácil API v' + VERSAO + ' na porta ' + PORT + ' (' + (process.env.NODE_ENV || 'development') + ')');
    migrar().catch(function (err) { console.error('[inicio] ' + err.message); });
  });
}

module.exports = app;
