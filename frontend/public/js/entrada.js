// public/js/entrada.js — páginas de entrada: entrar, criar conta, esqueci a senha e nova senha
// (fora do HTML de propósito: a política de segurança do site só deixa rodar arquivos do próprio site, nunca script embutido)
(function () {
  'use strict';
  function $(id) { return document.getElementById(id); }
  function mostrarErro(msg) { var e = $('erro-msg'); e.textContent = msg; e.style.display = 'block'; }
  function limparErro() { var e = $('erro-msg'); e.textContent = ''; e.style.display = 'none'; }
  function trocarCartao(some, aparece) { $(some).classList.add('hidden'); $(aparece).classList.remove('hidden'); }
  var SENHA_MINIMA = 8;
  var AVISO_SENHA = 'A senha deve ter pelo menos ' + SENHA_MINIMA + ' caracteres';

  // ─── Entrar ──────────────────────────────────────────────
  if ($('form-login')) {
    redirectIfLoggedIn();
    $('form-login').addEventListener('submit', function (e) {
      e.preventDefault();
      var btn = $('btn-login');
      limparErro();
      setLoading(btn, true, 'Entrando...');
      apiEntrar({ email: $('email').value.trim(), senha: $('senha').value }, mostrarErro).then(function (data) {
        limparErro();
        showToast('Bem-vindo, ' + data.usuario.nome + '!', 'success');
        entrarNoSistema(data.token);
      }).catch(function (err) {
        setLoading(btn, false, 'Entrar');
        mostrarErro(msgErro(err, 'Erro ao fazer login. Tente novamente.'));
      });
    });
  }

  // ─── Criar conta ─────────────────────────────────────────
  if ($('form-cadastro')) {
    redirectIfLoggedIn();
    $('form-cadastro').addEventListener('submit', function (e) {
      e.preventDefault();
      var btn = $('btn-cadastro');
      var senha = $('senha').value;
      limparErro();
      if (senha.length < SENHA_MINIMA) { mostrarErro(AVISO_SENHA); return; }
      setLoading(btn, true, 'Criando conta...');
      apiPost('/api/auth/cadastro', { nome: $('nome').value.trim(), email: $('email').value.trim(), senha: senha }).then(function (data) {
        showToast('Conta criada! Bem-vindo ao LicitaFácil!', 'success');
        entrarNoSistema(data.token);
      }).catch(function (err) {
        setLoading(btn, false, 'Criar conta grátis');
        mostrarErro(msgErro(err, 'Erro ao criar conta. Tente novamente.'));
      });
    });
  }

  // ─── Esqueci a senha ─────────────────────────────────────
  if ($('form-recuperar')) {
    $('form-recuperar').addEventListener('submit', function (e) {
      e.preventDefault();
      var btn = $('btn-recuperar');
      limparErro();
      setLoading(btn, true, 'Enviando...');
      apiPost('/api/auth/recuperar', { email: $('email').value.trim() }).then(function () {
        trocarCartao('card-recuperar', 'card-sucesso');
      }).catch(function (err) {
        setLoading(btn, false, 'Enviar instruções');
        mostrarErro(msgErro(err, 'Erro ao enviar. Tente novamente.'));
      });
    });
  }

  // ─── Nova senha (link do e-mail ou do suporte) ───────────
  if ($('form-resetar')) {
    var token = new URLSearchParams(window.location.search).get('token');
    if (!token) trocarCartao('card-resetar', 'card-invalido');
    $('form-resetar').addEventListener('submit', function (e) {
      e.preventDefault();
      var btn = $('btn-resetar');
      var senha = $('senha').value;
      limparErro();
      if (senha.length < SENHA_MINIMA) { mostrarErro(AVISO_SENHA); return; }
      if (senha !== $('confirmar').value) { mostrarErro('As senhas não coincidem'); return; }
      setLoading(btn, true, 'Salvando...');
      apiPost('/api/auth/resetar', { token: token, senha: senha }).then(function () {
        showToast('Senha alterada com sucesso!', 'success');
        setTimeout(function () { window.location.href = 'login.html'; }, 1200);
      }).catch(function (err) {
        setLoading(btn, false, 'Salvar nova senha');
        var msg = msgErro(err, 'Link inválido ou expirado.');
        if (/inválido|expirado/.test(msg)) trocarCartao('card-resetar', 'card-invalido');
        else mostrarErro(msg);
      });
    });
  }
})();
