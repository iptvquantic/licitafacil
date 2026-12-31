// public/js/utils.js — cliente da API (Bearer + localStorage, sem cookie), toasts, modais, tema e helpers
// Onde está a API: primeiro no mesmo domínio do site (função da Vercel em /api); se não responder, no servidor reserva (Render)
var API_RESERVA = (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
  ? 'http://localhost:3000'
  : 'https://licitafacil-api-kxks.onrender.com';
var API_URL = window.LF_API_URL || API_RESERVA;
var _apiEscolhida = null;
var _ultimaSonda = null; // última resposta do /api/health?sonda=1 (null = o servidor nem respondeu)

// true quando a API responde, o banco está no ar e o login está configurado
function testarAPI(base, limiteMs) {
  var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, limiteMs || 9000) : null;
  return fetch(base + '/api/health?sonda=1', { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined })
    .then(function (r) { return r.json().catch(function () { return null; }); })
    .then(function (j) {
      if (timer) clearTimeout(timer);
      _ultimaSonda = j || null;
      return !!(j && j.db === 'ok' && !(j.config && j.config.jwt === false));
    }, function () { if (timer) clearTimeout(timer); _ultimaSonda = null; return false; });
}

function escolherAPI() {
  if (_apiEscolhida) return _apiEscolhida;
  if (window.LF_API_URL) { _apiEscolhida = Promise.resolve(API_URL); return _apiEscolhida; }
  var salvo = null;
  try { salvo = JSON.parse(sessionStorage.getItem('lf_api') || 'null'); } catch (e) { salvo = null; }
  if (salvo && salvo.url === '' && Date.now() - salvo.em < 15 * 60 * 1000) {
    API_URL = '';
    _apiEscolhida = Promise.resolve(API_URL);
    return _apiEscolhida;
  }
  _apiEscolhida = testarAPI('', 9000).then(function (ok) {
    API_URL = ok ? '' : API_RESERVA;
    try { if (ok) sessionStorage.setItem('lf_api', JSON.stringify({ url: '', em: Date.now() })); else sessionStorage.removeItem('lf_api'); } catch (e) { /* ignora */ }
    return API_URL;
  });
  return _apiEscolhida;
}

function esquecerAPI() {
  _apiEscolhida = null;
  try { sessionStorage.removeItem('lf_api'); } catch (e) { /* ignora */ }
}

var PAGINAS_PUBLICAS = ['/login.html', '/cadastro.html', '/recuperar.html', '/resetar.html', '/planos.html'];

function paginaPublica() {
  var p = window.location.pathname;
  return PAGINAS_PUBLICAS.some(function (x) { return p.slice(-x.length) === x; });
}

function erroPadrao(msg, code, status) { return { error: msg, code: code || 'ERRO', status: status || 0 }; }

// ─── Sessão ────────────────────────────────────────────────
// A sessão não vence com o uso: a API manda um token novo no cabeçalho X-Sessao e ele é guardado aqui.
// Só estes códigos da API querem dizer que a sessão acabou mesmo; queda de internet, servidor fora ou uma página de
// bloqueio no caminho (antivírus, rede da empresa) nunca tiram a pessoa da conta.
var FIM_DA_SESSAO = ['AUTH_REQUIRED', 'TOKEN_EXPIRED', 'TOKEN_INVALID', 'USER_NOT_FOUND', 'SESSAO_ENCERRADA'];
function falhaDeRede(err) { return !!err && (['REDE', 'TEMPO', 'SERVIDOR', 'RESERVA', 'INDISPONIVEL'].indexOf(err.code) >= 0 || err.status >= 500); }
function lerToken() { try { return localStorage.getItem('lf_token') || null; } catch (e) { return null; } }
function guardarToken(t) { try { localStorage.setItem('lf_token', t); } catch (e) { /* modo privado */ } }
function encerrarSessao(motivo) {
  try {
    localStorage.removeItem('lf_token');
    if (motivo) sessionStorage.setItem('lf_motivo', motivo);
    sessionStorage.setItem('lf_voltar', window.location.hash || ''); // depois de entrar, volta para a mesma tela
  } catch (e) { /* ignora */ }
  window.location.href = '/login.html';
}
// depois do login: a tela em que a pessoa estava
function entrarNoSistema(token) {
  guardarToken(token);
  var volta = '';
  try { volta = sessionStorage.getItem('lf_voltar') || ''; sessionStorage.removeItem('lf_voltar'); sessionStorage.removeItem('lf_motivo'); } catch (e) { volta = ''; }
  setTimeout(function () { window.location.href = '/' + (/^#[\w/-]*$/.test(volta) ? volta : ''); }, 300);
}
// Entrar: falha de rede tenta de novo sozinha (senha errada responde na hora). Se o servidor continuar fora, avisa e
// entra assim que ele voltar, com o que já está digitado
function apiEntrar(dados, avisar) {
  var n = 0;
  function tentar() {
    return apiPost('/api/auth/login', dados, { timeout: 30000 }).catch(function (err) {
      if (!falhaDeRede(err) || n >= 20) throw err;
      n++;
      avisar(n < 3 ? 'A conexão falhou. Tentando de novo…'
        : 'O servidor do LicitaFácil não respondeu. Seus dados estão guardados: continuo tentando e entro sozinho assim que ele voltar. Se outros sites abrem e este não, confira antivírus, VPN ou a rede.');
      return new Promise(function (ok) { setTimeout(ok, n < 3 ? 2000 * n : 10000); }).then(tentar);
    });
  }
  return tentar();
}

function api(method, path, body, isFormData, opcoes) {
  opcoes = opcoes || {};
  var token = lerToken();
  var headers = {};
  if (token) headers['Authorization'] = 'Bearer ' + token;
  var init = { method: method, headers: headers };
  if (body && !isFormData) { headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
  else if (body && isFormData) { init.body = body; }
  var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  var limite = opcoes.timeout || 60000;
  var timer = null;
  if (ctrl) { init.signal = ctrl.signal; timer = setTimeout(function () { ctrl.abort(); }, limite); }
  var tentativa = opcoes.tentativa || 0;

  var usada = '';
  return escolherAPI().then(function (base) { usada = base; return fetch(base + path, init); }).then(function (r) {
    if (timer) clearTimeout(timer);
    // sessão renovada: guarda, a não ser que a pessoa tenha saído ou entrado em outra conta enquanto a resposta vinha
    var nova = r.headers.get('X-Sessao');
    if (nova && token && lerToken() === token) guardarToken(nova);
    return r.text().then(function (txt) {
      var data = null;
      try { data = txt ? JSON.parse(txt) : {}; } catch (e) { data = null; }
      if (r.status === 401) {
        if (!data || !data.error) return Promise.reject(erroPadrao('Algo no caminho bloqueou o acesso ao servidor (código 401). Sua conta continua aberta: tente de novo em instantes ou por outra rede.', 'SERVIDOR', 503));
        // o servidor reserva não reconhece a sessão do principal: não é o fim dela
        if (data.code === 'TOKEN_INVALID' && usada && usada === API_RESERVA && !window.LF_API_URL) {
          esquecerAPI();
          return Promise.reject(erroPadrao('O servidor principal está fora do ar e o reserva não reconheceu esta sessão. Sua conta continua aberta: tente de novo em alguns minutos.', 'RESERVA', 503));
        }
        data.status = 401;
        if (!paginaPublica() && FIM_DA_SESSAO.indexOf(data.code) >= 0 && lerToken() === token) encerrarSessao(data.error);
        return Promise.reject(data);
      }
      if (r.status === 402) {
        try { window.dispatchEvent(new CustomEvent('lf:plano-expirado', { detail: data })); } catch (e) { /* ignora */ }
      }
      if (!data) return Promise.reject(erroPadrao('O servidor está iniciando ou indisponível (código ' + r.status + '). Tente de novo em alguns segundos.', 'SERVIDOR', r.status));
      if (!r.ok) { data.status = r.status; return Promise.reject(data); }
      return data;
    });
  }, function (err) {
    if (timer) clearTimeout(timer);
    esquecerAPI(); // na próxima chamada, procura de novo qual servidor está no ar
    // rede caiu ou servidor acordando: tenta de novo uma vez nas leituras
    if (method === 'GET' && tentativa < 1) {
      return new Promise(function (ok) { setTimeout(ok, 2500); }).then(function () {
        return api(method, path, body, isFormData, { timeout: limite, tentativa: tentativa + 1 });
      });
    }
    var abortado = err && err.name === 'AbortError';
    return Promise.reject(erroPadrao(abortado
      ? 'O servidor demorou para responder. Ele pode estar iniciando; tente de novo em alguns segundos.'
      : 'Não consegui falar com o servidor do LicitaFácil agora. Ele pode estar em manutenção — tente de novo em alguns minutos.', abortado ? 'TEMPO' : 'REDE'));
  });
}

function apiGet(path) { return api('GET', path); }
function apiPost(path, body, opcoes) { return api('POST', path, body || {}, false, opcoes); }
function apiPut(path, body) { return api('PUT', path, body || {}); }
function apiDelete(path) { return api('DELETE', path); }
function apiForm(path, formData) { return api('POST', path, formData, true, { timeout: 180000 }); }

// Acorda o servidor (Render gratuito dorme) enquanto a pessoa digita
function acordarServidor() {
  escolherAPI().then(function (base) { return fetch(base + '/api/health', { method: 'GET', cache: 'no-store' }); }).catch(function () { /* ignora */ });
}

// Banco fora do ar com a API no ar: quase sempre é o Supabase grátis que pausou o projeto por falta de uso
function dicaAdministrador() {
  var d = document.createElement('details');
  d.className = 'dica-admin';
  var s = document.createElement('summary');
  s.textContent = 'Sou o administrador: como resolver';
  var p = document.createElement('p');
  p.appendChild(document.createTextNode('No plano grátis, o Supabase pausa o projeto depois de 7 dias sem uso. Entre em '));
  var a = document.createElement('a');
  a.href = 'https://supabase.com/dashboard';
  a.target = '_blank';
  a.rel = 'noopener';
  a.textContent = 'supabase.com/dashboard';
  p.appendChild(a);
  p.appendChild(document.createTextNode(', abra o projeto do LicitaFácil e clique em Resume project. Em 2 a 5 minutos o sistema volta sozinho.'));
  d.appendChild(s);
  d.appendChild(p);
  return d;
}

// Páginas de entrada: avisa com clareza quando o sistema está fora do ar (em vez de culpar a internet da pessoa)
function avisarSeForaDoAr() {
  escolherAPI().then(function (base) { return testarAPI(base, 15000); }).then(function (ok) {
    if (ok || document.getElementById('aviso-servidor')) return;
    var bancoFora = !!(_ultimaSonda && _ultimaSonda.db === 'erro');
    var aviso = document.createElement('div');
    aviso.id = 'aviso-servidor';
    aviso.className = 'banner alerta aviso-servidor';
    aviso.setAttribute('role', 'status');
    var texto = document.createElement('p');
    texto.textContent = bancoFora
      ? 'O LicitaFácil está fora do ar: o banco de dados não está respondendo. Seus dados estão guardados.'
      : 'O LicitaFácil está em manutenção no momento. Seus dados estão guardados e o acesso volta em breve.';
    aviso.appendChild(texto);
    if (bancoFora) aviso.appendChild(dicaAdministrador());
    // Fica na coluna do formulário, entre a marca e o cartão; sem cartão, vira uma faixa fixa no topo
    var cartao = document.querySelector('.auth-card');
    if (cartao && cartao.parentNode) {
      cartao.parentNode.insertBefore(aviso, cartao);
    } else {
      aviso.classList.add('flutuante');
      document.body.appendChild(aviso);
    }
  });
}

function msgErro(err, padrao) { return (err && err.error) ? err.error : (padrao || 'Algo deu errado. Tente de novo.'); }

function showToast(msg, type, duration) {
  type = type || 'info'; duration = duration || 4000;
  var container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    container.className = 'toast-container';
    container.setAttribute('role', 'status');
    container.setAttribute('aria-live', 'polite');
    document.body.appendChild(container);
  }
  // sem pilha de avisos cobrindo a tela: a mesma mensagem não se repete e ficam no máximo 3 visíveis
  var texto = String(msg == null ? '' : msg);
  Array.prototype.slice.call(container.children).forEach(function (t) {
    if (t.getAttribute('data-msg') === texto) t.remove();
  });
  while (container.children.length >= 3) container.removeChild(container.firstChild);
  var icons = { success: '✓', error: '✕', warning: '!', info: 'i' };
  var toast = document.createElement('div');
  toast.className = 'toast ' + type;
  toast.setAttribute('data-msg', texto);
  toast.innerHTML = '<strong aria-hidden="true">' + (icons[type] || 'i') + '</strong><span>' + esc(msg) + '</span>';
  container.appendChild(toast);
  setTimeout(function () { toast.classList.add('show'); }, 10);
  setTimeout(function () { toast.classList.remove('show'); setTimeout(function () { toast.remove(); }, 350); }, duration);
}

function esc(s) {
  if (s == null) return '';
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function setLoading(btn, loading, texto) {
  if (!btn) return;
  if (loading) {
    if (!btn.dataset.originalText) btn.dataset.originalText = btn.innerHTML;
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    btn.innerHTML = '<span class="spinner" aria-hidden="true"></span>' + esc(texto || 'Aguarde...');
  } else {
    btn.disabled = false;
    btn.removeAttribute('aria-busy');
    btn.innerHTML = btn.dataset.originalText || esc(texto || 'Enviar');
    delete btn.dataset.originalText;
  }
}

// ─── Modais acessíveis ─────────────────────────────────────
var _modalFocoAnterior = null;
function openModal(id) {
  var o = document.getElementById(id);
  if (!o) return;
  _modalFocoAnterior = document.activeElement;
  o.classList.add('open');
  o.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';
  setTimeout(function () {
    var alvo = o.querySelector('[data-foco-inicial]') || o.querySelector('input:not([type=hidden]), select, textarea, button');
    if (alvo) alvo.focus();
  }, 60);
}
function closeModal(id) {
  var o = document.getElementById(id);
  if (!o) return;
  o.classList.remove('open');
  o.setAttribute('aria-hidden', 'true');
  if (!document.querySelector('.modal-overlay.open')) document.body.style.overflow = '';
  if (_modalFocoAnterior && _modalFocoAnterior.focus) { try { _modalFocoAnterior.focus(); } catch (e) { /* ignora */ } }
}
document.addEventListener('click', function (e) {
  if (e.target && e.target.classList && e.target.classList.contains('modal-overlay')) closeModal(e.target.id);
});
document.addEventListener('keydown', function (e) {
  if (e.key === 'Escape') {
    var aberto = document.querySelector('.modal-overlay.open');
    if (aberto) closeModal(aberto.id);
  }
});

// ─── Formatação ────────────────────────────────────────────
function formatDate(d) { if (!d) return '—'; return new Date(d).toLocaleDateString('pt-BR'); }
function formatDateTime(d) { if (!d) return '—'; return new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }); }
function formatPhone(tel) {
  if (!tel) return '';
  var n = String(tel).replace(/\D/g, '');
  if (/^0[3589]00\d{7}$/.test(n)) return n.slice(0, 4) + ' ' + n.slice(4, 7) + ' ' + n.slice(7); // 0800 / 0300
  if (/^400\d{5}$/.test(n)) return n.slice(0, 4) + '-' + n.slice(4); // 4004-0001
  if (/^0[1-9][1-9]\d{8,9}$/.test(n)) n = n.slice(1); // 021 2580-1946 (zero de discagem)
  if (n.length === 13 && n.slice(0, 2) === '55') n = n.slice(2);
  if (n.length === 11) return '(' + n.slice(0, 2) + ') ' + n.slice(2, 7) + '-' + n.slice(7);
  if (n.length === 10) return '(' + n.slice(0, 2) + ') ' + n.slice(2, 6) + '-' + n.slice(6);
  return String(tel);
}
function truncate(s, max) { max = max || 60; if (!s) return ''; s = String(s); return s.length > max ? s.substring(0, max) + '…' : s; }
function debounce(fn, delay) { var t = null; return function () { var a = arguments, c = this; clearTimeout(t); t = setTimeout(function () { fn.apply(c, a); }, delay); }; }

function linkWhatsApp(numero, mensagem) {
  var d = String(numero || '').replace(/\D/g, '');
  if (d.length < 10) return '';
  if (d.length <= 11) d = '55' + d;
  return 'https://wa.me/' + d + (mensagem ? '?text=' + encodeURIComponent(mensagem) : '');
}
function linkTelefone(numero) { var d = String(numero || '').replace(/\D/g, ''); return d.length >= 8 ? 'tel:+' + (d.length <= 11 ? '55' + d : d) : ''; }

function copiarTexto(txt) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(txt);
  return new Promise(function (ok, falha) {
    var ta = document.createElement('textarea');
    ta.value = txt; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy') ? ok() : falha(new Error('cópia recusada')); } catch (e) { falha(e); }
    ta.remove();
  });
}

function baixarArquivo(nome, conteudo, tipo) {
  var blob = new Blob([conteudo], { type: tipo || 'text/plain;charset=utf-8' });
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url; a.download = nome;
  document.body.appendChild(a); a.click();
  setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 500);
}

// ─── Tema e fonte (aplicados antes de desenhar a tela) ─────
function lerPref(chave, padrao) { try { return localStorage.getItem(chave) || padrao; } catch (e) { return padrao; } }
function gravarPref(chave, valor) { try { localStorage.setItem(chave, valor); } catch (e) { /* modo privado */ } }
function aplicarTema(tema) { tema = tema || 'dark'; document.documentElement.setAttribute('data-theme', tema); gravarPref('tema', tema); }
function carregarTema() {
  document.documentElement.setAttribute('data-theme', lerPref('tema', 'dark'));
  document.documentElement.setAttribute('data-font-size', lerPref('lf_fonte', 'padrao'));
}

function requireLogin(callback) {
  if (!lerToken()) { encerrarSessao(''); return; }
  var n = 0;
  (function tentar() {
    apiGet('/api/auth/me').then(function (usuario) {
      if (callback) callback(usuario);
    }).catch(function (err) {
      if (err && err.status === 401) return; // api() já levou para a página de entrada
      if (callback) callback(null, err);
      // servidor fora: continua tentando sozinho (5 s, 8 s, 12 s… até 30 s) e abre quando ele voltar
      if (falhaDeRede(err)) setTimeout(tentar, Math.min(30000, 5000 * Math.pow(1.5, n++)));
    });
  })();
}

// Página de entrada com a conta ainda aberta neste aparelho: vai direto para o sistema (e espera o servidor, se ele estiver fora)
function redirectIfLoggedIn() {
  var motivo = '';
  try { motivo = sessionStorage.getItem('lf_motivo') || ''; sessionStorage.removeItem('lf_motivo'); } catch (e) { motivo = ''; }
  var caixa = document.getElementById('erro-msg');
  if (motivo && caixa) { caixa.textContent = motivo; caixa.style.display = 'block'; }
  var n = 0;
  (function tentar() {
    if (!lerToken()) return;
    apiGet('/api/auth/me').then(function () { window.location.href = '/'; }).catch(function (err) {
      if (err && err.status === 401) { try { localStorage.removeItem('lf_token'); } catch (e) { /* ignora */ } return; }
      if (falhaDeRede(err) && n < 40) setTimeout(tentar, Math.min(30000, 5000 * Math.pow(1.5, n++)));
    });
  })();
}

carregarTema();
if (paginaPublica() && !/planos\.html$/.test(window.location.pathname)) {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', avisarSeForaDoAr);
  else avisarSeForaDoAr();
}
