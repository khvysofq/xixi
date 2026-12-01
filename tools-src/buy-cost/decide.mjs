// 买入决策引擎：以专业交易员视角，把盘面 + 估值 + 仓位纪律折成同向的一个分数，
// 等级（建议/谨慎/不建议）只从分数派生——保证理由、分数、结论永远一致。
// 输入都允许缺项：缺的信号自动跳过，不影响其它信号（离线手填模式可用）。

function qnum(v) {
  if (typeof v === 'number') return v;
  const s = String(v ?? '').trim().replace(/,/g, '');
  if (s === '') return NaN;
  return Number(s);
}

const f = (x) => Number.isFinite(x);

/**
 * quote: { name, price, prevClose, open, high, low, pct, volRatio, turnover, outer, inner,
 *          pe, pb, floatCap(流通市值亿), amp(振幅%), limitUp, limitDown }
 * plan:  { buyPrice, buyShares, holdShares, holdCost }
 */
function decide({ quote = {}, plan = {} } = {}) {
  const q = {};
  for (const k of ['price', 'prevClose', 'open', 'high', 'low', 'pct', 'volRatio', 'turnover', 'outer', 'inner', 'pe', 'pb', 'floatCap', 'amp', 'limitUp', 'limitDown']) q[k] = qnum(quote[k]);
  const p = {};
  for (const k of ['buyPrice', 'buyShares', 'holdShares', 'holdCost', 'cash']) p[k] = qnum(plan[k]);

  const buy = f(p.buyPrice) ? p.buyPrice : q.price;
  const signals = [];
  let score = 0;
  const add = (name, delta, text) => { if (delta !== 0 || text) { signals.push({ name, delta, text }); score += delta; } };

  // 1. 买点位置（日内区间分位）
  if (f(buy) && f(q.high) && f(q.low) && q.high > q.low) {
    const pos = Math.min(1, Math.max(0, (buy - q.low) / (q.high - q.low)));
    if (pos >= 0.9) {
      if (f(q.pct) && q.pct > 3) add('买点位置', -2, `买点 ${buy} 贴着日内最高 ${q.high}，且当日已涨 ${q.pct.toFixed(2)}%——追高接盘风险大`);
      else add('买点位置', -1, `买点位于日内区间上沿（分位 ${(pos * 100).toFixed(0)}%），没有安全边际`);
    } else if (pos <= 0.3) {
      add('买点位置', 1, `买点落在日内回落区下三分之一（分位 ${(pos * 100).toFixed(0)}%），位置占优`);
    } else {
      add('买点位置', 0, `买点位于日内区间中段（分位 ${(pos * 100).toFixed(0)}%），位置中性`);
    }
  }

  // 2. 量价配合
  if (f(q.volRatio)) {
    const vr = q.volRatio;
    if (vr >= 2.5 && f(q.pct) && q.pct > 2 && f(buy) && f(q.high) && f(q.low) && (buy - q.low) / (q.high - q.low) > 0.8) {
      add('量价', -2, `量比 ${vr.toFixed(2)} 放量急拉且买在高位——情绪过热，这种位置最容易买在山顶`);
    } else if (vr >= 1.2 && f(q.pct) && q.pct > 0) {
      add('量价', 1, `量比 ${vr.toFixed(2)}，上涨有量支撑，属健康放量`);
    } else if (vr < 0.7 && f(q.prevClose) && f(buy) && buy > q.prevClose) {
      add('量价', -1, `量比 ${vr.toFixed(2)} 缩量，价格却压在昨上方——无量上涨持续性差`);
    } else {
      add('量价', 0, `量比 ${vr.toFixed(2)}，量能中性`);
    }
  }

  // 3. 盘口主动买卖
  if (f(q.outer) && f(q.inner) && q.inner > 0) {
    const r = q.outer / q.inner;
    if (r >= 1.5) add('盘口', 1, `外盘是内盘的 ${r.toFixed(2)} 倍，主动性买盘占优`);
    else if (r <= 0.7) add('盘口', -1, `内盘明显压过外盘（${r.toFixed(2)}），抛压在身，别抢筹`);
  }

  // 4. 换手率
  if (f(q.turnover)) {
    const t = q.turnover;
    if (t > 15) add('换手', -2, `换手率 ${t.toFixed(2)}% 过热，高换手对倒出货概率大`);
    else if (t > 8) add('换手', -1, `换手率 ${t.toFixed(2)}% 偏高，短线资金博弈剧烈`);
    else if (t >= 2) add('换手', 1, `换手率 ${t.toFixed(2)}% 温和活跃，进出方便`);
    else if (t < 1) add('换手', -1, `换手率仅 ${t.toFixed(2)}%，流动性清淡，大资金进出会砸盘`);
  }

  // 5. 估值
  if (f(q.pe)) {
    if (q.pe <= 0) add('估值', -2, `PE(TTM) ${q.pe.toFixed(1)} 为负——公司在亏损，补仓等于给基本面续命`);
    else if (q.pe > 80) add('估值', -2, `PE(TTM) ${q.pe.toFixed(1)} 高企，估值透支两三年业绩`);
    else if (q.pe > 40) add('估值', -1, `PE(TTM) ${q.pe.toFixed(1)} 偏贵，容错空间小`);
    else if (q.pe < 15) add('估值', 1, `PE(TTM) ${q.pe.toFixed(1)} 处于低估区，安全边际尚可`);
    else add('估值', 0, `PE(TTM) ${q.pe.toFixed(1)} 在合理区，估值既不帮忙也不拖腿`);
  }
  if (f(q.pb) && q.pb > 10) add('估值', -1, `PB ${q.pb.toFixed(2)}，资产溢价过高（亏损股尤其危险）`);

  // 6. 仓位纪律（补仓金额 vs 现有持仓市值）
  if (f(p.buyPrice) && f(p.buyShares) && f(q.price) && f(p.holdShares) && p.holdShares > 0) {
    const addCash = p.buyPrice * p.buyShares;
    const holdVal = q.price * p.holdShares;
    if (holdVal > 0) {
      const r = addCash / holdVal;
      if (r > 3) add('仓位纪律', -2, `本次补仓 ${fmtWan(addCash)}，是现有持仓（${fmtWan(holdVal)}）的 ${r.toFixed(1)} 倍——摊薄了成本，单票集中度却爆了`);
      else if (r > 1.5) add('仓位纪律', -1, `补仓金额 ${fmtWan(addCash)} 超过现持仓 1.5 倍，金字塔加仓反了，注意纪律`);
      else if (r <= 0.5) add('仓位纪律', 1, `补仓 ${fmtWan(addCash)} 不超过现持仓一半，属可控加仓`);
    }
  }

  // 7. 波动与特殊位
  if (f(q.amp) && q.amp > 7) add('波动', -1, `日内振幅 ${q.amp.toFixed(2)}%，波动剧烈，建议分批、降低单笔预期`);
  if (f(q.limitUp) && f(buy) && buy >= q.limitUp - 0.005) add('特殊位', -1, `买点即涨停价 ${q.limitUp}——排板只有排队，没有确定性`);

  // 8. 浮盈浮亏状态（持仓成本 vs 现价：决定这次补仓的性质）
  if (f(p.holdCost) && p.holdCost > 0 && f(p.holdShares) && p.holdShares > 0 && f(q.price) && q.price > 0) {
    const pnl = (q.price / p.holdCost - 1) * 100;
    if (pnl <= -20) add('浮盈浮亏', -1, `持仓浮亏 ${pnl.toFixed(1)}%：补仓是摊低成本，也是赌反弹——只有基本面没坏、估值在低位才站得住，否则是沉没成本加码`);
    else if (pnl <= -5 && f(buy) && buy < p.holdCost) add('浮盈浮亏', 1, `持仓浮亏 ${pnl.toFixed(1)}%，按 ${buy} 买在成本下方，机制上就在摊薄浮亏`);
    else if (pnl >= 30 && f(buy) && buy > p.holdCost) add('浮盈浮亏', -1, `已浮盈 +${pnl.toFixed(1)}%，在成本上方加仓会把安全垫换成风险敞口——盈利变本金，金字塔该越加越薄`);
    else add('浮盈浮亏', 0, `持仓${pnl >= 0 ? '浮盈 +' : '浮亏 '}${pnl.toFixed(1)}%，不深不浅，中性区`);
  }

  // 9. 现金动用（火力分配）
  if (f(p.cash) && p.cash > 0 && f(buy) && f(p.buyShares) && p.buyShares > 0) {
    const addCash = buy * p.buyShares;
    const ratio = addCash / p.cash;
    if (ratio > 1) add('现金动用', -2, `这一笔要 ${fmtWan(addCash)}，超出可用现金 ${fmtWan(p.cash)}（${ratio.toFixed(1)} 倍）——方案不可行，先砍股数或补资金`);
    else if (ratio > 0.9) add('现金动用', -2, `这一笔动用 ${(ratio * 100).toFixed(0)}% 的可用现金（${fmtWan(p.cash)}）——满仓进场，再跌就没有子弹接`);
    else if (ratio > 0.6) add('现金动用', -1, `这一笔动用 ${(ratio * 100).toFixed(0)}% 的可用现金，偏重了，建议分 2~3 批进`);
    else add('现金动用', 1, `这一笔仅动用 ${(ratio * 100).toFixed(0)}% 的可用现金（${fmtWan(p.cash)}），留了子弹，跌了有得接`);
  }

  // 10. 单票集中度（买完之后占家当多少）
  if (f(p.cash) && p.cash > 0 && f(q.price) && q.price > 0 && f(p.holdShares) && p.holdShares > 0) {
    const addCash = (f(buy) && f(p.buyShares) && p.buyShares > 0) ? buy * p.buyShares : 0;
    const posVal = q.price * p.holdShares + addCash;
    const total = posVal + Math.max(p.cash - addCash, 0);
    if (total > 0) {
      const r = posVal / total * 100;
      if (r > 70) add('集中度', -2, `买完后这只票占你总资产 ${r.toFixed(0)}%——集中度危险，一次回撤伤及全局`);
      else if (r > 50) add('集中度', -1, `买完后单票占总资产 ${r.toFixed(0)}%，建议控制在 50% 以内`);
      else add('集中度', 0, `买完后单票占总资产 ${r.toFixed(0)}%，集中度可控`);
    }
  }

  // 等级只从分数派生
  const grade = score >= 5 ? '建议' : score >= 0 ? '谨慎' : '不建议';
  const advice = grade === '建议'
    ? '位置、量价、估值、纪律几项基本都站得住，可按计划分批买入，留一档子弹防回踩。'
    : grade === '谨慎'
      ? '有可取之处但有明显拖腿项（见上负分信号）：等更好的位置或更明确的信号，最多小仓位试。'
      : '硬伤多于亮点，不建议按计划价直接买——宁可错过，不可做错。';
  return { ok: true, score, grade, signals, advice, buyUsed: f(buy) ? buy : null };
}

function fmtWan(v) {
  if (v >= 1e8) return (v / 1e8).toFixed(2) + ' 亿';
  if (v >= 1e4) return (v / 1e4).toFixed(1) + ' 万';
  return v.toFixed(0) + ' 元';
}

/** 腾讯行情串（已解码 utf-8）→ 决策引擎字段 */
function quoteFromTencent(v) {
  const a = String(v ?? '').split('~');
  if (a.length < 50) return null;
  const g = (i) => a[i];
  return {
    name: g(1), code: g(2), price: qnum(g(3)), prevClose: qnum(g(4)), open: qnum(g(5)),
    high: qnum(g(33)), low: qnum(g(34)), pct: qnum(g(32)), change: qnum(g(31)),
    turnover: qnum(g(38)), pe: qnum(g(39)), amp: qnum(g(43)),
    floatCap: qnum(g(44)), totalCap: qnum(g(45)), pb: qnum(g(46)),
    limitUp: qnum(g(47)), limitDown: qnum(g(48)), volRatio: qnum(g(49)),
    outer: qnum(g(7)), inner: qnum(g(8)), time: g(30),
  };
}

export { decide, quoteFromTencent, fmtWan };
