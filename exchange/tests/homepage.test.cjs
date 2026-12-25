const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildQuotePaths, bestQuote } = require('../home-market.js');

const root = path.join(__dirname, '..');

test('homepage uses real spot markets and excludes simulated template data', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.equal(/\$4\.8B\+|2\.4M\+|150\+ Spot|Math\.random\(|1-click margin|Contact Sales/.test(html), false, 'simulated template data must be removed');
  assert.match(html, /swap-assets\.js/);
  assert.match(html, /home-market\.js/);
  assert.match(html, /id="language"/);
  assert.match(html, /id="marketRows"/);
  assert.match(html, /quota/i);
});

test('homepage quotes use the same direct and wrapped BNB routes as Swap', () => {
  const tokens = { OBZ: { address: '0xobz' }, USDT: { address: '0xusdt' }, BNB: { address: 'native' } };
  assert.deepEqual(buildQuotePaths({ base: 'OBZ', quote: 'USDT' }, tokens, '0xwbnb'), [
    ['0xobz', '0xusdt'], ['0xobz', '0xwbnb', '0xusdt'],
  ]);
  assert.deepEqual(buildQuotePaths({ base: 'OBZ', quote: 'BNB' }, tokens, '0xwbnb'), [
    ['0xobz', '0xwbnb'], ['0xobz', '0xusdt', '0xwbnb'],
  ]);
});

test('homepage quote selects the best successful path and fails closed', async () => {
  const paths = [['bad'], ['good'], ['best']];
  const router = { async quoteSwap(amount, path) {
    assert.equal(amount, 1n);
    if (path[0] === 'bad') throw new Error('unavailable');
    return { expectedOut: path[0] === 'best' ? 100n : 50n };
  } };
  assert.equal(await bestQuote(router, 1n, paths), 100n);
  assert.equal(await bestQuote({ quoteSwap: async () => { throw new Error('offline'); } }, 1n, paths), 0n);
});