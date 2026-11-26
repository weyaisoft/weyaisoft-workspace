'use strict';
// Build check: loads every module under src/, checks the public API is there, and writes dist/manifest.json.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const files = [];
(function walk(dir) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) walk(p);
    else if (name.endsWith('.js')) files.push(p);
  }
})(path.join(root, 'src'));

let failed = 0;
for (const f of files) {
  try {
    require(f);
  } catch (e) {
    failed++;
    console.error('build: ' + path.relative(root, f) + ': ' + e.message);
  }
}
const api = require(path.join(root, 'src', 'index.js'));
for (const name of ['parseInvoice', 'totals', 'toCents']) {
  if (typeof api[name] !== 'function') {
    failed++;
    console.error('build: src/index.js has no export ' + name);
  }
}
if (failed) {
  console.error('build failed: ' + failed + ' problem(s)');
  process.exit(1);
}
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.writeFileSync(path.join(root, 'dist', 'manifest.json'), JSON.stringify({ version: api.VERSION, modules: files.map((f) => path.relative(root, f)) }, null, 2) + '\n');
console.log('build ok: ' + files.length + ' modules, version ' + api.VERSION);
