'use strict';

// 实时行情代理（GET /api/quote?code=600519）
// 浏览器单文件页面不留任何外部 src/href（数据不出机器的红线），实时行情由本服务器
// 代抓腾讯公开行情（qt.gtimg.cn，GBK 解码），只传股票代码、不传任何用户数据。
// 带 15 秒缓存与每 IP 限次；页面在 file:// 或离线时自动退回手动输入模式。

const QUOTE_URL = 'https://qt.gtimg.cn/q=';
const CACHE_MS = Number(process.env.QUOTE_CACHE_MS || 15000);
const IP_LIMIT = Number(process.env.QUOTE_IP_LIMIT || 60);
const IP_WINDOW_MS = Number(process.env.QUOTE_IP_WINDOW_MS || 10 * 60 * 1000);
const FETCH_TIMEOUT_MS = Number(process.env.QUOTE_FETCH_TIMEOUT_MS || 6000);

const cache = new Map(); // code -> { at, data }
const hits = new Map(); // ip -> { start, count }

function normCode(raw) {
  const s = String(raw ?? '').trim().toLowerCase().replace(/[^0-9a-z]/g, '');
  let m = /^(sh|sz|bj)(\d{6})$/.exec(s);
  if (m) return { ok: true, code: m[1] + m[2] };
  if (/^\d{6}$/.test(s)) {
    if (/^6/.test(s)) return { ok: true, code: 'sh' + s };
    if (/^[03]/.test(s)) return { ok: true, code: 'sz' + s };
    if (/^[48]/.test(s)) return { ok: true, code: 'bj' + s };
    return { ok: false, error: '六位数字但不在沪(6)/深(0,3)/北(4,8)号段' };
  }
  return { ok: false, error: '代码要 6 位数字，可带 sh/sz/bj 前缀' };
}

const FIELDS = {
  name: 1, code: 2, price: 3, prevClose: 4, open: 5, outer: 7, inner: 8,
  time: 30, change: 31, pct: 32, high: 33, low: 34, amountWan: 37,
  turnover: 38, pe: 39, amp: 43, floatCap: 44, totalCap: 45, pb: 46,
  limitUp: 47, limitDown: 48, volRatio: 49,
};

function num(v) {
  const n = Number(String(v ?? '').trim());
  return Number.isFinite(n) ? n : null;
}

/** 解析一行 v_sh600519="..."; 形式的行情体（已 GBK→utf8） */
function parseTencent(body) {
  const m = /v_(\w+)="([^"]*)"/.exec(String(body ?? ''));
  if (!m || !m[2]) return null;
  const a = m[2].split('~');
  if (a.length < 50) return null;
  const out = {};
  for (const [k, i] of Object.entries(FIELDS)) out[k] = k === 'name' || k === 'code' || k === 'time' ? a[i] : num(a[i]);
  if (!(out.price > 0) && !(out.prevClose > 0)) return null; // 停牌/退市也可能有串，全 0 视为无效
  out.volume = num(a[6]);
  return out;
}

function allowIp(ip) {
  const now = Date.now();
  const rec = hits.get(ip) || { start: now, count: 0 };
  if (now - rec.start > IP_WINDOW_MS) { rec.start = now; rec.count = 0; }
  if (rec.count >= IP_LIMIT) return false;
  rec.count += 1;
  hits.set(ip, rec);
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v.start > IP_WINDOW_MS) hits.delete(k);
  return true;
}

async function fetchQuote(code) {
  const hit = cache.get(code);
  if (hit && Date.now() - hit.at < CACHE_MS) return { ...hit.data, cached: true };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(QUOTE_URL + code, { signal: ctl.signal, headers: { Referer: 'https://gu.qq.com/' } });
    if (!res.ok) throw Object.assign(new Error('行情源返回 ' + res.status), { status: 502 });
    const buf = Buffer.from(await res.arrayBuffer());
    const text = new TextDecoder('gbk').decode(buf);
    const data = parseTencent(text);
    if (!data) throw Object.assign(new Error('行情串解析失败（代码可能不存在）'), { status: 404 });
    cache.set(code, { at: Date.now(), data });
    if (cache.size > 200) {
      const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (oldest) cache.delete(oldest[0]);
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

function send(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(obj));
}

async function handle(req, res, ip) {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS' });
    res.end();
    return;
  }
  if (req.method !== 'GET') return send(res, 405, { ok: false, error: '行情接口用 GET' });
  let url;
  try { url = new URL(req.url, 'http://x'); } catch { return send(res, 400, { ok: false, error: '地址不合法' }); }
  const n = normCode(url.searchParams.get('code') || '');
  if (!n.ok) return send(res, 400, { ok: false, error: n.error });
  if (!allowIp(ip || 'unknown')) return send(res, 429, { ok: false, error: '行情查询太快了，10 分钟后再试（缓存 15 秒，别刷屏）' });
  try {
    const data = await fetchQuote(n.code);
    return send(res, 200, { ok: true, data });
  } catch (e) {
    return send(res, e.status || 502, { ok: false, error: '抓行情失败：' + (e.message || '未知').slice(0, 120) });
  }
}

module.exports = { normCode, parseTencent, fetchQuote, handle, _internals: { cache, hits } };
