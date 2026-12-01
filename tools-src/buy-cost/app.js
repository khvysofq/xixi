// 补仓成本计算器 · 前端逻辑（构建时与引擎一起内联成单文件）
/* global calcAvg, priceForBudget, normCode, decide, quoteFromTencent, fmtWan */

var state = { quote: null, lastVerdict: null };

function el(id) { return document.getElementById(id); }
function mk(tag, cls, txt) {
  var n = document.createElement(tag);
  if (cls) n.className = cls;
  if (txt != null) n.textContent = txt;
  return n;
}
function jumpTo(node) { if (node && node.scrollIntoView) node.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
var toastTimer = null;
function toast(msg) {
  var t = el('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2400);
}
function v(id) { return el(id).value; }
function money(x) { return x >= 1e8 ? (x / 1e8).toFixed(2) + ' 亿' : x >= 1e4 ? (x / 1e4).toFixed(2) + ' 万' : x.toFixed(2) + ' 元'; }
function p2(x) { return (x >= 0 ? '+' : '') + x.toFixed(2); }

// ---------- 1️⃣ 盘面 + 定级 ----------
function renderQuote(q) {
  var box = el('quote-box');
  box.innerHTML = '';
  box.hidden = false;
  var pctCls = q.pct > 0 ? 'bad' : q.pct < 0 ? 'good' : '';
  var rows = [
    ['名称 / 代码', '<b>' + (q.name || '—') + '</b> ' + (q.code || ''), '现价', '<b class="' + pctCls + '">' + (q.price != null ? q.price : '—') + '</b>'],
    ['涨跌', '<span class="' + pctCls + '">' + p2(q.pct || 0) + '%</span>', '今开 / 昨收', (q.open != null ? q.open : '—') + ' / ' + (q.prevClose != null ? q.prevClose : '—')],
    ['日内高 / 低', (q.high != null ? q.high : '—') + ' / ' + (q.low != null ? q.low : '—'), '振幅', (q.amp != null ? q.amp + '%' : '—')],
    ['量比', q.volRatio != null ? q.volRatio : '—', '换手率', (q.turnover != null ? q.turnover + '%' : '—')],
    ['外盘 / 内盘（手）', (q.outer != null ? q.outer.toLocaleString() : '—') + ' / ' + (q.inner != null ? q.inner.toLocaleString() : '—'), '成交额', q.amountWan != null ? money(q.amountWan * 1e4) : '—'],
    ['PE(TTM)', q.pe != null ? q.pe : '—', 'PB', q.pb != null ? q.pb : '—'],
    ['流通市值', q.floatCap != null ? q.floatCap + ' 亿' : '—', '总市值', q.totalCap != null ? q.totalCap + ' 亿' : '—'],
    ['行情时间', q.time || '—', '涨停 / 跌停', (q.limitUp != null ? q.limitUp : '—') + ' / ' + (q.limitDown != null ? q.limitDown : '—')],
  ];
  var tb = mk('table', 'q');
  rows.forEach(function (r) {
    var tr = document.createElement('tr');
    [r[0], r[1], r[2], r[3]].forEach(function (c, i) {
      var td = document.createElement('td');
      if (i % 2 === 0) td.innerHTML = '<span class="hint">' + c + '</span>';
      else td.innerHTML = c;
      tr.appendChild(td);
    });
    tb.appendChild(tr);
  });
  box.appendChild(tb);
  // 动线衔接：现价即买入参考价
  if (q.price > 0) {
    el('buy-price').value = String(q.price);
    el('bp-src').textContent = '（现价已带入）';
  }
}

el('btn-quote').addEventListener('click', function () {
  var n = normCode(v('code'));
  if (!n.ok) { toast(n.error); return; }
  if (typeof fetch !== 'function') {
    el('manual-box').hidden = false;
    toast('本地打开（file://）无法代抓行情，已切到手填模式');
    return;
  }
  var btn = el('btn-quote');
  btn.disabled = true;
  fetch('/api/quote?code=' + encodeURIComponent(n.code))
    .then(function (res) { return res.json(); })
    .then(function (j) {
      btn.disabled = false;
      if (!j.ok || !j.data) {
        el('manual-box').hidden = false;
        toast((j.error || '行情抓取失败') + '——可手填');
        return;
      }
      state.quote = j.data;
      renderQuote(j.data);
      toast(j.data.name + ' 盘面已更新' + (j.data.cached ? '（15 秒缓存）' : '') + '，买入价已带入现价');
    }, function (e) {
      btn.disabled = false;
      el('manual-box').hidden = false;
      toast('网络失败：' + e.message + '——可手填');
    });
});
el('btn-manual').addEventListener('click', function () {
  el('manual-box').hidden = !el('manual-box').hidden;
});

function manualQuote() {
  return {
    price: v('m-price'), prevClose: v('m-prev'), high: v('m-high'), low: v('m-low'),
    pct: v('m-pct'), volRatio: v('m-vr'), turnover: v('m-to'), outer: v('m-outer'),
    inner: v('m-inner'), pe: v('m-pe'), pb: v('m-pb'), amp: v('m-amp'),
  };
}

el('btn-decide').addEventListener('click', function () {
  var q = state.quote || manualQuote();
  var plan = {
    buyPrice: (q && q.price) || v('buy-price'),
    buyShares: v('buy-shares'),
    holdShares: v('hold-shares'), holdCost: v('hold-cost'),
    cash: v('cash'),
  };
  var d = decide({ quote: q, plan: plan });
  state.lastVerdict = { d: d, q: q, plan: plan };
  el('verdict').hidden = false;
  var g = el('v-grade');
  g.textContent = d.grade;
  g.className = 'big ' + (d.grade === '建议' ? 'good' : d.grade === '谨慎' ? 'warn' : 'bad');
  el('v-score').textContent = '盘面分 ' + (d.score > 0 ? '+' : '') + d.score;
  var snap = el('v-snap');
  var bits = [];
  var hs = Number(v('hold-shares')), hc = Number(v('hold-cost')), ca = Number(v('cash')), bs = Number(v('buy-shares'));
  if (hs > 0 && hc > 0 && q.price > 0) {
    var pnl = (q.price / hc - 1) * 100;
    bits.push('持仓 ' + hs.toLocaleString() + ' 股 @' + hc + '（现价' + (pnl >= 0 ? '浮盈+' : '浮亏') + pnl.toFixed(1) + '%）');
  }
  if (bs > 0) bits.push('本次买 ' + bs.toLocaleString() + ' 股 ≈ ' + money(((q.price || Number(v('buy-price')) || 0) * bs)));
  if (ca > 0) bits.push('可用现金 ' + money(ca));
  snap.textContent = bits.length ? '定级输入：' + bits.join('，') : '定级输入：只用了盘面——把 2️⃣ 的持仓和 3️⃣ 的现金填上，浮盈浮亏 / 现金动用 / 集中度三个信号才会参与打分';
  var box = el('v-signals');
  box.innerHTML = '';
  d.signals.forEach(function (s) {
    var cls = s.delta > 0 ? 'plus' : s.delta < 0 ? 'minus' : 'zero';
    var line = mk('div', 'sig ' + cls);
    line.appendChild(mk('b', null, s.name + (s.delta > 0 ? ' +' + s.delta : s.delta < 0 ? ' ' + s.delta : ' 0') + '　'));
    line.appendChild(document.createTextNode(s.text));
    box.appendChild(line);
  });
  el('v-advice').textContent = d.advice;
  jumpTo(el('verdict'));
});

el('btn-copy').addEventListener('click', function () {
  if (!state.lastVerdict) { toast('先跑一次定级'); return; }
  var d = state.lastVerdict.d;
  var t = '【补仓决策 · ' + ((state.lastVerdict.q && state.lastVerdict.q.name) || v('code') || '手填盘面') + '】'
    + d.grade + '（盘面分 ' + (d.score > 0 ? '+' : '') + d.score + '）\n'
    + d.signals.map(function (s) { return '- ' + s.name + '：' + s.text; }).join('\n')
    + '\n' + d.advice
    + '\n（工具规则化输出，不构成投资建议）';
  function fallback() {
    var ta = document.createElement('textarea');
    ta.value = t;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) {}
    document.body.removeChild(ta);
    toast(ok ? '决策意见已复制' : '复制失败，长按选中手动复制');
  }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(t).then(function () { toast('决策意见已复制'); }, fallback);
  } else fallback();
});

// ---------- 2️⃣ 买入后成本 ----------
el('btn-calc').addEventListener('click', function () {
  var r = calcAvg({
    holdShares: v('hold-shares'), holdCost: v('hold-cost'),
    buyPrice: v('buy-price'), buyShares: v('buy-shares'),
    feeRate: v('fee-rate'), feeMin: v('fee-min'),
  });
  if (!r.ok) { toast(r.errors[0]); return; }
  el('calc-out').hidden = false;
  var nc = el('new-cost');
  nc.textContent = '新成本 ' + r.newCost.toFixed(3) + ' 元';
  nc.className = 'big ' + (r.direction === 'down' ? 'good' : r.direction === 'up' ? 'warn' : '');
  var chips = el('calc-chips');
  chips.innerHTML = '';
  chips.appendChild(mk('span', 'chip', '持股 ' + r.newShares.toLocaleString() + ' 股'));
  chips.appendChild(mk('span', 'chip', '成本变化 ' + p2(r.costDelta) + ' 元（' + p2(r.costMovePct) + '%）'));
  chips.appendChild(mk('span', 'chip', '新增资金 ' + money(r.addedCash + r.fee)));
  chips.appendChild(mk('span', 'chip', '总投入 ' + money(r.totalCost)));
  chips.appendChild(mk('span', 'chip', '按买入价要涨 ' + r.needRisePct.toFixed(2) + '% 才回本'));
  if (r.fee > 0) chips.appendChild(mk('span', 'chip', '含手续费 ' + r.fee.toFixed(2) + ' 元'));
  jumpTo(el('calc-out'));
});

// ---------- 3️⃣ 反推：目标成本 + 现金 → 应买价 ----------
el('btn-reverse').addEventListener('click', function () {
  var r = priceForBudget({
    holdShares: v('hold-shares'), holdCost: v('hold-cost'),
    cash: v('cash'), targetCost: v('target-cost'),
  });
  var out = el('rev-out');
  out.hidden = false;
  if (!r.ok) { out.textContent = '⚠ ' + r.errors[0]; return; }
  var lines = [
    '应买价（上限）：' + r.price.toFixed(3) + ' 元/股',
    '可买：' + r.shares.toLocaleString() + ' 股（整手），动用 ' + money(r.cashUsed) + '，剩 ' + money(Number(v('cash')) - r.cashUsed),
    '届时持仓成本：' + r.actualCost.toFixed(3) + ' 元（目标 ' + v('target-cost') + '）',
    r.hint,
  ];
  if (r.caution) lines.push(r.caution);
  out.textContent = lines.join('\n');
});

// 测试钩子（构建产物里保留，jsdom 断言用）
window.__bc = { calcAvg: calcAvg, priceForBudget: priceForBudget, normCode: normCode, decide: decide, quoteFromTencent: quoteFromTencent };
