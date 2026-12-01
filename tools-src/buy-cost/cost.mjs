// 股票补仓成本引擎：加权平均成本、手续费、反推（要多少股/什么价能摊到目标成本）。
// 纯函数零依赖，浏览器与 Node 测试共用。

function num(v) {
  if (typeof v === 'number') return v;
  const s = String(v ?? '').trim().replace(/,/g, '');
  if (s === '') return NaN;
  return Number(s);
}

/**
 * 买入后加权平均成本。
 * feeRate 为费率%（如 0.025），feeMin 单笔最低费用（元），手续费只算新买这一笔。
 */
function calcAvg(input) {
  const holdShares = num(input.holdShares);
  const holdCost = num(input.holdCost);
  const buyPrice = num(input.buyPrice);
  const buyShares = num(input.buyShares);
  const feeRate = input.feeRate == null || input.feeRate === '' ? 0 : num(input.feeRate);
  const feeMin = input.feeMin == null || input.feeMin === '' ? 0 : num(input.feeMin);
  const errors = [];
  if (!(holdShares >= 0)) errors.push('当前持股数要 ≥0 的数字');
  if (!(holdCost > 0)) errors.push('当前成本价要 >0');
  if (!(buyPrice > 0)) errors.push('买入价要 >0');
  if (!(buyShares > 0)) errors.push('计划买入股数要 >0');
  if (feeRate < 0 || feeRate > 3) errors.push('费率请按百分比填 0~3（如 0.025）');
  if (errors.length) return { ok: false, errors };
  const addedCash = buyPrice * buyShares;
  const fee = feeRate > 0 ? Math.max(addedCash * feeRate / 100, feeMin) : 0;
  const newShares = holdShares + buyShares;
  const totalCost = holdShares * holdCost + addedCash + fee;
  const newCost = totalCost / newShares;
  return {
    ok: true,
    newShares,
    newCost,
    costDelta: newCost - holdCost,
    addedCash,
    fee,
    totalCost,
    // 摊薄/抬高幅度：相对老成本
    costMovePct: holdCost > 0 ? (newCost / holdCost - 1) * 100 : 0,
    // 从买入价算，要涨多少才回本
    needRisePct: (newCost / buyPrice - 1) * 100,
    direction: newCost > holdCost + 1e-9 ? 'up' : newCost < holdCost - 1e-9 ? 'down' : 'flat',
  };
}

/** 反推一：目标成本需要买多少股（不含手续费，结果向上取整到 100 股一手）。 */
function sharesForTarget(input) {
  const holdShares = num(input.holdShares);
  const holdCost = num(input.holdCost);
  const buyPrice = num(input.buyPrice);
  const targetCost = num(input.targetCost);
  const errors = [];
  if (!(holdShares > 0 && holdCost > 0 && buyPrice > 0 && targetCost > 0)) errors.push('四个数都要 >0');
  else if (Math.abs(buyPrice - targetCost) < 1e-9) errors.push('目标成本不能等于买入价');
  else {
    const between = (targetCost - holdCost) * (buyPrice - targetCost);
    if (between <= 0) errors.push('目标成本必须落在当前成本与买入价之间');
  }
  if (errors.length) return { ok: false, errors };
  const raw = holdShares * (targetCost - holdCost) / (buyPrice - targetCost);
  const shares = Math.ceil(raw / 100) * 100;
  return { ok: true, shares, cash: shares * buyPrice, exact: raw };
}

/** 反推二：按既定买入股数，什么价格买能摊到目标成本。 */
function priceForTarget(input) {
  const holdShares = num(input.holdShares);
  const holdCost = num(input.holdCost);
  const buyShares = num(input.buyShares);
  const targetCost = num(input.targetCost);
  const errors = [];
  if (!(holdShares > 0 && holdCost > 0 && buyShares > 0 && targetCost > 0)) errors.push('四个数都要 >0');
  else {
    const p = (targetCost * (holdShares + buyShares) - holdShares * holdCost) / buyShares;
    if (!(p > 0)) errors.push('这个目标成本摊不到（要负价格才行）——检查目标是否高于当前成本');
    else return { ok: true, price: p };
  }
  return { ok: false, errors };
}

/** 代码归一：600519→sh600519，000001→sz000001，430047/83xxxx→bj；已带前缀原样规范。 */
function normCode(raw) {
  const t = String(raw ?? '').trim().toLowerCase();
  let m = /^(sh|sz|bj)[^a-z0-9]*(\d{6})/.exec(t);
  if (m) return { ok: true, code: m[1] + m[2] };
  m = /^(\d{6})[^a-z0-9]*(sh|sz|bj)$/.exec(t);
  if (m) return { ok: true, code: m[2] + m[1] };
  const s = t.replace(/[^0-9a-z]/g, '');
  if (/^\d{6}$/.test(s)) {
    if (/^6/.test(s)) return { ok: true, code: 'sh' + s };
    if (/^[03]/.test(s)) return { ok: true, code: 'sz' + s };
    if (/^[48]/.test(s)) return { ok: true, code: 'bj' + s };
    return { ok: false, error: '六位数字但不在沪(6)/深(0,3)/北(4,8)号段' };
  }
  return { ok: false, error: '代码要 6 位数字，可带 sh/sz/bj 前缀' };
}

export { calcAvg, sharesForTarget, priceForTarget, normCode, num };
