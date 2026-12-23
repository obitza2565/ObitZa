const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'trade.html'), 'utf8');

test('spot trade loads the shared live engine and removes simulated futures', () => {
  assert.match(html, /data-view="trade"/);
  assert.match(html, /src="swap-assets\.js"/);
  assert.match(html, /src="spot-engine\.js"/);
  assert.match(html, /Buy \(ซื้อ\)/);
  assert.match(html, /Sell \(ขาย\)/);
  for (const value of [25, 50, 75, 100]) assert.match(html, new RegExp(`data-percent="${value}"`));
  assert.match(html, /id="fromBal"/);
  assert.match(html, /value="walletconnect"/);
  assert.doesNotMatch(html, /Perpetual|Leverage|Liquidation|Long\/Short|Position/i);
});

test('balance percentages use exact token units and reject stale wallet results', async () => {
  const engine = fs.readFileSync(path.join(__dirname, '..', 'spot-engine.js'), 'utf8');
  const first = engine.indexOf('async function applyBalanceFraction(');
  const last = engine.indexOf('function initSpotTrade()', first);
  assert.ok(first >= 0 && last > first);
  let resolveBalance;
  let dispatched = 0;
  const input = { value: '', dispatchEvent() { dispatched++; } };
  const state = { address: 'wallet', provider: {}, from: 'OBZ' };
  const context = {
    state, TOKENS: { OBZ: { decimals: 18 } }, $: () => input,
    balanceOf: () => new Promise((resolve) => { resolveBalance = resolve; }),
    E: async () => ({
      parseUnits(value, decimals) {
        const [whole, fraction = ''] = value.split('.');
        return BigInt(whole) * 10n ** BigInt(decimals) + BigInt((fraction + '0'.repeat(decimals)).slice(0, decimals));
      },
      formatUnits(value, decimals) {
        const text = value.toString().padStart(decimals + 1, '0');
        return text.slice(0, -decimals) + '.' + text.slice(-decimals);
      },
    }),
    Event: class { constructor(type) { this.type = type; } }, setStatus: () => {},
  };
  const fraction = vm.runInNewContext(engine.slice(first, last) + '\napplyBalanceFraction', context);
  const pending = fraction(25);
  resolveBalance('100.123456789012345679');
  await pending;
  assert.equal(input.value, '25.030864197253086419');
  assert.equal(dispatched, 1);
  const stale = fraction(100);
  state.address = 'another-wallet';
  resolveBalance('100.123456789012345679');
  await stale;
  assert.equal(dispatched, 1);
});

test('Netlify policy allows the existing wallet modules and secure relay connections', () => {
  const config = fs.readFileSync(path.join(__dirname, '..', 'netlify.toml'), 'utf8');
  assert.match(config, /script-src[^;]*https:\/\/esm\.sh/);
  assert.match(config, /connect-src[^;]*wss:/);
  assert.match(config, /frame-ancestors 'none'/);
});