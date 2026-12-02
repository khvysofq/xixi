// 补仓成本计算器 → 单文件 HTML：cost+decide 引擎 + app 内联，离线双击可用（行情自动降级手填）。
import fs from 'node:fs';
import path from 'node:path';

const root = import.meta.dirname;
const xixi = path.join(root, '..', '..');
const tag = (code) => `<script>\n${code}\n</script>`;

function moduleToClassic(src) {
  return src
    .replace(/^\s*import\s+[^;]*?\s+from\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^\s*import\s*\([^)]*\);?\s*$/gm, '')
    .replace(/^export\s+(async\s+function|function|const|let|var|class)/gm, '$1')
    .replace(/^\s*export\s*\{[^}]*\};?\s*$/gm, '');
}

const engine = moduleToClassic(fs.readFileSync(path.join(root, 'cost.mjs'), 'utf8'))
  + '\n' + moduleToClassic(fs.readFileSync(path.join(root, 'decide.mjs'), 'utf8'))
  + '\n' + moduleToClassic(fs.readFileSync(path.join(root, 'sim.mjs'), 'utf8'));
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');

const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const out = html.replace('<script type="module" src="app.js"></script>',
  () => tag('(function(){\n"use strict";\n/* engine:cost+decide+sim */\n' + engine + '\n/* app */\n' + app + '\n})()'));

if (/<script[^>]+src=/.test(out) || /type="module"/.test(out) || /href="http/.test(out)) {
  console.error('⚠ 产物里仍有外部引用，离线双击会白屏'); process.exit(1);
}

const distDir = path.join(root, 'dist');
fs.mkdirSync(distDir, { recursive: true });
fs.writeFileSync(path.join(distDir, '补仓成本计算.html'), out);
const pub = path.join(xixi, 'public', 'tools', 'buy-cost');
fs.mkdirSync(pub, { recursive: true });
fs.writeFileSync(path.join(pub, 'index.html'), out);
console.log('已生成 dist/补仓成本计算.html 与 public/tools/buy-cost/index.html，共 ' + (Buffer.byteLength(out) / 1024).toFixed(0) + ' KB');
