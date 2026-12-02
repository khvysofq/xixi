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

test('反推（主人要的新口径）：目标成本 + 现金 → 应买价/股数/实际成本', async () => {
  const { doc } = boot();
  set(doc, 'target-cost', '9.2');
  set(doc, 'cash', '10800');
  doc.getElementById('btn-reverse').click();
  await wait(30);
  const out = txt(doc, 'rev-out');
  assert.ok(out.includes('8.625 元/股'), out);
  assert.ok(out.includes('1,200 股'), out);
  assert.ok(out.includes('9.214'), out);
});

test('反推防呆：缺现金直接说人话', async () => {
  const { doc } = boot();
  set(doc, 'target-cost', '9.2');
  doc.getElementById('btn-reverse').click();
  await wait(30);
  assert.ok(txt(doc, 'rev-out').includes('都要 >0'), txt(doc, 'rev-out'));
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
  set(doc, 'buy-shares', '5000');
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

test('全动线（stub 行情）：拉盘面 → 现价自动带入买入价 → 定级出结果', async () => {
  const { window, doc } = boot();
  window.fetch = async (url) => ({
    json: async () => ({ ok: true, data: {
      name: '测试股', code: '600000', price: 8.6, prevClose: 8.5, open: 8.52, high: 8.7, low: 8.4,
      pct: 1.2, volRatio: 1.4, turnover: 3.2, outer: 52000, inner: 38000, pe: 12.5, pb: 1.1,
      amp: 3.5, floatCap: 3200, totalCap: 3600, limitUp: 9.35, limitDown: 7.65, amountWan: 150000,
    } }),
  });
  set(doc, 'code', '600000');
  doc.getElementById('btn-quote').click();
  await wait(80);
  assert.ok(txt(doc, 'quote-box').includes('测试股'));
  assert.equal(doc.getElementById('buy-price').value, '8.6', '现价应自动带入买入价');
  doc.getElementById('btn-calc').click();
  await wait(30);
  assert.ok(txt(doc, 'new-cost').includes('9.300'), txt(doc, 'new-cost'));
  doc.getElementById('btn-decide').click();
  await wait(30);
  assert.ok(['建议', '谨慎', '不建议'].includes(txt(doc, 'v-grade')), txt(doc, 'v-grade'));
  assert.ok(doc.querySelectorAll('#v-signals .sig').length >= 4);
});

test('滚动模拟卡：主人场景出三情景表+结论，复制可用', async () => {
  const { doc } = boot();
  set(doc, 'roll-shares', '300');
  set(doc, 'sell-target', '13');
  set(doc, 'fail-price', '11.5');
  doc.getElementById('btn-sim').click();
  await wait(40);
  assert.equal(txt(doc, 'sim-grade'), '勉强');
  const table = txt(doc, 'sim-table');
  assert.ok(table.includes('9.675'), table.slice(0, 200));
  assert.ok(table.includes('10.503'), table.slice(0, 200));
  assert.ok(table.includes('154 元') || table.includes('153.6'), table.slice(0, 300));
  doc.getElementById('btn-copy-sim').click();
  await wait(60);
  assert.ok(txt(doc, 'toast').includes('复制'), txt(doc, 'toast'));
});

test('滚动模拟防呆：目标价不高于现价，toast 说人话', async () => {
  const { doc } = boot();
  set(doc, 'roll-shares', '300');
  set(doc, 'sell-target', '11');
  doc.getElementById('btn-sim').click();
  await wait(40);
  assert.ok(txt(doc, 'toast').includes('不叫滚动叫送钱'), txt(doc, 'toast'));
});
