const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const engine = path.join(__dirname, '..', 'spot-engine.js');
const html = fs.readFileSync(fs.existsSync(engine) ? engine : path.join(__dirname, '..', 'swap.html'), 'utf8');

function section(start, end) {
  const first = html.indexOf(start);
  const last = html.indexOf(end, first);
  assert.ok(first >= 0 && last > first);
  return html.slice(first, last);
}

function harness() {
  const elements = {
    fromBal: { textContent: '10' }, toBal: { textContent: '20' },
    amountIn: { value: '' }, amountOut: { value: '' }, flipBtn: {},
  };
  const menus = {};
  const requests = [];
  const state = { from: 'OBZ', to: 'USDT', address: '0xwallet', provider: {} };
  const context = {
    state, $: (id) => elements[id],
    renderTokenBtn() {},
    buildMenu: (menu, button, current, onPick) => { menus[menu] = onPick; },
    onAmountChange() {},
    fmt: (value) => String(value),
    balanceOf: (symbol, address, provider) => new Promise((resolve, reject) => {
      requests.push({ symbol, address, provider, resolve, reject });
    }),
  };
  const code = section('function refreshPairUI()', '// ── Wallet')
    + section('let balanceRequest = 0;', 'async function refreshQuota()')
    + section("$('flipBtn').onclick =", "$('amountIn').addEventListener")
    + '\nrefreshPairUI();';
  vm.runInNewContext(code, context);
  return { elements, menus, requests, state };
}

const settled = () => new Promise((resolve) => setImmediate(resolve));

test('flip swaps displayed balances immediately and fetches both tokens again', async () => {
  const env = harness();
  env.elements.flipBtn.onclick();
  assert.equal(env.elements.fromBal.textContent, '20');
  assert.equal(env.elements.toBal.textContent, '10');
  assert.deepEqual(env.requests.map((request) => request.symbol), ['USDT', 'OBZ']);
  env.requests[0].resolve('21');
  env.requests[1].resolve('11');
  await settled();
  assert.equal(env.elements.fromBal.textContent, '21');
  assert.equal(env.elements.toBal.textContent, '11');
});

test('both token menus clear old values and fetch the newly selected pair', async () => {
  const env = harness();
  env.menus.fromMenu('BNB');
  assert.equal(env.elements.fromBal.textContent, '-');
  assert.equal(env.elements.toBal.textContent, '-');
  assert.deepEqual(env.requests.map((request) => request.symbol), ['BNB', 'USDT']);
  env.requests[0].resolve('3');
  env.requests[1].resolve('22');
  await settled();
  assert.equal(env.elements.fromBal.textContent, '3');
  assert.equal(env.elements.toBal.textContent, '22');
  env.menus.toMenu('OBZ');
  assert.deepEqual(env.requests.slice(2).map((request) => request.symbol), ['BNB', 'OBZ']);
  env.requests[2].resolve('4');
  env.requests[3].resolve('12');
  await settled();
  assert.equal(env.elements.fromBal.textContent, '4');
  assert.equal(env.elements.toBal.textContent, '12');
});

test('late responses cannot overwrite a newer pair and failed reads show no stale value', async () => {
  const env = harness();
  env.menus.fromMenu('BNB');
  env.menus.toMenu('OBZ');
  env.requests[2].resolve('4');
  env.requests[3].reject(new Error('RPC unavailable'));
  await settled();
  env.requests[0].resolve('999');
  env.requests[1].resolve('999');
  await settled();
  assert.equal(env.elements.fromBal.textContent, '4');
  assert.equal(env.elements.toBal.textContent, '-');
});

test('token balances use each token decimal count while BNB uses native units', async () => {
  const calls = [];
  const provider = { getBalance: async () => 99n };
  const context = {
    state: { address: '0xwallet', provider },
    TOKENS: { DOGE: { address: 'doge', decimals: 8 }, PIT: { address: 'pit', decimals: 9 }, TWT: { address: 'twt', decimals: 18 } },
    ERC20_ABI: [], readProvider: () => ({}),
    E: async () => ({
      Contract: class { async balanceOf() { return 123n; } },
      formatUnits: (value, decimals) => { calls.push([value, decimals]); return String(decimals); },
      formatEther: (value) => { calls.push([value, 'native']); return 'BNB'; },
    }),
  };
  const balanceOf = vm.runInNewContext(section('async function balanceOf(sym', 'let balanceRequest = 0;') + '\nbalanceOf', context);
  assert.equal(await balanceOf('DOGE'), '8');
  assert.equal(await balanceOf('PIT'), '9');
  assert.equal(await balanceOf('TWT'), '18');
  assert.equal(await balanceOf('BNB'), 'BNB');
  assert.deepEqual(calls, [[123n, 8], [123n, 9], [123n, 18], [99n, 'native']]);
});

test('quotes parse input and format output and fees with the selected token decimals', async () => {
  const calls = [];
  const elements = {
    amountIn: { value: '1.25' }, amountOut: {}, rateText: {}, feeText: {}, minText: {}, routeText: {}, swapBtn: {},
  };
  const context = {
    state: { from: 'DOGE', to: 'PIT', quote: null },
    TOKENS: { DOGE: { decimals: 8 }, PIT: { decimals: 9 } },
    SWAP_ROUTER: 'router', ROUTER_ABI: [], $: (id) => elements[id],
    E: async () => ({
      parseUnits: (value, decimals) => { calls.push(['parse', value, decimals]); return 125000000n; },
      formatUnits: (value, decimals) => { calls.push(['format', value, decimals]); return decimals === 9 ? '2.5' : '0.0125'; },
      Contract: class { async quoteSwap() { return { expectedOut: 2500000000n, feeAmount: 1250000n }; } },
    }),
    readProvider: () => ({}), buildPaths: () => [[]], fmt: String,
    updateSwapButtonState() {}, maybeShowApprove: async () => {},
    setStatus: (message) => { throw new Error(message); },
  };
  const quote = vm.runInNewContext(section('async function onAmountChange()', 'function updateSwapButtonState()') + '\nonAmountChange', context);
  await quote();
  assert.deepEqual(calls, [['parse', '1.25', 8], ['format', 2500000000n, 9], ['format', 1250000n, 8]]);
});

test('out-of-order quotes cannot overwrite a newer amount', async () => {
  const requests = [];
  const elements = { amountIn: { value: '1' }, amountOut: {}, rateText: {}, feeText: {}, minText: {}, routeText: {}, swapBtn: {} };
  const state = { from: 'DOGE', to: 'USDT', quote: null };
  const context = {
    state, TOKENS: { DOGE: { decimals: 8 }, USDT: { decimals: 18 } },
    SWAP_ROUTER: 'router', ROUTER_ABI: [], $: (id) => elements[id],
    E: async () => ({
      parseUnits: (value) => BigInt(value), formatUnits: (value) => String(value),
      Contract: class { quoteSwap() { return new Promise((resolve) => requests.push(resolve)); } },
    }),
    readProvider: () => ({}), buildPaths: () => [[]], fmt: String,
    updateSwapButtonState() {}, maybeShowApprove: async () => {}, setStatus() {},
  };
  const quote = vm.runInNewContext(section('async function onAmountChange()', 'function updateSwapButtonState()') + '\nonAmountChange', context);
  const first = quote();
  await settled();
  elements.amountIn.value = '2';
  const second = quote();
  await settled();
  const latest = { expectedOut: 2n, feeAmount: 1n };
  requests[1](latest);
  await second;
  requests[0]({ expectedOut: 99n, feeAmount: 1n });
  await first;
  assert.equal(state.quote, latest);
  assert.equal(elements.amountOut.value, '2.000000');
});

test('editing the amount immediately invalidates the previous quote', () => {
  const elements = { amountIn: {}, amountOut: {}, routeText: {}, approveBtn: { style: {} } };
  const state = { quote: {}, quoteRequest: 1 };
  let handler;
  elements.amountIn.addEventListener = (_, callback) => { handler = callback; };
  const context = { state, $: (id) => elements[id], updateSwapButtonState() {}, clearTimeout() {}, setTimeout() {}, onAmountChange() {} };
  vm.runInNewContext(section("$('amountIn').addEventListener", "$('maxBtn').onclick"), context);
  handler();
  assert.equal(state.quote, null);
  assert.equal(state.quoteRequest, 2);
  assert.equal(elements.approveBtn.style.display, 'none');
});

test('quote selection skips reverting routes and retains the best executable path', async () => {
  const paths = [['doge', 'eth'], ['doge', 'wbnb', 'eth'], ['doge', 'usdt', 'eth']];
  const elements = { amountIn: { value: '1' }, amountOut: {}, rateText: {}, feeText: {}, minText: {}, routeText: {}, swapBtn: {} };
  const state = { from: 'DOGE', to: 'ETH', quote: null };
  const context = {
    state, TOKENS: { DOGE: { decimals: 8 }, ETH: { decimals: 18 } }, WBNB: 'wbnb',
    SWAP_ROUTER: 'router', ROUTER_ABI: [], $: (id) => elements[id],
    E: async () => ({
      parseUnits: () => 1n, formatUnits: (value) => String(value),
      Contract: class { async quoteSwap(_, path) {
        if (path.length === 2) throw new Error('no pool');
        return { expectedOut: path[1] === 'wbnb' ? 3n : 2n, feeAmount: 1n };
      } },
    }),
    readProvider: () => ({}), buildPaths: () => paths, fmt: String,
    updateSwapButtonState() {}, maybeShowApprove: async () => {}, setStatus() {},
  };
  const quote = vm.runInNewContext(section('async function onAmountChange()', 'function updateSwapButtonState()') + '\nonAmountChange', context);
  await quote();
  assert.equal(state.quote.expectedOut, 3n);
  assert.equal(state.quotePath, paths[1]);
  assert.equal(elements.routeText.textContent, 'DOGE → WBNB → ETH');
});

test('swap remains disabled without an explicit V2 router', () => {
  const elements = { swapBtn: {}, quotaLock: { classList: { contains: () => false } } };
  const context = { SWAP_ROUTER: '', state: { address: 'wallet', quote: {} }, $: (id) => elements[id] };
  const update = vm.runInNewContext(section('function updateSwapButtonState()', 'async function maybeShowApprove()') + '\nupdateSwapButtonState', context);
  update();
  assert.equal(elements.swapBtn.disabled, true);
  assert.match(elements.swapBtn.textContent, /V2 router/);
});

test('swap remains disabled until the legacy router is paused', () => {
  const elements = { swapBtn: {}, quotaLock: { classList: { contains: () => false } } };
  const state = { address: 'wallet', quote: {}, migrationReady: false };
  const context = { SWAP_ROUTER: 'router', state, $: (id) => elements[id] };
  const update = vm.runInNewContext(section('function updateSwapButtonState()', 'async function maybeShowApprove()') + '\nupdateSwapButtonState', context);
  update();
  assert.equal(elements.swapBtn.disabled, true);
  assert.match(elements.swapBtn.textContent, /migration/);
  state.migrationReady = true;
  update();
  assert.equal(elements.swapBtn.disabled, false);
});

test('migration status fails closed on active legacy, paused V2, or RPC failure', async () => {
  const elements = { approveBtn: { style: {} } };
  const state = {};
  let legacyPaused = false, routerPaused = false, fail = false;
  const context = {
    state, SWAP_ROUTER: 'router', ROUTER_ABI: [], LEGACY_ABI: [], $: (id) => elements[id],
    E: async () => ({ Contract: class {
      constructor(address) { this.address = address; }
      async legacyRouter() { if (fail) throw new Error('RPC unavailable'); return 'legacy'; }
      async paused() { return this.address === 'router' ? routerPaused : legacyPaused; }
    } }),
    readProvider: () => ({}), updateSwapButtonState() {},
  };
  const refresh = vm.runInNewContext(section('async function refreshMigrationStatus()', 'function buildPaths(') + '\nrefreshMigrationStatus', context);
  assert.equal(await refresh(), false);
  assert.equal(elements.approveBtn.style.display, 'none');
  legacyPaused = true;
  assert.equal(await refresh(), true);
  routerPaused = true;
  assert.equal(await refresh(), false);
  routerPaused = false;
  fail = true;
  assert.equal(await refresh(), false);
});

test('approval is limited to the requested amount', async () => {
  const calls = [];
  const elements = { amountIn: { value: '1.25' }, approveBtn: { style: {} } };
  const state = { address: 'wallet', signer: {}, from: 'DOGE', quote: {}, migrationReady: true };
  const context = {
    state, $: (id) => elements[id], SWAP_ROUTER: 'router', ERC20_ABI: [],
    TOKENS: { DOGE: { address: 'doge', decimals: 8 } },
    E: async () => ({
      parseUnits: (value, decimals) => { calls.push(['parse', value, decimals]); return 125000000n; },
      Contract: class { async approve(spender, amount) { calls.push(['approve', spender, amount]); return { wait: async () => {} }; } },
    }),
    setStatus() {}, maybeShowApprove: async () => {}, refreshMigrationStatus: async () => true,
  };
  vm.runInNewContext(section("$('approveBtn').onclick", '// ── Swap'), context);
  await elements.approveBtn.onclick();
  assert.deepEqual(calls, [['parse', '1.25', 8], ['approve', 'router', 125000000n]]);
});

test('approval is abandoned if the input changes during migration checks', async () => {
  let resolveStatus;
  const elements = { amountIn: { value: '1' }, approveBtn: { style: {} } };
  const state = { address: 'wallet', signer: {}, from: 'DOGE', quote: {} };
  const context = {
    state, $: (id) => elements[id],
    refreshMigrationStatus: () => new Promise((resolve) => { resolveStatus = resolve; }),
    E: async () => { throw new Error('must not approve'); },
  };
  vm.runInNewContext(section("$('approveBtn').onclick", '// ── Swap'), context);
  const pending = elements.approveBtn.onclick();
  elements.amountIn.value = '2';
  resolveStatus(true);
  await pending;
});

test('swap is abandoned if the quote changes during migration checks', async () => {
  let resolveStatus;
  const elements = { amountIn: { value: '1' }, swapBtn: {} };
  const state = { address: 'wallet', signer: {}, from: 'BNB', to: 'USDT', quote: {}, quotePath: [] };
  const context = {
    state, $: (id) => elements[id],
    refreshMigrationStatus: () => new Promise((resolve) => { resolveStatus = resolve; }),
    E: async () => { throw new Error('must not swap'); },
  };
  vm.runInNewContext(section("$('swapBtn').onclick", "$('flipBtn').onclick"), context);
  const pending = elements.swapBtn.onclick();
  state.quote = {};
  resolveStatus(true);
  await pending;
});

test('a late allowance check cannot show approval for a different token', async () => {
  let resolveAllowance;
  const elements = { amountIn: { value: '1' }, approveBtn: { style: {} }, approveToken: {} };
  const state = { address: 'wallet', provider: {}, from: 'DOGE', quote: {}, migrationReady: true };
  const context = {
    state, $: (id) => elements[id], SWAP_ROUTER: 'router', ERC20_ABI: [],
    TOKENS: { DOGE: { address: 'doge', decimals: 8 } },
    E: async () => ({
      parseUnits: () => 1n,
      Contract: class { allowance() { return new Promise((resolve) => { resolveAllowance = resolve; }); } },
    }),
  };
  const check = vm.runInNewContext(section('async function maybeShowApprove()', "$('approveBtn').onclick") + '\nmaybeShowApprove', context);
  const pending = check();
  await settled();
  state.from = 'USDT';
  resolveAllowance(0n);
  await pending;
  assert.equal(elements.approveBtn.style.display, 'none');
});

test('status messages are text and transaction links are constructed as elements', () => {
  const element = { textContent: '', appendChild(link) { this.link = link; } };
  const context = {
    $: () => element, CFG: { explorer: 'https://example.test' },
    document: { createElement: () => ({}) },
  };
  vm.runInNewContext(section('function setStatus(', 'function short(') + '\nthis.setStatus = setStatus; this.setTransactionStatus = setTransactionStatus;', context);
  context.setStatus('<img src=x onerror=alert(1)>', 'err');
  assert.equal(element.textContent, '<img src=x onerror=alert(1)>');
  assert.equal(element.innerHTML, undefined);
  context.setTransactionStatus('Confirming', '0x123', 'View TX');
  assert.equal(element.link.href, 'https://example.test/tx/0x123');
  assert.equal(element.link.rel, 'noopener noreferrer');
});