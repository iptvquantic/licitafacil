// Roda todos os testes do extrator ("Ler site inteiro") contra sites falsos locais e mostra o resumo.
// Uso: NODE_PATH=<pasta com playwright> CHROME=/usr/bin/google-chrome node testes/extrator/todos.js [caminho do extrator]
'use strict';
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const arquivos = fs.readdirSync(__dirname).filter((f) => /^teste\d*\.js$/.test(f)).sort((a, b) => (parseInt(a.slice(5), 10) || 0) - (parseInt(b.slice(5), 10) || 0));
let falhas = 0;
for (const f of arquivos) {
  const r = spawnSync(process.execPath, [path.join(__dirname, f)].concat(process.argv[2] ? [process.argv[2]] : []), { encoding: 'utf8', timeout: 300000, env: process.env });
  const linhas = String(r.stdout || '').split('\n').filter((l) => /^(ok|FALHOU)/.test(l));
  const ruins = linhas.filter((l) => /^FALHOU/.test(l));
  const ok = r.status === 0 && !ruins.length;
  if (!ok) falhas++;
  console.log((ok ? '✓ ' : '✗ ') + f + ' (' + linhas.length + ' verificações)' + (ok ? '' : '\n   ' + (ruins.join('\n   ') || String(r.stderr || '').slice(0, 300))));
}
console.log('\nRESULTADO EXTRATOR: ' + (arquivos.length - falhas) + ' de ' + arquivos.length + ' arquivos ok');
process.exit(falhas ? 1 : 0);
