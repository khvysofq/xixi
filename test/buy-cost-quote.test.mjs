import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const quote = require('../lib/quote.js');

test('normCode 与前端引擎同规则', () => {
  assert.equal(quote.normCode('600519').code, 'sh600519');
  assert.equal(quote.normCode('300750').code, 'sz300750');
  assert.equal(quote.normCode('sz000001').code, 'sz000001');
  assert.equal(quote.normCode('830799').code, 'bj830799');
  assert.equal(quote.normCode('abc').ok, false);
});

test('parseTencent：真实串字段对位、烂串返回 null', () => {
  const mt = quote.parseTencent(readFileSync(new URL('fixtures/quote-moutai.txt', import.meta.url), 'utf8'));
  assert.equal(mt.name, '贵州茅台');
  assert.ok(mt.price > 1400);
  assert.ok(mt.volRatio > 0);
  assert.equal(mt.code, '600519');
  assert.equal(quote.parseTencent(''), null);
  assert.equal(quote.parseTencent('v_sh000000="1~Index~000000";'), null);
  assert.equal(quote.parseTencent('v_x="a~b";'), null);
});

test('fetchQuote：stub 网络后解析+缓存 15s 命中', async () => {
  const gbk = readFileSync(new URL('fixtures/quote-ningde.gbk.txt', import.meta.url)); // 真 GBK 字节
  let calls = 0;
  const real = globalThis.fetch;
  globalThis.fetch = async () => {
    calls += 1;
    return { ok: true, status: 200, arrayBuffer: async () => gbk.buffer.slice(gbk.byteOffset, gbk.byteOffset + gbk.byteLength) };
  };
  try {
    const a = await quote.fetchQuote('sz300750');
    assert.equal(a.name, '宁德时代');
    const b = await quote.fetchQuote('sz300750');
    assert.equal(b.cached, true);
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = real;
    quote._internals.cache.clear();
  }
});

test('fetchQuote：源 500 报错带 status', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 500 });
  try {
    await assert.rejects(quote.fetchQuote('sh600000'), /500/);
  } finally {
    globalThis.fetch = real;
  }
});

test('handle：非法代码 400，不发网络', async () => {
  let sent = null;
  const res = { writeHead() {}, end(x) { sent = JSON.parse(x); } };
  await quote.handle({ method: 'GET', url: '/api/quote?code=xyz' }, res, '9.9.9.9');
  assert.equal(sent.ok, false);
  assert.match(sent.error, /6 位数字/);
});
