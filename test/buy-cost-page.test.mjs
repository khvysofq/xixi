// 补仓成本计算器端到端（jsdom）：默认值即主人例子 → 新成本 11；反推；费用；行情降级手填；定级与分数同向；复制。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { JSDOM, VirtualConsole } = require('../scripts/deps.cjs');

const PAGE = path.resolve(import.meta.dirname, '..', 'public', 'tools', 'buy-cost', 'index.html');

function boot() {
  const vc = new VirtualConsole();
  vc.on('jsdomError', () => {});
  vc.on('error', () => {});
  const dom = new JSDOM(fs.readFileSync(PAGE, 'utf8'), {
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    url: 'http://localhost/',
    virtualConsole: vc,
  });
  return { dom, window: dom.window, doc: dom.window.document };
}
const set = (doc, id, val) => { doc.getElementById(id).value = val; };
const txt = (doc, id) => doc.getElementById(id).textContent;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('主人例子开箱即测：900@10 + 900@12 → 新成本 11.000，不是 12', async () => {
  const { doc } = boot();
  doc.getElementById('btn-calc').click();
  await wait(30);
  assert.equal(txt(doc, 'new-cost'), '新成本 11.000 元');
  assert.ok(txt(doc, 'calc-chips').includes('持股 1,800 股'));
  assert.ok(txt(doc, 'calc-chips').includes('成本变化 +1.00 元'));
  assert.ok(txt(doc, 'calc-chips').includes('按买入价要涨 -8.33% 才回本'));
});

test('手续费：万2.5 最低 5 → 900@12 一笔收 5 元', async () => {
  const { doc } = boot();
  set(doc, 'fee-rate', '0.025');
  set(doc, 'fee-min', '5');
  doc.getElementById('btn-calc').click();
  await wait(30);
  assert.ok(txt(doc, 'calc-chips').includes('含手续费 5.00 元'), txt(doc, 'calc-chips'));
  assert.ok(txt(doc, 'new-cost').includes('11.003'), txt(doc, 'new-cost'));
});

test('反推：目标 11 要买多少股；目标 9.5 按 900 股要什么价', async () => {
  const { doc } = boot();
  set(doc, 'target-cost', '11');
  doc.getElementById('btn-shares').click();
  await wait(30);
  assert.ok(txt(doc, 'rev-out').includes('需买入 900 股'), txt(doc, 'rev-out'));
  set(doc, 'target-cost', '9.5');
  doc.getElementById('btn-price').click();
  await wait(30);
  assert.ok(txt(doc, 'rev-out').includes('9.000 元'), txt(doc, 'rev-out'));
});

test('反推防呆：目标成本不在两价之间直接说人话', async () => {
  const { doc } = boot();
  set(doc, 'target-cost', '13');
  doc.getElementById('btn-shares').click();
  await wait(30);
  assert.ok(txt(doc, 'rev-out').includes('必须落在当前成本与买入价之间'));
});

test('代码归一钩子：600519.SH → sh600519', () => {
  const { window } = boot();
  assert.equal(window.__bc.normCode('600519.SH').code, 'sh600519');
  assert.equal(window.__bc.normCode('300750').code, 'sz300750');
});

test('jsdom 无 fetch：点拉行情自动降级手填模式', async () => {
  const { doc } = boot();
  set(doc, 'code', '600519');
  doc.getElementById('btn-quote').click();
  await wait(30);
  assert.equal(doc.getElementById('manual-box').hidden, false);
  assert.ok(txt(doc, 'toast').includes('手填模式'));
});

test('手填过热盘面 → 不建议：等级严格从分数派生', async () => {
  const { doc } = boot();
  set(doc, 'm-price', '12.5'); set(doc, 'm-prev', '12'); set(doc, 'm-high', '12.6'); set(doc, 'm-low', '11.9');
  set(doc, 'm-pct', '4.2'); set(doc, 'm-vr', '3.1'); set(doc, 'm-to', '18');
  set(doc, 'm-outer', '90000'); set(doc, 'm-inner', '30000'); set(doc, 'm-pe', '95'); set(doc, 'm-pb', '12'); set(doc, 'm-amp', '8');
  set(doc, 'd-buy-price', '12.55'); set(doc, 'd-buy-shares', '5000');
  doc.getElementById('btn-decide').click();
  await wait(30);
  assert.equal(txt(doc, 'v-grade'), '不建议');
  assert.ok(doc.getElementById('v-grade').className.includes('bad'));
  const score = Number(txt(doc, 'v-score').replace(/[^\d-+]/g, ''));
  assert.ok(score < 0, 'score=' + score);
  assert.ok(doc.querySelectorAll('#v-signals .sig').length >= 6);
});

test('复制决策：没跑定级先提示，跑完能出复制反馈', async () => {
  const { doc } = boot();
  doc.getElementById('btn-copy').click();
  await wait(30);
  assert.ok(txt(doc, 'toast').includes('先跑一次定级'));
  set(doc, 'm-price', '12.5'); set(doc, 'm-high', '12.7'); set(doc, 'm-low', '12.2'); set(doc, 'm-pct', '-0.8');
  doc.getElementById('btn-decide').click();
  doc.getElementById('btn-copy').click();
  await wait(60);
  assert.ok(txt(doc, 'toast').includes('复制'), txt(doc, 'toast'));
});
