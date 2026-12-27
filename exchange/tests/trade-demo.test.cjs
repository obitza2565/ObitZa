const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'trade.html'), 'utf8');

test('TWT notices describe live price and liquidity requirements on both pages', () => {
  const swap = fs.readFileSync(path.join(__dirname, '..', 'swap.html'), 'utf8');
  for (const page of [html, swap]) {
    assert.match(page, /TWT swaps require a fresh oracle price and sufficient liquidity/);
    assert.doesNotMatch(page, /swaps are unavailable until configured/);
  }
});

test('spot trade loads the shared live engine and removes simulated futures', () => {
  assert.match(html, /data-view="trade"/);
  assert.match(html, /src="swap-assets\.js\?v=twt2"/);
  assert.match(html, /src="spot-engine\.js\?v=wallet4"/);
  assert.match(html, /Buy \(ซื้อ\)/);
  assert.match(html, /Sell \(ขาย\)/);
  for (const value of [25, 50, 75, 100]) assert.match(html, new RegExp(`data-percent="${value}"`));
  assert.match(html, /id="fromBal"/);
  assert.match(html, /value="trust"/);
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
  for (const symbol of ['TWT', 'ADA', 'LINK']) {
    assert.match(assets.find((asset) => asset.symbol === symbol).icon, /^https:\/\/raw\.githubusercontent\.com\/trustwallet\/assets\//);
  }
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
    window: { ethereum: raw, OBZWalletChoice: { injectedProvider: () => raw } }, walletConnectionGeneration: 0, state: {}, $: (id) => id === 'walletSelection' ? dialog : wallet,
    ensureChain: async () => {}, setStatus() {}, short: (value) => value,
    E: async () => ({ BrowserProvider: class { async getSigner() { return { getAddress: async () => '0xwallet' }; } } }),
    updateSwapButtonState: () => { updates++; }, refreshBalances: async () => {}, refreshQuota: async () => {},
  };
  const connectWallet = vm.runInNewContext(engine.slice(first, last) + '\nconnectWallet', context);
  await connectWallet();
  assert.equal(context.state.address, '0xwallet');
  assert.equal(updates, 1);
});

test('TWT reference prices use the requested BSC PancakeSwap paths', async () => {
  const engine = fs.readFileSync(path.join(__dirname, '..', 'spot-engine.js'), 'utf8');
  const first = engine.indexOf('async function twtMarketReference(');
  const last = engine.indexOf('function initSpotTrade()', first);
  const calls = [];
  const context = {
    CFG: { pancakeRouter: 'router' }, WBNB: 'wbnb',
    TOKENS: { TWT: { address: 'twt', decimals: 18 }, USDT: { address: 'usdt' }, OBZ: { address: 'obz' } },
  };
  const reference = vm.runInNewContext(engine.slice(first, last) + '\ntwtMarketReference', context);
  const E6 = {
    parseUnits: (amount, decimals) => { assert.equal(amount, '1'); assert.equal(decimals, 18); return 10n ** 18n; },
    Contract: class { async getAmountsOut(amount, route) { calls.push(Array.from(route)); return [amount, 42n]; } },
  };
  assert.equal(await reference({ base: 'TWT', quote: 'USDT' }, E6, {}), 42n);
  assert.equal(await reference({ base: 'TWT', quote: 'OBZ' }, E6, {}), 42n);
  assert.equal(await reference({ base: 'BNB', quote: 'USDT' }, E6, {}), null);
  assert.deepEqual(calls, [['twt', 'wbnb', 'usdt'], ['twt', 'wbnb', 'usdt', 'obz']]);
  const zeroOutput = { ...E6, Contract: class { async getAmountsOut() { return [1n, 0n]; } } };
  assert.equal(await reference({ base: 'TWT', quote: 'USDT' }, zeroOutput, {}), null);
  const unavailable = { ...E6, Contract: class { async getAmountsOut() { throw new Error('RPC unavailable'); } } };
  await assert.rejects(reference({ base: 'TWT', quote: 'USDT' }, unavailable, {}), /RPC unavailable/);
});

test('watchlist isolates reference failures and ignores stale refreshes', async () => {
  const engine = fs.readFileSync(path.join(__dirname, '..', 'spot-engine.js'), 'utf8');
  const first = engine.indexOf('  async function refreshSpotWatchlist()');
  const last = engine.indexOf("  $('buyTab').addEventListener", first);
  assert.ok(first >= 0 && last > first);
  const prices = new Map([['TWT/USDT', { textContent: '' }], ['TWT/OBZ', { textContent: '' }], ['OBZ/USDT', { textContent: '' }]]);
  const rows = new Map(Array.from(prices, ([key, price]) => [key, { querySelector: () => price }]));
  let resolveFirst;
  let calls = 0;
  const context = {
    SWAP_ROUTER: 'router', ROUTER_ABI: [], rows, readProvider: () => ({}),
    pairs: [{ base: 'TWT', quote: 'USDT' }, { base: 'TWT', quote: 'OBZ' }, { base: 'OBZ', quote: 'USDT' }],
    TOKENS: { TWT: { decimals: 18 }, OBZ: { decimals: 18 }, USDT: { decimals: 18 } },
    twtMarketReference: async (pair) => {
      if (pair.quote === 'OBZ') throw new Error('no liquidity');
      calls++;
      return calls === 1 ? new Promise((resolve) => { resolveFirst = resolve; }) : 20n;
    },
    E: async () => ({ Contract: class { async quoteSwap() { return { expectedOut: 30n }; } }, parseUnits: () => 1n, formatUnits: (value) => String(value) }),
    buildPaths: () => [[]], fmt: (value) => value,
  };
  const refresh = vm.runInNewContext('let watchlistRequest = 0;\n' + engine.slice(first, last) + '\nrefreshSpotWatchlist', context);
  const old = refresh();
  await new Promise((resolve) => setImmediate(resolve));
  await refresh();
  resolveFirst(10n);
  await old;
  assert.equal(prices.get('TWT/USDT').textContent, '≈ 20*');
  assert.equal(prices.get('TWT/OBZ').textContent, '—');
  assert.equal(prices.get('OBZ/USDT').textContent, '30');
  assert.match(html, /including pool fees and price impact; excludes platform fee and is not an executable quote/);
});