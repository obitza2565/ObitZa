const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'trade.html'), 'utf8');

test('spot trade loads the shared live engine and removes simulated futures', () => {
  assert.match(html, /data-view="trade"/);
  assert.match(html, /src="swap-assets\.js\?v=twt1"/);
  assert.match(html, /src="spot-engine\.js\?v=twt1"/);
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

test('TWT markets and both directions resolve to the correct Trade pair', () => {
  const assetCode = fs.readFileSync(path.join(__dirname, '..', 'swap-assets.js'), 'utf8');
  const assetContext = { window: {} };
  vm.runInNewContext(assetCode, assetContext);
  const assets = assetContext.window.OBZ_SWAP_ASSETS;
  const token = assets.find((asset) => asset.symbol === 'TWT');
  assert.equal(token.address.toLowerCase(), '0x4b0f1812e5df2a09796481ff14017e6005508003');
  assert.equal(token.decimals, 18);
  const engine = fs.readFileSync(path.join(__dirname, '..', 'spot-engine.js'), 'utf8');
  const first = engine.indexOf('function buildSpotPairs(');
  const last = engine.indexOf('function initSpotTrade()', first);
  assert.ok(first >= 0 && last > first);
  const helpers = vm.runInNewContext(engine.slice(first, last) + '\n({ buildSpotPairs, findSpotSelection })');
  const pairs = helpers.buildSpotPairs(assets);
  assert.ok(pairs.some((pair) => pair.base === 'TWT' && pair.quote === 'USDT'));
  assert.ok(pairs.some((pair) => pair.base === 'TWT' && pair.quote === 'OBZ'));
  for (const [from, to, side] of [['OBZ', 'TWT', 'buy'], ['TWT', 'OBZ', 'sell'], ['USDT', 'TWT', 'buy'], ['TWT', 'USDT', 'sell']]) {
    const selection = helpers.findSpotSelection(pairs, from, to);
    assert.equal(selection.pair.base, 'TWT');
    assert.equal(selection.side, side);
  }
  assert.match(html, /id="twtNotice"/);
});

test('connecting a wallet refreshes the trading button state immediately', async () => {
  const engine = fs.readFileSync(path.join(__dirname, '..', 'spot-engine.js'), 'utf8');
  const first = engine.indexOf('async function connectWallet()');
  const last = engine.indexOf('// ── Balances', first);
  assert.ok(first >= 0 && last > first);
  let closed;
  let updates = 0;
  const dialog = {
    returnValue: '',
    addEventListener: (event, handler) => { closed = handler; },
    showModal() { this.returnValue = 'browser'; closed(); },
  };
  const wallet = { classList: { add() {} }, textContent: '' };
  const raw = { request: async () => ['0xwallet'] };
  const context = {
    window: { ethereum: raw }, state: {}, $: (id) => id === 'walletSelection' ? dialog : wallet,
    ensureChain: async () => {}, setStatus() {}, short: (value) => value,
    E: async () => ({ BrowserProvider: class { async getSigner() { return { getAddress: async () => '0xwallet' }; } } }),
    updateSwapButtonState: () => { updates++; }, refreshBalances: async () => {}, refreshQuota: async () => {},
  };
  const connectWallet = vm.runInNewContext(engine.slice(first, last) + '\nconnectWallet', context);
  await connectWallet();
  assert.equal(context.state.address, '0xwallet');
  assert.equal(updates, 1);
});