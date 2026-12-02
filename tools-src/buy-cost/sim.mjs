// 滚动替换模拟器：现有持仓下，趁涨势按现价买 N 股，涨到目标价卖掉 N 股老仓（A股 T+1：今天买不能卖、老仓随时可卖，先买后卖合规）。
// 对比基准 B：什么都不动，死拿到目标价。输出三情景（达标 / 横盘 / 失手回落到失败价）+ 赔率结论。
// 费用用双边综合费率%（佣金双边+卖出印花税估算，默认 0.1），买卖都按成交额比例收。

function num(v) {
  if (typeof v === 'number') return v;
  const s = String(v ?? '').trim().replace(/,/g, '');
  if (s === '') return NaN;
  return Number(s);
}

function rollSim(input) {
  const holdShares = num(input.holdShares);
  const holdCost = num(input.holdCost);
  const buyPrice = num(input.buyPrice);
  const rollShares = num(input.rollShares);
  const sellTarget = num(input.sellTarget);
  const failPrice = num(input.failPrice);
  const rate = input.rate == null || input.rate === '' ? 0.1 : num(input.rate);
  const errors = [];
  if (!(holdShares > 0 && holdCost > 0)) errors.push('当前持股与成本要 >0');
  if (!(buyPrice > 0)) errors.push('现价（买入价）要 >0');
  if (!(rollShares > 0)) errors.push('滚动股数要 >0（且别超过持股数，卖不出老仓就没得换）');
  if (!(sellTarget > buyPrice)) errors.push('目标卖价必须高于现价，否则不叫滚动叫送钱');
  if (Number.isFinite(failPrice) && failPrice >= buyPrice) errors.push('失败情景价应低于现价（这是回落假设）');
  if (rollShares > holdShares) errors.push('滚动股数超过持仓：多出的部分是净加仓，模拟只算替换部分');
  if (rate < 0 || rate > 2) errors.push('双边综合费率按百分比填 0~2（默认 0.1）');
  if (errors.length) return { ok: false, errors };

  const fail = Number.isFinite(failPrice) ? failPrice : buyPrice * 0.97;
  const feeBuy = buyPrice * rollShares * rate / 100;
  const feeSell = sellTarget * rollShares * rate / 100;
  const gross = (sellTarget - buyPrice) * rollShares;
  const net = gross - feeBuy - feeSell;

  // A · 达标：总股数不变，净落袋现金把成本压低
  const newCostWin = (holdShares * holdCost - net) / holdShares;
  const costDrop = newCostWin - holdCost;

  // A · 失手：没涨反跌到 fail，N 股套住，成本变加权平均（比原来还高）
  const newCostStuck = (holdShares * holdCost + buyPrice * rollShares + feeBuy) / (holdShares + rollShares);
  const extraLossVsHold = (buyPrice - fail) * rollShares + feeBuy; // 相对死拿多亏的钱
  const stuckCostRise = newCostStuck - holdCost;

  // B · 死拿：成本不动，达标时只是浮盈
  const holdPnlWin = (sellTarget - holdCost) * holdShares;

  // 关键阈值
  const rr = rate / 100;
  const breakevenSell = buyPrice * (1 + rr) / (1 - rr); // 净落袋=0 的卖价：S(1-r)=B(1+r)
  const spreadPct = (sellTarget / buyPrice - 1) * 100;
  const reward = net;
  const risk = extraLossVsHold;
  const odds = risk > 0 ? reward / risk : Infinity;

  let verdict, grade;
  if (spreadPct < 1) {
    verdict = `价差只有 ${spreadPct.toFixed(2)}%，扣完双边费用基本白忙——为这点摊薄多扛 N 股敞口不值，死拿（B）`;
    grade = '不建议滚';
  } else if (odds >= 2) {
    verdict = `赔率 ${odds.toFixed(1)}（赚 ${fmtY(reward)} vs 风险 ${fmtY(risk)}），达标能摊薄成本 ${(-costDrop).toFixed(3)} 元/股：可以滚，但失手价一到就认，别把替换滚成加仓`;
    grade = '值得滚';
  } else if (odds >= 1) {
    verdict = `赔率 ${odds.toFixed(1)}，勉强打平：只有对达标把握很高才滚，否则死拿（B）`;
    grade = '勉强';
  } else {
    verdict = `赔率 ${odds.toFixed(1)} 不到 1：失手多亏的钱比达标赚的还多，这是送钱结构，死拿（B）`;
    grade = '不建议滚';
  }

  return {
    ok: true, grade, verdict,
    spreadPct, odds, breakevenSell,
    win: { newCost: newCostWin, costDrop, net, gross, fees: feeBuy + feeSell, tiedCash: buyPrice * rollShares + feeBuy, holdPnlWin },
    stuck: { newCost: newCostStuck, costRise: stuckCostRise, extraLoss: extraLossVsHold, fail },
    flat: { newCost: newCostStuck, note: '横盘不卖：滚动部分变成净加仓，成本按加权抬高' },
  };
}

function fmtY(x) {
  if (Math.abs(x) >= 1e8) return (x / 1e8).toFixed(2) + ' 亿';
  if (Math.abs(x) >= 1e4) return (x / 1e4).toFixed(2) + ' 万';
  return x.toFixed(0) + ' 元';
}

export { rollSim, fmtY };
