import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { calcAvg, sharesForTarget, priceForTarget, priceForBudget, normCode } from '../tools-src/buy-cost/cost.mjs';
import { decide, quoteFromTencent, fmtWan } from '../tools-src/buy-cost/decide.mjs';
import { rollSim, fmtY } from '../tools-src/buy-cost/sim.mjs';

const r2 = (x) => Math.round(x * 100) / 100;

test('主人给的例子：900股@10 + 900股@12 = 加权 11（不是 12）', () => {
  const r = calcAvg({ holdShares: 900, holdCost: 10, buyPrice: 12, buyShares: 900 });
  assert.equal(r.ok, true);
  assert.equal(r2(r.newCost), 11);
  assert.equal(r.newShares, 1800);
  assert.equal(r2(r.costDelta), 1);
  assert.equal(r.direction, 'up');
  assert.ok(Math.abs(r.needRisePct - (11 / 12 - 1) * 100) < 1e-9, String(r.needRisePct));
});

test('低价补仓摊薄成本：10 成本 + 8 元买 1800 股 → 8.6667', () => {
  const r = calcAvg({ holdShares: 900, holdCost: 10, buyPrice: 8, buyShares: 1800 });
  assert.equal(r2(r.newCost), 8.67);
  assert.equal(r.direction, 'down');
});

test('手续费：万2.5 最低5元，只算新买的一笔', () => {
  const small = calcAvg({ holdShares: 0, holdCost: 10, buyPrice: 10, buyShares: 100, feeRate: 0.025, feeMin: 5 });
  // 1000 元 × 0.025% = 0.25 → 最低 5 元
  assert.equal(small.fee, 5);
  assert.equal(r2(small.newCost), 10.05);
  const big = calcAvg({ holdShares: 900, holdCost: 10, buyPrice: 12, buyShares: 900, feeRate: 0.025, feeMin: 5 });
  // 10800×0.00025=2.7 < 最低 5 → 收 5
  assert.equal(big.fee, 5);
});

test('非法输入报错不硬算', () => {
  assert.equal(calcAvg({ holdShares: -1, holdCost: 10, buyPrice: 12, buyShares: 900 }).ok, false);
  assert.equal(calcAvg({ holdShares: 900, holdCost: 10, buyPrice: 0, buyShares: 900 }).ok, false);
  assert.equal(calcAvg({ holdShares: 900, holdCost: 10, buyPrice: 12, buyShares: 0 }).ok, false);
  assert.equal(calcAvg({ holdShares: 900, holdCost: 10, buyPrice: 12, buyShares: 900, feeRate: 80 }).ok, false);
});

test('字符串输入、千分位、空格都收', () => {
  const r = calcAvg({ holdShares: '900', holdCost: ' 10.5 ', buyPrice: '12,000'.replace('000', ''), buyShares: '900' });
  assert.equal(r.ok, true);
});

test('反推股数：目标成本必须在两价之间；结果取整到百股', () => {
  const r = sharesForTarget({ holdShares: 900, holdCost: 10, buyPrice: 8, targetCost: 9 });
  assert.equal(r.ok, true);
  assert.equal(r.exact, 900);
  assert.equal(r.shares, 900);
  assert.equal(r.cash, 7200);
  const bad = sharesForTarget({ holdShares: 900, holdCost: 10, buyPrice: 8, targetCost: 11 });
  assert.equal(bad.ok, false);
});

test('反推价格：900@10 再买 900 摊到 9.5 → 买价 9', () => {
  const r = priceForTarget({ holdShares: 900, holdCost: 10, buyShares: 900, targetCost: 9.5 });
  assert.equal(r.ok, true);
  assert.equal(r2(r.price), 9);
});

test('代码归一：600519→sh、000001/300750→sz、430047→bj、带前缀照收、乱码拒绝', () => {
  assert.equal(normCode('600519').code, 'sh600519');
  assert.equal(normCode('000001').code, 'sz000001');
  assert.equal(normCode('300750').code, 'sz300750');
  assert.equal(normCode('430047').code, 'bj430047');
  assert.equal(normCode('SH600519').code, 'sh600519');
  assert.equal(normCode(' sh600519 ').code, 'sh600519');
  assert.equal(normCode('600519.SH').code, 'sh600519');
  assert.equal(normCode('茅台').ok, false);
  assert.equal(normCode('12345').ok, false);
});

/* ---------- 决策引擎 ---------- */

const HOT = { price: 12.5, prevClose: 12.0, open: 12.05, high: 12.6, low: 11.9, pct: 4.2, volRatio: 3.1, turnover: 18, outer: 90000, inner: 30000, pe: 95, pb: 12, amp: 8, limitUp: 13.2 };
const COOL = { price: 12.5, prevClose: 12.6, open: 12.55, high: 12.7, low: 12.2, pct: -0.8, volRatio: 1.3, turnover: 4, outer: 60000, inner: 40000, pe: 14, pb: 1.8, amp: 3 };

test('追高热股：贴日高+已涨4%+量比3+换手18%+PE95 → 分数低、不建议，且等级与分数同向', () => {
  const d = decide({ quote: HOT, plan: { buyPrice: 12.55, buyShares: 5000, holdShares: 900, holdCost: 10 } });
  assert.ok(d.score <= 0, 'score=' + d.score);
  assert.equal(d.grade, '不建议');
  assert.ok(d.signals.some((s) => s.name === '买点位置' && s.delta < 0));
  assert.ok(d.signals.some((s) => s.name === '仓位纪律' && s.delta < 0));
});

test('回落区+低估+健康量价+小仓位补 → 建议，且分数≥5', () => {
  const d = decide({ quote: COOL, plan: { buyPrice: 12.3, buyShares: 300, holdShares: 900, holdCost: 10 } });
  assert.ok(d.score >= 5, 'score=' + d.score);
  assert.equal(d.grade, '建议');
});

test('中间地带 → 谨慎：等级严格从分数派生（一致性）', () => {
  const d = decide({ quote: { ...COOL, pe: 45, turnover: 9 }, plan: { buyPrice: 12.45, buyShares: 900, holdShares: 900, holdCost: 10 } });
  assert.equal(d.grade, d.score >= 5 ? '建议' : d.score >= 0 ? '谨慎' : '不建议');
});

test('亏损股（PE负）补仓：估值信号 -2', () => {
  const d = decide({ quote: { ...COOL, pe: -6 }, plan: { buyPrice: 12.3 } });
  assert.ok(d.signals.some((s) => s.name === '估值' && s.delta === -2), JSON.stringify(d.signals));
});

test('信号缺项自动跳过：只给买点位置也能出结论', () => {
  const d = decide({ quote: { high: 13, low: 12 }, plan: { buyPrice: 12.9 } });
  assert.equal(d.signals.length, 1);
  assert.ok(['谨慎', '不建议'].includes(d.grade));
});

test('腾讯真实行情串解析：茅台/宁德字段对位', () => {
  const mt = quoteFromTencent(readFileSync(new URL('../test/fixtures/quote-moutai.txt', import.meta.url), 'utf8'));
  assert.equal(mt.name, '贵州茅台');
  assert.ok(mt.price > 1400 && mt.price < 1600);
  assert.ok(mt.pe > 15 && mt.pe < 40);
  assert.ok(mt.volRatio > 0 && mt.volRatio < 10);
  assert.ok(mt.floatCap > 10000);
  const nd = quoteFromTencent(readFileSync(new URL('../test/fixtures/quote-ningde.txt', import.meta.url), 'utf8'));
  assert.equal(nd.name, '宁德时代');
  assert.equal(nd.code, '300750');
  assert.ok(nd.turnover > 0);
});

test('茅台现价直接买：走一遍全链路出等级（真实数据冒烟）', () => {
  const mt = quoteFromTencent(readFileSync(new URL('../test/fixtures/quote-moutai.txt', import.meta.url), 'utf8'));
  const d = decide({ quote: mt, plan: { buyPrice: mt.price, buyShares: 100, holdShares: 0, holdCost: 0 } });
  assert.ok(['建议', '谨慎', '不建议'].includes(d.grade));
  assert.ok(d.signals.length >= 4, '真实盘面至少触发 4 个信号');
});

test('fmtWan：亿/万自适应', () => {
  assert.equal(fmtWan(35000), '3.5 万');
  assert.equal(fmtWan(150000000), '1.50 亿');
  assert.equal(fmtWan(800), '800 元');
});

test('反推（现金口径）：900@10、现金 10800、目标 9.2 → 最高 8.625 买 1200 股', () => {
  const r = priceForBudget({ holdShares: 900, holdCost: 10, cash: 10800, targetCost: 9.2 });
  assert.equal(r.ok, true);
  assert.ok(Math.abs(r.price - 8.625) < 1e-6, String(r.price));
  assert.equal(r.shares, 1200);
  assert.ok(Math.abs(r.actualCost - 9.2142857) < 1e-4, String(r.actualCost));
  assert.equal(r.caution, null);
  // 独立复核
  const chk = (900 * 10 + r.shares * r.price) / (900 + r.shares);
  assert.ok(Math.abs(chk - r.actualCost) < 1e-6);
});

test('反推：目标太激进 → 出 caution 而不是硬算完', () => {
  const r = priceForBudget({ holdShares: 900, holdCost: 10, cash: 100000, targetCost: 1 });
  assert.equal(r.ok, true);
  assert.ok(r.caution && r.caution.includes('目标偏激进'), JSON.stringify(r.caution));
  assert.ok(r.shares > 5 * 900);
});

test('反推防呆：缺数、现金为 0、目标填反', () => {
  assert.equal(priceForBudget({ holdShares: 0, holdCost: 10, cash: 1000, targetCost: 9 }).ok, false);
  assert.equal(priceForBudget({ holdShares: 900, holdCost: 10, cash: 0, targetCost: 9 }).ok, false);
  assert.equal(priceForBudget({ holdShares: 900, holdCost: 10, cash: -5, targetCost: 9 }).ok, false);
});

test('仓位信号：深浮亏补仓-1、满仓现金-2、集中度爆表-2', () => {
  const q = { price: 8, prevClose: 7.9, high: 8.1, low: 7.8, pct: 1.3, volRatio: 1, turnover: 3, pe: 10 };
  const d = decide({ quote: q, plan: { buyPrice: 8, buyShares: 1800, holdShares: 900, holdCost: 20, cash: 15000 } });
  assert.ok(d.signals.some((x) => x.name === '浮盈浮亏' && x.delta === -1 && x.text.includes('浮亏 -60')), JSON.stringify(d.signals.find((x) => x.name === '浮盈浮亏')));
  assert.ok(d.signals.some((x) => x.name === '现金动用' && x.delta === -2 && x.text.includes('96%')));
  assert.ok(d.signals.some((x) => x.name === '集中度' && x.delta === -2));
  assert.ok(d.score <= 0 && d.grade === '不建议');
});

test('仓位信号：成本下方摊亏+1、留足子弹+1、集中度可控', () => {
  const q = { price: 8.6, prevClose: 8.5, high: 8.7, low: 8.4, pct: 1.2, volRatio: 1.4, turnover: 3, pe: 12 };
  const d = decide({ quote: q, plan: { buyPrice: 8.6, buyShares: 100, holdShares: 900, holdCost: 10, cash: 100000 } });
  assert.ok(d.signals.some((x) => x.name === '浮盈浮亏' && x.delta === 1), JSON.stringify(d.signals));
  assert.ok(d.signals.some((x) => x.name === '现金动用' && x.delta === 1 && x.text.includes('1%')));
  assert.ok(d.signals.some((x) => x.name === '集中度' && x.delta === 0));
});

test('浮盈 30% 上方加仓 → 提示金字塔该越加越薄', () => {
  const q = { price: 13, prevClose: 12.9, high: 13.1, low: 12.8, turnover: 3 };
  const d = decide({ quote: q, plan: { buyPrice: 13, buyShares: 900, holdShares: 900, holdCost: 10 } });
  assert.ok(d.signals.some((x) => x.name === '浮盈浮亏' && x.delta === -1 && x.text.includes('金字塔')));
});

test('没填持仓现金：三个仓位信号缺席，其余照常（向后兼容）', () => {
  const q = { price: 12.5, prevClose: 12.6, high: 12.7, low: 12.2, pct: -0.8, volRatio: 1.3, turnover: 4, pe: 14 };
  const d = decide({ quote: q, plan: {} });
  assert.ok(!d.signals.some((x) => x.name === '浮盈浮亏' || x.name === '现金动用' || x.name === '集中度'));
  assert.ok(d.signals.length >= 4);
});

test('买入金额超可用现金：判方案不可行而不是百分比笑话', () => {
  const q = { price: 1482.8, high: 1486, low: 1450, turnover: 3 };
  const d = decide({ quote: q, plan: { buyPrice: 1482.8, buyShares: 100, holdShares: 900, holdCost: 1650, cash: 15000 } });
  const x = d.signals.find((s) => s.name === '现金动用');
  assert.ok(x && x.delta === -2 && x.text.includes('方案不可行'), JSON.stringify(x));
});

/* ---------- 滚动替换模拟器 ---------- */

test('滚动模拟：900@10、现价12滚300到13、失手11.5 —— 数字全部独立复核', () => {
  const r = rollSim({ holdShares: 900, holdCost: 10, buyPrice: 12, rollShares: 300, sellTarget: 13, failPrice: 11.5 });
  assert.equal(r.ok, true);
  const net = (13 - 12) * 300 - (12 * 300 + 13 * 300) * 0.001;
  assert.ok(Math.abs(r.win.net - net) < 1e-6, String(r.win.net));
  assert.ok(Math.abs(r.win.newCost - (9000 - net) / 900) < 1e-9);
  const stuckCost = (9000 + 12 * 300 + 12 * 300 * 0.001) / 1200;
  assert.ok(Math.abs(r.stuck.newCost - stuckCost) < 1e-9, String(r.stuck.newCost));
  const extra = (12 - 11.5) * 300 + 12 * 300 * 0.001;
  assert.ok(Math.abs(r.stuck.extraLoss - extra) < 1e-6);
  assert.ok(Math.abs(r.odds - net / extra) < 1e-6, String(r.odds));
  assert.equal(r.grade, '勉强');
});

test('滚动模拟：价差不足 1% 直接劝退', () => {
  const r = rollSim({ holdShares: 900, holdCost: 10, buyPrice: 12, rollShares: 300, sellTarget: 12.1, failPrice: 11.5 });
  assert.equal(r.grade, '不建议滚');
  assert.ok(r.verdict.includes('白忙'), r.verdict);
});

test('滚动模拟：大价差小回落 → 值得滚', () => {
  const r = rollSim({ holdShares: 900, holdCost: 10, buyPrice: 12, rollShares: 300, sellTarget: 15, failPrice: 11.9 });
  assert.equal(r.grade, '值得滚', JSON.stringify({ o: r.odds, v: r.verdict }));
  assert.ok(r.odds >= 2);
});

test('滚动模拟：保本卖价公式 S=B(1+r)/(1-r)', () => {
  const r = rollSim({ holdShares: 900, holdCost: 10, buyPrice: 12, rollShares: 300, sellTarget: 13 });
  assert.ok(Math.abs(r.breakevenSell - 12 * 1.001 / 0.999) < 1e-6, String(r.breakevenSell));
  // 默认失手价 = 现价×0.97
  assert.ok(Math.abs(r.stuck.fail - 11.64) < 1e-9);
});

test('滚动模拟防呆：目标≤现价、滚超持仓、失手价高于现价都拦', () => {
  assert.equal(rollSim({ holdShares: 900, holdCost: 10, buyPrice: 12, rollShares: 300, sellTarget: 12 }).ok, false);
  assert.equal(rollSim({ holdShares: 900, holdCost: 10, buyPrice: 12, rollShares: 1000, sellTarget: 13 }).ok, false);
  assert.equal(rollSim({ holdShares: 900, holdCost: 10, buyPrice: 12, rollShares: 300, sellTarget: 13, failPrice: 12.5 }).ok, false);
});

test('fmtY：负数也带单位（亏 1536 元）', () => {
  assert.equal(fmtY(-1536), '-1536 元');
  assert.equal(fmtY(-25000), '-2.50 万');
});
