// 补仓成本计算器 · 前端逻辑（构建时与引擎一起内联成单文件）
/* global calcAvg, sharesForTarget, priceForTarget, normCode, decide, quoteFromTencent, fmtWan */

var state = { quote: null, lastCalc: null, lastVerdict: null };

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

// ---------- 1️⃣ 成本计算 ----------
function planInput() {
  return {
    holdShares: v('hold-shares'), holdCost: v('hold-cost'),
    buyPrice: v('buy-price'), buyShares: v('buy-shares'),
    feeRate: v('fee-rate'), feeMin: v('fee-min'),
  };
}
el('btn-calc').addEventListener('click', function () {
  var r = calcAvg(planInput());
  if (!r.ok) { toast(r.errors[0]); return; }
  state.lastCalc = r;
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

function baseForReverse() {
  var i = planInput();
  if (!(Number(i.holdShares) > 0) || !(Number(i.holdCost) > 0) || !(Number(i.buyPrice) > 0)) {
    toast('先把当前持股、成本价、买入价填好');
    return null;
  }
  return i;
}
el('btn-shares').addEventListener('click', function () {
  var i = baseForReverse();
  if (!i) return;
  var r = sharesForTarget({ holdShares: i.holdShares, holdCost: i.holdCost, buyPrice: i.buyPrice, targetCost: v('target-cost') });
  var out = el('rev-out');
  out.hidden = false;
  if (!r.ok) { out.textContent = '⚠ ' + r.errors[0]; return; }
  out.textContent = '要把成本摊/抬到 ' + v('target-cost') + ' 元：\n'
    + '需买入 ' + r.shares.toLocaleString() + ' 股（按 100 股取整），动用资金约 ' + money(r.cash)
    + '。\n精确值 ' + r.exact.toFixed(1) + ' 股；注意目标成本必须落在当前成本与买入价之间。';
});
el('btn-price').addEventListener('click', function () {
  var i = baseForReverse();
  if (!i) return;
  var r = priceForTarget({ holdShares: i.holdShares, holdCost: i.holdCost, buyShares: i.buyShares, targetCost: v('target-cost') });
  var out = el('rev-out');
  out.hidden = false;
  if (!r.ok) { out.textContent = '⚠ ' + r.errors[0]; return; }
  out.textContent = '按买入 ' + Number(i.buyShares).toLocaleString() + ' 股把成本做到 ' + v('target-cost') + ' 元：\n'
    + '买入价应为 ' + r.price.toFixed(3) + ' 元（挂单前再和盘面对一下）。';
});

// ---------- 2️⃣ 行情 + 定级 ----------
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
  if (q.price > 0 && !v('d-buy-price')) el('d-buy-price').placeholder = '默认=' + q.price;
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
      toast(j.data.name + ' 行情已更新' + (j.data.cached ? '（15 秒缓存）' : ''));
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
    buyPrice: v('d-buy-price') || (q && q.price) || v('buy-price'),
    buyShares: v('d-buy-shares') || v('buy-shares'),
    holdShares: v('hold-shares'), holdCost: v('hold-cost'),
  };
  var d = decide({ quote: q, plan: plan });
  state.lastVerdict = { d: d, q: q, plan: plan };
  el('verdict').hidden = false;
  var g = el('v-grade');
  g.textContent = d.grade;
  g.className = 'big ' + (d.grade === '建议' ? 'good' : d.grade === '谨慎' ? 'warn' : 'bad');
  el('v-score').textContent = '盘面分 ' + (d.score > 0 ? '+' : '') + d.score;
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

// 测试钩子（构建产物里保留，jsdom 断言用）
window.__bc = { calcAvg: calcAvg, sharesForTarget: sharesForTarget, priceForTarget: priceForTarget, normCode: normCode, decide: decide, quoteFromTencent: quoteFromTencent };
